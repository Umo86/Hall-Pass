import Link from "next/link";
import { cn } from "@/lib/utils";
import { formatDate, formatMoney, plural } from "@/lib/format";
import type { DashboardData } from "@/lib/queries/dashboard";
import type { BudgetSummary, StageProgress } from "./rules";
import { DashCard } from "./card";

type Metric = {
  title: string;
  href: string;
  value: string;
  detail: string;
  percent: number | null;
  colour: string;
};

function share(count: number, total: number) {
  return total > 0 ? Math.round((100 * count) / total) : null;
}

/** Build the summary on the server. Only expose permitted values and their links. */
export function EventMetrics({
  code,
  data,
  currency,
  budget,
  signage,
  showSponsorship,
  canSeeCosts,
}: {
  code: string;
  data: DashboardData;
  currency: string;
  budget: BudgetSummary | null;
  signage: { total: number; stages: StageProgress[] } | null;
  showSponsorship: boolean;
  canSeeCosts: boolean;
}) {
  const cards: Metric[] = [];
  const salesPage = `/${code}/sponsorship`;
  const { sponsorship: items, sponsorshipRevenue: revenue } = data;
  if (showSponsorship && canSeeCosts) {
    const total = revenue?.total ?? items.sales;
    const packageShare = share(revenue?.packages.value ?? 0, total);
    cards.push({
      title: "Sponsorship revenue",
      href: revenue ? `${salesPage}?tab=packages` : `${salesPage}?filter=sold`,
      value: formatMoney(total, currency),
      detail:
        revenue && packageShare != null
          ? `${packageShare}% from packages`
          : plural(items.sold, "item") + " sold",
      percent: revenue ? packageShare : null,
      colour: "bg-primary",
    });
  }
  if (showSponsorship) {
    cards.push({
      title: "Sponsorship items",
      href: `${salesPage}?filter=sold`,
      value: `${items.sold} / ${items.forSale}`,
      detail: items.forSale ? "Sold from inventory" : "No items listed",
      percent: share(items.sold, items.forSale),
      colour: "bg-emerald-600",
    });
  }
  if (signage) {
    const onsite = signage.stages.find((stage) => stage.key === "onsite")?.count ?? 0;
    cards.push({
      title: "Signage on site",
      href: `/${code}/signage?stage=onsite`,
      value: `${onsite} / ${signage.total}`,
      detail: "Installed, snagged or closed",
      percent: share(onsite, signage.total),
      colour: "bg-violet-500",
    });
  }
  if (budget && budget.state !== "none") {
    cards.push({
      title: budget.basis === "actual" ? "Signage spend" : "Signage estimate",
      href: `/${code}/signage`,
      value: formatMoney(budget.forecast, currency),
      detail:
        budget.state === "over"
          ? `${formatMoney(budget.difference, currency)} over budget`
          : `of ${formatMoney(budget.budget, currency)} budget`,
      percent: budget.pct,
      colour: budget.state === "over" ? "bg-destructive" : "bg-amber-600",
    });
  }
  if (!cards.length) return null;
  return (
    <section
      aria-label="Event summary"
      className="grid grid-cols-2 gap-3 xl:grid-cols-[repeat(auto-fit,minmax(190px,1fr))] xl:gap-4"
    >
      {cards.map((card) => (
        <Link
          key={card.title}
          href={card.href}
          className="bg-card hover:border-primary/50 focus-visible:ring-ring flex min-w-0 flex-col rounded-xl border p-3 transition-colors focus-visible:ring-2 sm:p-5"
        >
          <span className="text-muted-foreground text-[13px] font-semibold">{card.title}</span>
          <span className="my-1 text-2xl font-bold tracking-tight wrap-anywhere tabular-nums lg:text-3xl">
            {card.value}
          </span>
          <span className="text-muted-foreground mb-3 text-[13px]">{card.detail}</span>
          {card.percent !== null && (
            <span className="bg-muted mt-auto h-1.5 overflow-hidden rounded-full" aria-hidden>
              <span
                className={cn("block h-full rounded-full", card.colour)}
                style={{ width: `${card.percent}%` }}
              />
            </span>
          )}
        </Link>
      ))}
    </section>
  );
}

export function KeyDates({
  edition,
  calendarHref,
}: {
  edition: { buildStart: string; openStart: string; openEnd: string; breakdownEnd: string };
  calendarHref: string | null;
}) {
  const dates = [
    ["Build-up starts", edition.buildStart],
    ["Event opens", edition.openStart],
    ["Event closes", edition.openEnd],
    ["Breakdown ends", edition.breakdownEnd],
  ];
  return (
    <DashCard title="Key dates" titleHref={calendarHref}>
      <ul className="divide-y">
        {dates.map(([label, date]) => {
          const [day, month, year] = formatDate(date).split(" ");
          return (
            <li key={label} className="flex items-center gap-3 py-2 first:pt-0 last:pb-0">
              <time
                dateTime={date}
                className="bg-muted flex w-12 shrink-0 flex-col items-center rounded-lg py-1"
              >
                <span className="text-lg leading-tight font-bold tabular-nums">{day}</span>
                <span className="text-muted-foreground text-[10px] font-bold tracking-wider uppercase">
                  {month}
                </span>
              </time>
              <span className="text-sm font-semibold">{label}</span>
              <span className="text-muted-foreground ml-auto text-xs">{year}</span>
            </li>
          );
        })}
      </ul>
    </DashCard>
  );
}
