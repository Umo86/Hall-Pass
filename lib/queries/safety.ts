import "server-only";
import { and, desc, eq, gt, isNull, isNotNull, or, inArray } from "drizzle-orm";
import { db, type Tx } from "@/lib/db/client";
import { externalGrants as g, safetyRecords as r, saleHandovers as jobs } from "@/lib/db/schema";
import { todayInLondon } from "@/lib/today";
import { activeMembership, memberSeesEditionSql } from "@/lib/users/active";
import { parseFeatures, type PermissionOverrides } from "@/lib/authz";
import { departmentScope } from "@/lib/domain/department-scope";
import { memberships as m, departments as d } from "@/lib/db/schema";
import { safetyAccess, holdReason } from "@/lib/domain/safety";
export async function safetyEditors(org: string, editionId: string, tx: Tx | typeof db = db) {
  const staff = await tx
    .select({
      userId: m.userId,
      role: m.role,
      department: d.name,
      features: m.features,
      overrides: m.permissionOverrides,
      editionIds: m.editionIds,
    })
    .from(m)
    .leftJoin(d, eq(d.id, m.departmentId))
    .where(
      and(
        eq(m.organisationId, org),
        activeMembership(),
        memberSeesEditionSql(editionId),
        inArray(m.role, ["admin", "ops"]),
      ),
    );
  return staff
    .filter(
      (person) =>
        safetyAccess(
          {
            ...person,
            kind: "staff",
            organisationId: org,
            ...departmentScope(
              person.department ?? undefined,
              person.role,
              parseFeatures(person.features),
            ),
            overrides: person.overrides as PermissionOverrides,
          },
          editionId,
        ).edit,
    )
    .map((person) => person.userId);
}

export function activeContractors(org: string) {
  return and(
    eq(g.organisationId, org),
    inArray(g.role, ["contractor", "supplier"]),
    isNotNull(g.userId),
    isNotNull(g.acceptedAt),
    isNull(g.revokedAt),
    or(isNull(g.expiresAt), gt(g.expiresAt, new Date())),
  );
}
export async function safetyJobs(id: string, tx: Tx | typeof db = db, jobId?: string) {
  return tx
    .select({ id: jobs.id, name: jobs.benefit, due: jobs.due, supplier: jobs.supplierId })
    .from(jobs)
    .where(
      and(
        eq(jobs.editionId, id),
        eq(jobs.team, "ops"),
        inArray(jobs.status, ["pending", "accepted", "returned"]),
        jobId ? eq(jobs.id, jobId) : undefined,
      ),
    )
    .orderBy(jobs.due);
}
export async function safetyHolds(id: string, tx: Tx | typeof db = db, jobId?: string) {
  const work = await safetyJobs(id, tx, jobId);
  if (!work.length) return [];
  const latest = await tx
    .selectDistinctOn([r.recordId], { contents: r.contents, status: r.status })
    .from(r)
    .where(eq(r.editionId, id))
    .orderBy(r.recordId, desc(r.sequence));
  const today = todayInLondon();
  return work.flatMap((job) => {
    const reasons = latest
      .filter((row) => row.contents.jobId === job.id)
      .map((row) => holdReason(row, job.due > today ? job.due : today, job.supplier))
      .filter(Boolean);
    return reasons.length
      ? [{ id: job.id, name: job.name, reason: Array.from(new Set(reasons)).join(" · ") }]
      : [];
  });
}
