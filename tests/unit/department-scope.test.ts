import { it, expect } from "vitest";
import { departmentScope, receivesTeamWork } from "@/lib/domain/department-scope";
import { teamAccess, sharedSaleAccess } from "@/lib/domain/delivery";
import { safetyAccess } from "@/lib/domain/safety";
import { demoTeams } from "@/lib/auth/department-demo";
import { can, hasFeature, type StaffActor } from "@/lib/authz";
for (const [key, name, role] of demoTeams) {
  it(name + " sees its own queues and only receives relevant alerts", () => {
    const actor: StaffActor = {
      kind: "staff",
      role,
      userId: key,
      organisationId: "org",
      editionIds: ["demo"],
      ...departmentScope(name, role, null),
    };
    expect(teamAccess(actor, "demo", "ops").view).toBe(["operations", "management"].includes(key));
    expect(teamAccess(actor, "demo", "marketing").view).toBe(
      ["marketing", "management"].includes(key),
    );
    expect(teamAccess(actor, "other", "ops").view).toBe(false);
    expect(sharedSaleAccess(actor, "demo", "ops")).toBe(
      ["operations", "sales", "management"].includes(key),
    );
    expect(receivesTeamWork(name, role)).toBe(["marketing", "operations"].includes(key));
    expect(
      can({ ...actor, managerScope: "department" }, { type: "task.assign", editionId: "demo" }),
    ).toBe(true);
    expect(hasFeature(actor, "onsite")).toBe(key === "operations");
    expect(safetyAccess(actor, "demo").edit).toBe(["operations", "safety"].includes(key));
    expect(can(actor, { type: "events.edit", editionId: "demo" })).toBe(key === "operations");
  });
}
it("keeps explicit feature restrictions and super admin access", () => {
  expect(departmentScope("Operations", "ops", []).features).toEqual([]);
  expect(departmentScope("Health & Safety", "ops", []).safetyEnabled).toBe(false);
  expect(departmentScope("Content", "admin", null).features).toBeNull();
});
