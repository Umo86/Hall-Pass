"use server";
import { demoOrg } from "@/lib/auth/department-demo";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db/client";
import { departmentPlans as p, departments as d, editions } from "@/lib/db/schema";
import { requireStaffSession } from "@/lib/auth/actor";
import { ownEdition } from "@/lib/domain/signage";
import { briefFor } from "@/lib/domain/department-setup";
import { departmentAdmins } from "@/lib/queries/department-setup";
import { editionIsReadOnly } from "@/lib/edition-lock";
import { writeAudit } from "@/lib/audit";
import { notify } from "@/lib/notify";
import { fail, success } from "@/lib/actions/result";

const schema = z.object({
  event: z.string().uuid(),
  team: z.string().uuid(),
  version: z.number().int().nonnegative(),
  checks: z.array(z.string().max(160)).max(12),
  due: z.string().date().or(z.literal("")),
  note: z.string().trim().max(600),
  waiting: z.string().uuid().or(z.literal("")),
});
export async function updateDepartment(input: unknown) {
  const s = await requireStaffSession(),
    org = s.organisation.id;
  const parsed = schema.safeParse(input);
  if (!parsed.success) return fail("Check the date and notes.");
  const { event, team, version, checks, due, note, waiting } = parsed.data;
  if (s.actor.demo && org !== demoOrg)
    return fail("Only your department admin or a Super admin can update this checklist.");
  if (waiting && (!note || waiting === team))
    return fail("Choose another team and explain what you need.");
  const result = await db.transaction(async (tx) => {
    const ed = await ownEdition(tx, org, event, s.actor);
    if (!ed) return null;
    const [locked] = await tx
      .select({ status: editions.status })
      .from(editions)
      .where(eq(editions.id, event))
      .for("update");
    if (!locked || editionIsReadOnly(locked.status)) return null;
    const leads = await departmentAdmins(tx, org, event);
    if (s.actor.role !== "admin" && !leads.some((l) => l.id === s.user.id && l.team === team))
      return null;
    const teams = await tx
      .select()
      .from(d)
      .where(and(eq(d.organisationId, org), eq(d.isArchived, false)))
      .for("share");
    const dept = teams.find((t) => t.id === team);
    if (!dept || (waiting && !teams.some((t) => t.id === waiting))) return null;
    const valid = briefFor(dept.name).checks;
    if (checks.some((c) => !valid.includes(c))) return null;
    const [prev] = await tx
      .select()
      .from(p)
      .where(and(eq(p.editionId, event), eq(p.departmentId, team)));
    if ((prev?.version ?? 0) !== version) return null;
    const values = {
      editionId: event,
      departmentId: team,
      due: due || null,
      checks: [...new Set(checks)],
      note,
      waitingFor: waiting || null,
      version: version + 1,
      updatedBy: s.user.id,
      updatedAt: new Date(),
    };
    await tx
      .insert(p)
      .values(values)
      .onConflictDoUpdate({ target: [p.editionId, p.departmentId], set: values });
    await writeAudit(tx, {
      organisationId: org,
      editionId: event,
      actorUserId: s.user.id,
      entityType: "edition",
      entityId: event,
      action: "update",
      before: prev ?? null,
      after: values,
      summary: "Updated " + dept.name + " setup for " + ed.code,
    });

    const requestChanged =
      waiting && (prev?.waitingFor !== waiting || prev.note !== note || prev.due !== values.due);
    const recipients = leads.filter(
      (l) =>
        l.id !== s.user.id &&
        ((requestChanged && l.team === waiting) ||
          (l.team === team && s.actor.role === "admin") ||
          (prev?.waitingFor && prev.waitingFor !== waiting && l.team === prev.waitingFor)),
    );
    for (const l of recipients)
      await notify(tx, {
        userIds: [l.id],
        kind: "department_setup",
        title:
          ed.code +
          " · " +
          dept.name +
          (l.team === waiting
            ? " needs your team"
            : l.team === team
              ? " setup updated"
              : " closed a request"),
        body: "Open the department checklist for details.",
        link: "/" + ed.code + "/dashboard#team-" + l.team,
        scope: { organisationId: org, editionId: event },
      });
    return { code: ed.code, noLead: !!waiting && !leads.some((l) => l.team === waiting) };
  });
  if (!result) return fail("This event or checklist changed. Refresh before saving.");
  revalidatePath("/" + result.code + "/dashboard");
  return success(
    undefined,
    result.noLead ? "Saved. No department lead is available to notify." : "Department setup saved",
  );
}
