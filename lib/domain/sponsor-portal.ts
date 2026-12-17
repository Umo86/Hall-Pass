import { activeGrants, SPONSOR_UPLOAD_STATUSES, type ExternalActor } from "@/lib/authz";

export function sponsorScopes(actor: ExternalActor, now = new Date()) {
  const scopes = new Map<string, { editionId: string; sponsorId: string }>();
  for (const g of activeGrants(actor, now)) {
    if (g.role === "sponsor" && g.scopeType === "sponsor" && g.scopeId)
      scopes.set(g.editionId + ":" + g.scopeId, { editionId: g.editionId, sponsorId: g.scopeId });
  }
  return [...scopes.values()];
}

export function benefitProgress(
  lines: { description: string; quantity: number }[],
  work: { benefit: string; status: string; due: string }[],
) {
  // Package scope checks and internal tasks are never customer benefits.
  return lines.map((line) => {
    const name = (line.quantity > 1 ? line.quantity + " × " : "") + line.description;
    const matches = work.filter((w) => w.benefit === name && w.status !== "cancelled");
    const done = matches.length > 0 && matches.every((w) => w.status === "delivered");
    const dates = matches.map((w) => w.due).sort();
    return {
      name,
      done,
      due: dates.at(-1) ?? null,
      status: done
        ? "Delivered"
        : matches.some((w) => w.status === "accepted" || w.status === "delivered")
          ? "In progress"
          : matches.length
            ? "Scheduled"
            : "Awaiting schedule",
    };
  });
}
export function artworkAction(status: string, hasFile: boolean, archived: boolean) {
  if (!archived && SPONSOR_UPLOAD_STATUSES.some((s) => s === status)) {
    if (status === "changes_requested") return "Update artwork";
    if (!hasFile) return "Upload artwork";
  }
  return hasFile ? "View artwork" : "View details";
}
