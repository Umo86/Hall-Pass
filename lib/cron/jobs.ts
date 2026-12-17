import { appUrl } from "@/lib/app-url";
import "server-only";
import { reminderDay } from "@/lib/domain/safety";
import { parseFeatures } from "@/lib/authz";
import { memberSeesEditionSql } from "@/lib/users/active";
import { safetyRecords as safety } from "@/lib/db/schema";
import {
  desc,
  and,
  count,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  max,
  or,
  sql,
} from "drizzle-orm";
import { s3Delete, s3Enabled, s3List } from "@/lib/storage";
import { revokeSessionsTx } from "@/lib/auth/accounts";
import { db, type Db, type Tx } from "@/lib/db/client";
import { moveTokenSet } from "@/lib/db/urls";
import {
  approvalInstances,
  auditLog,
  authRateLimit,
  authSession,
  authVerification,
  documents,
  editions,
  events,
  exhibitors,
  memberships,
  organisations,
  reminderLog,
  signageItems,
  notifications,
  standSubmissions,
  users,
} from "@/lib/db/schema";
import { artworkDue, diffDaysIso, standDesignDue } from "@/lib/deadlines";
import { editionForDeadlines } from "@/lib/queries/editions";
import { dueTaskCounts } from "@/lib/queries/tasks";
import { notify } from "@/lib/notify";
import { sendEmail } from "@/lib/email/send";
import { renderNotificationEmail } from "@/lib/email/template";
import { brandName, standsEnabled } from "@/lib/config";
import { editionIsReadOnly } from "@/lib/edition-lock";
import { writeAudit } from "@/lib/audit";
import { activeMembership } from "@/lib/users/active";
import { editionScope, type EditionScope } from "@/lib/authz";
import { editionScopeSql } from "@/lib/queries/edition-scope";
import { accessEndPlan, londonDateOfAccessEnd } from "@/lib/access";
import { signoffsWaitingOn, stopSigningTx, strandedDepartmentSignoffs } from "@/lib/users/manage";
import { departmentNames, syncDepartmentSteps } from "@/lib/domain/departments";
import { formatDate } from "@/lib/format";
import { itemPath } from "@/lib/edition-path";
import { todayInLondon } from "@/lib/today";
import {
  dueReminderTitle,
  overdueDigestLines,
  overdueDigestText,
  soleEditionId,
} from "@/lib/domain/notifications-digest";
import { settleStaleApprovalNotifications } from "@/lib/domain/notifications";

export type JobResult = { job: string; sent: number; skipped: number };

type ReminderTarget =
  "approval_instance" | "signage_item" | "exhibitor" | "document" | "membership";
type ReminderKind =
  | "minus7"
  | "minus2"
  | "due"
  | "overdue"
  | "escalation"
  | "chaser"
  | "expiry"
  | "print_due"
  | "delivery_due"
  | "install_due"
  | "order_by_due";

/**
 * Record a send; returns false when it already happened (idempotency). Pass
 * the transaction that writes the notification so both commit together.
 */
async function recordSend(
  targetType: ReminderTarget,
  targetId: string,
  kind: ReminderKind,
  today: string,
  exec: Db | Tx = db,
): Promise<boolean> {
  const rows = await exec
    .insert(reminderLog)
    .values({ targetType, targetId, kind, sentOn: today })
    .onConflictDoNothing()
    .returning();
  return rows.length > 0;
}

/** Active staff of these roles with the events they work on (Users → Events). */
async function staffByRoles(
  organisationId: string,
  roles: (typeof memberships.$inferSelect)["role"][],
): Promise<{ userId: string; scope: EditionScope }[]> {
  const rows = await db
    .select({
      userId: memberships.userId,
      role: memberships.role,
      editionIds: memberships.editionIds,
    })
    .from(memberships)
    .where(
      and(
        eq(memberships.organisationId, organisationId),
        inArray(memberships.role, roles),
        activeMembership(),
      ),
    );
  return rows.map((r) => ({ userId: r.userId, scope: editionScope(r) }));
}

/** People grouped by the same events (null = every event), for messages built per scope. */
function byScope<T extends { scope: EditionScope }>(
  people: readonly T[],
): { scope: EditionScope; people: T[] }[] {
  const groups = new Map<string, { scope: EditionScope; people: T[] }>();
  for (const p of people) {
    const key = p.scope === null ? "*" : [...p.scope].sort().join(",");
    const g = groups.get(key) ?? { scope: p.scope, people: [] };
    g.people.push(p);
    groups.set(key, g);
  }
  return [...groups.values()];
}

const inScope = (scope: EditionScope, editionId: string | null | undefined) =>
  scope === null || (editionId != null && scope.includes(editionId));

async function staffUserIdsByRoles(
  organisationId: string,
  roles: (typeof memberships.$inferSelect)["role"][],
) {
  const rows = await db
    .select({ userId: memberships.userId })
    .from(memberships)
    .where(
      and(
        eq(memberships.organisationId, organisationId),
        inArray(memberships.role, roles),
        activeMembership(),
      ),
    );
  return rows.map((r) => r.userId);
}

type PendingRow = {
  instance: typeof approvalInstances.$inferSelect;
  ref: string;
  link: string;
  editionId: string;
  organisationId: string;
  ownerUserId: string | null;
  assigneeIds: string[];
};

/** Pending instances joined to their entity, with resolved assignees. */
async function pendingWithContext(): Promise<PendingRow[]> {
  const pending = await db
    .select()
    .from(approvalInstances)
    .where(eq(approvalInstances.status, "pending"));
  const out: PendingRow[] = [];
  for (const instance of pending) {
    if (instance.entityType === "signage_item") {
      const { loadItemBundle, resolveAssigneeUserIds } = await import("@/lib/domain/signage");
      const bundle = await loadItemBundle(db, instance.entityId);
      if (!bundle) continue;
      // Deleted, held and archived items take no reminders or escalations.
      if (bundle.item.deletedAt || bundle.item.status === "on_hold") continue;
      if (editionIsReadOnly(bundle.edition.status)) continue;
      out.push({
        instance,
        ref: bundle.item.ref,
        link: `${itemPath(bundle.edition.code, bundle.item)}?tab=artwork`,
        editionId: bundle.edition.id,
        organisationId: bundle.organisation.id,
        ownerUserId: bundle.item.ownerUserId,
        assigneeIds: await resolveAssigneeUserIds(
          db,
          bundle.organisation.id,
          bundle.edition.id,
          bundle.venue.id,
          bundle.item,
          instance,
        ),
      });
    } else {
      if (!standsEnabled) continue;
      const { loadStandBundle } = await import("@/lib/domain/stand");
      const { resolveAssigneeUserIds } = await import("@/lib/domain/signage");
      const bundle = await loadStandBundle(db, instance.entityId);
      if (!bundle) continue;
      out.push({
        instance,
        ref: bundle.sub.ref,
        link: `/${bundle.edition.code}/stands/${bundle.sub.ref}`,
        editionId: bundle.edition.id,
        organisationId: bundle.organisation.id,
        ownerUserId: bundle.sub.createdBy,
        assigneeIds: await resolveAssigneeUserIds(
          db,
          bundle.organisation.id,
          bundle.edition.id,
          bundle.venue.id,
          null,
          instance,
        ),
      });
    }
  }
  return out;
}

/**
 * Job 1 — approval reminders: one per step at due−7, due−2 and on the day,
 * then a single daily digest per person for everything overdue ("You have 5
 * sign-offs overdue (oldest 21 days)") instead of one message per step.
 * Idempotent per day through the reminder log (every overdue step is logged
 * once a day; a person gets the digest when any of theirs was logged today).
 */
export async function approvalReminders(today: string): Promise<JobResult> {
  let sent = 0;
  let skipped = 0;
  const rows = await pendingWithContext();
  const overdueRows: PendingRow[] = [];
  const freshOverdue = new Set<string>();
  for (const row of rows) {
    const { instance } = row;
    if (!instance.dueAt) continue;
    const dueIso = londonDate(instance.dueAt);
    const diff = diffDaysIso(dueIso, today); // positive = due in the future
    if (diff < 0) {
      overdueRows.push(row);
      if (await recordSend("approval_instance", instance.id, "overdue", today)) {
        freshOverdue.add(instance.id);
      }
      continue;
    }
    const kind: "minus7" | "minus2" | "due" | null =
      diff === 7 ? "minus7" : diff === 2 ? "minus2" : diff === 0 ? "due" : null;
    if (!kind) continue;
    if (!(await recordSend("approval_instance", instance.id, kind, today))) {
      skipped++;
      continue;
    }
    await db.transaction(async (tx) => {
      await notify(tx, {
        userIds: row.assigneeIds,
        kind: "approval_reminder",
        title: dueReminderTitle(kind, instance.stepNameSnapshot, row.ref),
        body: `The ${instance.stepNameSnapshot} step is waiting on you.`,
        link: row.link,
        entityType: instance.entityType,
        entityId: instance.entityId,
      });
    });
    sent++;
  }

  // One overdue digest per person (only on the first run of the day).
  const lines = overdueDigestLines(
    overdueRows.map((r) => ({
      instanceId: r.instance.id,
      ref: r.ref,
      dueIso: londonDate(r.instance.dueAt!),
      assigneeIds: r.assigneeIds,
      editionId: r.editionId,
    })),
    today,
  );
  const external = await externalUserIds(lines.map((l) => l.userId));
  for (const line of lines) {
    if (!line.instanceIds.some((id) => freshOverdue.has(id))) {
      skipped++;
      continue;
    }
    const { title, body } = overdueDigestText(line);
    await db.transaction(async (tx) => {
      await notify(tx, {
        userIds: [line.userId],
        kind: "approval_reminder",
        title,
        body,
        link: external.has(line.userId) ? "/portal/approvals" : "/approvals?overdue=1",
        // All in one event: kept with it (hidden if they're later taken off it).
        editionId: line.editionId,
      });
    });
    sent++;
  }
  return { job: "approval_reminders", sent, skipped };
}

/** The London calendar date of a timestamp. */
function londonDate(at: Date): string {
  return todayInLondon(at);
}

/** Of these people, partners: no team membership (never the users.is_external flag). */
async function externalUserIds(ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await db
    .selectDistinct({ userId: memberships.userId })
    .from(memberships)
    .where(inArray(memberships.userId, ids));
  const members = new Set(rows.map((r) => r.userId));
  return new Set(ids.filter((id) => !members.has(id)));
}

/**
 * Job 1b — settle "Please sign off" notifications whose step ended
 * somewhere that doesn't settle them itself (a new version, a hold, a
 * delete). Decisions and delegations settle theirs straight away.
 */
export async function staleApprovalNotifications(today: string): Promise<JobResult> {
  void today;
  const { records, settled } = await settleStaleApprovalNotifications(db);
  return { job: "stale_approval_notifications", sent: settled, skipped: records };
}

/** Job 2 — escalation of instances overdue by escalate_after_days. */
export async function escalation(today: string): Promise<JobResult> {
  let sent = 0;
  let skipped = 0;
  const rows = await pendingWithContext();
  for (const row of rows) {
    const { instance } = row;
    if (!instance.dueAt || instance.escalatedAt) continue;
    const dueIso = instance.dueAt.toISOString().slice(0, 10);
    const overdueDays = -diffDaysIso(dueIso, today);
    const [org] = await db
      .select()
      .from(organisations)
      .where(eq(organisations.id, row.organisationId));
    const threshold = org?.settings.escalate_after_days ?? 2;
    if (overdueDays < threshold) continue;
    if (!(await recordSend("approval_instance", instance.id, "escalation", today))) {
      skipped++;
      continue;
    }
    const admins = await staffUserIdsByRoles(row.organisationId, ["admin"]);
    const recipients = [...new Set([...admins, ...(row.ownerUserId ? [row.ownerUserId] : [])])];
    await db.transaction(async (tx) => {
      await tx
        .update(approvalInstances)
        .set({ escalatedAt: new Date(), escalatedTo: recipients })
        .where(eq(approvalInstances.id, instance.id));
      await notify(tx, {
        userIds: recipients,
        kind: "escalation",
        title: `Escalated: ${instance.stepNameSnapshot} on ${row.ref} is ${overdueDays} days overdue`,
        body: `Assigned to ${
          instance.assignedUserId
            ? "a named person"
            : instance.assignedDepartmentId
              ? "their department"
              : (instance.assignedRole ?? "a named person")
        }; no decision since ${dueIso}.`,
        link: row.link,
        // Users → Events: nobody who can't open the event is told.
        scope: { organisationId: row.organisationId, editionId: row.editionId },
      });
      await writeAudit(tx, {
        organisationId: row.organisationId,
        editionId: row.editionId,
        actorType: "cron",
        entityType: instance.entityType,
        entityId: instance.entityId,
        action: "escalate",
        summary: `${instance.stepNameSnapshot} on ${row.ref} escalated after ${overdueDays} days overdue`,
      });
    });
    sent++;
  }
  return { job: "escalation", sent, skipped };
}

/**
 * Job 3 — artwork chasers for items still waiting on artwork (or with
 * artwork that was never submitted): 7 and 2 days before the due date, on
 * the day, then weekly while overdue. Closed or finished shows are skipped.
 */
export function artworkChaseDay(diffDays: number): boolean {
  if (diffDays > 0) return diffDays === 7 || diffDays === 2;
  return diffDays % 7 === 0; // due day (0), then -7, -14 …
}

export async function missingArtwork(today: string): Promise<JobResult> {
  let sent = 0;
  let skipped = 0;
  const items = await db
    .select({ item: signageItems, edition: editions })
    .from(signageItems)
    .innerJoin(editions, eq(signageItems.editionId, editions.id))
    .where(
      and(
        inArray(signageItems.status, ["draft", "awaiting_artwork"]),
        isNull(signageItems.deletedAt),
      ),
    );
  const deadlineCache = new Map<string, Awaited<ReturnType<typeof editionForDeadlines>>>();
  for (const { item, edition } of items) {
    if (!item.ownerUserId) continue;
    if (editionIsReadOnly(edition.status) || edition.breakdownEnd < today) continue;
    if (!deadlineCache.has(item.editionId)) {
      deadlineCache.set(item.editionId, await editionForDeadlines(item.editionId));
    }
    const ed = deadlineCache.get(item.editionId);
    if (!ed) continue;
    const due = artworkDue({ artworkDueOverride: item.artworkDueOverride }, ed);
    if (!due) continue;
    const diff = diffDaysIso(due, today);
    if (!artworkChaseDay(diff)) continue;
    if (!(await recordSend("signage_item", item.id, "chaser", today))) {
      skipped++;
      continue;
    }
    const hasArtwork = Boolean(item.currentArtworkVersionId);
    const when =
      diff < 0
        ? `overdue (was due ${formatDate(due)})`
        : diff === 0
          ? "due today"
          : `due in ${diff} days`;
    await db.transaction(async (tx) => {
      await notify(tx, {
        userIds: [item.ownerUserId!],
        kind: "artwork_chaser",
        title: hasArtwork
          ? `Artwork ready but not sent for sign-off: ${item.ref}`
          : `Artwork ${when}: ${item.ref}`,
        body: hasArtwork
          ? `${item.name} has artwork uploaded — submit it for review (${when}).`
          : `${item.name} has no artwork yet.`,
        link: `${itemPath(edition.code, item)}?tab=artwork`,
        entityType: "signage_item",
        entityId: item.id,
      });
    });
    sent++;
  }
  return { job: "missing_artwork", sent, skipped };
}

/** Job 4 — stand design chasers for space-only exhibitors not yet submitted. */
export async function standChasers(today: string): Promise<JobResult> {
  let sent = 0;
  let skipped = 0;
  const rows = await db
    .select({ exhibitor: exhibitors, sub: standSubmissions, edition: editions })
    .from(exhibitors)
    .innerJoin(editions, eq(exhibitors.editionId, editions.id))
    .leftJoin(standSubmissions, eq(standSubmissions.exhibitorId, exhibitors.id))
    .where(eq(exhibitors.standType, "space_only"));

  const deadlineCache = new Map<string, Awaited<ReturnType<typeof editionForDeadlines>>>();
  for (const row of rows) {
    const status = row.sub?.status ?? "not_submitted";
    if (status !== "not_submitted") continue;
    if (!deadlineCache.has(row.edition.id)) {
      deadlineCache.set(row.edition.id, await editionForDeadlines(row.edition.id));
    }
    const ed = deadlineCache.get(row.edition.id);
    if (!ed) continue;
    const due = standDesignDue(ed);
    if (!due) continue;
    const diff = diffDaysIso(due, today);
    const shouldChase =
      diff === 14 || diff === 7 || diff === 2 || diff === 0 || (diff < 0 && -diff % 7 === 0);
    if (!shouldChase) continue;
    if (!(await recordSend("exhibitor", row.exhibitor.id, "chaser", today))) {
      skipped++;
      continue;
    }
    const subject =
      diff < 0
        ? `Stand design overdue — ${row.edition.name} (stand ${row.exhibitor.standNumber})`
        : `Stand design due ${diff === 0 ? "today" : `in ${diff} days`} — ${row.edition.name}`;
    const bodyText = `Your stand design for ${row.edition.name} (stand ${row.exhibitor.standNumber}) has not been submitted. Designs were due ${due}. Submit plans, elevations, RAMS and insurance through the portal.`;
    const base = appUrl();
    const { html, text } = await renderNotificationEmail({
      brandName,
      title: subject,
      bodyText,
      ctaLabel: "Open the exhibitor portal",
      ctaUrl: `${base}/portal/submission`,
    });
    const recipients = [row.exhibitor.contactEmail].filter((x): x is string => Boolean(x));
    if (row.exhibitor.contractorId) {
      const [contractor] = await db.execute<{ email: string | null }>(
        sql`SELECT email FROM contractors WHERE id = ${row.exhibitor.contractorId}`,
      );
      if (contractor?.email) recipients.push(contractor.email);
    }
    for (const to of recipients) {
      await sendEmail({
        to,
        subject,
        html,
        text,
        template: "stand_chaser",
        entityType: "exhibitor",
        entityId: row.exhibitor.id,
      });
    }
    // Copy ops in-app.
    const orgId = (
      await db.execute<{ organisation_id: string }>(
        sql`SELECT organisation_id FROM venues WHERE id = ${row.edition.venueId}`,
      )
    )[0]?.organisation_id;
    if (orgId) {
      const ops = await staffUserIdsByRoles(orgId, ["ops"]);
      await db.transaction(async (tx) => {
        await notify(tx, {
          userIds: ops,
          kind: "stand_chaser_copy",
          title: `Chased: ${row.exhibitor.companyName} (stand ${row.exhibitor.standNumber})`,
          body: subject,
          link: `/${row.edition.code}/stands`,
          scope: { organisationId: orgId, editionId: row.edition.id },
        });
      });
    }
    sent++;
  }
  return { job: "stand_chasers", sent, skipped };
}

/** Job 5 — insurance documents expiring before the edition's build end. */
export async function documentExpiry(today: string): Promise<JobResult> {
  let sent = 0;
  let skipped = 0;
  const docs = await db
    .select({ doc: documents, edition: editions })
    .from(documents)
    .innerJoin(editions, eq(documents.editionId, editions.id))
    .where(eq(documents.docType, "insurance_pl"));
  for (const { doc, edition } of docs) {
    if (!doc.expiresAt || doc.expiresAt >= edition.buildEnd) continue;
    // Once per document, ever.
    const existing = await db
      .select()
      .from(reminderLog)
      .where(
        and(
          eq(reminderLog.targetType, "document"),
          eq(reminderLog.targetId, doc.id),
          eq(reminderLog.kind, "expiry"),
        ),
      );
    if (existing.length > 0) {
      skipped++;
      continue;
    }
    await recordSend("document", doc.id, "expiry", today);
    const orgId = doc.organisationId;
    const ops = await staffUserIdsByRoles(orgId, ["ops", "admin"]);
    await db.transaction(async (tx) => {
      await notify(tx, {
        userIds: ops,
        kind: "document_expiry",
        title: `Insurance expires before the event: ${doc.fileName}`,
        body: `Expires ${doc.expiresAt} — build ends ${edition.buildEnd}.`,
        link: `/${edition.code}/stands`,
        scope: { organisationId: orgId, editionId: edition.id },
      });
    });
    sent++;
  }
  return { job: "document_expiry", sent, skipped };
}

/** Job 6 — daily digest to ops and admin; skipped when nothing is happening. */
export async function dailyDigest(today: string): Promise<JobResult> {
  let sent = 0;
  const orgs = await db.select().from(organisations);
  // Loaded once for every organisation (it resolves each step's assignees).
  const pending = await pendingWithContext();
  for (const org of orgs) {
    // Users → Events: one digest per set of events, about those events only
    // (everyone without a list shares the whole organisation's, as before).
    const groups = byScope(await staffByRoles(org.id, ["ops", "admin"]));
    for (const group of groups.length > 0 ? groups : [{ scope: null, people: [] }]) {
      const orgPending = pending.filter(
        (p) => p.organisationId === org.id && inScope(group.scope, p.editionId),
      );
      const overdue = orgPending.filter(
        (p) => p.instance.dueAt && p.instance.dueAt.toISOString().slice(0, 10) < today,
      );
      const yesterday = new Date(new Date(`${today}T00:00:00Z`).getTime() - 86_400_000);
      const [{ n: activity }] = await db
        .select({ n: count() })
        .from(auditLog)
        .where(
          and(
            eq(auditLog.organisationId, org.id),
            gte(auditLog.createdAt, yesterday),
            editionScopeSql(group.scope, auditLog.editionId, { allowNull: true }),
          ),
        );
      if (Number(activity) === 0 && overdue.length === 0) continue; // nothing to say

      const recipients = group.people.map((p) => p.userId);
      const title = `Daily digest — ${orgPending.length} open sign-offs, ${overdue.length} overdue`;
      const body = [
        `Open sign-offs: ${orgPending.length}`,
        `Overdue: ${overdue.length}`,
        overdue
          .slice(0, 5)
          .map((o) => ` · ${o.ref} — ${o.instance.stepNameSnapshot}`)
          .join("\n"),
        `Activity in the last day: ${activity} change(s)`,
      ]
        .filter(Boolean)
        .join("\n");
      await db.transaction(async (tx) => {
        await notify(tx, {
          userIds: recipients,
          kind: "daily_digest",
          title,
          body,
          link: "/approvals",
          // Every open sign-off it counts is in one event: kept with it.
          editionId: soleEditionId(orgPending.map((p) => p.editionId)),
        });
      });
      sent++;
    }
  }
  return { job: "daily_digest", sent, skipped: 0 };
}

/**
 * Job 7 — one morning reminder per person with tasks due today or overdue.
 * Idempotent per day: skipped when they already had one in the last 20 hours.
 */
export async function taskReminders(today: string): Promise<JobResult> {
  // The same count as My Work (overdue + due today, top-level tasks, a late
  // subtask counting its task), per person per organisation.
  const counts = await dueTaskCounts({ today });
  const perUser = new Map<string, number>();
  for (const c of counts) {
    const n = c.overdue + c.dueToday;
    if (n > 0) perUser.set(c.userId, (perUser.get(c.userId) ?? 0) + n);
  }
  const due = [...perUser].map(([userId, n]) => ({ userId, n }));
  let sent = 0;
  let skipped = 0;
  const since = new Date(Date.now() - 20 * 3_600_000);
  for (const { userId, n } of due) {
    const [already] = await db
      .select({ id: notifications.id })
      .from(notifications)
      .where(
        and(
          eq(notifications.userId, userId),
          eq(notifications.kind, "task_reminder"),
          gte(notifications.createdAt, since),
        ),
      )
      .limit(1);
    if (already) {
      skipped++;
      continue;
    }
    const count_ = Number(n);
    await db.transaction(async (tx) => {
      await notify(tx, {
        userIds: [userId],
        kind: "task_reminder",
        title: `You have ${count_} task${count_ === 1 ? "" : "s"} due or overdue`,
        link: "/my-work",
      });
    });
    sent++;
  }
  return { job: "task_reminders", sent, skipped };
}

/** Which reminder each item still needs, from its status. */
const BEFORE_PRINT = [
  "draft",
  "awaiting_artwork",
  "in_review",
  "changes_requested",
  "approved",
  "approved_with_conditions",
];
const BEFORE_DELIVERY = [...BEFORE_PRINT, "in_production"];
const BEFORE_INSTALL = [...BEFORE_DELIVERY, "delivered"];

type DateReminder = {
  kind: "print_due" | "delivery_due" | "install_due" | "order_by_due";
  due: string;
  what: string;
  /** Who gets it besides the owner. */
  extraRoles: (typeof memberships.$inferSelect)["role"][];
  tab: string;
};

/** The confirmation step that already carries a date, so it is reminded by approvalReminders. */
const STEP_FOR_KIND: Record<DateReminder["kind"], string | null> = {
  print_due: "Sent to print",
  delivery_due: "Delivered",
  install_due: "Installed",
  order_by_due: null,
};

/**
 * Job 8 — print, delivery, install and order-by dates: a week and two days
 * ahead, on the day, then weekly while overdue (same rhythm as artwork).
 * Owner always; Operations for delivery and install; Sales for order-by.
 *
 * Only an item's own dates are chased here. Show-level deadlines are on the
 * dashboard and calendar; chasing them per item would send one message per
 * item for the same date. And once the matching confirmation step is
 * pending, approvalReminders already chases its due date, so this job
 * steps back rather than doubling up.
 */
export async function dateReminders(today: string): Promise<JobResult> {
  let sent = 0;
  let skipped = 0;
  const items = await db
    .select({ item: signageItems, edition: editions, organisationId: events.organisationId })
    .from(signageItems)
    .innerJoin(editions, eq(signageItems.editionId, editions.id))
    .innerJoin(events, eq(editions.eventId, events.id))
    .where(
      and(
        isNull(signageItems.deletedAt),
        inArray(signageItems.kind, ["signage", "sponsorship_item", "stand_panel"]),
        sql`${signageItems.status} NOT IN ('on_hold', 'closed', 'rejected')`,
        sql`${editions.status} NOT IN ('archived')`,
        gte(editions.breakdownEnd, today),
      ),
    );
  if (items.length === 0) return { job: "date_reminders", sent, skipped };
  // Pending confirmation steps in the current run: "<item>:<step>".
  const pendingSteps = new Set(
    (
      await db
        .select({
          entityId: approvalInstances.entityId,
          runNumber: approvalInstances.runNumber,
          step: approvalInstances.stepNameSnapshot,
        })
        .from(approvalInstances)
        .where(
          and(
            eq(approvalInstances.entityType, "signage_item"),
            inArray(
              approvalInstances.entityId,
              items.map((r) => r.item.id),
            ),
            eq(approvalInstances.status, "pending"),
            eq(approvalInstances.stepKindSnapshot, "confirmation"),
          ),
        )
    ).map((p) => `${p.entityId}:${p.runNumber}:${p.step}`),
  );
  const roleCache = new Map<string, string[]>();
  const usersFor = async (organisationId: string, roles: DateReminder["extraRoles"]) => {
    const key = `${organisationId}:${roles.join(",")}`;
    if (!roleCache.has(key)) {
      roleCache.set(key, roles.length ? await staffUserIdsByRoles(organisationId, roles) : []);
    }
    return roleCache.get(key)!;
  };
  for (const { item, edition, organisationId } of items) {
    if (editionIsReadOnly(edition.status)) continue;
    const wanted: DateReminder[] = [];
    const sponsorship = item.kind === "sponsorship_item";
    if (sponsorship && !item.soldAt && item.orderByDate) {
      wanted.push({
        kind: "order_by_due",
        due: item.orderByDate,
        what: "Order-by date",
        extraRoles: ["sales"],
        tab: "details",
      });
    }
    if (BEFORE_PRINT.includes(item.status) && item.printDeadline) {
      wanted.push({
        kind: "print_due",
        due: item.printDeadline,
        what: "Print deadline",
        extraRoles: [],
        tab: "artwork",
      });
    }
    if (BEFORE_DELIVERY.includes(item.status) && item.deliveryDate) {
      wanted.push({
        kind: "delivery_due",
        due: item.deliveryDate,
        what: "Delivery",
        extraRoles: ["ops"],
        tab: "artwork",
      });
    }
    if (BEFORE_INSTALL.includes(item.status) && item.installDate) {
      wanted.push({
        kind: "install_due",
        due: item.installDate,
        what: "Install",
        extraRoles: ["ops"],
        tab: "artwork",
      });
    }
    for (const r of wanted) {
      const step = STEP_FOR_KIND[r.kind];
      if (step && pendingSteps.has(`${item.id}:${item.currentRunNumber}:${step}`)) continue;
      const diff = diffDaysIso(r.due, today);
      if (!artworkChaseDay(diff)) continue;
      const recipients = [
        ...new Set([item.ownerUserId, ...(await usersFor(organisationId, r.extraRoles))]),
      ].filter((id): id is string => Boolean(id));
      if (recipients.length === 0) continue;
      const when =
        diff < 0
          ? `overdue (was ${formatDate(r.due)})`
          : diff === 0
            ? "today"
            : `in ${diff} days (${formatDate(r.due)})`;
      const state =
        sponsorship && r.kind === "order_by_due"
          ? "not sold yet"
          : `status: ${item.status.replace(/_/g, " ")}`;
      // The log row and the notification commit together, so a failed send
      // is tried again next run instead of being marked done.
      const didSend = await db.transaction(async (tx) => {
        if (!(await recordSend("signage_item", item.id, r.kind, today, tx))) return false;
        await notify(tx, {
          userIds: recipients,
          kind: "date_reminder",
          title: `${r.what} ${when}: ${item.ref}`,
          body: `${item.name} — ${state}.`,
          link: `${itemPath(edition.code, item)}?tab=${r.tab}`,
          entityType: "signage_item",
          entityId: item.id,
        });
        return true;
      });
      if (didSend) sent++;
      else skipped++;
    }
  }
  return { job: "date_reminders", sent, skipped };
}

/**
 * Job 9 — artwork objects nobody recorded (an upload that was signed but
 * never completed, or a browser that closed before the version row was
 * written) are removed from the bucket after a day, so they cannot eat the
 * free allowance. Only the artwork/ prefix; everything else is written by
 * the server and recorded in the same request.
 * It never runs while the database is being moved (MOVE_DATABASE_TOKEN set
 * and not "off"), nor against a database with no artwork versions at all
 * (an empty or half-copied database would make every real file look
 * orphaned).
 */
export async function orphanArtworkSweep(today: string): Promise<JobResult> {
  let sent = 0; // objects removed
  let skipped = 0; // objects kept
  if (moveTokenSet(process.env) || !s3Enabled()) {
    return { job: "orphan_artwork_sweep", sent, skipped };
  }
  const { artworkVersions } = await import("@/lib/db/schema");
  const anyArtwork = await db.select({ id: artworkVersions.id }).from(artworkVersions).limit(1);
  if (anyArtwork.length === 0) return { job: "orphan_artwork_sweep", sent, skipped };
  const cutoff = new Date(`${today}T00:00:00Z`).getTime() - 24 * 60 * 60 * 1000;
  let cursor: string | undefined;
  do {
    const page = await s3List("artwork/", cursor);
    const old = page.objects.filter((o) => o.lastModified.getTime() < cutoff);
    if (old.length > 0) {
      const paths = old.map((o) => o.key.slice("artwork/".length));
      const referenced = new Set<string>();
      const rows = await db
        .select({ filePath: artworkVersions.filePath, previewPath: artworkVersions.previewPath })
        .from(artworkVersions)
        .where(
          or(inArray(artworkVersions.filePath, paths), inArray(artworkVersions.previewPath, paths)),
        );
      for (const r of rows) {
        referenced.add(r.filePath);
        if (r.previewPath) referenced.add(r.previewPath);
      }
      for (const p of paths) {
        if (referenced.has(p)) {
          skipped++;
          continue;
        }
        try {
          await s3Delete("artwork", p);
          sent++;
        } catch (err) {
          console.error("orphan sweep: could not delete", p, err);
          skipped++;
        }
      }
    }
    skipped += page.objects.length - old.length;
    cursor = page.nextCursor;
  } while (cursor);
  return { job: "orphan_artwork_sweep", sent, skipped };
}

/**
 * Who looks after this person's access: the organisation's super admins and
 * the managers whose scope covers them (active people only).
 */
async function accessOverseers(
  exec: Db | Tx,
  person: { userId: string; organisationId: string; departmentId: string | null },
): Promise<{ userId: string; scope: EditionScope }[]> {
  const rows = await exec
    .select({
      userId: memberships.userId,
      role: memberships.role,
      managerScope: memberships.managerScope,
      departmentId: memberships.departmentId,
      editionIds: memberships.editionIds,
    })
    .from(memberships)
    .where(and(eq(memberships.organisationId, person.organisationId), activeMembership()));
  return rows
    .filter(
      (r) =>
        r.userId !== person.userId &&
        (r.role === "admin" ||
          r.managerScope === "everyone" ||
          (r.managerScope === "department" &&
            person.departmentId != null &&
            r.departmentId === person.departmentId)),
    )
    .map((r) => ({ userId: r.userId, scope: editionScope(r) }));
}

async function accessOverseerIds(
  exec: Db | Tx,
  person: { userId: string; organisationId: string; departmentId: string | null },
): Promise<string[]> {
  return (await accessOverseers(exec, person)).map((o) => o.userId);
}

/**
 * Job — access end dates (Users v2). Access itself stops at read time the
 * moment the end date passes; this records "Access ended" once per person,
 * hands sign-offs naming them back to each department where someone else
 * can sign (stopSigningTx), re-routes department sign-offs away from them,
 * tells super admins and their managers about sign-offs still waiting on
 * them by name, and warns those same people a week before an end date.
 */
export async function endExpiredAccess(today: string, now = new Date()): Promise<JobResult> {
  const rows = await db
    .select({
      m: memberships,
      email: users.email,
      name: users.fullName,
    })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(isNotNull(memberships.accessEndsAt));
  if (rows.length === 0) return { job: "access_end", sent: 0, skipped: 0 };
  const recorded = await db
    .select({ id: auditLog.entityId, at: max(auditLog.createdAt) })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.entityType, "membership"),
        inArray(
          auditLog.entityId,
          rows.map((r) => r.m.id),
        ),
        sql`${auditLog.after}->>'accessEnded' = 'true'`,
      ),
    )
    .groupBy(auditLog.entityId);
  const recordedAt = new Map(recorded.map((r) => [r.id, r.at]));
  const plan = accessEndPlan(
    rows.map((r) => ({
      id: r.m.id,
      accessEndsAt: r.m.accessEndsAt,
      suspendedAt: r.m.suspendedAt,
      endedRecordedAt: recordedAt.get(r.m.id) ?? null,
    })),
    { now, today },
  );
  const byId = new Map(rows.map((r) => [r.m.id, r]));
  let sent = 0;
  const orgs = new Set<string>();
  for (const id of plan.ended) {
    const { m, email, name } = byId.get(id)!;
    const who = name || email;
    await db.transaction(async (tx) => {
      // Signed out everywhere in the same transaction as the record of it.
      const sessionsEnded = await revokeSessionsTx(tx, m.userId);
      await writeAudit(tx, {
        organisationId: m.organisationId,
        actorType: "cron",
        entityType: "membership",
        entityId: m.id,
        action: "grant_revoke",
        before: { accessEndsAt: m.accessEndsAt!.toISOString() },
        after: { accessEnded: true, accessEndsAt: m.accessEndsAt!.toISOString(), sessionsEnded },
        summary: `Access ended for ${email}`,
        subjectUserId: m.userId,
        subjectEmail: email,
      });
      // Named sign-offs go back to their department where someone else can
      // sign (the same rule as pausing someone); overseers hear about the rest.
      await stopSigningTx(
        tx,
        { organisationId: m.organisationId, actorUserId: null, actorType: "cron" },
        { userId: m.userId, who, why: "no longer has access", departmentIds: null },
      );
      const waiting = await signoffsWaitingOn(tx, m.organisationId, m.userId);
      // Sign-offs waiting on a department nobody else can sign for now
      // (they were its last signer): nobody can decide them either.
      const stranded = (await strandedDepartmentSignoffs(tx, m.organisationId, m.userId)).filter(
        (st) => st.status === "pending",
      );
      const total = waiting.length + stranded.length;
      if (total > 0) {
        const refs = (list: { ref: string }[]) =>
          [...new Set(list.map((w) => w.ref))].slice(0, 5).join(", ");
        // Users → Events: each overseer is told the refs in the events they
        // can open, and only how many more there are elsewhere.
        for (const group of byScope(await accessOverseers(tx, m))) {
          const seenWaiting = waiting.filter((w) => inScope(group.scope, w.editionId));
          const seenStranded = stranded.filter((st) => inScope(group.scope, st.editionId));
          const hidden = total - seenWaiting.length - seenStranded.length;
          const strandedDepts = [
            ...new Set(
              (
                await departmentNames(
                  tx,
                  seenStranded.map((st) => st.departmentId),
                )
              ).values(),
            ),
          ];
          const body = [
            seenWaiting.length > 0
              ? `Hand ${seenWaiting.length === 1 ? "it" : "them"} to someone else: ${refs(seenWaiting)}.`
              : null,
            seenStranded.length > 0
              ? `Nobody else signs off for ${strandedDepts.join(" or ") || "their department"}, so ${seenStranded.length === 1 ? "this sign-off waits" : "these sign-offs wait"} on nobody: ${refs(seenStranded)} — add an approver or hand ${seenStranded.length === 1 ? "it" : "them"} to someone from the item.`
              : null,
            hidden > 0
              ? `${seenWaiting.length + seenStranded.length > 0 ? "And" : "There are"} ${hidden} more in events you can't open.`
              : null,
          ]
            .filter(Boolean)
            .join(" ");
          await notify(tx, {
            userIds: group.people.map((p) => p.userId),
            kind: "access_ended",
            title: `${who}'s access has ended — ${total === 1 ? "a sign-off still waits" : `${total} sign-offs still wait`} on them`,
            body,
            link: `/users/${m.userId}`,
          });
        }
      }
    });
    orgs.add(m.organisationId);
    sent++;
  }
  // Department sign-offs stop naming main approvers whose access has ended.
  for (const orgId of orgs) {
    await db.transaction((tx) => syncDepartmentSteps(tx, orgId));
  }
  for (const id of plan.warn) {
    const { m, email, name } = byId.get(id)!;
    await db.transaction(async (tx) => {
      if (!(await recordSend("membership", m.id, "minus7", today, tx))) return;
      await notify(tx, {
        userIds: await accessOverseerIds(tx, m),
        kind: "access_ending",
        title: `${name || email}'s access ends in a week (${formatDate(londonDateOfAccessEnd(m.accessEndsAt!))})`,
        body: "Change or clear the end date on their page if they still need access.",
        link: `/users/${m.userId}`,
      });
      sent++;
    });
  }
  return { job: "access_end", sent, skipped: rows.length - plan.ended.length - plan.warn.length };
}

export async function runDailyJobs(today: string): Promise<JobResult[]> {
  const results: JobResult[] = [];
  results.push(await endExpiredAccess(today));
  results.push(await safetyReminders(today));
  results.push(await approvalReminders(today));
  results.push(await staleApprovalNotifications(today));
  results.push(await escalation(today));
  results.push(await missingArtwork(today));
  // Stand chasers and stand-document expiry only run while Stands is on.
  if (standsEnabled) {
    results.push(await standChasers(today));
    results.push(await documentExpiry(today));
  }
  results.push(await dateReminders(today));
  results.push(await dailyDigest(today));
  results.push(await taskReminders(today));
  results.push(await orphanArtworkSweep(today));
  results.push(await authHousekeeping(new Date()));
  return results;
}

/**
 * Job 10 — sign-in housekeeping: expired sessions and sign-in or reset links
 * are deleted, and rate-limit counters older than a day (every window is at
 * most 15 minutes). `sent` counts the rows removed.
 */
export async function authHousekeeping(now: Date): Promise<JobResult> {
  const sessions = await db
    .delete(authSession)
    .where(lt(authSession.expiresAt, now))
    .returning({ id: authSession.id });
  const links = await db
    .delete(authVerification)
    .where(lt(authVerification.expiresAt, now))
    .returning({ id: authVerification.id });
  const limits = await db
    .delete(authRateLimit)
    .where(lt(authRateLimit.lastRequest, now.getTime() - 24 * 60 * 60 * 1000))
    .returning({ id: authRateLimit.id });
  return {
    job: "auth_housekeeping",
    sent: sessions.length + links.length + limits.length,
    skipped: 0,
  };
}

/** In-app renewal notices, one per current safety version and London day. */
export async function safetyReminders(today: string): Promise<JobResult> {
  const rows = await db
    .selectDistinctOn([safety.editionId, safety.recordId], {
      r: safety,
      code: editions.code,
      status: editions.status,
      org: events.organisationId,
    })
    .from(safety)
    .innerJoin(editions, eq(editions.id, safety.editionId))
    .innerJoin(events, eq(events.id, editions.eventId))
    .orderBy(safety.editionId, safety.recordId, desc(safety.sequence));
  let sent = 0;
  for (const { r, org, code, status } of rows) {
    if (
      editionIsReadOnly(status) ||
      status === "closed" ||
      !reminderDay(diffDaysIso(r.contents.reviewDate, today))
    )
      continue;
    await db.transaction(async (tx) => {
      const staff = await tx
        .select({ id: memberships.userId, role: memberships.role, features: memberships.features })
        .from(memberships)
        .where(
          and(
            activeMembership(),
            memberSeesEditionSql(r.editionId),
            eq(memberships.organisationId, org),
            inArray(memberships.role, ["admin", "ops"]),
          ),
        );
      const recipients = staff
        .filter(
          (m) => m.role === "admin" || (parseFeatures(m.features)?.includes("onsite") ?? true),
        )
        .map((m) => m.id);
      if (!recipients.length || !(await recordSend("document", r.id, "expiry", today, tx))) return;
      await notify(tx, {
        userIds: recipients,
        kind: "document_expiry",
        title: code + " · Safety review or renewal",
        body: "Check the register for the deadline on " + formatDate(r.contents.reviewDate) + ".",
        link: "/" + code + "/safety",
        scope: { organisationId: org, editionId: r.editionId },
      });
      sent++;
    });
  }
  return { job: "safety_reminders", sent, skipped: rows.length - sent };
}
