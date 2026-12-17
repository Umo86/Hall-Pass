"use server";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { requireStaffSession } from "@/lib/auth/actor";
import { demoOrg } from "@/lib/auth/department-demo";
import { db } from "@/lib/db/client";
import { editions, eventStaffing as f } from "@/lib/db/schema";
import { ownEdition } from "@/lib/domain/signage";
import { editionIsReadOnly } from "@/lib/edition-lock";
import { director, validStaffing } from "@/lib/domain/staffing";
import { staffing, candidates } from "@/lib/queries/staffing";
import { writeAudit } from "@/lib/audit";
import { notify } from "@/lib/notify";
import { fail, success } from "@/lib/actions/result";
const id = z.string().uuid();
const schema = z.object({
  event: id,
  version: z.number().int().nonnegative(),
  leads: z.record(id, id),
  reviewer: id.nullable(),
});
export async function saveStaffing(input: unknown) {
  const s = await requireStaffSession(),
    org = s.organisation.id;
  const parsed = schema.safeParse(input);
  if (!parsed.success || !director(s.actor, parsed.data.event) || (s.actor.demo && org !== demoOrg))
    return fail("Only the event director can assign this team.");
  const { event, version, leads, reviewer } = parsed.data;
  const code = await db.transaction(async (tx) => {
    const ed = await ownEdition(tx, org, event, s.actor);
    if (!ed) return;
    const [lock] = await tx
      .select({ status: editions.status })
      .from(editions)
      .where(eq(editions.id, event))
      .for("update");
    if (!lock || editionIsReadOnly(lock.status)) return;
    const prev = await staffing(event, tx);
    if ((prev?.version ?? 0) !== version) return;
    const { options, reviewers, directors } = await candidates(org, event, tx);
    if (
      !directors.some((p) => p.id === s.user.id) ||
      directors.some((p) => p.id === prev?.directorId && p.id !== s.user.id) ||
      !validStaffing(
        leads,
        reviewer,
        options,
        reviewers.map((p) => p.id),
      )
    )
      return;
    const values = {
      editionId: event,
      leads,
      reviewerId: reviewer,
      directorId: s.user.id,
      version: version + 1,
      updatedAt: new Date(),
    };
    await tx.insert(f).values(values).onConflictDoUpdate({ target: f.editionId, set: values });
    await writeAudit(tx, {
      organisationId: org,
      editionId: event,
      actorUserId: s.user.id,
      entityType: "edition",
      entityId: event,
      action: "update",
      before: prev ?? null,
      after: values,
      summary: "Assigned event team for " + ed.code,
    });
    const scope = { organisationId: org, editionId: event };
    for (const [team, user] of Object.entries(leads))
      if (prev?.leads[team] !== user && user !== s.user.id)
        await notify(tx, {
          userIds: [user],
          kind: "department_setup",
          title: ed.code + " · You lead department setup",
          body: "Review your checklist and agree deadlines with the event director.",
          link: "/" + ed.code + "/dashboard#team-" + team,
          scope,
        });
    if (reviewer && prev?.reviewerId !== reviewer)
      await notify(tx, {
        userIds: [reviewer],
        kind: "safety_review",
        title: ed.code + " · Safety reviewer assigned",
        body: "Check pending submissions. You cannot review your own work.",
        link: "/" + ed.code + "/safety",
        scope,
      });
    return ed.code;
  });
  if (!code) return fail("The team or event changed. Refresh and check each assignment.");
  revalidatePath("/" + code + "/dashboard");
  revalidatePath("/" + code + "/safety");
  return success();
}
