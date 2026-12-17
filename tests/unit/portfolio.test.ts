import { expect, it } from "vitest";
import {
  portfolioAccess,
  ratio,
  deliveryProgress,
  costs,
  csvCell,
  pennies,
} from "@/lib/domain/portfolio";
import type { StaffActor } from "@/lib/authz";
const staff: StaffActor = {
  kind: "staff",
  role: "event_director",
  area: "senior management",
  organisationId: "o",
  userId: "u",
};
it("restricts management data independently of navigation", () => {
  expect(portfolioAccess(staff)).toBe(true);
  expect(portfolioAccess({ ...staff, area: "finance" })).toBe(false);
  expect(portfolioAccess({ ...staff, features: ["reports"] })).toBe(false);
  expect(portfolioAccess({ ...staff, overrides: { "costs.view": false } })).toBe(false);
  expect(portfolioAccess({ ...staff, role: "marketing" })).toBe(false);
  expect(portfolioAccess({ ...staff, role: "admin" })).toBe(true);
});
it("separates sponsor work, other team jobs and cancelled benefits", () => {
  const job = {
    team: "ops",
    source: "package",
    status: "accepted",
    blocker: null,
    due: "2027-01-01",
  };
  const result = deliveryProgress(
    [
      job,
      { ...job, status: "cancelled" },
      { ...job, status: "delivered" },
      { ...job, source: "team", team: "marketing", status: "returned", due: "2027-01-02" },
    ],
    "2027-01-02",
  );
  expect(result).toEqual({ total: 2, done: 1, late: 1, blocked: 1, marketing: 1, ops: 1 });
  expect(ratio(0, 0)).toBe("—");
  expect(ratio(1, 2)).toBe("50%");
});
it("avoids counting estimated orders after actuals arrive", () => {
  const order = { poNumber: "A", costEstimate: "10.20", costActual: null };
  expect(
    costs([
      order,
      { ...order, costActual: "0.00" },
      { ...order, costActual: "3.10" },
      { ...order, poNumber: null },
      { ...order, costEstimate: null },
    ]),
  ).toEqual({ actual: 310, ordered: 1020, unpricedOrders: 1 });
  expect(pennies("9.99") + pennies("0.01")).toBe(1000);
});
it("quotes commas and line breaks and neutralises spreadsheet formulas", () => {
  expect(csvCell('A,"B"')).toBe('"A,""B"""');
  expect(csvCell(" =1")).toBe('"\' =1"');
  expect(csvCell(-50)).toBe('"-50"');
});
