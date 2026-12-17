import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "@/lib/db/client";
import { halls, saleHandovers, standSpaces, users } from "@/lib/db/schema";
import type { Session } from "@/lib/auth/actor";
import { can, hasFeature } from "@/lib/authz";
import { deliveryPeople, saleDefaults, type EventInfo } from "@/lib/sponsorship/handovers";
import { standState } from "@/lib/domain/handovers";
import { todayInLondon } from "@/lib/today";
import { organisationCurrency } from "@/lib/format";
import { editionIsReadOnly } from "@/lib/edition-lock";

export async function eventSales(
  session: Session,
  event: EventInfo & { status: string },
  tab: string,
) {
  const actor = session.actor,
    editionId = event.id;
  if (actor.kind !== "staff" || !hasFeature(actor, "sponsorship"))
    throw new Error("Sponsorship access required");
  const locked = editionIsReadOnly(event.status);
  const manager = can(actor, { type: "events.edit", editionId }) && !locked;
  const sell = can(actor, { type: "sponsorship.sell", editionId }) && !locked;
  const money = can(actor, { type: "costs.view", editionId });
  const today = todayInLondon();
  const seller = alias(users, "seller");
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
          .where(eq(saleHandovers.editionId, editionId))
          .orderBy(asc(saleHandovers.due), asc(saleHandovers.createdAt))
      : [],
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(saleHandovers)
      .where(
        and(
          eq(saleHandovers.editionId, editionId),
          inArray(saleHandovers.status, ["pending", "accepted", "returned"]),
        ),
      ),
  ]);
  const [locations, inventory] =
    money && (tab === "stands" || sell)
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
    spaces,
    people,
    enabled: settings.standSales,
    marketingLead: settings.marketingLead,
    opsLead: settings.opsLead,
    active: counts[0].n,
    work: work.map(({ row, owner, soldBy }) => {
      const eligible =
        actor.role === "admin" || people.some((p) => p.id === actor.userId && p.team === row.team);
      return {
        id: row.id,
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
      benefit: saleHandovers.benefit,
      due: saleHandovers.due,
      id: saleHandovers.id,
      status: saleHandovers.status,
    })
    .from(saleHandovers)
    .where(
      and(
        inArray(saleHandovers.editionId, ids),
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
export async function dashboardSales(editionId: string) {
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
