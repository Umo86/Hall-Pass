import { and, sql } from "drizzle-orm";
import { notifications as n } from "@/lib/db/schema";
import type { Actor } from "@/lib/authz";
import { teamAccess } from "@/lib/domain/delivery";
import { safetyAccess } from "@/lib/domain/safety";

// Event scope is applied separately. Re-evaluate historical team links after a transfer.
export function notificationArea(actor: Actor) {
  if (actor.kind !== "staff" || actor.role === "admin") return undefined;
  const event = actor.editionIds?.[0] ?? "";
  return and(
    teamAccess(actor, event, "ops").view
      ? undefined
      : sql`coalesce(${n.link},'') !~ '^/[^/]+/operations([?#/]|$)'`,
    teamAccess(actor, event, "marketing").view
      ? undefined
      : sql`coalesce(${n.link},'') !~ '^/[^/]+/marketing([?#/]|$)'`,
    safetyAccess(actor, event).view
      ? undefined
      : sql`coalesce(${n.link},'') !~ '^/[^/]+/safety([?#/]|$)'`,
  );
}
