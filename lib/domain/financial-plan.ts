import { z } from "zod";
import { can, hasFeature, opensEdition, type StaffActor } from "@/lib/authz";
import { director } from "./staffing";
import { portfolioAccess } from "./portfolio";
import { demoOrg } from "@/lib/auth/department-demo";

const amount = z.number().int().min(0).max(99999999999);
const text = z.string().trim().min(1).max(140);
export const targetsSchema = z.object({ sponsor: amount.nullable(), stand: amount.nullable() });
export const opportunitySchema = z.object({
  id: z.string().uuid(),
  account: text,
  product: text,
  kind: z.enum(["sponsor", "stand"]),
  owner: z.string().uuid(),
  amount,
  probability: z.number().int().min(0).max(100),
  close: z.string().date(),
  next: text,
  status: z.enum(["open", "won", "lost"]),
  sale: z.string().max(100),
});
export const lineSchema = z.object({
  id: z.string().uuid(),
  department: z.string().uuid(),
  label: text,
  budget: amount,
  order: amount,
  actual: amount,
  po: z.string().trim().max(80),
  invoice: z.string().trim().max(180),
  final: z.boolean(),
  voided: z.boolean(),
});
export type Opportunity = z.infer<typeof opportunitySchema>;
export type CostLine = z.infer<typeof lineSchema>;
export type FinancialPlan = {
  targets: z.infer<typeof targetsSchema>;
  deals: Opportunity[];
  lines: CostLine[];
  complete: boolean;
};
export const emptyPlan: FinancialPlan = {
  targets: { sponsor: null, stand: null },
  deals: [],
  lines: [],
  complete: false,
};
export function planRights(a: StaffActor, id: string) {
  const allowed =
    opensEdition(a, id) &&
    can(a, { type: "costs.view", editionId: id }) &&
    (!a.demo || a.organisationId === demoOrg);
  const management = allowed && portfolioAccess(a);
  const manage = management && (a.role === "admin" || director(a, id));
  const finance =
    allowed && a.area === "finance" && a.role === "event_director" && hasFeature(a, "reports");
  const sales = allowed && a.role === "sales" && hasFeature(a, "sponsorship");
  return {
    view: management || finance || sales,
    costs: management || finance,
    editSales: manage || (sales && can(a, { type: "sponsorship.sell", editionId: id })),
    editCosts: (manage || finance) && a.overrides?.["costs.edit"] !== false,
    editTargets: manage,
  };
}
export type Sale = { id: string; kind: "sponsor" | "stand"; label: string };
export function validDeal(deal: Opportunity, plan: FinancialPlan, sales: Sale[]) {
  if (deal.status !== "won") return !deal.sale;
  return (
    sales.some((s) => s.id === deal.sale && s.kind === deal.kind) &&
    !plan.deals.some((x) => x.id !== deal.id && x.status === "won" && x.sale === deal.sale)
  );
}
const normal = (s: string) => s.trim().toLowerCase();
export function validLine(line: CostLine, plan: FinancialPlan, orders: string[]) {
  if (line.voided) return true;
  if ((line.order && !line.po.trim()) || (line.actual && !line.invoice.trim())) return false;
  const others = plan.lines.filter((l) => l.id !== line.id && !l.voided);
  if (
    line.po &&
    [...orders, ...others.map((l) => l.po)].some((ref) => normal(ref) === normal(line.po))
  )
    return false;
  const refs = (v: string) => v.split(",").map(normal).filter(Boolean);
  const current = refs(line.invoice);
  return (
    (!line.actual || current.length > 0) &&
    new Set(current).size === current.length &&
    !others.some((l) => refs(l.invoice).some((x) => current.includes(x)))
  );
}
export function remaining(line: CostLine) {
  return line.final ? 0 : Math.max(0, line.order - line.actual);
}
export function targetVariance(actual: number, target: number | null) {
  return target === null ? null : actual - target;
}
export function margin(profit: number | null, income: number) {
  return profit === null || !income ? null : Math.round((profit * 1000) / income) / 10;
}
export function forecast(
  plan: FinancialPlan,
  input: {
    sponsorship: number;
    stand: number;
    unpriced: number;
    budget: number | null;
    actual: number;
    ordered: number;
    unpricedOrders: number;
    today: string;
    saleIds: string[];
    orders: string[];
  },
) {
  const live = plan.deals.filter((x) => x.status === "open");
  const pipeline = live.reduce((n, x) => n + x.amount, 0);
  const weighted = live.reduce((n, x) => n + Math.round((x.amount * x.probability) / 100), 0);
  const booked = input.sponsorship + input.stand;
  const income = booked + weighted;
  const lines = plan.lines.filter((l) => !l.voided);
  const budget = lines.reduce((n, l) => n + l.budget, input.budget ?? 0);
  const actual = lines.reduce((n, l) => n + l.actual, input.actual);
  const committed = lines.reduce((n, l) => n + remaining(l), input.ordered);
  const spend = lines.reduce(
    (n, l) => n + (l.final ? l.actual : Math.max(l.budget, l.actual + remaining(l))),
    Math.max(input.budget ?? 0, input.actual + input.ordered),
  );
  const duplicates = lines.filter(
    (l) => l.po && input.orders.some((po) => normal(po) === normal(l.po)),
  ).length;
  const unmatched = plan.deals.filter(
    (d) => d.status === "won" && !input.saleIds.includes(d.sale),
  ).length;
  const complete =
    plan.complete && !input.unpriced && !input.unpricedOrders && !duplicates && !unmatched;
  const profit = complete ? income - spend : null;
  const actualProfit = complete ? booked - actual : null;
  return {
    targets: plan.targets,
    sponsorVariance: targetVariance(input.sponsorship, plan.targets.sponsor),
    standVariance: targetVariance(input.stand, plan.targets.stand),
    pipeline,
    weighted,
    income,
    open: live.length,
    stale: live.filter((x) => x.close < input.today).length,
    unmatched,
    duplicates,
    actual,
    committed,
    budget: lines.length || input.budget !== null || plan.complete ? budget : null,
    spend,
    profit,
    actualProfit,
    margin: margin(profit, income),
    actualMargin: margin(actualProfit, booked),
    complete,
  };
}
export type Forecast = ReturnType<typeof forecast>;
