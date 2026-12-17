import { notFound } from "next/navigation";
import { requirePortalSession } from "@/lib/auth/actor";
import { sponsorReports } from "@/lib/queries/sponsor-portal";
import { SponsorDashboard } from "@/components/portal/sponsor-dashboard";
export const metadata = { title: "My sponsorship" };
export default async function Sponsorship() {
  const session = await requirePortalSession();
  const reports = await sponsorReports(session.actor);
  if (!reports.length) notFound();
  return <SponsorDashboard reports={reports} />;
}
