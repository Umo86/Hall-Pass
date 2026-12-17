import { sponsorScopes } from "@/lib/domain/sponsor-portal";
import Link from "next/link";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { requirePortalSession } from "@/lib/auth/actor";
import { DemoBanner } from "@/components/demo-banner";
import { SessionKeepAlive } from "@/components/auth/session-keep-alive";
import { Wordmark } from "@/components/wordmark";

export const dynamic = "force-dynamic";

// External users get a reduced navigation: My Sign-offs, My Items, My Submission.
export default async function PortalLayout({ children }: { children: React.ReactNode }) {
  const session = await requirePortalSession();
  const roles = new Set(session.actor.grants.map((g) => g.role));
  const showItems = roles.has("supplier") || roles.has("sponsor") || roles.has("venue");
  const showSubmission = roles.has("exhibitor") || roles.has("contractor");

  return (
    <div className="bg-workspace flex min-h-screen flex-col">
      <DemoBanner />
      <SessionKeepAlive />
      <header className="print:hidden bg-sidebar text-white sticky top-0 z-40 flex min-h-14 flex-wrap items-center gap-x-4 gap-y-1 border-b px-3 py-2 sm:gap-6 sm:px-4">
        <Wordmark name={session.organisation.brandName} size="sm" />
        <nav
          className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm"
          aria-label="Portal navigation"
        >
          <Link href="/portal/approvals" className="text-sidebar-foreground hover:text-white">
            My Sign-offs
          </Link>
          {sponsorScopes(session.actor).length > 0 && (
            <Link href="/portal/sponsorship" className="text-sidebar-foreground hover:text-white">
              My sponsorship
            </Link>
          )}
          {showItems && (
            <Link href="/portal/items" className="text-sidebar-foreground hover:text-white">
              My Items
            </Link>
          )}
          {(roles.has("supplier") || roles.has("contractor")) && (
            <Link href="/portal/safety">Safety documents</Link>
          )}
          {showSubmission && (
            <Link href="/portal/submission" className="text-sidebar-foreground hover:text-white">
              My Submission
            </Link>
          )}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <span className="text-sidebar-foreground hidden text-xs sm:inline">
            {session.user.fullName || session.user.email}
          </span>
          <SignOutButton />
        </div>
      </header>
      <main id="main" tabIndex={-1} className="min-w-0 flex-1 outline-none">
        {children}
      </main>
    </div>
  );
}
