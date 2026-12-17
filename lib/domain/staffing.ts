import { demoOrg } from "@/lib/auth/department-demo";
import { can, opensEdition, type StaffActor } from "@/lib/authz";
import { teamAccess } from "./delivery";
import { safetyAccess } from "./safety";
export function allowedAlert(actor: StaffActor, event: string, link: string | null) {
  const area = link?.match(/^\/[^/]+\/(operations|marketing|safety)(?:[?#/]|$)/)?.[1];
  if (area === "safety") return safetyAccess(actor, event).view;
  if (area) return teamAccess(actor, event, area === "marketing" ? "marketing" : "ops").view;
  return opensEdition(actor, event);
}
export function director(actor: StaffActor, event: string) {
  return (
    opensEdition(actor, event) &&
    actor.role === "event_director" &&
    (!actor.area || actor.area === "senior management") &&
    actor.overrides?.["events.edit"] !== false &&
    (actor.organisationId === demoOrg ||
      can(actor, { type: "events.create" }) ||
      can(actor, { type: "events.edit", editionId: event }))
  );
}
export type Candidate = { id: string; name: string; team: string | null };
export function validStaffing(
  leads: Record<string, string>,
  reviewer: string | null,
  people: Candidate[],
  reviewers: string[],
) {
  return (
    Object.entries(leads).every(([team, id]) =>
      people.some((p) => p.id === id && p.team === team),
    ) &&
    (!reviewer || reviewers.includes(reviewer))
  );
}
export function canDecide(user: string, author: string, reviewer: string | null | undefined) {
  return user !== author && (reviewer === undefined || reviewer === user);
}
