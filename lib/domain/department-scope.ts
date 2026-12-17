import type { Feature, StaffRole } from "@/lib/authz";
const profiles: Record<string, Feature[]> = {
  marketing: ["sponsorship", "signage", "calendar", "approvals"],
  operations: [
    "sponsorship",
    "signage",
    "stand_designs",
    "stands",
    "onsite",
    "calendar",
    "suppliers",
    "approvals",
    "reports",
  ],
  sales: ["sponsorship", "calendar", "approvals"],
  content: ["calendar", "approvals"],
  administration: ["calendar", "approvals"],
  finance: ["sponsorship", "reports", "calendar", "approvals"],
  "health and safety": ["calendar", "approvals", "reports"],
  "senior management": ["sponsorship", "calendar", "reports", "approvals", "signage"],
};
export function departmentScope(
  name: string | undefined,
  role: StaffRole,
  features: Feature[] | null,
) {
  const key = name?.trim().toLowerCase().replace("&", "and");
  const area = key && Object.hasOwn(profiles, key) && role !== "admin" ? key : undefined;
  const safetyOnly = area === "health and safety";
  return {
    area,
    safetyEnabled: safetyOnly && (!features || features.includes("onsite")),
    features: area ? profiles[area].filter((f) => !features || features.includes(f)) : features,
  };
}
export function receivesTeamWork(name: string | undefined, role: StaffRole) {
  const { area } = departmentScope(name, role, null);
  return (
    !area ||
    (role === "ops" && area === "operations") ||
    (role === "marketing" && area === "marketing")
  );
}
