import { expect, it } from "vitest";
import { maySetUp, briefFor } from "@/lib/domain/department-setup";
import type { StaffActor } from "@/lib/authz";
const manager: StaffActor = {
  kind: "staff",
  role: "ops",
  organisationId: "o",
  userId: "u",
  managerScope: "department",
  departmentId: "a",
  editionIds: ["event"],
};
it("scopes setup to the department manager and event, with super admin oversight", () => {
  expect(maySetUp(manager, "event", "a")).toBe(true);
  expect(maySetUp(manager, "event", "b")).toBe(false);
  expect(maySetUp(manager, "other", "a")).toBe(false);
  expect(maySetUp({ ...manager, managerScope: null }, "event", "a")).toBe(false);
  expect(maySetUp({ ...manager, role: "admin", managerScope: null }, "event", "b")).toBe(true);
});
it("provides a practical remit for all departments including custom ones", () => {
  for (const name of [
    "Content",
    "Administration",
    "Finance",
    "Health and Safety",
    "Marketing",
    "Operations",
    "Sales",
    "Senior management",
    "Other",
  ])
    expect(briefFor(name).checks.length).toBeGreaterThanOrEqual(3);
});
