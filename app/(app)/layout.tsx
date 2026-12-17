import { cookies, headers } from "next/headers";
import { and, count, desc, eq, isNull } from "drizzle-orm";
import { notificationArea } from "@/lib/queries/notification-area";
import { AppNav } from "@/components/app-nav";
import { EditionSwitcher } from "@/components/edition-switcher";
import { MobileNav } from "@/components/mobile-nav";
import { SidebarToggle } from "@/components/sidebar-toggle";
import { SIDEBAR_COOKIE } from "@/lib/sidebar";
import { NotificationsBell } from "@/components/notifications-bell";
import { AccountMenu } from "@/components/account-menu";
import { Wordmark } from "@/components/wordmark";
import { db } from "@/lib/db/client";
import { departments, notifications } from "@/lib/db/schema";
import { teamAccess } from "@/lib/domain/delivery";
import { safetyAccess } from "@/lib/domain/safety";
import { requireStaffSession } from "@/lib/auth/actor";
import { DemoBanner } from "@/components/demo-banner";
import { SessionKeepAlive } from "@/components/auth/session-keep-alive";
import {
  LAST_EVENT_COOKIE,
  eventGroup,
  listEditions,
  pickDefaultEdition,
  sortForGroup,
} from "@/lib/queries/editions";
import { getSetupStatus, setupPermissionsFor } from "@/lib/queries/setup";
import { settingsSectionsFor } from "@/components/settings/sections";
import { editionCodeFromPath } from "@/lib/edition-path";
import { todayInLondon } from "@/lib/today";
import { dateRangeWithYear } from "@/components/setup/format";
import { can, FEATURES, hasFeature } from "@/lib/authz";
import { standsEnabled } from "@/lib/config";
import { roleLabel } from "@/lib/format";
import { countPendingForUser, pendingEntityIdsForUser } from "@/lib/queries/approvals";
import { myTaskSummary } from "@/lib/queries/tasks";
import { isApprovalRequestKind } from "@/lib/notification-kinds";
import { REPORT_GROUPS } from "@/components/reports/report-rules";
import { editionScopeSql, sessionScope } from "@/lib/queries/edition-scope";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await requireStaffSession();
  const actor = session.actor;
  // Users → Events: only the events they work on, and notifications about them.
  const scope = sessionScope(session);
  const aboutTheirEvents = and(
    notificationArea(actor),
    editionScopeSql(scope, notifications.editionId, { allowNull: true }),
  );
  const [editions, recentNotifications, [unread], department, signoffs, myTasks] =
    await Promise.all([
      listEditions(session.organisation.id, scope),
      db
        .select()
        .from(notifications)
        .where(and(eq(notifications.userId, session.user.id), aboutTheirEvents))
        .orderBy(desc(notifications.createdAt))
        .limit(12),
      db
        .select({ n: count() })
        .from(notifications)
        .where(
          and(
            eq(notifications.userId, session.user.id),
            isNull(notifications.readAt),
            aboutTheirEvents,
          ),
        ),
      actor.departmentId
        ? db.query.departments.findFirst({ where: eq(departments.id, actor.departmentId) })
        : Promise.resolve(undefined),
      // Counts next to Approvals and My Work: two small SQL counts, no bundles.
      countPendingForUser(session),
      myTaskSummary({ organisationId: session.organisation.id, userId: session.user.id }),
    ]);
  // "Please sign off" notifications whose step is no longer yours show as Done.
  const stillMine = await pendingEntityIdsForUser(
    session,
    recentNotifications
      .filter((n) => isApprovalRequestKind(n.kind) && n.entityId)
      .map((n) => n.entityId!),
  );

  const cookieStore = await cookies();
  const sidebarHidden = cookieStore.get(SIDEBAR_COOKIE)?.value === "hidden";
  // Getting an event ready (dates, halls, lists or suppliers) shows Setup.
  const canSetup = can(actor, { type: "event.setup" });
  const canCreateEvent = can(actor, { type: "events.create" });
  const today = todayInLondon();

  // The event pages without one in their address use: the last one opened,
  // else the next one coming up (see pickDefaultEdition).
  const defaultCode = pickDefaultEdition(
    editions.map((e) => ({
      code: e.edition.code,
      status: e.edition.status,
      openStart: e.edition.openStart,
      openEnd: e.edition.openEnd,
    })),
    { lastCode: cookieStore.get(LAST_EVENT_COOKIE)?.value ?? null, today },
  );
  // The event in the address (set by proxy.ts) or the default one: its setup
  // progress drives the "Setup 3/6" item in the side navigation.
  const pathCode = editionCodeFromPath(
    ((await headers()).get("x-hp-path") ?? "").split("?")[0],
  )?.toUpperCase();
  const current =
    editions.find((e) => e.edition.code === pathCode) ??
    editions.find((e) => e.edition.code === defaultCode) ??
    null;
  const setupStatus =
    // Only while the event is still to come (nobody sets up a finished one)
    // and setup isn't hidden ("dismissed": it stays under Event details).
    // Shared with the Dashboard or Setup page in the same request.
    canSetup &&
    actor.role !== "admin" &&
    current &&
    eventGroup(current.edition, today) === "upcoming" &&
    !(current.edition.setupChecked ?? []).includes("dismissed")
      ? await getSetupStatus(current.edition, session.organisation.id, setupPermissionsFor(actor))
      : null;

  // The default event first, so the side navigation shows it on pages
  // without an event in their address.
  const ordered = [
    ...editions.filter((e) => e.edition.code === defaultCode),
    ...editions.filter((e) => e.edition.code !== defaultCode),
  ];
  const navEditions = ordered.map((e) => ({
    code: e.edition.code,
    name: e.edition.name,
    status: e.edition.status,
  }));
  const switcherEditions = (["upcoming", "past", "archived"] as const).flatMap((group) =>
    sortForGroup(
      editions
        .filter((e) => eventGroup(e.edition, today) === group)
        .map((e) => ({
          code: e.edition.code,
          name: e.edition.name,
          openStart: e.edition.openStart,
          group,
          line: `${dateRangeWithYear(e.edition.openStart, e.edition.openEnd)} · ${e.venue.name}`,
        })),
      group,
    ).map(({ code, name, group: g, line }) => ({ code, name, group: g, line })),
  );
  const navOptions = {
    marketing: !!current && teamAccess(actor, current.edition.id, "marketing").view,
    operations: !!current && teamAccess(actor, current.edition.id, "ops").view,
    safety: !!current && safetyAccess(actor, current.edition.id).view,
    canSetup,
    canHalls: can(actor, { type: "halls.manage" }),
    canCreateEvent,
    setup:
      current && setupStatus
        ? {
            code: current.edition.code,
            done: setupStatus.summary.done,
            total: setupStatus.summary.total,
          }
        : null,
    // At least one Settings section can be opened.
    canSettings: settingsSectionsFor((need) => can(actor, { type: need })).length > 0,
    counts: {
      approvals: signoffs.total,
      approvalsOverdue: signoffs.overdue > 0,
      myWork: myTasks.overdue + myTasks.dueToday,
    },
    showStands: standsEnabled,
    // Reports only for people who may download at least one of them.
    canExport: REPORT_GROUPS.flatMap((g) => g.kinds).some(
      (kind) =>
        (kind !== "stand_register" || standsEnabled) && can(actor, { type: "export.run", kind }),
    ),
    // Null = every section; otherwise the sections this person can use.
    features:
      actor.role === "admin" || actor.features == null
        ? null
        : FEATURES.filter((f) => hasFeature(actor, f)),
  };
  const account = {
    name: session.user.fullName,
    email: session.user.email,
    role: roleLabel(actor.role),
    department: department?.name ?? null,
  };

  return (
    <div
      className="group/app flex min-h-screen flex-col"
      data-sidebar={sidebarHidden ? "hidden" : "shown"}
    >
      <DemoBanner />
      <SessionKeepAlive />
      <div className="flex min-w-0 flex-1">
        <aside className="bg-sidebar text-sidebar-foreground sticky top-0 hidden h-dvh w-56 shrink-0 overflow-y-auto md:block md:group-data-[sidebar=hidden]/app:hidden">
          <div className="flex h-20 items-center px-6 text-white">
            <Wordmark name={session.organisation.brandName} />
          </div>
          <AppNav editions={navEditions} options={navOptions} />
        </aside>
        <div className="bg-workspace min-w-0 flex-1">
          <header className="bg-background sticky top-0 z-40 flex h-14 items-center gap-1 border-b px-2 sm:gap-3 sm:px-5 lg:px-7">
            <MobileNav
              editions={navEditions}
              options={navOptions}
              brandName={session.organisation.brandName}
              account={account}
            />
            <SidebarToggle initiallyHidden={sidebarHidden} />
            <Wordmark
              name={session.organisation.brandName}
              size="sm"
              className="hidden max-w-44 md:group-data-[sidebar=hidden]/app:inline-flex"
            />
            <EditionSwitcher
              editions={switcherEditions}
              defaultCode={defaultCode}
              navCode={current?.edition.code ?? null}
              canSetup={canSetup}
              canCreate={canCreateEvent}
            />
            {/* Never squeezed: on a phone the event switcher gives way instead. */}
            <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-2">
              <NotificationsBell
                unreadCount={Number(unread?.n ?? 0)}
                notifications={recentNotifications.map((n) => ({
                  id: n.id,
                  title: n.title,
                  body: n.body,
                  kind: n.kind,
                  link: n.link,
                  createdAt: n.createdAt.toISOString(),
                  unread: !n.readAt,
                  done:
                    isApprovalRequestKind(n.kind) &&
                    Boolean(n.entityId) &&
                    !stillMine.has(n.entityId!),
                }))}
              />
              <div className="hidden max-w-52 text-right lg:block">
                <p className="truncate text-sm font-semibold">{account.name || account.email}</p>
                <p className="text-muted-foreground truncate text-xs">{account.role}</p>
              </div>
              <AccountMenu account={account} />
            </div>
          </header>
          <div className="bg-sidebar text-white flex min-w-0 flex-col gap-1 px-3 pt-3 pb-2 sm:flex-row sm:items-center sm:gap-4 md:hidden">
            <Wordmark
              name={session.organisation.brandName}
              size="sm"
              className="ml-2 w-fit max-w-60 shrink-0"
            />
            <AppNav editions={navEditions} options={navOptions} shortcuts />
          </div>
          <main id="main" tabIndex={-1} className="min-w-0 flex-1 outline-none">
            {session.actor.demo && (
              <p className="bg-amber-100 px-4 py-2 text-center text-sm text-amber-950">
                Shared demo · Use fictional data only. Sign out to switch departments.
              </p>
            )}
            {children}
          </main>
        </div>
      </div>
    </div>
  );
}
