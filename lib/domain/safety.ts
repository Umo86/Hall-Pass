import { z } from "zod";
import { can, hasFeature, opensEdition, type Actor } from "@/lib/authz";

export const safetyKinds = [
  "Risk assessment",
  "Method statement",
  "Event safety plan",
  "Fire safety",
  "First aid",
  "Site inspection",
  "Corrective action",
  "Contractor RAMS",
  "Public liability",
  "Employers’ liability",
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
  "Public liability": certificate,
  "Employers’ liability": certificate,
  "Contractor RAMS": ["Activity and scope", "Method and risk controls", "Checks and restrictions"],
  "Event safety plan": [
    "Scope, phases and responsibilities",
    "Arrangements and resources",
    "Contingencies and review",
  ],
  "Fire safety": [
    "Hazards and affected areas",
    "Prevention, detection and evacuation",
    "Checks and responsibilities",
  ],
  "First aid": [
    "Coverage and locations",
    "Facilities and personnel",
    "Escalation and communications",
  ],
  "Site inspection": ["Areas inspected", "Findings and checks", "Remedial actions and follow-up"],
  "Corrective action": ["Issue and source", "Immediate controls", "Action and evidence of closure"],
  "Risk assessment": [
    "Hazard and potential harm",
    "Existing controls",
    "Further controls and how they will be checked",
  ],
  "Method statement": [
    "Activity, build or breakdown phase, hazards, equipment and PPE",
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
  jobId: z.string().uuid().or(z.literal("")).optional(),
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
export type SafetyForm = z.infer<typeof safetyForm> & {
  supplier?: string | null;
  jobName?: string;
  grantId?: string;
  contractor?: string;
  requested?: boolean;
  attachment?: { path: string; name: string; sha256: string };
};
export const contractorKinds = [
  "Contractor RAMS",
  "Contractor certificate",
  "Insurance",
  "Public liability",
  "Employers’ liability",
] as const;
export const reminderDay = (days: number) =>
  [30, 7, 1, 0].includes(days) || (days < 0 && days % 7 === 0);
type Check = {
  status: string;
  contents: { reviewDate: string; requested?: boolean; supplier?: string | null };
};
export function holdReason(row: Check, through: string, supplier: string | null) {
  if (row.contents.supplier !== supplier) return "Supplier changed";
  if (row.status !== "approved" || row.contents.requested)
    return safetyState(row, through) === "Approved" ? "Review needed" : safetyState(row, through);
  return row.contents.reviewDate <= through ? "Review or renewal required by the job date" : null;
}
export function safetyAccess(actor: Actor, editionId: string) {
  const staff =
    actor.kind === "staff" &&
    opensEdition(actor, editionId) &&
    (hasFeature(actor, "onsite") || !!actor.safetyEnabled);
  const edit =
    staff &&
    (actor.role === "ops" || actor.role === "admin") &&
    (actor.safetyEnabled
      ? actor.overrides?.["events.edit"] !== false
      : can(actor, { type: "events.edit", editionId }));
  return { edit, view: edit || (staff && actor.role === "event_director") };
}
export function safetyState(row: Check, today: string) {
  if (row.contents.requested) return "Awaiting file";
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
