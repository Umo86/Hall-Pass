import { notFound } from "next/navigation";
import { requireStaffSession } from "@/lib/auth/actor";
import { can, hasFeature } from "@/lib/authz";
import { teamAccess } from "@/lib/domain/delivery";
import type { DeliveryTeam } from "@/lib/domain/handovers";
import { getEditionByCode } from "@/lib/queries/editions";
import { eventSales } from "@/lib/queries/sales";
import { proofAvailable } from "@/lib/sponsorship/delivery";
import { SectionUnavailable } from "@/components/section-unavailable";
import { SalesProvider } from "@/components/sponsorship/sales-context";
import { safetyHolds } from "@/lib/queries/safety";
import { TeamWorkspace } from "./workspace";

export type TeamPageProps = {
  params: Promise<{ editionCode: string }>;
  searchParams: Promise<{ work?: string }>;
};

export async function TeamPage({
  params,
  searchParams,
  team,
}: TeamPageProps & { team: DeliveryTeam }) {
  const session = await requireStaffSession();
  const { editionCode } = await params;
  if (!hasFeature(session.actor, "sponsorship"))
    return <SectionUnavailable feature="sponsorship" backHref={`/${editionCode}/dashboard`} />;
  const ed = await getEditionByCode(editionCode.toUpperCase(), session);
  if (!ed) notFound();
  const { work } = await searchParams;
  const access = teamAccess(session.actor, ed.edition.id, team);
  if (!access.view) notFound();
  const data = await eventSales(session, ed.edition, "handovers", team);
  const holds = team === "ops" && access.view ? await safetyHolds(ed.edition.id) : [];
  return (
    <SalesProvider value={data}>
      {holds.length > 0 && (
        <aside className="mx-4 mt-4 rounded-xl border border-amber-400 bg-card p-4 text-sm">
          <h2 className="font-semibold">Safety holds · {holds.length}</h2>
          {holds.map((h) => (
            <p key={h.id}>
              <a className="text-link" href={"/" + ed.edition.code + "/operations?work=" + h.id}>
                {h.name}
              </a>{" "}
              · {h.reason}
            </p>
          ))}
        </aside>
      )}
      <TeamWorkspace
        key={ed.edition.id + team + (work ?? "")}
        initial={work}
        team={team}
        plan={access.plan && !data.locked}
        assign={access.assign}
        admin={session.actor.role === "admin"}
        exportable={
          hasFeature(session.actor, "reports") &&
          can(session.actor, {
            type: "export.run",
            kind: "team_schedule",
            editionId: ed.edition.id,
          })
        }
        upload={proofAvailable()}
        calendar={hasFeature(session.actor, "calendar")}
        showInternal={access.view}
      />
    </SalesProvider>
  );
}
