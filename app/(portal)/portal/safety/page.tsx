import { and, eq, desc, inArray } from "drizzle-orm";
import { requirePortalSession } from "@/lib/auth/actor";
import { activeContractors } from "@/lib/queries/safety";
import { db } from "@/lib/db/client";
import { editions, events, externalGrants as g, safetyRecords as r } from "@/lib/db/schema";
import { safetyState } from "@/lib/domain/safety";
import { todayInLondon } from "@/lib/today";
import { editionIsReadOnly } from "@/lib/edition-lock";
import { formatDate } from "@/lib/format";
import { SafetyUpload } from "@/components/safety-upload";
export default async function PortalSafety() {
  const s = await requirePortalSession();
  const grants = await db
    .select({ id: g.id, event: g.editionId })
    .from(g)
    .where(and(activeContractors(s.organisation.id), eq(g.userId, s.user.id)));
  const today = todayInLondon();
  const rows = grants.length
    ? (
        await db
          .selectDistinctOn([r.editionId, r.recordId], {
            entry: r,
            name: editions.name,
            status: editions.status,
          })
          .from(r)
          .innerJoin(editions, eq(editions.id, r.editionId))
          .innerJoin(events, eq(events.id, editions.eventId))
          .where(
            and(
              eq(events.organisationId, s.organisation.id),
              inArray(
                r.editionId,
                grants.map((g) => g.event),
              ),
            ),
          )
          .orderBy(r.editionId, r.recordId, desc(r.sequence))
      ).filter(({ entry: e }) =>
        grants.some((g) => g.id === e.contents.grantId && g.event === e.editionId),
      )
    : [];
  return (
    <div className="mx-auto max-w-3xl space-y-4 p-5">
      <h1 className="text-2xl font-semibold">Safety documents</h1>
      {!rows.length && (
        <p>No documents requested. Contact your event organiser if you expected a request.</p>
      )}
      {rows.map(({ entry: e, status, name }) => (
        <article
          key={e.id}
          className="grid gap-3 rounded-xl border bg-card p-5 text-sm wrap-anywhere"
        >
          <p>
            {name} · {e.contents.kind} · {safetyState(e, today)}
          </p>
          <h2 className="text-lg font-semibold">{e.contents.title}</h2>
          <p>
            {e.contents.requested ? "Due" : "Review or expiry"} {formatDate(e.contents.reviewDate)}
          </p>
          {e.comment && <p>Reviewer feedback · {e.comment}</p>}
          {e.contents.attachment && (
            <a className="underline" href={"/api/safety-file/" + e.id}>
              {e.contents.attachment.name}
            </a>
          )}
          {!editionIsReadOnly(status) && (e.contents.requested || e.status !== "pending") && (
            <SafetyUpload editionId={e.editionId} recordId={e.recordId} sequence={e.sequence} />
          )}
        </article>
      ))}
    </div>
  );
}
