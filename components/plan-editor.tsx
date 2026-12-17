"use client";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { savePlan } from "@/app/actions/financial-plan";
import {
  remaining,
  type Forecast,
  type Sale,
  type Opportunity,
  type CostLine,
  type FinancialPlan,
} from "@/lib/domain/financial-plan";
import { formatDate } from "@/lib/format";
type Option = { id: string; name: string };
type Props = {
  event: string;
  version: number;
  today: string;
  targets: FinancialPlan["targets"];
  deals: Opportunity[];
  sales: Sale[];
  people: Option[];
  teams: Option[];
  currency: string;
  editSales: boolean;
  editTargets: boolean;
  editCosts: boolean;
  sponsor: number;
  stand: number;
  weighted: number;
  pipeline: number;
  costs: null | {
    lines: CostLine[];
    complete: boolean;
    figures: Forecast;
    base: {
      actual: number;
      ordered: number;
      budget: number | null;
      unpriced: number;
      unpricedOrders: number;
    };
  };
};
const box = "rounded-xl border bg-card p-5 space-y-4";
const field = "w-full mt-1 rounded-md border bg-background px-3 py-2 text-sm font-normal";
const grid = "grid gap-4 sm:grid-cols-2 lg:grid-cols-3 items-end";
const row = "grid gap-3 border-t py-3 text-sm sm:grid-cols-2 lg:grid-cols-4 items-center";
const h = "text-lg font-semibold";
const muted = "text-sm text-muted-foreground";
function text(f: FormData, k: string) {
  return String(f.get(k) || "").trim();
}
function amount(f: FormData, k: string) {
  return Math.round(Number(text(f, k)) * 100);
}
function Money({
  name,
  label,
  value,
  optional = false,
}: {
  name: string;
  label: string;
  value?: number | null;
  optional?: boolean;
}) {
  return (
    <label className="text-sm font-medium">
      {label}
      <input
        type="number"
        name={name}
        min={0}
        max="999999999.99"
        step="0.01"
        required={!optional}
        defaultValue={value == null ? "" : value / 100}
        className={field}
        placeholder={optional ? "Not set" : "0.00"}
      />
    </label>
  );
}
function Input({
  name,
  label,
  value,
  optional = false,
  max = 140,
}: {
  name: string;
  label: string;
  value?: string;
  optional?: boolean;
  max?: number;
}) {
  return (
    <label className="text-sm font-medium">
      {label}
      <input
        className={field}
        name={name}
        defaultValue={value}
        required={!optional}
        maxLength={max}
      />
    </label>
  );
}
export function PlanEditor(p: Props) {
  const [pending, start] = useTransition(),
    [edit, setEdit] = useState(""),
    [status, setStatus] = useState("open"),
    [kind, setKind] = useState("sponsor");
  const cost = p.costs,
    f = cost?.figures,
    deal = p.deals.find((x) => "d" + x.id === edit),
    line = cost?.lines.find((x) => "c" + x.id === edit);
  const fmt = new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency: p.currency,
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
  const money = (x: number | null) => (x === null ? "Not set" : fmt.format(x / 100));
  function save(kind: string, value: unknown) {
    start(async () => {
      const result = await savePlan({
        event: p.event,
        version: p.version,
        change: { kind, value },
      });
      if (!result.ok) toast.error(result.error);
      else {
        setEdit("");
        toast.success("Financial plan saved");
      }
    });
  }
  const buttons = (
    <div className="flex gap-2">
      <Button type="submit" disabled={pending}>
        {pending ? "Saving…" : "Save"}
      </Button>
      <Button type="button" variant="outline" onClick={() => setEdit("")}>
        Cancel
      </Button>
    </div>
  );
  function metric(label: string, value: string, detail: string) {
    return (
      <div className="p-4 rounded-lg bg-muted/50 min-w-0">
        <p className={muted}>{label}</p>
        <p className="my-1 text-xl font-semibold tabular-nums break-words">{value}</p>
        <p className="text-xs text-muted-foreground">{detail}</p>
      </div>
    );
  }
  function target(label: string, value: number, goal: number | null) {
    return metric(
      label,
      money(value),
      goal === null
        ? "Target not set"
        : "Target " +
            money(goal) +
            " · " +
            money(Math.abs(goal - value)) +
            (value < goal ? " below" : value === goal ? " remaining" : " above"),
    );
  }
  function openDeal(d?: Opportunity) {
    setEdit("d" + (d?.id || ""));
    setKind(d?.kind || "sponsor");
    setStatus(d?.status || "open");
  }
  const lines = cost?.lines.filter((l) => !l.voided) ?? [];
  return (
    <>
      <section className={box}>
        <div className="flex flex-wrap justify-between gap-2">
          <h2 className={h}>Revenue forecast</h2>
          {p.editTargets && (
            <Button variant="outline" size="sm" onClick={() => setEdit("targets")}>
              Edit targets
            </Button>
          )}
        </div>
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {target("Sponsorship", p.sponsor, p.targets.sponsor)}
          {target("Stand sales", p.stand, p.targets.stand)}
          {metric("Open pipeline", money(p.pipeline), money(p.weighted) + " probability weighted")}
          {metric(
            "Forecast revenue",
            money(p.sponsor + p.stand + p.weighted),
            "Confirmed sales + weighted pipeline",
          )}
        </div>
        {edit === "targets" && (
          <form
            className={grid}
            onSubmit={(e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              save(
                "targets",
                Object.fromEntries(
                  ["sponsor", "stand"].map((k) => [k, text(data, k) ? amount(data, k) : null]),
                ),
              );
            }}
          >
            <Money label="Sponsorship target" name="sponsor" value={p.targets.sponsor} optional />
            <Money label="Stand target" name="stand" value={p.targets.stand} optional />
            {buttons}
          </form>
        )}
      </section>
      <section className={box}>
        <div className="flex flex-wrap justify-between gap-2">
          <h2 className={h}>Sales pipeline</h2>
          {p.editSales && (
            <Button size="sm" onClick={() => openDeal()}>
              Add opportunity
            </Button>
          )}
        </div>
        {edit.startsWith("d") && (
          <form
            key={edit}
            className={grid}
            onSubmit={(e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              save("deal", {
                id: deal?.id ?? crypto.randomUUID(),
                account: text(data, "account"),
                product: text(data, "product"),
                kind,
                owner: text(data, "owner"),
                amount: amount(data, "value"),
                probability: Number(text(data, "probability")),
                close: text(data, "close"),
                next: text(data, "next"),
                status,
                sale: text(data, "sale"),
              });
            }}
          >
            <Input name="account" label="Company" value={deal?.account} />
            <Input name="product" label="Opportunity" value={deal?.product} />
            <label className="text-sm font-medium">
              Revenue type
              <select className={field} value={kind} onChange={(e) => setKind(e.target.value)}>
                <option value="sponsor">Sponsorship</option>
                <option value="stand">Stand</option>
              </select>
            </label>
            <label className="text-sm font-medium">
              Sales owner
              <select required className={field} name="owner" defaultValue={deal?.owner || ""}>
                <option value="">Choose a salesperson</option>
                {p.people.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </label>
            <Money label="Potential value" name="value" value={deal?.amount} />
            <label className="text-sm font-medium">
              Probability (%)
              <input
                required
                className={field}
                type="number"
                min="0"
                max="100"
                name="probability"
                defaultValue={deal?.probability}
              />
            </label>
            <label className="text-sm font-medium">
              Expected close
              <input
                required
                className={field}
                type="date"
                name="close"
                defaultValue={deal?.close}
              />
            </label>
            <Input name="next" label="Next action or outcome" value={deal?.next} />
            <label className="text-sm font-medium">
              Outcome
              <select className={field} value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="open">Open</option>
                <option value="won">Won</option>
                <option value="lost">Lost</option>
              </select>
            </label>
            {status === "won" && (
              <label className="text-sm font-medium">
                Confirmed sale
                <select
                  key={kind}
                  required
                  className={field}
                  name="sale"
                  defaultValue={deal?.sale || ""}
                >
                  <option value="">Record the sale first, then link it</option>
                  {p.sales
                    .filter(
                      (s) =>
                        s.kind === kind &&
                        !p.deals.some((d) => d.id !== deal?.id && d.sale === s.id),
                    )
                    .map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.label}
                      </option>
                    ))}
                </select>
              </label>
            )}
            {buttons}
          </form>
        )}
        {!p.deals.length && (
          <p className={muted}>
            No opportunities yet. Only open opportunities contribute to the forecast.
          </p>
        )}
        {p.deals.map((d) => (
          <div className={row} key={d.id}>
            <div>
              <strong>{d.account}</strong>
              <p>
                {d.product} · {d.kind === "stand" ? "Stand" : "Sponsorship"}
              </p>
            </div>
            <div>
              {money(d.amount)} · {d.status === "open" ? d.probability + "%" : d.status}
              <p className={d.status === "open" && d.close < p.today ? "text-destructive" : muted}>
                {d.status === "won"
                  ? p.sales.find((s) => s.id === d.sale)?.label || "Sale missing · check link"
                  : formatDate(d.close)}
              </p>
            </div>
            <div>
              {p.people.find((o) => o.id === d.owner)?.name || "Reassign owner"}
              <p className={muted}>{d.next}</p>
            </div>
            {p.editSales && (
              <Button variant="outline" size="sm" onClick={() => openDeal(d)}>
                Edit opportunity
              </Button>
            )}
          </div>
        ))}
      </section>
      {cost && f && (
        <section className={box}>
          <div className="flex flex-wrap gap-2 justify-between">
            <h2 className={h}>Event budget and expenditure</h2>
            {p.editCosts && (
              <Button size="sm" onClick={() => setEdit("c")}>
                Add budget line
              </Button>
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {metric("Budget", money(f.budget), "Includes the signage budget")}
            {metric("Actual costs", money(f.actual), money(f.committed) + " outstanding orders")}
            {metric(
              "Forecast spend",
              money(f.spend),
              f.budget === null
                ? "Budget missing"
                : money(f.budget - f.spend) + " budget remaining",
            )}
            {metric(
              "Projected profit",
              f.profit === null ? "Pending" : money(f.profit),
              f.margin === null ? "Margin unavailable" : f.margin + "% projected margin",
            )}
          </div>
          <p className={muted}>
            Use one line per purchase or planned expense. Enter cumulative actuals and
            comma-separated invoice references. Signage is included automatically. Use the same tax
            basis as confirmed sales.
          </p>
          {edit.startsWith("c") && (
            <form
              key={edit}
              className={grid}
              onSubmit={(e) => {
                e.preventDefault();
                const data = new FormData(e.currentTarget);
                save("cost", {
                  id: line?.id ?? crypto.randomUUID(),
                  label: text(data, "label"),
                  department: text(data, "department"),
                  budget: amount(data, "budget"),
                  order: amount(data, "order"),
                  actual: amount(data, "actual"),
                  po: text(data, "po"),
                  invoice: text(data, "invoice"),
                  final: data.has("final"),
                  voided: data.has("voided"),
                });
              }}
            >
              <label className="text-sm font-medium">
                Department
                <select
                  required
                  className={field}
                  name="department"
                  defaultValue={line?.department || ""}
                >
                  <option value="">Choose department</option>
                  {p.teams.map((t) => (
                    <option value={t.id} key={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </label>
              <Input name="label" label="Expense" value={line?.label} />
              <Money name="budget" label="Budget" value={line?.budget} />
              <Money name="order" label="Order total" value={line?.order ?? 0} />
              <Input name="po" label="PO reference" value={line?.po} max={80} optional />
              <Money name="actual" label="Actual to date" value={line?.actual ?? 0} />
              <Input
                name="invoice"
                label="Invoice references"
                value={line?.invoice}
                max={180}
                optional
              />
              <div className="grid gap-2 text-sm">
                <label>
                  <input name="final" type="checkbox" defaultChecked={line?.final} /> Final cost
                  confirmed
                </label>
                {line && (
                  <label>
                    <input name="voided" type="checkbox" defaultChecked={line.voided} /> Exclude
                    cancelled line
                  </label>
                )}
              </div>
              {buttons}
            </form>
          )}
          <div className={row}>
            <strong>Signage · automatic</strong>
            <span>Budget {money(cost.base.budget)}</span>
            <span>Actual {money(cost.base.actual)}</span>
            <span>Open POs {money(cost.base.ordered)}</span>
          </div>
          {lines.length > 0 && (
            <details className="rounded-lg border p-3 text-sm">
              <summary className="cursor-pointer font-medium">
                Department totals · manual costs
              </summary>
              <div className="overflow-x-auto">
                <table className="mt-3 w-full text-right tabular-nums">
                  <thead>
                    <tr>
                      <th className="text-left">Department</th>
                      {["Budget", "Actual", "Outstanding", "Remaining"].map((label) => (
                        <th key={label} className="p-2">
                          {label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {Array.from(new Set(lines.map((l) => l.department))).map((id) => {
                      const entries = lines.filter((l) => l.department === id),
                        budget = entries.reduce((n, l) => n + l.budget, 0),
                        actual = entries.reduce((n, l) => n + l.actual, 0),
                        open = entries.reduce((n, l) => n + remaining(l), 0);
                      return (
                        <tr className="border-t" key={id}>
                          <th className="text-left">
                            {p.teams.find((t) => t.id === id)?.name || "Archived team"}
                          </th>
                          {[budget, actual, open, budget - actual - open].map((value, idx) => (
                            <td className="p-2" key={idx}>
                              {money(value)}
                            </td>
                          ))}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </details>
          )}
          {cost.lines.map((l) => (
            <div key={l.id} className={row}>
              <div>
                <strong>{l.label}</strong>
                <p className={muted}>
                  {p.teams.find((t) => t.id === l.department)?.name || "Archived team"} ·{" "}
                  {l.voided ? "Excluded" : l.final ? "Final" : "Open"}
                </p>
              </div>
              <div>
                Budget {money(l.budget)}
                <p className={muted}>
                  {l.po} · Open {money(remaining(l))}
                </p>
              </div>
              <div>
                Actual {money(l.actual)}
                <p className={muted}>{l.invoice}</p>
              </div>
              {p.editCosts && (
                <Button variant="outline" size="sm" onClick={() => setEdit("c" + l.id)}>
                  Edit cost
                </Button>
              )}
            </div>
          ))}
          <div className="rounded-lg bg-muted/50 p-4 space-y-2 text-sm">
            <strong>
              {lines.length} manual lines ·{" "}
              {cost.complete
                ? "Cost coverage confirmed"
                : "Confirm cost coverage before using profit figures"}
            </strong>
            <p>
              Open lines use the higher of budget and actual plus outstanding orders. Final lines
              use actual cost. Editing a cost reopens coverage.
            </p>
            {f.duplicates + cost.base.unpriced + cost.base.unpricedOrders + f.unmatched > 0 && (
              <p role="alert">
                Check {f.duplicates} duplicate POs, {cost.base.unpriced} unpriced sales,{" "}
                {cost.base.unpricedOrders} unpriced orders and {f.unmatched} missing sales.
              </p>
            )}
            {f.actualProfit !== null && (
              <p>
                Confirmed revenue less actual costs {money(f.actualProfit)} · Margin{" "}
                {f.actualMargin === null ? "—" : f.actualMargin + "%"}
              </p>
            )}
            {p.editCosts && (
              <Button
                size="sm"
                variant="outline"
                disabled={pending}
                onClick={() => save("complete", !cost.complete)}
              >
                {cost.complete ? "Reopen cost coverage" : "Confirm all event costs included"}
              </Button>
            )}
          </div>
        </section>
      )}
    </>
  );
}
