import { can, hasFeature, type StaffActor } from "@/lib/authz";
export function portfolioAccess(a: StaffActor) {
  return (
    a.role === "admin" ||
    (a.role === "event_director" &&
      (!a.area || a.area === "senior management") &&
      hasFeature(a, "reports") &&
      hasFeature(a, "sponsorship") &&
      hasFeature(a, "signage") &&
      hasFeature(a, "approvals") &&
      can(a, { type: "costs.view" }))
  );
}
export function ratio(done: number, total: number) {
  return total ? Math.round((100 * done) / total) + "%" : "—";
}
export function pennies(value: string | null) {
  return Math.round(Number(value ?? 0) * 100);
}
type Job = { status: string; team: string; source: string; due: string; blocker: string | null };
export function deliveryProgress(jobs: Job[], today: string) {
  const live = jobs.filter((j) => j.status !== "cancelled");
  const open = live.filter((j) => j.status !== "delivered");
  const benefits = live.filter((j) => j.source === "package" || j.source === "item");
  const workload = (team: string) => open.filter((j) => j.team === team).length;
  return {
    total: benefits.length,
    done: benefits.filter((j) => j.status === "delivered").length,
    late: open.filter((j) => j.due < today).length,
    blocked: open.filter((j) => j.blocker?.trim() || j.status === "returned").length,
    marketing: workload("marketing"),
    ops: workload("ops"),
  };
}
export function csvCell(value: string | number) {
  const raw = String(value);
  const safe = typeof value === "string" && /^[\s\uFEFF]*[=+@-]/.test(raw) ? "'" + raw : raw;
  return '"' + safe.replaceAll('"', '""') + '"';
}
export function costs(
  rows: { costActual: string | null; costEstimate: string | null; poNumber: string | null }[],
) {
  const sum = (items: typeof rows, get: (row: (typeof rows)[number]) => string | null) =>
    items.reduce((n, r) => n + pennies(get(r)), 0);
  const ordered = rows.filter((r) => r.poNumber?.trim() && r.costActual === null);
  return {
    actual: sum(rows, (r) => r.costActual),
    ordered: sum(ordered, (r) => r.costEstimate),
    unpricedOrders: ordered.filter((r) => r.costEstimate === null).length,
  };
}
