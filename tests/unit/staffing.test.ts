import { expect, it } from "vitest";
import { director, validStaffing, canDecide, allowedAlert } from "@/lib/domain/staffing";
import type { StaffActor } from "@/lib/authz";
const d: StaffActor = {
  kind: "staff",
  organisationId: "org",
  userId: "dir",
  role: "event_director",
  area: "senior management",
  editionIds: ["show"],
  overrides: { "events.create": true },
};
it("only an event director with setup permission and event access assigns leads", () => {
  expect(director(d, "show")).toBe(true);
  expect(director(d, "other")).toBe(false);
  expect(director({ ...d, overrides: {} }, "show")).toBe(false);
  expect(director({ ...d, role: "admin" }, "show")).toBe(false);
  expect(director({ ...d, area: "finance" }, "show")).toBe(false);
  expect(
    director({ ...d, overrides: { "events.edit": false, "events.create": true } }, "show"),
  ).toBe(false);
});
it("allows vacancies but rejects people on another team and ineligible reviewers", () => {
  const people = [{ id: "m", name: "M", team: "marketing" }];
  expect(validStaffing({}, null, [], [])).toBe(true);
  expect(validStaffing({ marketing: "m" }, "h", people, ["h"])).toBe(true);
  expect(validStaffing({ operations: "m" }, null, people, [])).toBe(false);
  expect(validStaffing({ marketing: "m" }, "m", people, ["h"])).toBe(false);
});
it("blocks an unassigned reviewer, self-review and review by a former assignee", () => {
  expect(canDecide("one", "two", null)).toBe(false);
  expect(canDecide("one", "one", "one")).toBe(false);
  expect(canDecide("one", "two", "three")).toBe(false);
  expect(canDecide("one", "two", "one")).toBe(true);
});
it("checks current team access before mailing a queued alert", () => {
  const actor: StaffActor = {
    ...d,
    role: "marketing",
    area: "marketing",
    features: ["sponsorship"],
  };
  expect(allowedAlert(actor, "show", "/UK/marketing?task=1")).toBe(true);
  expect(allowedAlert(actor, "show", "/UK/operations/1")).toBe(false);
  expect(allowedAlert(actor, "show", "/UK/safety#review")).toBe(false);
  expect(allowedAlert(actor, "other", "/UK/marketing")).toBe(false);
  expect(allowedAlert(actor, "show", "/my-work")).toBe(true);
});
