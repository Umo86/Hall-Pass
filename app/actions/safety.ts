"use server";
import { createHash } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db/client";
import { editions, safetyRecords } from "@/lib/db/schema";
import { requireStaffSession } from "@/lib/auth/actor";
import { writeAudit } from "@/lib/audit";
import { ownEdition } from "@/lib/domain/signage";
import { safetyAccess, safetyForm } from "@/lib/domain/safety";
import { editionIsReadOnly } from "@/lib/edition-lock";
import { todayInLondon } from "@/lib/today";
import { fail, success, type ActionResult } from "@/lib/actions/result";

const ids = {
  editionId: z.string().uuid(),
  recordId: z.string().uuid(),
  sequence: z.number().int().min(0),
};
const request = z.discriminatedUnion("action", [
  z.object({ ...ids, action: z.literal("submit"), contents: safetyForm }),
  z.object({
    ...ids,
    action: z.enum(["approved", "returned"]),
    comment: z.string().trim().min(1).max(1500),
    competent: z.literal(true),
  }),
]);

export async function saveSafety(input: unknown): Promise<ActionResult> {
  const session = await requireStaffSession();
  const parsed = request.safeParse(input);
  if (!parsed.success) return fail("Check all fields and the review details.");
  const data = parsed.data;
  const { editionId, recordId, sequence } = data;
  const user = session.user.id,
    org = session.organisation.id;
  if (!safetyAccess(session.actor, editionId).edit) return fail("No access to edit this register");
  const result = await db.transaction(async (tx) => {
    const event = await ownEdition(tx, org, editionId, session.actor);
    if (!event) return null;
    const [locked] = await tx
      .select({ status: editions.status })
      .from(editions)
      .where(eq(editions.id, editionId))
      .for("share");
    if (!locked || editionIsReadOnly(locked.status)) return null;
    const [previous] = await tx
      .select()
      .from(safetyRecords)
      .where(and(eq(safetyRecords.editionId, editionId), eq(safetyRecords.recordId, recordId)))
      .orderBy(desc(safetyRecords.sequence))
      .limit(1);
    if ((previous?.sequence ?? 0) !== sequence) return null;
    const submit = data.action === "submit";
    if (!submit && (!previous || previous.status !== "pending" || previous.authorId === user))
      return null;
    const contents = submit ? data.contents : previous.contents;
    if (submit && previous && previous.contents.kind !== contents.kind) return null;
    if (data.action !== "returned" && contents.reviewDate <= todayInLondon()) return null;
    const version = (previous?.version ?? 0) + (submit ? 1 : 0);
    const digest = submit
      ? createHash("sha256")
          .update(JSON.stringify({ editionId, recordId, version, contents }))
          .digest("hex")
      : previous.digest;
    const status = submit ? "pending" : data.action;
    const [entry] = await tx
      .insert(safetyRecords)
      .values({
        editionId,
        recordId,
        sequence: sequence + 1,
        version,
        contents,
        digest,
        actorId: user,
        authorId: submit ? user : previous.authorId,
        status,
        comment: submit ? null : data.comment,
      })
      .onConflictDoNothing()
      .returning();
    if (!entry) return null;
    await writeAudit(tx, {
      organisationId: org,
      editionId,
      entityType: "safety_record",
      entityId: recordId,
      actorUserId: user,
      action: submit ? "submit" : "decide",
      after: { entryId: entry.id, digest, version, status },
      summary: `${contents.kind} · v${version} · ${status}`,
    });
    return event.code;
  });
  if (!result)
    return fail(
      "Check the review date and permissions, then refresh. Only a different reviewer can decide the current submission.",
    );
  revalidatePath(`/${result}/safety`);
  return success(undefined, "Safety register updated");
}
