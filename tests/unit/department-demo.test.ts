import { expect, it } from "vitest";
import { demosOpen, demoTeams, teamEmail } from "@/lib/auth/department-demo";
import { demoAccountLocked } from "@/lib/auth/config";
const env = { HALLPASS_DEMO_KEY: "x".repeat(48), HALLPASS_DEMO_UNTIL: "2099-01-01T00:00:00Z" };
it("allows only the temporary department accounts during the demo window", () => {
  expect(new Set(demoTeams.map(([id]) => teamEmail(id))).size).toBe(8);
  expect(demoTeams.map((t) => t[2])).not.toContain("admin");
  expect(demosOpen({})).toBe(false);
  expect(demosOpen({ ...env, DEMO_LOGIN_PASSWORD: "other" })).toBe(false);
  expect(demosOpen(env, Date.parse(env.HALLPASS_DEMO_UNTIL))).toBe(false);
  for (const [id] of demoTeams) {
    expect(demoAccountLocked(teamEmail(id), env)).toBe(false);
    expect(demoAccountLocked(teamEmail(id), {})).toBe(true);
  }
  expect(demoAccountLocked("owner@example.com", {})).toBe(false);
});
