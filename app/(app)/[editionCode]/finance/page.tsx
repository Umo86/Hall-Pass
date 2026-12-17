import { notFound } from "next/navigation";
import Link from "next/link";
import { requireStaffSession } from "@/lib/auth/actor";
import { getEditionByCode } from "@/lib/queries/editions";
import { financeData, planOptions } from "@/lib/queries/financial-plan";
import { planRights } from "@/lib/domain/financial-plan";
import { portfolioAccess } from "@/lib/domain/portfolio";
import { organisationCurrency } from "@/lib/format";
import { editionIsReadOnly } from "@/lib/edition-lock";
import { todayInLondon } from "@/lib/today";
import { Page, PageHeader } from "@/components/page-header";
import { PlanEditor } from "@/components/plan-editor";
export const metadata = { title: "Event finance" };
export default async function Finance({ params }: { params: Promise<{ editionCode: string }> }) {
  const s = await requireStaffSession();
  const row = await getEditionByCode((await params).editionCode.toUpperCase(), s);
  if (!row) notFound();
  const e = row.edition,
    rights = planRights(s.actor, e.id);
  if (!rights.view) notFound();
  const [get, options] = await Promise.all([
    financeData([e.id]),
    planOptions(s.organisation.id, e.id),
  ]);
  const { base, figures, plan, sales, version } = get(e);
  const locked = editionIsReadOnly(e.status);
  return (
    <Page width="full" className="mx-auto max-w-[1320px] space-y-5">
      <PageHeader
        title={rights.costs ? "Event finance" : "Sales pipeline"}
        description={e.name + " · " + organisationCurrency(s.organisation.settings)}
        back={{ href: "/" + e.code + "/dashboard", label: "Event dashboard" }}
        actions={
          portfolioAccess(s.actor) ? (
            <Link className="link" href={"/management?event=" + encodeURIComponent(e.code)}>
              Management report →
            </Link>
          ) : undefined
        }
      />
      {locked && <p>This archived event is read-only.</p>}
      <PlanEditor
        key={e.id + ":" + version}
        event={e.id}
        version={version}
        today={todayInLondon()}
        targets={plan.targets}
        deals={plan.deals}
        sales={sales}
        people={options.people}
        teams={rights.costs ? options.teams : []}
        costs={rights.costs ? { lines: plan.lines, complete: plan.complete, figures, base } : null}
        currency={organisationCurrency(s.organisation.settings)}
        editSales={!locked && rights.editSales}
        editCosts={!locked && rights.editCosts}
        editTargets={!locked && rights.editTargets}
        sponsor={base.sponsorship}
        stand={base.stand}
        weighted={figures.weighted}
        pipeline={figures.pipeline}
      />
    </Page>
  );
}
