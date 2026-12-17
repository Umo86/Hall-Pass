import Link from "next/link";
import { ArrowUpRight, Download } from "lucide-react";
import { portfolio } from "@/lib/queries/portfolio";
import { margin } from "@/lib/domain/financial-plan";
import { ratio } from "@/lib/domain/portfolio";
import { formatMoney, formatDate } from "@/lib/format";
import { Page } from "@/components/page-header";
import { Button } from "@/components/ui/button";
function progressBar(value: number, goal: number) {
  return (
    <div className="mt-2 h-1.5 rounded-full bg-muted">
      <div
        className="h-full rounded-full bg-teal-600"
        style={{ width: Math.min(100, (value / goal) * 100) + "%" }}
      />
    </div>
  );
}
export const metadata = { title: "Management overview" };
export default async function Management({
  searchParams,
}: {
  searchParams: Promise<{ event?: string }>;
}) {
  const filter = (await searchParams).event;
  const { rows, today, currency, choices, exportable } = await portfolio(filter);
  const sum = (fn: (r: (typeof rows)[number]) => number) => rows.reduce((s, r) => s + fn(r), 0);
  const money = (v: number) => formatMoney(v / 100, currency);
  const sponsor = sum((r) => r.sponsorship),
    stand = sum((r) => r.stand),
    count = sum((r) => r.progress.total),
    done = sum((r) => r.progress.done);
  const focus = filter ? rows[0] : null;
  const income = sum((r) => r.figures.income),
    projected = rows.every((r) => r.figures.complete) ? sum((r) => r.figures.profit ?? 0) : null,
    marginPct = margin(projected, income);
  const panel = "rounded-xl border bg-card overflow-hidden";
  const label = "text-sm text-muted-foreground";
  const th = "px-4 py-3 text-left text-xs font-medium text-muted-foreground whitespace-nowrap";
  const td = "px-4 py-4 align-top tabular-nums";
  const progress = (done: number, total: number) => (
    <div className="min-w-24">
      <div className="flex justify-between gap-3">
        <span>
          {done} / {total}
        </span>
        <strong>{ratio(done, total)}</strong>
      </div>
      <div className="mt-2 h-1.5 rounded-full bg-muted">
        <div
          className="h-full rounded-full bg-teal-600"
          style={{ width: total ? ratio(done, total) : "0%" }}
        />
      </div>
    </div>
  );
  return (
    <Page width="full" className="mx-auto max-w-[1460px] space-y-6">
      <div className="flex flex-wrap justify-between gap-4 items-end">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
            Management · {formatDate(today)}
          </p>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">
            {focus ? focus.name : "Event portfolio"}
          </h1>
          <p className={label}>
            {focus ? (
              <>
                {focus.venue} · Opens {formatDate(focus.date)} ·{" "}
                <Link className="link" href={"/" + focus.code + "/dashboard"}>
                  Event dashboard
                </Link>
              </>
            ) : (
              rows.length +
              (rows.length === 1 ? " event" : " events") +
              " · Archived events available individually"
            )}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <form className="flex gap-2 max-w-full" action="/management">
            <select
              className="rounded-md border bg-background px-2 text-sm max-w-[52vw] sm:max-w-64"
              name="event"
              aria-label="Event"
              defaultValue={filter || ""}
            >
              <option value="">All current events</option>
              {choices.map((e) => (
                <option key={e.code} value={e.code}>
                  {e.name} · {e.code}
                </option>
              ))}
            </select>
            <Button type="submit" variant="outline">
              View
            </Button>
          </form>
          {exportable && !!rows.length && (
            <Button asChild>
              <a
                href={"/api/management" + (focus ? "?event=" + encodeURIComponent(focus.code) : "")}
              >
                <Download aria-hidden />
                Export CSV
              </a>
            </Button>
          )}
        </div>
      </div>
      {!rows.length ? (
        <p className={panel + " p-6"}>
          No current events in your access list. Choose an archived event to review its figures.
        </p>
      ) : (
        <>
          <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Key measures">
            {[
              [
                "Confirmed sales",
                money(sponsor + stand),
                money(sponsor) + " sponsorship · " + money(stand) + " stands",
              ],
              [
                "Sponsor fulfilment",
                ratio(done, count),
                count
                  ? done + " of " + count + " benefits delivered"
                  : "No sponsor benefits recorded",
              ],
              [
                "Overdue actions",
                sum((r) => r.late),
                sum((r) => r.overdueTasks) +
                  " tasks · " +
                  sum((r) => r.progress.late) +
                  " deliveries · " +
                  sum((r) => r.overdueApprovals) +
                  " approvals · " +
                  sum((r) => r.overdueSetup) +
                  " checklists",
              ],
              [
                "Safety holds",
                sum((r) => r.holds),
                sum((r) => r.review) +
                  " records need attention · " +
                  sum((r) => r.records) +
                  " total",
              ],
            ].map(([title, value, note], idx) => (
              <div
                key={title}
                className={idx === 0 ? "rounded-xl bg-[#102c43] p-5 text-white" : panel + " p-5"}
              >
                <h2 className="text-sm font-medium">{title}</h2>
                <p className="my-2 text-3xl font-semibold tracking-tight tabular-nums">{value}</p>
                <p className="text-xs leading-5 opacity-80">{note}</p>
              </div>
            ))}
          </section>
          <section className={panel + " p-5 space-y-4"}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-semibold">Forecast and profitability</h2>
              {focus && (
                <Link className="link text-sm" href={"/" + focus.code + "/finance"}>
                  Open event finance →
                </Link>
              )}
            </div>
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {[
                [
                  "Forecast revenue",
                  money(income),
                  money(sum((r) => r.figures.weighted)) +
                    " weighted from " +
                    money(sum((r) => r.figures.pipeline)) +
                    " open",
                ],
                [
                  "Event budgets",
                  rows.some((r) => r.figures.budget !== null)
                    ? money(sum((r) => r.figures.budget ?? 0))
                    : "Not set",
                  sum((r) => Number(r.figures.budget === null)) +
                    " missing · " +
                    money(sum((r) => r.figures.spend)) +
                    " forecast spend",
                ],
                [
                  "Actual costs",
                  money(sum((r) => r.figures.actual)),
                  money(sum((r) => r.figures.committed)) + " outstanding orders",
                ],
                [
                  "Projected profit",
                  projected === null ? "Pending" : money(projected),
                  projected === null
                    ? sum((r) => Number(!r.figures.complete)) + " awaiting complete figures"
                    : marginPct === null
                      ? "Margin unavailable"
                      : marginPct + "% margin",
                ],
              ].map(([k, v, n]) => (
                <div key={k}>
                  <p className={label}>{k}</p>
                  <p className="text-xl font-semibold">{v}</p>
                  <p className={label}>{n}</p>
                </div>
              ))}
            </div>
            <div className="grid md:grid-cols-2 gap-4 border-t pt-4">
              {(["sponsor", "stand"] as const).map((key) => {
                const scoped = rows.filter((r) => r.figures.targets[key] !== null),
                  goal = scoped.reduce((n, r) => n + (r.figures.targets[key] ?? 0), 0),
                  actual = scoped.reduce(
                    (n, r) => n + (key === "sponsor" ? r.sponsorship : r.stand),
                    0,
                  );
                return (
                  <div key={key}>
                    <h3 className="font-medium text-sm">
                      {key === "sponsor" ? "Sponsorship" : "Stand sales"} target
                    </h3>
                    {scoped.length ? (
                      <>
                        <p className={label}>
                          {money(actual)} of {money(goal)} · {money(actual - goal)} variance ·{" "}
                          {scoped.length}/{rows.length} events with targets
                        </p>
                        {goal > 0 && progressBar(actual, goal)}
                      </>
                    ) : (
                      <p className={label}>Not set</p>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
          {!!sum((r) => r.unpriced) && (
            <p className="text-sm font-medium">
              {sum((r) => r.unpriced)} sales have no agreed price. Totals include priced sales only.
            </p>
          )}
          <section className={panel}>
            <h2 className="px-5 py-4 text-lg font-semibold">
              {focus ? "Event readiness" : "Compare events"}
            </h2>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/60">
                  <tr>
                    {[
                      "Event",
                      "Sales",
                      "Forecast / profit",
                      "Departments ready",
                      "Sponsor benefits",
                      "Open delivery jobs",
                      "Approvals",
                      "Overdue",
                    ].map((h) => (
                      <th key={h} className={th}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.code} className="border-t">
                      <td className={td}>
                        <Link
                          className="inline-flex items-center gap-1 font-semibold hover:underline"
                          href={
                            focus
                              ? "/" + r.code + "/dashboard"
                              : "/management?event=" + encodeURIComponent(r.code)
                          }
                        >
                          {r.name}
                          <ArrowUpRight size={15} />
                        </Link>
                        <p className={label}>{formatDate(r.date)}</p>
                        <span
                          className={
                            r.status === "Action needed"
                              ? "text-destructive font-medium"
                              : "text-muted-foreground"
                          }
                        >
                          {r.status}
                        </span>
                      </td>
                      <td className={td}>
                        <strong>{money(r.sponsorship + r.stand)}</strong>
                      </td>
                      <td className={td}>
                        <Link className="link" href={"/" + r.code + "/finance"}>
                          {money(r.figures.income)}
                        </Link>
                        <p className={label}>
                          {r.figures.profit === null ? "Pending" : money(r.figures.profit)}
                        </p>
                      </td>
                      <td className={td}>{progress(r.ready, r.teams.length)}</td>
                      <td className={td}>{progress(r.progress.done, r.progress.total)}</td>
                      <td className={td + " whitespace-nowrap"}>
                        Marketing {r.progress.marketing}
                        <br />
                        Operations {r.progress.ops}
                      </td>
                      <td className={td}>
                        <Link className="link" href={"/approvals?event=" + r.code}>
                          {r.approvals}
                        </Link>
                      </td>
                      <td className={td}>{r.late}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          {focus && (
            <div className="grid gap-4 lg:grid-cols-2">
              <section className={panel + " p-5"}>
                <h2 className="text-lg font-semibold">Commercial position</h2>
                <dl className="mt-3 divide-y text-sm">
                  {[
                    ["Sponsorship", money(focus.sponsorship)],
                    ["Stand sales", money(focus.stand)],
                    ["Active stand holds at list price", money(focus.held)],
                    ["Signage budget", focus.budget === null ? "Not set" : money(focus.budget)],
                    ["Actual signage costs", money(focus.actual)],
                    ["Estimated signage orders awaiting actuals", money(focus.ordered)],
                  ].map(([k, v]) => (
                    <div className="flex justify-between gap-2 py-2" key={k}>
                      <dt>{k}</dt>
                      <dd className="font-semibold">{v}</dd>
                    </div>
                  ))}
                </dl>
                <p className={label}>
                  Holds are excluded from sales. Order estimates require a PO number and exclude
                  recorded actuals.{" "}
                  {focus.unpricedOrders ? focus.unpricedOrders + " orders need an estimate." : ""}
                </p>
              </section>
              <section className={panel + " p-5"}>
                <h2 className="text-lg font-semibold">Department workload</h2>
                <ul className="mt-3 divide-y text-sm">
                  {focus.teams.map((t) => (
                    <li
                      className="flex flex-wrap items-center justify-between gap-2 py-2"
                      key={t.id}
                    >
                      <Link className="link" href={"/" + focus.code + "/dashboard#team-" + t.id}>
                        {t.name}
                      </Link>
                      <span>
                        {t.owner || "No lead"} · {t.tasks} open
                        {t.late ? " · " + t.late + " overdue" : ""}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {t.ready
                          ? "Ready"
                          : t.waiting
                            ? "Waiting on " + t.waiting
                            : t.due
                              ? "Due " + formatDate(t.due)
                              : "Setup open"}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            </div>
          )}
          <section className={panel}>
            <h2 className="px-5 py-4 font-semibold text-lg">Where to follow up</h2>
            <div className="divide-y">
              {rows.map((r) => (
                <article key={r.code} className="border-t px-5 py-4 space-y-3 text-sm">
                  <Link
                    href={"/management?event=" + encodeURIComponent(r.code)}
                    className="font-semibold link"
                  >
                    {r.name}
                  </Link>
                  <p>
                    {r.records
                      ? r.review + " of " + r.records + " safety records need attention."
                      : "No safety records yet."}{" "}
                    {r.reviewer
                      ? "Reviewer · " + r.reviewer
                      : "Event director to confirm the safety reviewer."}{" "}
                    {r.teams.filter((t) => !t.owner).length > 0 && (
                      <Link className="link" href={"/" + r.code + "/dashboard#event-team"}>
                        Assign missing leads
                      </Link>
                    )}
                  </p>
                  {!!r.overdueApprovals && (
                    <Link className="link" href={"/approvals?event=" + r.code + "&overdue=1"}>
                      Chase {r.overdueApprovals} overdue approvals
                    </Link>
                  )}
                  <p>
                    <Link className="link" href={"/" + r.code + "/finance"}>
                      Event finance →
                    </Link>{" "}
                    · {r.figures.open} open opportunities · {r.figures.stale} past expected close
                    {!r.figures.complete ? " · Check cost coverage and missing prices" : ""}
                  </p>
                  {r.outstanding.length ? (
                    <details
                      open={!!focus || r.holds > 0 || r.progress.blocked > 0 || r.progress.late > 0}
                    >
                      <summary className="cursor-pointer font-medium">
                        {r.outstanding.length} open delivery jobs · {r.holds} safety holds ·{" "}
                        {r.progress.blocked} blocked or returned
                      </summary>
                      <ul className="mt-2 divide-y">
                        {r.outstanding.map((job, k) => (
                          <li key={k} className="flex flex-wrap gap-x-5 gap-y-1 py-2">
                            <span className="grow font-medium">{job.name}</span>
                            <span>
                              {job.team} · {job.owner}
                            </span>
                            <span className={job.late || job.hold ? "text-destructive" : label}>
                              {job.reason} · {formatDate(job.due)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </details>
                  ) : (
                    <p className={label}>No open delivery jobs.</p>
                  )}
                </article>
              ))}
            </div>
          </section>
          <p className={label}>
            Workload counts open top-level event tasks by assignee. Delivery jobs are shown
            separately. Readiness reflects team checklists and recorded work. Safety counts track
            the latest submissions and do not certify compliance.
          </p>
        </>
      )}
    </Page>
  );
}
