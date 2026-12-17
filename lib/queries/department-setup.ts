import { staffing, candidates } from "./staffing";
import { and, eq, isNotNull, asc } from "drizzle-orm";
import { db, type Tx } from "@/lib/db/client";
import {
  departments as d,
  memberships as m,
  users as u,
  departmentPlans as plans,
} from "@/lib/db/schema";
import { activeMembership, memberSeesEditionSql } from "@/lib/users/active";
import { notify } from "@/lib/notify";
import { briefFor } from "@/lib/domain/department-setup";
import { opensEdition, type StaffActor } from "@/lib/authz";

export async function departmentAdmins(exec: Tx | typeof db, org: string, event: string) {
  const roster = await staffing(event, exec);
  if (roster) {
    const { options } = await candidates(org, event, exec);
    return options.filter((o) => o.team && roster.leads[o.team] === o.id);
  }
  return exec
    .select({ id: u.id, name: u.fullName, team: d.id })
    .from(m)
    .innerJoin(d, eq(d.id, m.departmentId))
    .innerJoin(u, eq(m.userId, u.id))
    .where(
      and(
        eq(m.organisationId, org),
        eq(d.organisationId, org),
        eq(d.isArchived, false),
        isNotNull(m.managerScope),
        activeMembership(),
        memberSeesEditionSql(event),
      ),
    );
}
export async function requestSetup(tx: Tx, org: string, event: string, code: string) {
  const leads = await departmentAdmins(tx, org, event);
  if (leads.length)
    await notify(tx, {
      userIds: leads.map((l) => l.id),
      kind: "department_setup",
      title: code + " · Department setup required",
      body: "Review your checklist, confirm due dates and flag dependencies.",
      link: "/" + code + "/dashboard#departments",
      scope: { organisationId: org, editionId: event },
    });
}
export async function departmentBoard(actor: StaffActor, event: string) {
  if (!opensEdition(actor, event)) return [];
  const org = actor.organisationId;
  const [rows, leads] = await Promise.all([
    db
      .select({ id: d.id, name: d.name, plan: plans })
      .from(d)
      .leftJoin(plans, and(eq(plans.departmentId, d.id), eq(plans.editionId, event)))
      .where(and(eq(d.organisationId, org), eq(d.isArchived, false)))
      .orderBy(asc(d.sortOrder), asc(d.name)),
    departmentAdmins(db, org, event),
  ]);
  return rows.map(({ id, name, plan }) => {
    const editable =
      actor.role === "admin" || leads.some((l) => l.team === id && l.id === actor.userId);
    const visible =
      actor.role === "admin" ||
      (actor.role === "event_director" && (!actor.area || actor.area === "senior management")) ||
      actor.departmentId === id;
    if (!visible) {
      const incoming = !!actor.departmentId && plan?.waitingFor === actor.departmentId;
      return {
        visible,
        id,
        name,
        owners: [] as string[],
        brief: { checks: [] as string[], path: "dashboard", link: "" },
        done: [] as string[],
        editable: false,
        version: 0,
        due: incoming ? (plan?.due ?? "") : "",
        waiting: incoming ? (actor.departmentId ?? "") : "",
        note: incoming ? (plan?.note ?? "") : "",
        ready: false,
      };
    }
    const owners = leads.filter((l) => l.team === id).map((l) => l.name || "Department admin");
    const brief = briefFor(name),
      done = brief.checks.filter((c) => plan?.checks.includes(c));
    return {
      visible,
      id,
      name,
      owners,
      brief,
      done,
      editable,
      version: plan?.version ?? 0,
      due: plan?.due ?? "",
      waiting: plan?.waitingFor ?? "",
      note:
        editable ||
        actor.role === "event_director" ||
        actor.departmentId === id ||
        (!!actor.departmentId && actor.departmentId === plan?.waitingFor)
          ? (plan?.note ?? "")
          : "",
      ready: owners.length > 0 && !plan?.waitingFor && done.length === brief.checks.length,
    };
  });
}
export type BoardRow = Awaited<ReturnType<typeof departmentBoard>>[number];
