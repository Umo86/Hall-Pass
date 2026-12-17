import { can, hasFeature } from "@/lib/authz";
import { notFound } from "next/navigation";
import { desc, eq } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { safetyRecords, users } from "@/lib/db/schema";
import { getEditionByCode } from "@/lib/queries/editions";
import { requireStaffSession } from "@/lib/auth/actor";
import { editionIsReadOnly } from "@/lib/edition-lock";
import { todayInLondon } from "@/lib/today";
import { safetyAccess } from "@/lib/domain/safety";
import { SafetyRegister } from "@/components/safety-register";

export const metadata = { title: "Event safety" };
export const dynamic = "force-dynamic";
export default async function SafetyPage({ params }: { params: Promise<{ editionCode: string }> }) {
  const session = await requireStaffSession();
  const { editionCode } = await params;
  const event = await getEditionByCode(editionCode.toUpperCase(), session);
  if (!event) notFound();
  const { id, status } = event.edition;
  const access = safetyAccess(session.actor, id);
  if (!access.view) notFound();
  const entries = await db
    .select({ entry: safetyRecords, actor: users.fullName })
    .from(safetyRecords)
    .innerJoin(users, eq(users.id, safetyRecords.actorId))
    .where(eq(safetyRecords.editionId, id))
    .orderBy(desc(safetyRecords.sequence));
  return (
    <SafetyRegister
      key={id}
      code={event.edition.code}
      exportable={
        hasFeature(session.actor, "reports") &&
        can(session.actor, { type: "export.run", kind: "safety", editionId: id })
      }
      entries={entries}
      today={todayInLondon()}
      editionId={id}
      userId={session.user.id}
      edit={access.edit && !editionIsReadOnly(status)}
    />
  );
}
