import "server-only";
import { and, eq, isNull, notInArray } from "drizzle-orm";
import { db } from "@/lib/db/client";
import {
  events,
  editions,
  sponsors,
  sponsorEntitlements as lines,
  saleHandovers as work,
  signageItems as items,
} from "@/lib/db/schema";
import { artworkAction, benefitProgress, sponsorScopes } from "@/lib/domain/sponsor-portal";
import { can, hasFeature, type ExternalActor, type StaffActor } from "@/lib/authz";
import { editionIsReadOnly } from "@/lib/edition-lock";

export async function sponsorReports(actor: ExternalActor) {
  const reports = await Promise.all(
    sponsorScopes(actor).map((scope) => loadReport(actor.organisationId, scope)),
  );
  return reports.filter((r) => r !== null);
}
export async function previewSponsor(actor: StaffActor, editionId: string, sponsorId: string) {
  if (
    !hasFeature(actor, "sponsorship") ||
    !can(actor, { type: "sponsorship.sell", editionId }) ||
    !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(sponsorId)
  )
    return null;
  return loadReport(actor.organisationId, { editionId, sponsorId });
}
async function loadReport(
  org: string,
  { editionId, sponsorId }: { editionId: string; sponsorId: string },
) {
  const [info] = await db
    .select({
      company: sponsors.companyName,
      packageName: sponsors.packageName,
      packageId: sponsors.packageId,
      event: editions.name,
      start: editions.openStart,
      status: editions.status,
    })
    .from(sponsors)
    .innerJoin(editions, eq(editions.id, sponsors.editionId))
    .innerJoin(events, eq(events.id, editions.eventId))
    .where(
      and(
        eq(events.organisationId, org),
        eq(sponsors.editionId, editionId),
        eq(sponsors.id, sponsorId),
      ),
    );
  if (!info) return null;
  const [benefits, tasks, assets] = await Promise.all([
    info.packageId
      ? db
          .select({ description: lines.description, quantity: lines.quantity })
          .from(lines)
          .where(and(eq(lines.sponsorId, sponsorId), eq(lines.fromPackageId, info.packageId)))
          .orderBy(lines.description)
      : [],
    db
      .select({ benefit: work.benefit, status: work.status, due: work.due })
      .from(work)
      .where(
        and(
          eq(work.editionId, editionId),
          eq(work.source, "package"),
          eq(work.sourceId, sponsorId),
        ),
      ),
    db
      .select({
        name: items.name,
        ref: items.ref,
        status: items.status,
        file: items.currentArtworkVersionId,
        due: items.artworkDueOverride,
      })
      .from(items)
      .where(
        and(
          eq(items.editionId, editionId),
          eq(items.sponsorId, sponsorId),
          isNull(items.deletedAt),
          notInArray(items.kind, ["stand_design", "stand_panel"]),
        ),
      )
      .orderBy(items.artworkDueOverride, items.ref),
  ]);
  return {
    company: info.company,
    event: info.event,
    start: info.start,
    packageName: info.packageName,
    benefits: benefitProgress(benefits, tasks),
    assets: assets.map(({ name, ref, status, file, due }) => ({
      name,
      ref,
      due,
      action: artworkAction(status, !!file, editionIsReadOnly(info.status)),
    })),
  };
}
