import { can, hasFeature } from "@/lib/authz";
import { getSession } from "@/lib/auth/actor";
import { getEditionByCode } from "@/lib/queries/editions";
import { db } from "@/lib/db/client";
import { desc, eq } from "drizzle-orm";
import { safetyRecords, users } from "@/lib/db/schema";
import { todayInLondon } from "@/lib/today";
import { safetyAccess, safetyState } from "@/lib/domain/safety";
import { registerFile } from "@/components/safety-export";
export async function GET(req: Request, { params }: { params: Promise<{ editionCode: string }> }) {
  const session = await getSession();
  const missing = () => new Response("Not found", { status: 404 });
  if (!session || session.actor.kind !== "staff" || !hasFeature(session.actor, "reports"))
    return missing();
  const { editionCode } = await params;
  const event = await getEditionByCode(editionCode.toUpperCase(), session);
  if (!event) return missing();
  const { id, code } = event.edition;
  if (
    !safetyAccess(session.actor, id).view ||
    !can(session.actor, { type: "export.run", kind: "safety", editionId: id })
  )
    return missing();
  const query = new URL(req.url).searchParams;
  const kind = query.get("kind"),
    filter = query.get("filter") ?? "All records";
  if (kind !== "pdf" && kind !== "xlsx") return missing();
  const rows = await db
    .selectDistinctOn([safetyRecords.recordId], { entry: safetyRecords, actor: users.fullName })
    .from(safetyRecords)
    .innerJoin(users, eq(users.id, safetyRecords.actorId))
    .where(eq(safetyRecords.editionId, id))
    .orderBy(safetyRecords.recordId, desc(safetyRecords.sequence));
  const today = todayInLondon();
  const visible = rows
    .filter((r) => filter === "All records" || safetyState(r.entry, today) === filter)
    .sort((a, b) => a.entry.contents.reviewDate.localeCompare(b.entry.contents.reviewDate));
  if (!visible.length) return missing();
  const file = await registerFile(visible, code, today, kind);
  return new Response(file, {
    headers: {
      "Content-Type": file.type,
      "Cache-Control": "private, no-store",
      "Content-Disposition": `attachment; filename="${code.replace(/[^a-z0-9_-]/gi, "")}-safety-${today}.${kind}"`,
    },
  });
}
