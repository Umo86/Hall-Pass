import { devAuthEnabled } from "@/lib/auth/config";
import { describe, expect, it } from "vitest";
import { safetyAccess, safetyForm, riskScores, safetyState } from "@/lib/domain/safety";
import { appDatabaseUrl, migrationDatabaseUrl } from "@/lib/db/urls";
import type { StaffActor } from "@/lib/authz";
const staff: StaffActor = { kind: "staff", role: "ops", userId: "a", organisationId: "b" };
const contents = {
  kind: "Risk assessment",
  location: "A",
  title: "B",
  people: "C",
  hazard: "D",
  controls: "E",
  actions: "F",
  responsible: "G",
  reviewDate: "2031-05-06",
  likelihood: "4",
  severity: "5",
  afterLikelihood: "2",
  afterSeverity: "3",
};
describe("event safety", () => {
  it("requires both risk ratings and calculates them separately", () => {
    expect(riskScores(safetyForm.parse(contents))).toEqual({ initial: 20, residual: 6 });
    for (const n of ["", 0, 1.5, 6])
      expect(safetyForm.safeParse({ ...contents, afterSeverity: n }).success).toBe(false);
    expect(safetyForm.safeParse({ ...contents, controls: "   " }).success).toBe(false);
  });
  it("marks a current approval due on its review date", () => {
    expect(safetyState({ status: "approved", contents }, "2031-05-06")).toBe("Review due");
    expect(safetyState({ status: "pending", contents }, "2031-05-05")).toBe("Awaiting review");
  });
  it("limits editing and viewing", () => {
    expect(safetyAccess(staff, "event").edit).toBe(true);
    expect(safetyAccess({ ...staff, features: [] }, "event").view).toBe(false);
    expect(safetyAccess({ ...staff, role: "sales" }, "event").view).toBe(false);
    expect(safetyAccess({ ...staff, role: "event_director" }, "event")).toEqual({
      edit: false,
      view: true,
    });
  });
});
describe("VPS preview isolation", () => {
  const url = "postgresql://demo:example@db.example.org:5432/hallpass_test?sslmode=verify-full";
  const env = {
    DATABASE_TARGET: "supabase-preview",
    VERCEL_ENV: "preview",
    HALLPASS_PREVIEW_DATABASE: "hallpass_test",
    HALLPASS_PREVIEW_URL: url,
    DATABASE_URL: "postgres://prod/live",
    DIRECT_DATABASE_URL: "postgres://prod/live",
  };
  it("disables demo cookies on a VPS preview even when explicitly enabled", () => {
    expect(devAuthEnabled({ ...env, DEV_AUTH: "1" })).toBe(false);
  });
  it("confines private Docker mode to the dedicated HallPass database", () => {
    const docker = {
      DATABASE_TARGET: "supabase-preview",
      NODE_ENV: "production",
      HALLPASS_PRIVATE_DOCKER: "1",
      HALLPASS_PREVIEW_DATABASE: "hallpass_preview",
      HALLPASS_PREVIEW_URL:
        "postgresql://hallpass_preview:test@hallpassdb-db:5432/hallpass_preview",
    };
    expect(appDatabaseUrl(docker).kind).toBe("single");
    expect(appDatabaseUrl({ ...docker, VERCEL_ENV: "preview" }).kind).toBe("none");
    expect(
      appDatabaseUrl({
        ...docker,
        HALLPASS_PREVIEW_URL: docker.HALLPASS_PREVIEW_URL.replace(
          "hallpassdb-db",
          "db.example.org",
        ),
      }).kind,
    ).toBe("none");
  });
  it("uses only the explicit connection for each purpose", () => {
    expect(appDatabaseUrl(env)).toEqual({ kind: "single", via: "HALLPASS_PREVIEW_URL", url });
    expect(migrationDatabaseUrl(env)).toBeNull();
    expect(migrationDatabaseUrl({ ...env, HALLPASS_PREVIEW_DIRECT_URL: url })?.url).toBe(url);
  });
  it("rejects missing connections, wrong databases, insecure links and production", () => {
    for (const v of [
      { HALLPASS_PREVIEW_URL: "" },
      { HALLPASS_PREVIEW_DATABASE: "live" },
      { HALLPASS_PREVIEW_URL: url.replace("verify-full", "disable") },
      { VERCEL_ENV: "production" },
    ])
      expect(appDatabaseUrl({ ...env, ...v }).kind).toBe("none");
  });
});
