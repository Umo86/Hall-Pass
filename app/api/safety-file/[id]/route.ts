import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db/client";
import { safetyRecords as r, editions, events, externalGrants as g } from "@/lib/db/schema";
import { getSession } from "@/lib/auth/actor";
import { safetyAccess } from "@/lib/domain/safety";
import { activeContractors } from "@/lib/queries/safety";
import { getObject, sanitiseFilename } from "@/lib/storage";
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await getSession(),
    { id } = await params;
  const missing = () => new Response("Not found", { status: 404 });
  if (!s || !z.string().uuid().safeParse(id).success) return missing();
  const [row] = await db
    .select({ edition: r.editionId, contents: r.contents })
    .from(r)
    .innerJoin(editions, eq(r.editionId, editions.id))
    .innerJoin(events, eq(editions.eventId, events.id))
    .where(and(eq(r.id, id), eq(events.organisationId, s.organisation.id)));
  const file = row?.contents.attachment;
  if (!file) return missing();
  if (s.actor.kind === "external") {
    const grant = row.contents.grantId;
    if (
      !grant ||
      !(
        await db
          .select({ id: g.id })
          .from(g)
          .where(
            and(
              activeContractors(s.organisation.id),
              eq(g.id, grant),
              eq(g.userId, s.user.id),
              eq(g.editionId, row.edition),
            ),
          )
      ).length
    )
      return missing();
  } else if (!safetyAccess(s.actor, row.edition).view) return missing();
  const bytes = await getObject("documents", file.path);
  if (createHash("sha256").update(bytes).digest("hex") !== file.sha256) return missing();
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": 'attachment; filename="' + sanitiseFilename(file.name) + '"',
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
