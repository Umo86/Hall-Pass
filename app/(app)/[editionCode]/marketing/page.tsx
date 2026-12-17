import { TeamPage, type TeamPageProps } from "@/components/delivery/team-page";
export const dynamic = "force-dynamic";
export const metadata = { title: "Marketing" };
export default function Page(props: TeamPageProps) {
  return <TeamPage {...props} team="marketing" />;
}
