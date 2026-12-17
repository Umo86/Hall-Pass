import { opensEdition, type StaffActor } from "@/lib/authz";
export function maySetUp(actor: StaffActor, editionId: string, departmentId: string) {
  return (
    opensEdition(actor, editionId) &&
    (actor.role === "admin" || (!!actor.managerScope && actor.departmentId === departmentId))
  );
}
type Brief = { checks: string[]; path: string; link: string };
const briefs: Record<string, Brief> = {
  sales: {
    checks: [
      "Set sponsorship packages, pricing and targets",
      "Confirm stand inventory and sales terms",
      "Define benefits, handover owners and due dates",
    ],
    path: "sponsorship",
    link: "Sales & sponsorship",
  },
  marketing: {
    checks: [
      "Schedule campaigns and audience launches",
      "Confirm artwork, branding and asset deadlines",
      "Review sponsor briefs and proof requirements",
    ],
    path: "marketing",
    link: "Marketing",
  },
  operations: {
    checks: [
      "Confirm venue dates, halls and locations",
      "Book suppliers and plan build and breakdown",
      "Confirm signage deadlines and installation briefs",
      "Check dependencies with Health and Safety",
    ],
    path: "setup",
    link: "Event setup",
  },
  content: {
    checks: [
      "Confirm themes, stages and programme slots",
      "Secure speakers, biographies and permissions",
      "Check sponsored sessions with Sales and Marketing",
      "Send AV, timings and stage plans to Operations",
    ],
    path: "calendar",
    link: "Event calendar",
  },
  administration: {
    checks: [
      "Confirm team access and department contacts",
      "Prepare registration, badges and accreditation",
      "Coordinate travel, accommodation and guest lists",
      "Circulate event contacts and briefing packs",
    ],
    path: "my-work",
    link: "Team tasks",
  },
  finance: {
    checks: [
      "Agree targets, budget and cost codes",
      "Confirm purchase orders and supplier payment dates",
      "Reconcile sponsor invoices and stand revenue",
    ],
    path: "reports",
    link: "Reports",
  },
  "health and safety": {
    checks: [
      "Assign competent reviewers and plan inspections",
      "Request contractor RAMS and insurance",
      "Confirm emergency, fire and first aid plans",
      "Review outstanding holds with Operations",
    ],
    path: "safety",
    link: "Event safety",
  },
  "senior management": {
    checks: [
      "Agree objectives, targets and escalation contacts",
      "Confirm departmental leads and approval routes",
      "Review delivery risks and opening decisions",
    ],
    path: "dashboard",
    link: "Dashboard",
  },
};
export function briefFor(name: string): Brief {
  const key = name.trim().toLowerCase().replace("&", "and");
  return Object.hasOwn(briefs, key)
    ? briefs[key]
    : {
        checks: [
          "Agree scope and owners",
          "Set milestones and dependencies",
          "Confirm handovers and readiness",
        ],
        path: "my-work",
        link: "Team tasks",
      };
}
export const additionalDepartments = ["Content", "Administration", "Finance", "Health and Safety"];
