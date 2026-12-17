import { notFound } from "next/navigation";
import { requireStaffSession } from "@/lib/auth/actor";
import { getEditionByCode } from "@/lib/queries/editions";
import { previewSponsor } from "@/lib/queries/sponsor-portal";
import { SponsorDashboard } from "@/components/portal/sponsor-dashboard";
export default async function Preview({
  params,
}: {
  params: Promise<{ editionCode: string; sponsorId: string }>;
}) {
  const session = await requireStaffSession();
  const { editionCode, sponsorId } = await params;
  const ed = await getEditionByCode(editionCode.toUpperCase(), session);
  if (!ed) notFound();
  const report = await previewSponsor(session.actor, ed.edition.id, sponsorId);
  if (!report) notFound();
  return <SponsorDashboard reports={[report]} preview={ed.edition.code} />;
}
