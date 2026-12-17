import { portfolio } from "@/lib/queries/portfolio";
import { csvCell } from "@/lib/domain/portfolio";
export async function GET(req: Request) {
  const { rows, today, currency } = await portfolio(
    new URL(req.url).searchParams.get("event") || undefined,
    true,
  );
  const csv = [
    [
      "As of",
      "Event code",
      "Event",
      "Opens",
      "Status",
      "Currency",
      "Sponsorship",
      "Stand sales",
      "Confirmed total",
      "Unpriced sales",
      "Stand holds at list price",
      "Signage budget",
      "Actual signage",
      "PO estimates awaiting actuals",
      "Orders without estimates",
      "Ready teams",
      "Teams",
      "Sponsor benefits delivered",
      "Sponsor benefits",
      "Marketing open",
      "Operations open",
      "Blocked or returned",
      "Safety holds",
      "Safety records",
      "Safety follow-ups",
      "Approvals",
      "Open tasks",
      "Overdue actions",
    ],
    ...rows.map((r) => [
      today,
      r.code,
      r.name,
      r.date,
      r.status,
      currency,
      r.sponsorship / 100,
      r.stand / 100,
      (r.sponsorship + r.stand) / 100,
      r.unpriced,
      r.held / 100,
      r.budget === null ? "" : r.budget / 100,
      r.actual / 100,
      r.ordered / 100,
      r.unpricedOrders,
      r.ready,
      r.teams.length,
      r.progress.done,
      r.progress.total,
      r.progress.marketing,
      r.progress.ops,
      r.progress.blocked,
      r.holds,
      r.records,
      r.review,
      r.approvals,
      r.tasks,
      r.late,
    ]),
  ]
    .map((r) => r.map(csvCell).join(","))
    .join("\r\n");
  return new Response("\uFEFF" + csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Cache-Control": "private, no-store",
      "Content-Disposition": 'attachment; filename="HallPass-management-' + today + '.csv"',
    },
  });
}
