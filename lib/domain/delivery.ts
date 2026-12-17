import { can, hasFeature, opensEdition, type Actor } from "@/lib/authz";
import type { DeliveryTeam } from "./handovers";

export const categories = {
  marketing: ["Social media", "Email", "Website", "Artwork", "PR", "Other"],
  ops: ["Production", "Logistics", "Installation", "Venue", "Stand services", "Breakdown", "Other"],
};
export const stages = {
  marketing: ["Briefing", "Creating content", "In review", "Scheduled"],
  ops: ["Planning", "Ordered", "In production", "Dispatched", "On site", "Installing"],
};
export const teamPath = (code: string, team: DeliveryTeam, id?: string) =>
  `/${code}/${team === "ops" ? "operations" : "marketing"}${id ? "?work=" + id : ""}`;

// A handover is shared with Sales. Independent team plans stay with the department and event leads.
export function teamAccess(actor: Actor, editionId: string, team: DeliveryTeam) {
  const staff =
    actor.kind === "staff" && hasFeature(actor, "sponsorship") && opensEdition(actor, editionId);
  const own =
    staff &&
    actor.role === team &&
    (!actor.area || actor.area === (team === "ops" ? "operations" : "marketing"));
  const manage =
    staff && (actor.role === "admin" || (own && can(actor, { type: "events.edit", editionId })));
  const plan = own || manage;
  return {
    plan,
    view:
      plan ||
      (staff &&
        actor.role === "event_director" &&
        (!actor.area || actor.area === "senior management")),
    manage,
    assign: plan && can(actor, { type: "task.assign", editionId }),
  };
}

// Sales keeps visibility of sold benefits, never internal delivery plans.
export function sharedSaleAccess(actor: Actor, editionId: string, team: DeliveryTeam) {
  return (
    teamAccess(actor, editionId, team).view ||
    (actor.kind === "staff" &&
      actor.role === "sales" &&
      (!actor.area || actor.area === "sales") &&
      hasFeature(actor, "sponsorship") &&
      opensEdition(actor, editionId))
  );
}
type DeliveryItem = { status: string; blocker: string | null; due: string; ownerId: string | null };
export function isOpen(row: DeliveryItem) {
  return row.status !== "delivered" && row.status !== "cancelled";
}
export function needsHelp(row: DeliveryItem) {
  return isOpen(row) && (!!row.blocker || row.status === "returned");
}
export function deliveryCounts(rows: DeliveryItem[], today: string) {
  const open = rows.filter(isOpen);
  return {
    active: open.length,
    late: open.filter((r) => r.due < today).length,
    blocked: open.filter(needsHelp).length,
    delivered: rows.filter((r) => r.status === "delivered").length,
  };
}
export function categoryFor(team: DeliveryTeam, title: string) {
  const rules: [RegExp, string][] =
    team === "marketing"
      ? [
          [/social|linkedin|instagram/i, "Social media"],
          [/newsletter|email/i, "Email"],
          [/web|listing/i, "Website"],
          [/logo|artwork|asset/i, "Artwork"],
          [/press release/i, "PR"],
        ]
      : [
          [/stand allocation|stand services/i, "Stand services"],
          [/transport|freight/i, "Logistics"],
          [/production|fascia|print|banner|signage/i, "Production"],
          [/install/i, "Installation"],
          [/breakdown/i, "Breakdown"],
          [/venue/i, "Venue"],
        ];
  return rules.find(([pattern]) => pattern.test(title))?.[1] ?? "Other";
}
export const proofLimit = 4 * 1024 * 1024;
export function proofType(bytes: Uint8Array) {
  const starts = (...signature: number[]) => signature.every((b, i) => bytes[i] === b);
  if (starts(0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10)) return "image/png";
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (starts(37, 80, 68, 70, 45)) return "application/pdf";
  return null;
}
