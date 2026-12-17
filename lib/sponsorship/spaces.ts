import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "@/lib/db/client";
import type { Session } from "@/lib/auth/actor";
import {
  exhibitors,
  standSpaces,
  salesSettings,
  externalGrants,
  standSubmissions,
  halls,
} from "@/lib/db/schema";
import { writeAudit } from "@/lib/audit";
import { can } from "@/lib/authz";
import { todayInLondon } from "@/lib/today";
import { standardWork, standState } from "@/lib/domain/handovers";
import { handOver, cancelWork, SalesError, type EventInfo } from "./handovers";

const uuid = z.string().uuid();
const company = z.string().trim().min(1, "Enter the exhibitor’s company name").max(200);
const amount = z
  .union([
    z.number(),
    z
      .string()
      .trim()
      .regex(/^\d+(\.\d{1,2})?$/, "Enter a price with up to two decimal places"),
  ])
  .transform(Number)
  .pipe(z.number().nonnegative().max(9999999999).multipleOf(0.01));
const contact = z
  .string()
  .trim()
  .email("Enter a valid contact email")
  .max(254)
  .or(z.literal(""))
  .optional();
const reason = z.string().trim().max(300);
const target = { spaceId: uuid, version: z.string().datetime() };
export const standBooking = z.object({
  ...target,
  agreed: amount,
  contact,
  reason: reason.optional(),
});
export const spaceAction = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("add"),
    number: z
      .string()
      .trim()
      .min(1, "Enter a stand number")
      .max(40)
      .transform((s) => s.toUpperCase()),
    hallId: uuid,
    area: amount.refine((a) => a > 0 && a < 1000000, "Enter an area greater than zero"),
    type: z.enum(["space_only", "shell", "custom_shell"]),
    listPrice: amount,
  }),
  z.object({
    action: z.literal("hold"),
    ...target,
    company,
    holdUntil: z.string().date(),
    contact,
  }),
  z.object({ action: z.literal("release"), ...target }),
  z.object({
    action: z.literal("cancel"),
    ...target,
    reason: reason.min(1, "Enter a reason for cancelling"),
  }),
  standBooking.extend({ action: z.literal("sell"), company }),
]);

async function unallocated(tx: Tx, eventId: string, number: string) {
  const [existing] = await tx
    .select({ id: exhibitors.id })
    .from(exhibitors)
    .where(
      and(
        eq(exhibitors.editionId, eventId),
        sql`upper(btrim(${exhibitors.standNumber}))=upper(${number})`,
      ),
    )
    .limit(1);
  if (existing) throw new SalesError("This stand is already in the exhibitor register");
}

export async function changeSpace(
  tx: Tx,
  session: Session,
  event: EventInfo,
  input: z.infer<typeof spaceAction>,
) {
  if (!can(session.actor, { type: "sponsorship.sell", editionId: event.id }))
    throw new SalesError("You cannot manage stand sales");
  const [settings] = await tx
    .select()
    .from(salesSettings)
    .where(eq(salesSettings.editionId, event.id))
    .for("share");
  if (!settings?.standSales) throw new SalesError("Stand sales are off for this event");
  const audit = {
    organisationId: session.organisation.id,
    actorUserId: session.user.id,
    editionId: event.id,
    entityType: "stand_space",
  };
  if (input.action === "add") {
    const [hall] = await tx
      .select()
      .from(halls)
      .where(and(eq(halls.id, input.hallId), eq(halls.editionId, event.id)));
    if (!hall) throw new SalesError("Select a hall from this event");
    await unallocated(tx, event.id, input.number);
    const [space] = await tx
      .insert(standSpaces)
      .values({
        number: input.number,
        editionId: event.id,
        hallId: input.hallId,
        type: input.type,
        area: input.area.toFixed(2),
        listPrice: input.listPrice.toFixed(2),
      })
      .onConflictDoNothing()
      .returning();
    if (!space) throw new SalesError("This stand number is already listed for the event");
    await writeAudit(tx, {
      ...audit,
      entityId: space.id,
      action: "create",
      after: space,
      summary: `Listed stand ${space.number} in ${hall.name}`,
    });
    return `Stand ${space.number} added`;
  }
  const [space] = await tx
    .select()
    .from(standSpaces)
    .where(and(eq(standSpaces.editionId, event.id), eq(standSpaces.id, input.spaceId)))
    .for("update");
  if (!space) throw new SalesError("Stand not found");
  if (input.version !== space.updatedAt.toISOString())
    throw new SalesError("This stand changed. Reload the list and check the booking.");
  const today = todayInLondon(),
    state = standState(space, today);
  const manager = can(session.actor, { type: "events.edit", editionId: event.id });
  const save = async (values: Partial<typeof standSpaces.$inferInsert>, message: string) => {
    await tx.update(standSpaces).set(values).where(eq(standSpaces.id, space.id));
    await writeAudit(tx, {
      ...audit,
      entityId: space.id,
      action: "update",
      before: space,
      after: values,
      summary: message,
    });
    return message;
  };
  const clear = { company: null, contact: null, sellerId: null, holdUntil: null };
  if (input.action === "cancel") {
    if (!space.exhibitorId || !manager)
      throw new SalesError("An event manager must cancel a confirmed booking");
    const id = space.exhibitorId;
    const [buyer] = await tx
      .select()
      .from(exhibitors)
      .where(and(eq(exhibitors.id, id), eq(exhibitors.editionId, event.id)))
      .for("update");
    const [submission] = await tx
      .select({ id: standSubmissions.id })
      .from(standSubmissions)
      .where(eq(standSubmissions.exhibitorId, id))
      .limit(1);
    const [grant] = await tx
      .select({ id: externalGrants.id })
      .from(externalGrants)
      .where(eq(externalGrants.scopeId, id))
      .limit(1);
    if (
      !buyer ||
      submission ||
      grant ||
      buyer.contractorId ||
      buyer.contactName ||
      buyer.updatedAt.getTime() !== buyer.createdAt.getTime()
    )
      throw new SalesError(
        "This exhibitor has linked work or changes. Review the exhibitor record before cancelling.",
      );
    await cancelWork(
      tx,
      session,
      event,
      "stand",
      space.id,
      `Stand booking cancelled · ${input.reason}`,
    );
    const message = await save(
      { ...clear, agreed: null, reason: null, soldAt: null, exhibitorId: null },
      `Stand ${space.number} cancelled · ${input.reason}`,
    );
    await tx.delete(exhibitors).where(eq(exhibitors.id, id));
    return message;
  }
  if (state === "Sold") throw new SalesError("This stand is already sold");
  if (state === "On hold" && space.sellerId !== session.user.id && !manager)
    throw new SalesError("Only the seller or an event manager can change this hold");
  if (input.action === "release") {
    if (state !== "On hold") throw new SalesError("This hold has expired");
    return save(clear, `Stand ${space.number} released`);
  }
  if (state === "On hold" && space.company?.toLowerCase() !== input.company.toLowerCase())
    throw new SalesError("Release the hold before changing the exhibitor");
  const customer = {
    company: input.company,
    contact: input.contact || null,
    sellerId: session.user.id,
  };
  if (input.action === "hold") {
    if (input.holdUntil < today || input.holdUntil > event.openStart)
      throw new SalesError("Choose an expiry between today and opening day");
    return save(
      { ...customer, holdUntil: input.holdUntil },
      `Stand ${space.number} held for ${input.company}`,
    );
  }
  if (Number(space.listPrice) !== input.agreed && !input.reason)
    throw new SalesError("Explain the difference from the stand list price");
  await unallocated(tx, event.id, space.number);
  const [buyer] = await tx
    .insert(exhibitors)
    .values({
      editionId: event.id,
      standNumber: space.number,
      standSizeSqm: space.area,
      standType: space.type,
      hallId: space.hallId,
      companyName: input.company,
      contactEmail: customer.contact,
    })
    .onConflictDoNothing()
    .returning();
  if (!buyer) throw new SalesError("This stand is already allocated");
  const message = await save(
    {
      ...customer,
      holdUntil: null,
      agreed: input.agreed.toFixed(2),
      reason: input.reason || null,
      soldAt: new Date(),
      exhibitorId: buyer.id,
    },
    `Stand ${space.number} sold to ${input.company}`,
  );
  await handOver(tx, session, event, {
    source: "stand",
    sourceId: space.id,
    product: `Stand ${space.number} · ${Number(space.area)} m²`,
    company: input.company,
    work: standardWork("stand", event.openStart),
  });
  return message;
}
