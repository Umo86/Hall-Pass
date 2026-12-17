import { receivesTeamWork } from "@/lib/domain/department-scope";
import { departments } from "@/lib/db/schema";
import { and, asc, eq, inArray, ne, or, sql } from "drizzle-orm";
import type { Db, Tx } from "@/lib/db/client";
import { salesSettings, saleHandovers, memberships, users, sponsors } from "@/lib/db/schema";
import { activeMembership, memberSeesEditionSql } from "@/lib/users/active";
import type { Session } from "@/lib/auth/actor";
import { writeAudit } from "@/lib/audit";
import { notify } from "@/lib/notify";
import { standardWork, teamNames, type WorkLine, type DeliveryTeam } from "@/lib/domain/handovers";
import { teamPath } from "@/lib/domain/delivery";
import { todayInLondon } from "@/lib/today";

export class SalesError extends Error {}
export type EventInfo = { id: string; code: string; openStart: string };
type Source = Exclude<(typeof saleHandovers.$inferSelect)["source"], "team">;
export type Recipient = { id: string; name: string; team: DeliveryTeam };
export const queueUrl = (code: string) => `/${code}/sponsorship?tab=handovers`;

export async function deliveryPeople(
  exec: Tx | Db,
  orgId: string,
  editionId: string,
): Promise<Recipient[]> {
  const rows = await exec
    .select({
      id: users.id,
      name: users.fullName,
      email: users.email,
      role: memberships.role,
      department: departments.name,
    })
    .from(memberships)
    .leftJoin(departments, eq(departments.id, memberships.departmentId))
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(
      and(
        eq(memberships.organisationId, orgId),
        activeMembership(),
        memberSeesEditionSql(editionId),
        inArray(memberships.role, ["marketing", "ops"]),
        or(sql`${memberships.features} is null`, sql`'sponsorship' = ANY(${memberships.features})`),
      ),
    )
    .orderBy(asc(users.fullName), asc(users.id));
  return rows
    .filter((p) => receivesTeamWork(p.department ?? undefined, p.role))
    .flatMap((p) =>
      p.role === "marketing" || p.role === "ops"
        ? [{ id: p.id, name: p.name || p.email, team: p.role }]
        : [],
    );
}
export async function saleDefaults(exec: Tx | Db, editionId: string) {
  const [settings] = await exec
    .select()
    .from(salesSettings)
    .where(eq(salesSettings.editionId, editionId));
  return settings ?? { standSales: false, marketingLead: null, opsLead: null };
}

export async function tell(
  tx: Tx,
  session: Session,
  event: EventInfo,
  userIds: string[],
  title: string,
  body: string,
  link = queueUrl(event.code),
) {
  if (!userIds.length) return;
  await notify(tx, {
    userIds,
    kind: "sale_handover",
    title,
    body,
    link,
    editionId: event.id,
    scope: { organisationId: session.organisation.id, editionId: event.id },
  });
}

export async function cancelWork(
  tx: Tx,
  session: Session,
  event: EventInfo,
  source: Source,
  sourceId: string,
  reason: string,
) {
  const changed = await tx
    .update(saleHandovers)
    .set({ status: "cancelled", reason })
    .where(
      and(
        eq(saleHandovers.editionId, event.id),
        eq(saleHandovers.source, source),
        eq(saleHandovers.sourceId, sourceId),
        ne(saleHandovers.status, "cancelled"),
      ),
    )
    .returning();
  if (!changed.length) return;
  await writeAudit(tx, {
    organisationId: session.organisation.id,
    editionId: event.id,
    actorUserId: session.user.id,
    entityType: "sale_handover",
    entityId: sourceId,
    action: "update",
    before: changed.map((row) => row.id),
    after: { reason },
    summary: `${reason} · ${changed.length} assignments withdrawn`,
  });
  await tell(
    tx,
    session,
    event,
    changed.flatMap((row) => (row.ownerId ? [row.ownerId] : [])),
    reason,
    `${changed[0].company} · ${changed[0].product}. Stop work on the previous booking.`,
  );
}

// The caller has the sale row locked. Price-only changes never call this function.
export async function handOver(
  tx: Tx,
  session: Session,
  event: EventInfo,
  input: {
    source: Source;
    sourceId: string;
    product: string;
    company: string;
    work: WorkLine[];
  },
) {
  const [people, defaults] = await Promise.all([
    deliveryPeople(tx, session.organisation.id, event.id),
    saleDefaults(tx, event.id),
  ]);
  const today = todayInLondon();
  const rows = input.work.map((line) => {
    const team = people.filter((person) => person.team === line.team);
    const lead = line.team === "ops" ? defaults.opsLead : defaults.marketingLead;
    const ownerId = team.find((p) => p.id === lead)?.id ?? (team.length === 1 ? team[0].id : null);
    return {
      editionId: event.id,
      source: input.source,
      sourceId: input.sourceId,
      product: input.product,
      company: input.company,
      sellerId: session.user.id,
      ...line,
      ownerId,
    };
  });
  if (!rows.length) throw new SalesError("Add at least one delivery assignment");
  const inserted = await tx.insert(saleHandovers).values(rows).returning({ id: saleHandovers.id });
  await writeAudit(tx, {
    organisationId: session.organisation.id,
    editionId: event.id,
    actorUserId: session.user.id,
    entityType: "sale_handover",
    entityId: input.sourceId,
    action: "create",
    after: inserted,
    summary: `Sent ${rows.length} assignments for ${input.company} · ${input.product}`,
  });
  for (const team of ["ops", "marketing"] as const) {
    const assigned = rows.filter((r) => r.team === team);
    if (!assigned.length) continue;

    const recipients = [...new Set(people.filter((p) => p.team === team).map((p) => p.id))];
    const title = recipients.length
      ? `${teamNames[team]} handover · ${input.company}`
      : `No ${teamNames[team]} recipient · ${input.company}`;
    const due = assigned.map((r) => r.due).sort()[0];
    await tell(
      tx,
      session,
      event,
      recipients.length ? recipients : [session.user.id],
      title,
      `${input.product} · ${assigned.length} to review. ${due < today ? "Overdue since" : "First due"} ${due}.${recipients.length ? "" : " Add an eligible colleague or ask an administrator to take ownership."}`,
      recipients.length ? teamPath(event.code, team) : queueUrl(event.code),
    );
  }
  return rows.length;
}

export async function itemHandover(
  tx: Tx,
  session: Session,
  event: EventInfo,
  item: {
    id: string;
    name: string;
    ref: string;
    orderByDate: string | null;
    kind: string;
    sponsorId: string | null;
  },
) {
  if (!item.sponsorId || item.kind !== "sponsorship_item") return;
  const [buyer] = await tx
    .select({ name: sponsors.companyName })
    .from(sponsors)
    .where(and(eq(sponsors.editionId, event.id), eq(sponsors.id, item.sponsorId)));
  if (!buyer) throw new SalesError("Choose a sponsor from this event");
  return handOver(tx, session, event, {
    source: "item",
    sourceId: item.id,
    company: buyer.name,
    product: `${item.ref} · ${item.name}`,
    work: standardWork("item", event.openStart, item.orderByDate),
  });
}
