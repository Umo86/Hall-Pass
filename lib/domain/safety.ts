import { z } from "zod";
import { can, hasFeature, opensEdition, type Actor } from "@/lib/authz";

export const safetyKinds = [
  "Risk assessment",
  "Method statement",
  "Emergency plan",
  "Venue inspection",
  "Pre-opening check",
  "Incident",
  "Near miss",
  "Contractor certificate",
  "Insurance",
] as const;
const incident = [
  "Date, time and what happened",
  "Immediate response and escalation",
  "Corrective action, owner and follow-up",
];
const certificate = [
  "Contractor, issuer and reference",
  "Scope, coverage and conditions",
  "Checks, exceptions and renewal action",
];
export const prompts = {
  Incident: incident,
  "Near miss": incident,
  "Contractor certificate": certificate,
  Insurance: certificate,
  "Risk assessment": [
    "Hazard and potential harm",
    "Existing controls",
    "Further controls and how they will be checked",
  ],
  "Method statement": [
    "Activity, hazards and required equipment",
    "Safe sequence of work",
    "Supervision, stop conditions and emergency arrangements",
  ],
  "Emergency plan": [
    "Scenario and affected areas",
    "Response, communications and evacuation",
    "Roles, resources and rehearsal",
  ],
  "Venue inspection": [
    "Areas inspected and findings",
    "Checks performed",
    "Corrective actions and verification",
  ],
  "Pre-opening check": [
    "Areas, checks and outstanding concerns",
    "Evidence and checks performed",
    "Actions and reinspection before opening",
  ],
};
const value = z.string().trim().min(1).max(4000);
const rating = z.coerce.number().int().min(1).max(5);
const base = z.object({
  title: value.max(160),
  location: value.max(180),
  people: value.max(500),
  hazard: value,
  controls: value,
  actions: value,
  responsible: value.max(160),
  reviewDate: z.string().date(),
});
export const safetyForm = z.discriminatedUnion("kind", [
  base.extend({
    kind: z.literal("Risk assessment"),
    likelihood: rating,
    severity: rating,
    afterLikelihood: rating,
    afterSeverity: rating,
  }),
  base.extend({
    kind: z.enum(safetyKinds).exclude(["Risk assessment"]),
  }),
]);
export type SafetyForm = z.infer<typeof safetyForm>;
export function safetyAccess(actor: Actor, editionId: string) {
  const staff =
    actor.kind === "staff" && opensEdition(actor, editionId) && hasFeature(actor, "onsite");
  const edit =
    staff &&
    (actor.role === "ops" || actor.role === "admin") &&
    can(actor, { type: "events.edit", editionId });
  return { edit, view: edit || (staff && actor.role === "event_director") };
}
export function safetyState(
  row: { status: string; contents: { reviewDate: string } },
  today: string,
) {
  return row.status === "returned"
    ? "Changes requested"
    : row.status === "pending"
      ? "Awaiting review"
      : row.contents.reviewDate <= today
        ? "Review due"
        : "Approved";
}
export function riskScores(form: SafetyForm) {
  return form.kind === "Risk assessment"
    ? {
        initial: form.likelihood * form.severity,
        residual: form.afterLikelihood * form.afterSeverity,
      }
    : null;
}
