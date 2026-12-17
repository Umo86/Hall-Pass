import { and, eq } from "drizzle-orm";
import { db, type Tx } from "@/lib/db/client";
import {
  eventStaffing as f,
  memberships as m,
  users as u,
  departments as d,
} from "@/lib/db/schema";
import { activeMembership, memberSeesEditionSql } from "@/lib/users/active";
import { safetyEditors } from "./safety";
import { director } from "@/lib/domain/staffing";
import type { StaffActor } from "@/lib/authz";
export async function staffing(event: string, exec: Tx | typeof db = db) {
  const [row] = await exec.select().from(f).where(eq(f.editionId, event));
  return row;
}
export async function candidates(org: string, event: string, exec: Tx | typeof db = db) {
  const people = await exec
    .select({
      id: m.userId,
      name: u.fullName,
      team: d.id,
      role: m.role,
      department: d.name,
      overrides: m.permissionOverrides,
    })
    .from(m)
    .innerJoin(u, eq(m.userId, u.id))
    .leftJoin(d, and(eq(m.departmentId, d.id), eq(d.organisationId, org), eq(d.isArchived, false)))
    .where(and(eq(m.organisationId, org), activeMembership(), memberSeesEditionSql(event)))
    .orderBy(u.fullName);
  const editors = await safetyEditors(org, event, exec);
  const eligible = people.filter((p) => p.role !== "admin");
  const options = eligible.map(({ id, name, team }) => ({ id, name, team }));
  const reviewers = options.filter((p) => editors.includes(p.id));
  const directors = eligible.filter(
    (p) =>
      p.role === "event_director" &&
      (!p.department || p.department.trim().toLowerCase() === "senior management") &&
      director(
        {
          kind: "staff",
          role: p.role,
          userId: p.id,
          organisationId: org,
          overrides: p.overrides as StaffActor["overrides"],
        },
        event,
      ),
  );
  return { options, reviewers, directors };
}
export async function staffingPanel(actor: StaffActor, event: string) {
  if (actor.role !== "admin" && !director(actor, event)) return null;
  const row = await staffing(event);
  const { options, reviewers, directors } = await candidates(actor.organisationId, event);
  const owner = directors.find((p) => p.id === row?.directorId);
  const edit = director(actor, event) && (!owner || owner.id === actor.userId);
  const reviewer = reviewers.find((p) => p.id === row?.reviewerId);
  const leads = Object.fromEntries(
    Object.entries(row?.leads ?? {}).filter(([team, id]) =>
      options.some((p) => p.id === id && p.team === team),
    ),
  );
  return {
    edit,
    owner: owner?.name ?? null,
    reviewer: reviewer?.name ?? null,
    version: row?.version ?? 0,
    options: edit ? options : [],
    reviewers: edit ? reviewers : [],
    leads: edit ? leads : {},
    reviewerId: edit ? (reviewer?.id ?? "") : "",
  };
}
export type Panel = NonNullable<Awaited<ReturnType<typeof staffingPanel>>>;
