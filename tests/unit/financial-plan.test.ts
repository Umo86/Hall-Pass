import { expect, it } from "vitest";
import {
  forecast,
  emptyPlan,
  remaining,
  planRights,
  validLine,
  validDeal,
  margin,
  opportunitySchema,
  lineSchema,
  targetsSchema,
  type CostLine,
  type Opportunity,
} from "@/lib/domain/financial-plan";
import type { StaffActor } from "@/lib/authz";
const input = {
  sponsorship: 2400000,
  stand: 0,
  actual: 0,
  ordered: 0,
  unpriced: 0,
  budget: null,
  unpricedOrders: 0,
  today: "2026-12-17",
  saleIds: ["package-1"],
  orders: [] as string[],
};
const line: CostLine = {
  id: "a",
  department: "ops",
  budget: 1000000,
  order: 800000,
  actual: 300000,
  label: "Venue",
  po: "V1",
  invoice: "A1",
  final: false,
  voided: false,
};
const deal: Opportunity = {
  id: "b",
  amount: 1000000,
  owner: "s",
  probability: 60,
  close: "2027-03-01",
  status: "open",
  kind: "sponsor",
  account: "Test",
  product: "Forum",
  sale: "",
  next: "Call",
};
const plan = {
  ...emptyPlan,
  complete: true,
  targets: { sponsor: 3000000, stand: 0 },
  lines: [line],
  deals: [deal],
};
it("ties the forecast, expenditure, profit and margin to the same event", () => {
  expect(forecast(plan, input)).toMatchObject({
    pipeline: 1000000,
    weighted: 600000,
    income: 3000000,
    committed: 500000,
    actual: 300000,
    spend: 1000000,
    profit: 2000000,
    margin: 66.7,
    actualProfit: 2100000,
    actualMargin: 87.5,
    sponsorVariance: -600000,
    standVariance: 0,
  });
});
it("keeps blank targets, zero sales and incomplete coverage distinct", () => {
  expect(forecast(emptyPlan, input)).toMatchObject({
    sponsorVariance: null,
    standVariance: null,
    budget: null,
    profit: null,
    margin: null,
  });
  expect(margin(-10, 0)).toBeNull();
  expect(margin(-2000, 10000)).toBe(-20);
  for (const change of [{ unpriced: 1 }, { unpricedOrders: 1 }, { orders: ["v1"] }])
    expect(forecast(plan, { ...input, ...change }).profit).toBeNull();
});
it("handles partial invoices, final costs, overruns, voids and signage", () => {
  expect(remaining(line)).toBe(500000);
  expect(forecast({ ...plan, lines: [{ ...line, final: true }] }, input).spend).toBe(300000);
  expect(forecast({ ...plan, lines: [{ ...line, actual: 1200000 }] }, input)).toMatchObject({
    spend: 1200000,
    committed: 0,
  });
  expect(
    forecast(
      { ...plan, lines: [{ ...line, voided: true }] },
      { ...input, actual: 2000, ordered: 3000 },
    ),
  ).toMatchObject({ spend: 5000, committed: 3000, actual: 2000 });
});
it("requires traceable invoices and prevents duplicate PO and invoice costs", () => {
  expect(validLine(line, plan, [])).toBe(true);
  expect(validLine({ ...line, id: "other", po: "other", invoice: "a1, b2" }, plan, [])).toBe(false);
  expect(validLine({ ...line, invoice: "" }, plan, [])).toBe(false);
  expect(validLine({ ...line, po: "" }, plan, [])).toBe(false);
  expect(validLine(line, plan, [" v1 "])).toBe(false);
});
it("accepts only confirmed matching sales, once, without including wins or losses in pipeline", () => {
  const won = { ...deal, status: "won" as const, sale: "package-1" };
  const sales = [{ id: "package-1", kind: "sponsor" as const, label: "Test" }];
  expect(validDeal(won, plan, sales)).toBe(true);
  expect(validDeal({ ...won, kind: "stand" }, plan, sales)).toBe(false);
  expect(validDeal({ ...won, id: "new" }, { ...plan, deals: [won] }, sales)).toBe(false);
  const closed = { ...plan, deals: [won, { ...deal, id: "c", status: "lost" as const }] };
  expect(forecast(closed, input)).toMatchObject({ pipeline: 0, income: 2400000 });
  expect(forecast(closed, { ...input, saleIds: [] }).profit).toBeNull();
});
it("rounds each weighted deal to a penny and flags past dates", () => {
  expect(
    forecast(
      { ...plan, deals: [{ ...deal, amount: 101, probability: 50, close: "2025-01-01" }] },
      input,
    ),
  ).toMatchObject({ weighted: 51, stale: 1 });
});
it("denies invalid financial inputs", () => {
  const id = "a6eaea5d-fab5-4f50-9460-ea3573b029ec";
  expect(targetsSchema.safeParse({ sponsor: -1, stand: null }).success).toBe(false);
  expect(lineSchema.safeParse({ ...line, id, department: id, order: 0.1 }).success).toBe(false);
  expect(opportunitySchema.safeParse({ ...deal, id, owner: id, probability: 101 }).success).toBe(
    false,
  );
});
it("limits pipeline editing to Sales and managers, budgets to Finance and managers", () => {
  const a: StaffActor = {
    kind: "staff",
    role: "sales",
    area: "sales",
    editionIds: ["e"],
    organisationId: "org",
    userId: "s",
  };
  expect(planRights(a, "e")).toMatchObject({
    view: true,
    editSales: true,
    costs: false,
    editTargets: false,
    editCosts: false,
  });
  expect(planRights(a, "other").view).toBe(false);
  expect(planRights({ ...a, role: "event_director", area: "finance" }, "e")).toMatchObject({
    view: true,
    editSales: false,
    editTargets: false,
    editCosts: true,
  });
  expect(
    planRights({ ...a, role: "event_director", area: "senior management" }, "e"),
  ).toMatchObject({ view: true, editSales: false, editTargets: false, editCosts: false });
  expect(
    planRights(
      {
        ...a,
        role: "event_director",
        area: "senior management",
        overrides: { "events.edit": true },
      },
      "e",
    ).editTargets,
  ).toBe(true);
  expect(planRights({ ...a, role: "marketing", area: "marketing" }, "e").view).toBe(false);
  expect(planRights({ ...a, demo: true }, "e").view).toBe(false);
  expect(planRights({ ...a, role: "admin", area: undefined }, "e").editCosts).toBe(true);
});
