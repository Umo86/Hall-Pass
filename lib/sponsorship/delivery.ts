import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { hasFeature, type StaffActor } from "@/lib/authz";
import type { Session } from "@/lib/auth/actor";
import type { Tx } from "@/lib/db/client";
import { saleHandovers, suppliers } from "@/lib/db/schema";
import { writeAudit } from "@/lib/audit";
import {
  categories,
  proofLimit,
  proofType,
  stages,
  teamAccess,
  teamPath,
} from "@/lib/domain/delivery";
import { teamNames, type DeliveryTeam } from "@/lib/domain/handovers";
import { buildStoragePath, putObject, sanitiseFilename, storageBackend } from "@/lib/storage";
import { deliveryPeople, SalesError, tell, type EventInfo } from "./handovers";

const uuid = z.string().uuid();
const title = z.string().trim().min(1).max(180);
const planning = {
  category: z.string().min(1).max(40),
  brief: z.string().trim().max(2000),
  location: z.string().trim().max(180).optional(),
  supplierId: uuid.or(z.literal("")).optional(),
};
export const newJob = z.object({
  action: z.literal("createJob"),
  requestId: uuid,
  team: z.enum(["marketing", "ops"]),
  title,
  ownerId: uuid,
  due: z.string().date(),
  ...planning,
});
export const planJob = z.object({
  action: z.literal("planJob"),
  id: uuid,
  version: z.string().datetime(),
  ...planning,
  stage: z.string().min(1).max(40),
  blocker: z.string().trim().max(500),
  title: title.optional(),
  due: z.string().date().optional(),
});
type Staff = Session & { actor: StaffActor };
type Row = typeof saleHandovers.$inferSelect;

async function details(
  tx: Tx,
  session: Staff,
  team: DeliveryTeam,
  data: z.infer<typeof newJob> | z.infer<typeof planJob>,
  work?: Row,
) {
  if (!categories[team].includes(data.category))
    throw new SalesError("Choose a work type for this team");
  if (team !== "ops" && (data.supplierId || data.location))
    throw new SalesError("Only Operations can book suppliers and locations here");
  const supplierId =
    data.supplierId === undefined ? (work?.supplierId ?? null) : data.supplierId || null;
  if (supplierId !== (work?.supplierId ?? null)) {
    if (!hasFeature(session.actor, "suppliers")) throw new SalesError("Supplier access required");
    if (supplierId) {
      const [match] = await tx
        .select({ id: suppliers.id })
        .from(suppliers)
        .where(
          and(
            eq(suppliers.id, supplierId),
            eq(suppliers.organisationId, session.organisation.id),
            eq(suppliers.isArchived, false),
          ),
        )
        .for("share");
      if (!match) throw new SalesError("Choose an active supplier from your organisation");
    }
  }
  return {
    category: data.category,
    brief: data.brief || null,
    location: data.location || null,
    supplierId,
  };
}

export async function createJob(
  tx: Tx,
  session: Staff,
  event: EventInfo & { name: string },
  data: z.infer<typeof newJob>,
) {
  const { team, ownerId } = data;
  const access = teamAccess(session.actor, event.id, team);
  const mine = ownerId === session.user.id;
  if (!access.plan || (!mine && !access.assign)) throw new SalesError("You cannot plan this work");
  const people = await deliveryPeople(tx, session.organisation.id, event.id);
  if (
    !people.some((p) => p.id === ownerId && p.team === team) &&
    !(mine && session.actor.role === "admin")
  )
    throw new SalesError("Choose a current member of this event team");
  const fields = await details(tx, session, team, data);
  const [row] = await tx
    .insert(saleHandovers)
    .values({
      editionId: event.id,
      source: "team",
      sourceId: data.requestId,
      sellerId: session.user.id,
      company: event.name,
      product: teamNames[team],
      benefit: data.title,
      team,
      due: data.due,
      ownerId,
      status: mine ? "accepted" : "pending",
      stage: stages[team][0],
      ...fields,
    })
    .onConflictDoNothing()
    .returning();
  if (!row) throw new SalesError("This work was already added. Refresh the list.");
  await writeAudit(tx, {
    organisationId: session.organisation.id,
    editionId: event.id,
    actorUserId: session.user.id,
    entityType: "sale_handover",
    entityId: row.id,
    action: "create",
    after: row,
    summary: `Added ${teamNames[team]} work · ${row.benefit}`,
  });
  if (!mine)
    await tell(
      tx,
      session,
      event,
      [ownerId],
      `${teamNames[team]} assignment`,
      `${row.benefit} · Due ${row.due}`,
      teamPath(event.code, team, row.id),
    );
  return team === "marketing" ? "Campaign added" : "Job added";
}

export async function updatePlan(tx: Tx, session: Staff, work: Row, data: z.infer<typeof planJob>) {
  if (!stages[work.team].includes(data.stage)) throw new SalesError("Choose a stage for this team");
  if (work.source !== "team" && (data.due || data.title))
    throw new SalesError("Sales handovers keep the agreed title and deadline");
  return {
    ...(await details(tx, session, work.team, data, work)),
    stage: data.stage,
    blocker: data.blocker || null,
    ...(data.title ? { benefit: data.title } : {}),
    ...(data.due ? { due: data.due } : {}),
  };
}

export function proofAvailable() {
  const backend = storageBackend();
  return backend === "s3" || (backend === "local" && !process.env.VERCEL);
}

export async function saveProof(session: Staff, work: Row, file: File) {
  if (!proofAvailable())
    throw new SalesError("Private file storage is unavailable. Enter a reference instead.");
  if (file.size > proofLimit) throw new SalesError("Choose a file up to 4 MB");
  const bytes = Buffer.from(await file.arrayBuffer());
  const type = proofType(bytes);
  if (!type || type !== file.type) throw new SalesError("Use a JPEG, PNG or PDF file");
  const ext = type === "image/jpeg" ? "jpg" : type === "image/png" ? "png" : "pdf";
  const proofName = (sanitiseFilename(file.name.replace(/\.[^.]+$/, "")) || "proof") + "." + ext;
  const proofPath = buildStoragePath({
    organisationId: session.organisation.id,
    editionId: work.editionId,
    entityType: "delivery",
    entityId: work.id,
    fileName: proofName,
  });
  await putObject("documents", proofPath, bytes);
  return { proofName, proofPath };
}
