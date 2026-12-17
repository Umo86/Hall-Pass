import "server-only";
import { and, eq, inArray, isNull, isNotNull, ne, or, desc } from "drizzle-orm";
import { notFound } from "next/navigation";
import { requireStaffSession } from "@/lib/auth/actor";
import { can, editionScope } from "@/lib/authz";
import { listEditions } from "./editions";
import { db } from "@/lib/db/client";
import {
  saleHandovers as j,
  standSpaces as b,
  sponsors as s,
  signageItems as i,
  users as u,
  safetyRecords as r,
  approvalInstances as a,
  standSubmissions as sub,
  departments as d,
  departmentPlans as p,
  eventStaffing as f,
  memberships as m,
  tasks as t,
} from "@/lib/db/schema";
import { todayInLondon } from "@/lib/today";
import { organisationCurrency } from "@/lib/format";
import { portfolioAccess, deliveryProgress, pennies, costs } from "@/lib/domain/portfolio";
import { safetyState, holdReason } from "@/lib/domain/safety";
import { briefFor } from "@/lib/domain/department-setup";
import { activeMembership } from "@/lib/users/active";
import { standsEnabled } from "@/lib/config";
export async function portfolio(filter?: string, download = false) {
  const session = await requireStaffSession(),
    actor = session.actor,
    org = actor.organisationId;
  if (!portfolioAccess(actor)) notFound();
  const exportable = can(actor, { type: "export.run", kind: "sponsor_report" });
  if (download && !exportable) notFound();
  const all = await listEditions(org, editionScope(actor));
  const selected = all.filter(({ edition: e }) =>
    filter ? e.code === filter : e.status !== "archived",
  );
  if (filter && !selected.length) notFound();
  const ids = selected.map((v) => v.edition.id),
    today = todayInLondon();
  const [packages, stands, items, jobs, safety, approvals, teams, plans, staff, people, actions] =
    await Promise.all([
      db
        .select({ event: s.editionId, price: s.packagePrice })
        .from(s)
        .where(and(inArray(s.editionId, ids), isNotNull(s.packageId))),
      db
        .select({
          event: b.editionId,
          price: b.agreed,
          sold: b.soldAt,
          hold: b.holdUntil,
          list: b.listPrice,
        })
        .from(b)
        .where(inArray(b.editionId, ids)),
      db
        .select({
          event: i.editionId,
          kind: i.kind,
          sponsor: i.sponsorId,
          sale: i.salePrice,
          costActual: i.costActual,
          costEstimate: i.costEstimate,
          poNumber: i.poNumber,
        })
        .from(i)
        .where(
          and(
            inArray(i.editionId, ids),
            isNull(i.deletedAt),
            inArray(i.kind, ["signage", "sponsorship_item"]),
          ),
        ),
      db
        .select({
          event: j.editionId,
          id: j.id,
          source: j.source,
          team: j.team,
          status: j.status,
          due: j.due,
          blocker: j.blocker,
          owner: j.ownerId,
          name: j.benefit,
          supplier: j.supplierId,
        })
        .from(j)
        .where(and(inArray(j.editionId, ids), ne(j.status, "cancelled")))
        .orderBy(j.due),
      db
        .selectDistinctOn([r.editionId, r.recordId], {
          event: r.editionId,
          contents: r.contents,
          status: r.status,
        })
        .from(r)
        .where(inArray(r.editionId, ids))
        .orderBy(r.editionId, r.recordId, desc(r.sequence)),
      db
        .select({
          item: i.editionId,
          stand: sub.editionId,
          due: a.dueAt,
          owner: a.assignedUserId,
          dept: a.assignedDepartmentId,
        })
        .from(a)
        .leftJoin(i, and(eq(a.entityType, "signage_item"), eq(i.id, a.entityId)))
        .leftJoin(sub, and(eq(a.entityType, "stand_submission"), eq(sub.id, a.entityId)))
        .where(
          and(
            eq(a.status, "pending"),
            or(
              and(inArray(i.editionId, ids), isNull(i.deletedAt), ne(i.status, "on_hold")),
              standsEnabled ? inArray(sub.editionId, ids) : undefined,
            ),
          ),
        ),
      db
        .select({ id: d.id, name: d.name })
        .from(d)
        .where(and(eq(d.organisationId, org), eq(d.isArchived, false)))
        .orderBy(d.sortOrder),
      db
        .select({
          event: p.editionId,
          team: p.departmentId,
          checks: p.checks,
          due: p.due,
          waiting: p.waitingFor,
        })
        .from(p)
        .where(inArray(p.editionId, ids)),
      db
        .select({ event: f.editionId, leads: f.leads, reviewer: f.reviewerId })
        .from(f)
        .where(inArray(f.editionId, ids)),
      db
        .select({
          id: m.userId,
          team: m.departmentId,
          name: u.fullName,
          events: m.editionIds,
          role: m.role,
        })
        .from(m)
        .innerJoin(u, eq(u.id, m.userId))
        .where(and(eq(m.organisationId, org), activeMembership())),
      db
        .select({ event: t.editionId, owner: t.assignedToUserId, due: t.dueDate })
        .from(t)
        .where(
          and(
            eq(t.organisationId, org),
            inArray(t.editionId, ids),
            ne(t.status, "done"),
            isNull(t.parentTaskId),
          ),
        ),
    ]);
  const rows = selected.map(({ edition: e, venue }) => {
    const id = e.id,
      roster = staff.find((x) => x.event === id);
    const members = new Map(
      people
        .filter((x) => !x.events || x.events.includes(id) || x.role === "admin")
        .map((x) => [x.id, x]),
    );
    const work = jobs.filter((x) => x.event === id),
      records = safety.filter((x) => x.event === id);
    const money = items.filter((x) => x.event === id),
      deals = packages.filter((x) => x.event === id),
      spaces = stands.filter((x) => x.event === id);
    const sponsorship =
      money.filter((x) => x.sponsor).reduce((n, x) => n + pennies(x.sale), 0) +
      deals.reduce((n, x) => n + pennies(x.price), 0);
    const stand = spaces.filter((x) => x.sold).reduce((n, x) => n + pennies(x.price), 0);
    const held = spaces
      .filter((x) => !x.sold && x.hold && x.hold >= today)
      .reduce((n, x) => n + pennies(x.list), 0);
    const unpriced =
      deals.filter((x) => x.price === null).length +
      spaces.filter((x) => x.sold && x.price === null).length +
      money.filter((x) => x.kind === "sponsorship_item" && x.sponsor && x.sale === null).length;
    const pending = approvals.filter((x) => (x.item ?? x.stand) === id);
    const tasks = actions.filter((x) => x.event === id);
    const teamsHere = teams.map((team) => {
      const lead = members.get(roster?.leads[team.id] ?? "");
      const owner = lead?.team === team.id ? lead.name : null;
      const plan = plans.find((x) => x.event === id && x.team === team.id);
      const ready =
        !!owner &&
        !!plan &&
        !plan.waiting &&
        briefFor(team.name).checks.every((c) => plan.checks.includes(c));
      const assigned = tasks.filter((x) => members.get(x.owner)?.team === team.id);
      return {
        ...team,
        owner,
        ready,
        due: plan?.due,
        waiting: teams.find((x) => x.id === plan?.waiting)?.name,
        tasks: assigned.length,
        late: assigned.filter((x) => x.due && x.due < today).length,
      };
    });
    const outstanding = work
      .filter((x) => x.status !== "delivered")
      .map((job) => {
        const hold =
          job.team === "ops" &&
          records.some(
            (x) =>
              x.contents.jobId === job.id &&
              holdReason(x, job.due > today ? job.due : today, job.supplier),
          );
        const team = job.team === "ops" ? "Operations" : "Marketing";
        return {
          name: job.name,
          team,
          owner: members.get(job.owner ?? "")?.name || "Unassigned",
          due: job.due,
          late: job.due < today,
          hold,
          reason: hold
            ? "Safety hold"
            : job.status === "returned"
              ? "Returned"
              : job.blocker?.trim()
                ? "Blocked"
                : job.due < today
                  ? "Overdue"
                  : job.status === "pending"
                    ? "Awaiting acceptance"
                    : "In progress",
        };
      });
    const overdueApprovals = pending.filter((x) => x.due && todayInLondon(x.due) < today).length;
    const overdueTasks = tasks.filter((x) => x.due && x.due < today).length;
    const progress = deliveryProgress(work, today);
    const overdueSetup = teamsHere.filter((x) => !x.ready && x.due && x.due < today).length;
    const late = overdueTasks + overdueApprovals + progress.late + overdueSetup;
    const holds = outstanding.filter((x) => x.hold).length;
    const review = records.filter((x) => safetyState(x, today) !== "Approved").length;
    const ready = teamsHere.filter((x) => x.ready).length;
    const reviewer = members.get(roster?.reviewer ?? "")?.name;
    const status =
      holds || progress.blocked || late
        ? "Action needed"
        : !teams.length ||
            ready < teams.length ||
            !records.length ||
            review ||
            !reviewer ||
            pending.length ||
            outstanding.length ||
            tasks.length
          ? "In progress"
          : "Checks complete";
    return {
      code: e.code,
      name: e.name,
      venue: venue.name,
      date: e.openStart,
      status,
      sponsorship,
      stand,
      held,
      unpriced,
      progress,
      late,
      overdueSetup,
      overdueApprovals,
      overdueTasks,
      holds,
      review,
      records: records.length,
      ready,
      teams: teamsHere,
      reviewer,
      outstanding,
      approvals: pending.length,
      tasks: tasks.length,
      budget: e.signageBudget === null ? null : pennies(e.signageBudget),
      ...costs(money.filter((x) => x.kind === "signage")),
    };
  });
  return {
    rows,
    today,
    exportable,
    currency: organisationCurrency(session.organisation.settings),
    choices: all.map(({ edition: e }) => ({ name: e.name, code: e.code })),
  };
}
