"use server";
import { z } from "zod";
import { and, eq, gte, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { db } from "@/lib/db/client";
import { saleHandovers, salesSettings, standSpaces, editions } from "@/lib/db/schema";
import { fail, success, type ActionResult } from "@/lib/actions/result";
import { can, hasFeature } from "@/lib/authz";
import { requireStaffSession } from "@/lib/auth/actor";
import { ownEdition } from "@/lib/domain/signage";
import { writeAudit } from "@/lib/audit";
import { editionIsReadOnly, EDITION_LOCKED_MESSAGE } from "@/lib/edition-lock";
import { deliveryPeople, saleDefaults, SalesError, tell } from "@/lib/sponsorship/handovers";
import { changeSpace, spaceAction } from "@/lib/sponsorship/spaces";
import { todayInLondon } from "@/lib/today";

const id = z.string().uuid();
const settings = z.object({
  action: z.literal("settings"),
  standSales: z.boolean(),
  marketingLead: id.nullable(),
  opsLead: id.nullable(),
});
const review = z.object({
  action: z.enum(["accept", "return", "deliver", "assign"]),
  id,
  version: z.string().datetime(),
  note: z.string().trim().max(1500).optional(),
  ownerId: id.optional(),
  due: z.string().date().optional(),
});

export async function salesAction(editionId: string, raw: unknown): Promise<ActionResult> {
  const session = await requireStaffSession();
  const actor = session.actor;
  if (!id.safeParse(editionId).success || !hasFeature(actor, "sponsorship"))
    return fail("Event not found");
  const parsed = z.union([settings, review, spaceAction]).safeParse(raw);
  if (!parsed.success) return fail("Check the required fields, dates, prices and contact email");
  const data = parsed.data;
  const org = session.organisation.id;
  try {
    const result = await db.transaction(async (tx) => {
      const found = await ownEdition(tx, org, editionId, actor);
      if (!found) throw new SalesError("Event not found");
      const [event] = await tx
        .select()
        .from(editions)
        .where(eq(editions.id, found.id))
        .for("share");
      if (!event || editionIsReadOnly(event.status)) throw new SalesError(EDITION_LOCKED_MESSAGE);
      const manager = can(actor, { type: "events.edit", editionId });
      const audit = {
        organisationId: org,
        editionId,
        actorUserId: session.user.id,
        action: "update" as const,
      };
      if (data.action === "settings") {
        if (!manager) throw new SalesError("Only event managers can change sales settings");
        await tx.insert(salesSettings).values({ editionId }).onConflictDoNothing();
        const [before] = await tx
          .select()
          .from(salesSettings)
          .where(eq(salesSettings.editionId, editionId))
          .for("update");
        const people = await deliveryPeople(tx, org, editionId);
        if (
          (data.marketingLead &&
            !people.some((p) => p.id === data.marketingLead && p.team === "marketing")) ||
          (data.opsLead && !people.some((p) => p.id === data.opsLead && p.team === "ops"))
        )
          throw new SalesError("Choose active team members with access to this event");
        if (!data.standSales && before.standSales) {
          const [held] = await tx
            .select({ id: standSpaces.id })
            .from(standSpaces)
            .where(
              and(
                eq(standSpaces.editionId, editionId),
                isNull(standSpaces.soldAt),
                gte(standSpaces.holdUntil, todayInLondon()),
              ),
            )
            .limit(1);
          if (held)
            throw new SalesError(
              "Release or confirm active stand holds before switching off sales",
            );
        }
        const patch = {
          standSales: data.standSales,
          marketingLead: data.marketingLead,
          opsLead: data.opsLead,
        };
        await tx.update(salesSettings).set(patch).where(eq(salesSettings.editionId, editionId));
        await writeAudit(tx, {
          ...audit,
          entityType: "sales_settings",
          entityId: editionId,
          before,
          after: patch,
          summary: "Updated stand sales and handover owners",
        });
        return { code: event.code, message: "Sales settings saved" };
      }
      if (!("id" in data)) {
        return { code: event.code, message: await changeSpace(tx, session, event, data) };
      }
      const [work] = await tx
        .select()
        .from(saleHandovers)
        .where(and(eq(saleHandovers.id, data.id), eq(saleHandovers.editionId, editionId)))
        .for("update");
      if (
        !work ||
        work.status === "cancelled" ||
        work.status === "delivered" ||
        work.updatedAt.toISOString() !== data.version
      )
        throw new SalesError("This assignment changed. Refresh the handover list.");
      const people = await deliveryPeople(tx, org, editionId);
      const eligible = people.filter((p) => p.team === work.team);
      const canOwn = actor.role === "admin" || eligible.some((p) => p.id === actor.userId);
      const mine = work.ownerId === actor.userId;
      let patch: Partial<typeof saleHandovers.$inferInsert>;
      let recipients: string[] = [];
      let message: string;
      if (data.action === "assign") {
        if (!manager && !can(actor, { type: "sponsorship.sell", editionId }))
          throw new SalesError("Only the sales or event team can reassign this work");
        if (!can(actor, { type: "task.assign", editionId }))
          throw new SalesError("You cannot assign work to colleagues");
        if (!data.ownerId || !eligible.some((p) => p.id === data.ownerId) || !data.due)
          throw new SalesError("Select an active team member and due date");
        patch = { status: "pending", ownerId: data.ownerId, due: data.due, reason: null };
        recipients = [data.ownerId];
        message = "Handover reassigned";
      } else {
        if (!canOwn || (!mine && work.ownerId !== null))
          throw new SalesError("This assignment belongs to another team member");
        if (data.action === "accept") {
          if (work.status !== "pending")
            throw new SalesError("Only pending handovers can be accepted");
          patch = { status: "accepted", ownerId: actor.userId };
          message = "Handover accepted";
        } else if (data.action === "return") {
          if (work.status === "returned" || !data.note)
            throw new SalesError("Give a reason for returning the work");
          patch = { status: "returned", reason: data.note, ownerId: actor.userId };
          const defaults = await saleDefaults(tx, event.id);
          const lead = work.team === "marketing" ? defaults.marketingLead : defaults.opsLead;
          if (lead && eligible.some((p) => p.id === lead) && lead !== actor.userId)
            recipients.push(lead);
          message = "Handover returned";
        } else {
          if (!mine || work.status !== "accepted" || !data.note)
            throw new SalesError(
              "Accept this handover and add evidence before marking it delivered",
            );
          patch = { status: "delivered", evidence: data.note };
          message = "Delivery recorded";
        }
        recipients.push(work.sellerId);
      }
      await tx.update(saleHandovers).set(patch).where(eq(saleHandovers.id, work.id));
      await writeAudit(tx, {
        ...audit,
        entityType: "sale_handover",
        entityId: work.id,
        before: { status: work.status, due: work.due, ownerId: work.ownerId, reason: work.reason },
        after: patch,
        summary: `${message} · ${work.company} · ${work.benefit}`,
      });
      await tell(
        tx,
        session,
        event,
        recipients,
        message,
        `${work.company} · ${work.product} · ${work.benefit}`,
      );
      return { code: event.code, message };
    });
    revalidatePath(`/${result.code}`, "layout");
    revalidatePath("/my-work");
    return success(undefined, result.message);
  } catch (err) {
    unstable_rethrow(err);
    if (err instanceof SalesError) return fail(err.message);
    console.error("salesAction", err);
    return fail("Could not save the change. Refresh and try again.");
  }
}
