"use server";
import { staffing } from "@/lib/queries/staffing";
import { canDecide } from "@/lib/domain/staffing";
import { demoOrg } from "@/lib/auth/department-demo";
import { createHash } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db/client";
import { activeContractors, safetyEditors } from "@/lib/queries/safety";
import { teamAccess, proofType, proofLimit } from "@/lib/domain/delivery";
import { proofAvailable } from "@/lib/sponsorship/delivery";
import { buildStoragePath, putObject, sanitiseFilename } from "@/lib/storage";
import { contractorKinds, type SafetyForm } from "@/lib/domain/safety";
import {
  editions,
  safetyRecords,
  externalGrants as grants,
  saleHandovers as jobs,
} from "@/lib/db/schema";
import { requireSession } from "@/lib/auth/actor";
import { notify } from "@/lib/notify";
import { hasFeature } from "@/lib/authz";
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
  z.object({
    ...ids,
    action: z.literal("submit"),
    contents: safetyForm,
    grantId: z.string().uuid().optional(),
  }),
  z.object({
    ...ids,
    action: z.literal("upload"),
    reviewDate: z.string().date(),
    notes: z.string().trim().min(1).max(1500),
  }),
  z.object({
    ...ids,
    action: z.enum(["approved", "returned"]),
    comment: z.string().trim().min(1).max(1500),
    competent: z.union([z.literal(true), z.literal("simulation")]),
  }),
]);

export async function saveSafety(input: unknown, file?: File): Promise<ActionResult> {
  const session = await requireSession();
  const parsed = request.safeParse(input);
  if (!parsed.success) return fail("Check all fields and the review details.");
  const data = parsed.data;
  const { editionId, recordId, sequence } = data;
  const user = session.user.id,
    org = session.organisation.id;
  if ("competent" in data && (data.competent === "simulation") !== (org === demoOrg))
    return fail("Invalid review type.");
  const external = data.action === "upload";
  if (external ? session.actor.kind !== "external" : !safetyAccess(session.actor, editionId).edit)
    return fail("No access to edit this register");
  try {
    const result = await db.transaction(async (tx) => {
      const event = await ownEdition(tx, org, editionId, external ? undefined : session.actor);
      if (!event) return null;
      const [locked] = await tx
        .select({ status: editions.status })
        .from(editions)
        .where(eq(editions.id, editionId))
        .for("share");
      if (!locked || editionIsReadOnly(locked.status)) return null;
      const roster = await staffing(editionId, tx);
      const [previous] = await tx
        .select()
        .from(safetyRecords)
        .where(and(eq(safetyRecords.editionId, editionId), eq(safetyRecords.recordId, recordId)))
        .orderBy(desc(safetyRecords.sequence))
        .limit(1);
      if ((previous?.sequence ?? 0) !== sequence) return null;
      const submit = data.action === "submit" || data.action === "upload";
      if (
        !submit &&
        (!previous ||
          previous.status !== "pending" ||
          !canDecide(user, previous.authorId, roster?.reviewerId) ||
          previous.contents.requested)
      )
        return null;
      if (external && !previous) return null;
      const contents: SafetyForm =
        data.action === "submit" ? data.contents : { ...previous.contents };
      if (data.action === "submit" && previous?.contents.grantId && !data.grantId) return null;
      if (submit && previous && previous.contents.kind !== contents.kind) return null;
      if (contents.jobId) {
        if (data.action === "submit" && !teamAccess(session.actor, editionId, "ops").view)
          return null;
        const [job] = await tx
          .select()
          .from(jobs)
          .where(
            and(eq(jobs.id, contents.jobId), eq(jobs.editionId, editionId), eq(jobs.team, "ops")),
          )
          .for("update");
        if (!job || (data.action === "submit" && ["cancelled", "delivered"].includes(job.status)))
          return null;
        if (data.action === "submit") {
          contents.supplier = job.supplierId;
          contents.jobName = job.benefit;
        } else if (data.action === "approved" && contents.supplier !== job.supplierId) return null;
      }
      if (previous && (previous.contents.jobId || "") !== (contents.jobId || "")) return null;
      const grantId = data.action === "submit" ? data.grantId : contents.grantId;
      if (external && !grantId) return null;
      if (grantId && submit) {
        const [g] = await tx
          .select()
          .from(grants)
          .where(
            and(
              activeContractors(org),
              eq(grants.id, grantId),
              eq(grants.editionId, editionId),
              external ? eq(grants.userId, user) : undefined,
            ),
          )
          .for("share");
        if (!g || !contractorKinds.some((k) => k === contents.kind)) return null;
        if (data.action === "submit") {
          if (
            (previous && !previous.contents.grantId) ||
            file ||
            !hasFeature(session.actor, "suppliers") ||
            !teamAccess(session.actor, editionId, "ops").view
          )
            return null;
          contents.grantId = g.id;
          contents.contractor = g.invitedEmail;
          contents.requested = true;
        } else if (data.action === "upload") {
          if (
            !previous ||
            (!contents.requested &&
              previous.status !== "returned" &&
              previous.status !== "approved") ||
            !file?.size
          )
            return null;
          contents.requested = false;
          contents.reviewDate = data.reviewDate;
          contents.actions = data.notes;
        }
      }
      if (data.action === "submit" && !data.grantId && previous?.contents.attachment && !file?.size)
        return null;
      if (data.action !== "returned" && contents.reviewDate <= todayInLondon()) return null;
      if (submit && file?.size) {
        if (!proofAvailable() || file.size > proofLimit) return null;
        const bytes = Buffer.from(await file.arrayBuffer());
        const type = proofType(bytes);
        if (!type || type !== file.type) return null;
        const name =
          (sanitiseFilename(file.name.replace(/\.[^.]+$/, "")) || "evidence") +
          (type === "application/pdf" ? ".pdf" : type === "image/jpeg" ? ".jpg" : ".png");
        const path = buildStoragePath({
          organisationId: org,
          editionId,
          entityType: "safety",
          entityId: recordId,
          fileName: name,
        });
        contents.attachment = {
          name,
          path,
          sha256: createHash("sha256").update(bytes).digest("hex"),
        };
        await putObject("documents", path, bytes);
      }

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
          comment: submit ? null : (org === demoOrg ? "[Simulation] " : "") + data.comment,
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
        summary:
          (org === demoOrg ? "[Simulation] " : "") + `${contents.kind} · v${version} · ${status}`,
      });
      if (!grantId || external) {
        const editors = await safetyEditors(org, editionId, tx);
        const recipients = editors.filter(
          (id) =>
            id !== user &&
            (submit ? !roster || id === roster.reviewerId : id === previous?.authorId),
        );
        if (recipients.length)
          await notify(tx, {
            userIds: recipients,
            kind: "safety_review",
            title:
              event.code +
              " · " +
              (submit
                ? "Safety review requested"
                : status === "approved"
                  ? "Safety record approved"
                  : "Safety changes requested"),
            body: "Open the safety register for details.",
            link: "/" + event.code + "/safety",
            scope: { organisationId: org, editionId },
          });
      }
      if (grantId && !external) {
        const [partner] = await tx
          .select({ user: grants.userId })
          .from(grants)
          .where(
            and(eq(grants.id, grantId), eq(grants.editionId, editionId), activeContractors(org)),
          );
        const recipient = partner?.user;
        if (recipient && recipient !== user)
          await notify(tx, {
            userIds: [recipient],
            kind: "safety_review",
            title:
              event.code + " · " + (submit ? "Safety document requested" : "Document " + status),
            body: "Open the safety record for details.",
            link: "/portal/safety",
            scope: { organisationId: org, editionId },
          });
      }
      return event.code;
    });
    if (!result)
      return fail(
        "Check the review date and permissions, then refresh. Only a different reviewer can decide the current submission.",
      );
    revalidatePath(`/${result}/safety`);
    revalidatePath("/portal/safety");
    revalidatePath("/" + result + "/operations");
    revalidatePath("/" + result + "/dashboard");
    return success(undefined, "Safety register updated");
  } catch {
    return fail("Could not save this version. Check the file and try again.");
  }
}
