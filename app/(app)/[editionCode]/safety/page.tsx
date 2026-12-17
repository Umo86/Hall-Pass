import { demoOrg } from "@/lib/auth/department-demo";
import { can, hasFeature } from "@/lib/authz";
import { notFound } from "next/navigation";
import { staffing } from "@/lib/queries/staffing";
import { activeContractors, safetyJobs } from "@/lib/queries/safety";
import { teamAccess } from "@/lib/domain/delivery";
import { externalGrants as grants } from "@/lib/db/schema";
import { and, desc, eq } from "drizzle-orm";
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
  const roster = await staffing(id);
  const ops = teamAccess(session.actor, id, "ops").view;
  const jobs = ops ? await safetyJobs(id) : [];
  const partners =
    ops && access.edit && hasFeature(session.actor, "suppliers")
      ? await db
          .select({ id: grants.id, name: grants.invitedEmail, role: grants.role })
          .from(grants)
          .where(and(activeContractors(session.organisation.id), eq(grants.editionId, id)))
      : [];
  const entries = await db
    .select({ entry: safetyRecords, actor: users.fullName })
    .from(safetyRecords)
    .innerJoin(users, eq(users.id, safetyRecords.actorId))
    .where(eq(safetyRecords.editionId, id))
    .orderBy(desc(safetyRecords.sequence));
  return (
    <SafetyRegister
      key={id}
      training={session.organisation.id === demoOrg}
      code={event.edition.code}
      exportable={
        hasFeature(session.actor, "reports") &&
        can(session.actor, { type: "export.run", kind: "safety", editionId: id })
      }
      entries={entries}
      jobs={jobs}
      partners={partners}
      today={todayInLondon()}
      editionId={id}
      userId={session.user.id}
      reviewer={roster?.reviewerId}
      edit={access.edit && !editionIsReadOnly(status)}
    />
  );
}
