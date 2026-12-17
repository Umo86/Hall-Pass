import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db/client";
import { editions, events, saleHandovers } from "@/lib/db/schema";
import { getSession } from "@/lib/auth/actor";
import { hasFeature, opensEdition } from "@/lib/authz";
import { teamAccess, sharedSaleAccess } from "@/lib/domain/delivery";
import { getObject, sanitiseFilename } from "@/lib/storage";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  const { id } = await params;
  const missing = () => new Response("Not found", { status: 404 });
  if (
    !session ||
    session.actor.kind !== "staff" ||
    !hasFeature(session.actor, "sponsorship") ||
    !z.string().uuid().safeParse(id).success
  )
    return missing();
  const [row] = await db
    .select({
      path: saleHandovers.proofPath,
      name: saleHandovers.proofName,
      editionId: editions.id,
      source: saleHandovers.source,
      team: saleHandovers.team,
    })
    .from(saleHandovers)
    .innerJoin(editions, eq(saleHandovers.editionId, editions.id))
    .innerJoin(events, eq(editions.eventId, events.id))
    .where(and(eq(saleHandovers.id, id), eq(events.organisationId, session.organisation.id)));
  if (
    !row?.path ||
    !row.name ||
    !opensEdition(session.actor, row.editionId) ||
    !(row.source === "team"
      ? teamAccess(session.actor, row.editionId, row.team).view
      : sharedSaleAccess(session.actor, row.editionId, row.team))
  )
    return missing();
  const bytes = await getObject("documents", row.path);
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": "application/octet-stream",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": `attachment; filename="${sanitiseFilename(row.name)}"`,
    },
  });
}
