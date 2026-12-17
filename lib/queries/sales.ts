import { and, asc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "@/lib/db/client";
import { halls, saleHandovers, standSpaces, suppliers, users } from "@/lib/db/schema";
import type { Session } from "@/lib/auth/actor";
import { can, hasFeature, opensEdition, type Actor } from "@/lib/authz";
import { deliveryPeople, saleDefaults, type EventInfo } from "@/lib/sponsorship/handovers";
import { sharedSaleAccess, teamAccess } from "@/lib/domain/delivery";
import { standState, type DeliveryTeam } from "@/lib/domain/handovers";
import { todayInLondon } from "@/lib/today";
import { organisationCurrency } from "@/lib/format";
import { editionIsReadOnly } from "@/lib/edition-lock";

// Match the calendar, team pages and file downloads. Never count internal work as sponsorship.
export function deliveryScope(actor: Actor, editionId: string, team: DeliveryTeam) {
  return and(
    eq(saleHandovers.team, team),
    teamAccess(actor, editionId, team).view
      ? undefined
      : sharedSaleAccess(actor, editionId, team)
        ? ne(saleHandovers.source, "team")
        : sql`false`,
  );
}

function soldWork(actor: Actor, editionId: string) {
  return and(
    ne(saleHandovers.source, "team"),
    inArray(
      saleHandovers.team,
      (["ops", "marketing"] as const).filter((team) => sharedSaleAccess(actor, editionId, team)),
    ),
  );
}
export async function eventSales(
  session: Session,
  event: EventInfo & { status: string },
  tab: string,
  department?: DeliveryTeam,
) {
  const actor = session.actor,
    editionId = event.id;
  if (
    actor.kind !== "staff" ||
    !hasFeature(actor, "sponsorship") ||
    !opensEdition(actor, editionId)
  )
    throw new Error("Sponsorship access required");
  const locked = editionIsReadOnly(event.status);
  const manager = can(actor, { type: "events.edit", editionId }) && !locked;
  const sell = can(actor, { type: "sponsorship.sell", editionId }) && !locked;
  const money = can(actor, { type: "costs.view", editionId });
  const today = todayInLondon();
  const seller = alias(users, "seller");
  const filter = and(
    eq(saleHandovers.editionId, editionId),
    department ? deliveryScope(actor, editionId, department) : soldWork(actor, editionId),
  );
  const [settings, people, work, counts] = await Promise.all([
    saleDefaults(db, editionId),
    sell || manager || tab === "handovers"
      ? deliveryPeople(db, session.organisation.id, editionId)
      : [],
    tab === "handovers"
      ? db
          .select({ row: saleHandovers, owner: users.fullName, soldBy: seller.fullName })
          .from(saleHandovers)
          .leftJoin(users, eq(saleHandovers.ownerId, users.id))
          .innerJoin(seller, eq(saleHandovers.sellerId, seller.id))
          .where(filter)
          .orderBy(asc(saleHandovers.due), asc(saleHandovers.createdAt))
      : [],
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(saleHandovers)
      .where(and(filter, inArray(saleHandovers.status, ["pending", "accepted", "returned"]))),
  ]);
  const [locations, inventory] =
    !department && money && (tab === "stands" || sell)
      ? await Promise.all([
          db
            .select({ id: halls.id, name: halls.name })
            .from(halls)
            .where(eq(halls.editionId, editionId))
            .orderBy(halls.sortOrder, halls.name),
          db
            .select({ space: standSpaces, hall: halls.name, seller: users.fullName })
            .from(standSpaces)
            .innerJoin(halls, eq(halls.id, standSpaces.hallId))
            .leftJoin(users, eq(users.id, standSpaces.sellerId))
            .where(eq(standSpaces.editionId, editionId))
            .orderBy(halls.sortOrder, standSpaces.number),
        ])
      : [[], []];
  const directory =
    department === "ops" && hasFeature(actor, "suppliers")
      ? await db
          .select({ id: suppliers.id, name: suppliers.name, archived: suppliers.isArchived })
          .from(suppliers)
          .where(eq(suppliers.organisationId, session.organisation.id))
          .orderBy(suppliers.name)
      : [];
  const spaces = inventory.map(({ space: s, hall, seller }) => {
    const state = standState(s, today);
    const held = state === "On hold";
    return {
      id: s.id,
      version: s.updatedAt.toISOString(),
      number: s.number,
      type: s.type,
      area: Number(s.area),
      hall,
      state,
      listPrice: Number(s.listPrice),
      agreed: s.agreed == null ? null : Number(s.agreed),
      holdUntil: held ? s.holdUntil : null,
      seller: state !== "Available" ? seller : null,
      contact: state !== "Available" && sell ? s.contact : null,
      company: state !== "Available" ? s.company : null,
      available: state === "Available" || (held && (manager || s.sellerId === actor.userId)),
    };
  });
  return {
    editionId,
    code: event.code,
    opening: event.openStart,
    locked,
    manager,
    sell,
    money,
    assign: (sell || manager) && can(actor, { type: "task.assign", editionId }),
    userId: actor.userId,
    today,
    currency: organisationCurrency(session.organisation.settings),
    locations,
    directory,
    canUseSuppliers: hasFeature(actor, "suppliers"),
    spaces,
    people:
      manager || sell ? people : people.filter((p) => teamAccess(actor, editionId, p.team).view),
    enabled: settings.standSales,
    marketingLead: settings.marketingLead,
    opsLead: settings.opsLead,
    active: counts[0].n,
    work: work.map(({ row, owner, soldBy }) => {
      const eligible =
        actor.role === "admin" || people.some((p) => p.id === actor.userId && p.team === row.team);
      const internal = row.source === "team";
      const access = teamAccess(actor, editionId, row.team);
      const editJob =
        internal &&
        access.plan &&
        !locked &&
        (access.manage || actor.userId === row.sellerId || actor.userId === row.ownerId);
      return {
        id: row.id,
        internal,
        editJob,
        canAssignJob: editJob && access.assign,
        brief: row.brief,
        stage: row.stage,
        blocker: row.blocker,
        category: row.category,
        location: row.location,
        supplierId: department === "ops" && hasFeature(actor, "suppliers") ? row.supplierId : null,
        proofName: row.proofName,
        updated: row.updatedAt.toISOString(),
        version: row.updatedAt.toISOString(),
        company: row.company,
        product: row.product,
        benefit: row.benefit,
        ownerId: row.ownerId,
        owner,
        soldBy,
        due: row.due,
        status: row.status,
        team: row.team,
        reason: row.reason,
        evidence: row.evidence,
        canAct: !locked && eligible && (!row.ownerId || row.ownerId === actor.userId),
      };
    }),
  };
}
export type SalesView = Awaited<ReturnType<typeof eventSales>>;

// Callers supply the active event IDs from the staff member's own event list.
export async function myHandovers(session: Session, ids: string[]) {
  const a = session.actor;
  if (a.kind !== "staff" || !hasFeature(a, "sponsorship") || !ids.length) return [];
  const team = a.role === "marketing" || a.role === "ops" ? a.role : null;
  return db
    .select({
      editionId: saleHandovers.editionId,
      company: saleHandovers.company,
      source: saleHandovers.source,
      team: saleHandovers.team,
      benefit: saleHandovers.benefit,
      due: saleHandovers.due,
      id: saleHandovers.id,
      status: saleHandovers.status,
    })
    .from(saleHandovers)
    .where(
      and(
        inArray(
          saleHandovers.editionId,
          ids.filter((id) => opensEdition(a, id)),
        ),
        or(
          ne(saleHandovers.source, "team"),
          team ? eq(saleHandovers.team, team) : a.role === "admin" ? sql`true` : undefined,
        ),
        or(
          and(
            inArray(saleHandovers.status, ["accepted", "pending"]),
            or(
              eq(saleHandovers.ownerId, a.userId),
              team ? and(isNull(saleHandovers.ownerId), eq(saleHandovers.team, team)) : undefined,
            ),
          ),
          and(eq(saleHandovers.sellerId, a.userId), eq(saleHandovers.status, "returned")),
        ),
      ),
    )
    .orderBy(saleHandovers.due);
}
export async function dashboardSales(editionId: string, actor: Actor) {
  const [settings, [totals], [handover]] = await Promise.all([
    saleDefaults(db, editionId),
    db
      .select({
        sold: sql<number>`count(${standSpaces.soldAt})::int`,
        revenue: sql<string>`coalesce(sum(${standSpaces.agreed}),0)`,
      })
      .from(standSpaces)
      .where(eq(standSpaces.editionId, editionId)),
    db
      .select({
        open: sql<number>`count(*)::int`,
        late: sql<number>`count(*) filter (where ${saleHandovers.due}<${todayInLondon()})::int`,
      })
      .from(saleHandovers)
      .where(
        and(
          eq(saleHandovers.editionId, editionId),
          soldWork(actor, editionId),
          inArray(saleHandovers.status, ["accepted", "pending", "returned"]),
        ),
      ),
  ]);
  return {
    enabled: settings.standSales,
    sold: totals.sold,
    revenue: Number(totals.revenue),
    ...handover,
  };
}
