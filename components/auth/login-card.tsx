"use client";

import { useState, useTransition, type ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft, Building2, Check, UserRound, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AccentRule, Wordmark } from "@/components/wordmark";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import {
  tryDepartment,
  devSignIn,
  sendPasswordReset,
  signInWithMagicLink,
  signInWithPassword,
  signOut,
} from "@/app/actions/auth";
import { demoTeams } from "@/lib/auth/department-demo";
import { Scene } from "@/components/scene";

export type DevUser = {
  email: string;
  name: string;
  role: string;
  isExternal: boolean;
};

/** Demo logins (testing only, DEMO_LOGIN_PASSWORD): the seeded accounts and their shared password. */
export type DemoLogins = { password: string; accounts: DevUser[] };

export type ConfigStatus = {
  /** Real sign-in is set up (BETTER_AUTH_SECRET, or derived on Vercel production). */
  authSecret: boolean;
  databaseUrl: boolean;
  databaseReachable: boolean;
  databaseError: string | null;
  devAuth: boolean;
};

type Props = {
  brandName: string;
  /** Real sign-in (Better Auth) is set up: email and password, links. */
  passwordSignIn: boolean;
  /** Email goes out (Resend); otherwise links are given another way. */
  emailEnabled: boolean;
  /** Local development without email: the link that would have been emailed is shown here. */
  devLinks?: boolean;
  devEnabled: boolean;
  devUsers: DevUser[];
  departmentDemo?: boolean;
  configStatus: ConfigStatus;
  photo: string | null;
  /** Where to continue after signing in. */
  next?: string | null;
  /** A problem to explain, e.g. an expired sign-in link (may hold a link, e.g. a mailto). */
  notice?: ReactNode;
  /** Signed in, but nobody has invited this email here. */
  unprovisionedEmail?: string | null;
  /** Demo logins to list under the form (testing only); null when off. */
  demoLogins?: DemoLogins | null;
};

export function LoginCard({
  brandName,
  departmentDemo,
  passwordSignIn,
  emailEnabled,
  devLinks = false,
  devEnabled,
  devUsers,
  configStatus,
  photo,
  next = null,
  notice = null,
  unprovisionedEmail = null,
  demoLogins = null,
}: Props) {
  const configured = passwordSignIn || (devEnabled && devUsers.length > 0);

  return (
    <div className="bg-workspace flex min-h-screen flex-col">
      <div className="mx-auto flex w-full max-w-5xl items-center px-6 py-5">
        <Link
          href="/"
          className="text-muted-foreground hover:text-foreground flex items-center gap-2 text-sm"
        >
          <ArrowLeft className="size-4" aria-hidden /> <Wordmark name={brandName} size="sm" />
        </Link>
      </div>

      <div className="flex flex-1 items-start justify-center px-4 pt-6 pb-16 sm:items-center sm:pt-0">
        <div className="bg-background grid w-full max-w-4xl overflow-hidden rounded-xl border shadow-sm md:grid-cols-[2fr_3fr]">
          <aside className="bg-sidebar text-white hidden flex-col justify-between border-r p-8 md:flex">
            <div>
              <Wordmark name={brandName} />
              <AccentRule className="mt-3 w-16" />
              <h1 className="mt-6 text-2xl font-semibold tracking-tight text-balance">
                Sign in to your event workspace
              </h1>
              <ul className="text-sidebar-foreground mt-6 space-y-3 text-sm leading-relaxed">
                <li>Review sponsorship and event deadlines</li>
                <li>Approve artwork and track production</li>
                <li>Coordinate suppliers and onsite teams</li>
              </ul>
            </div>
            <div>
              <Scene
                kind="hall"
                photo={photo}
                alt="Event producers checking a stand plan before opening"
                className="mb-4 mt-6 aspect-[4/3] border-white/15"
              />
              <p className="text-sidebar-foreground text-xs">
                Access is by invitation from the operations team.
              </p>
            </div>
          </aside>

          <main className="p-6 sm:p-8">
            <div className="md:hidden">
              <Wordmark name={brandName} />
              <h1 className="mt-2 mb-6 text-xl font-semibold tracking-tight">Sign in</h1>
            </div>
            {notice && (
              <p className="mb-4 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
                {notice}
              </p>
            )}
            {unprovisionedEmail ? (
              <div className="mx-auto max-w-sm space-y-3 text-sm">
                <h2 className="text-lg font-semibold tracking-tight">
                  Your account isn&apos;t set up yet
                </h2>
                <p className="text-muted-foreground">
                  You&apos;re signed in as <strong>{unprovisionedEmail}</strong>, but nobody has
                  invited that address yet. Ask your contact there to invite it, then sign in again.
                </p>
                <form action={signOut}>
                  <Button type="submit" variant="outline">
                    Sign out
                  </Button>
                </form>
              </div>
            ) : !configured ? (
              <SetupPanel status={configStatus} />
            ) : devEnabled && devUsers.length > 0 ? (
              <DevSignIn
                users={devUsers}
                passwordSignIn={passwordSignIn}
                emailEnabled={emailEnabled}
                devLinks={devLinks}
                next={next}
                demoLogins={demoLogins}
              />
            ) : (
              <EmailSignIn
                next={next}
                emailEnabled={emailEnabled}
                devLinks={devLinks}
                demoLogins={demoLogins}
              />
            )}
            {departmentDemo && !unprovisionedEmail && <DepartmentDemo />}
          </main>
        </div>
      </div>
    </div>
  );
}

function DepartmentDemo() {
  const [pending, start] = useTransition();
  const [problem, setProblem] = useState("");
  return (
    <section className="mx-auto mt-5 max-w-sm border-t pt-4">
      <h2 className="text-sm font-semibold">Try a department</h2>
      <p className="text-muted-foreground mb-3 mt-1 text-xs">
        Shared demo event · Use fictional data only. Sign out to switch teams.
      </p>
      <div className="grid grid-cols-1 gap-2 min-[380px]:grid-cols-2">
        {demoTeams.map(([id, name]) => (
          <Button
            key={id}
            variant="outline"
            type="button"
            className="h-auto min-h-10 whitespace-normal px-2 text-xs"
            disabled={pending}
            onClick={() =>
              start(async () => {
                setProblem("");
                const res = await tryDepartment(id);
                if (res && !res.ok) setProblem(res.error);
              })
            }
          >
            {name}
          </Button>
        ))}
      </div>
      {problem && (
        <p role="alert" className="text-destructive mt-2 text-sm">
          {problem}
        </p>
      )}
    </section>
  );
}
function EmailSignIn({
  next,
  emailEnabled,
  devLinks,
  demoLogins = null,
}: {
  next: string | null;
  emailEnabled: boolean;
  devLinks: boolean;
  demoLogins?: DemoLogins | null;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<"password" | "magic" | "reset">("password");
  const [message, setMessage] = useState<string | null>(null);
  // Local development without email: the link that would have been sent.
  const [devLink, setDevLink] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  return (
    <div className="mx-auto max-w-sm">
      <h2 className="hidden text-lg font-semibold tracking-tight md:block">Welcome back</h2>
      <p className="text-muted-foreground mt-1 mb-6 hidden text-sm md:block">
        Use the email your invitation was sent to.
      </p>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          setMessage(null);
          setDevLink(null);
          start(async () => {
            const res =
              mode === "magic"
                ? await signInWithMagicLink({ email, next: next ?? undefined })
                : mode === "reset"
                  ? await sendPasswordReset({ email })
                  : await signInWithPassword({ email, password, next: next ?? undefined });
            if (res && !res.ok) setError(res.error);
            if (res && res.ok && res.message) setMessage(res.message);
            if (res && res.ok && res.devLink) setDevLink(res.devLink);
          });
        }}
      >
        <div className="space-y-1.5">
          <label htmlFor="email" className="text-sm font-medium">
            Email address
          </label>
          <Input
            id="email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            placeholder="you@company.com"
            required
          />
        </div>
        {mode === "password" && (
          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between">
              <label htmlFor="password" className="text-sm font-medium">
                Password
              </label>
              <button
                type="button"
                className="text-muted-foreground hover:text-foreground text-xs underline-offset-2 hover:underline"
                onClick={() => {
                  setMode("reset");
                  setError(null);
                  setMessage(null);
                  setDevLink(null);
                }}
              >
                Forgot password?
              </button>
            </div>
            <PasswordInput
              id="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              required
            />
          </div>
        )}
        <Button type="submit" className="w-full" disabled={pending}>
          {mode === "magic"
            ? "Email me a link"
            : mode === "reset"
              ? "Email me a link to reset it"
              : "Sign in"}
        </Button>
        {mode === "reset" && (
          <p className="text-muted-foreground text-xs">
            {emailEnabled
              ? "We'll email you a link to choose a new password."
              : devLinks
                ? "Email isn't set up here (development), so the link is shown on this page instead."
                : "Email isn't set up here — a super admin can give you a reset link."}
          </p>
        )}
        <button
          type="button"
          className="text-muted-foreground hover:text-foreground w-full text-center text-xs underline-offset-2 hover:underline"
          onClick={() => {
            setMode(mode === "password" ? "magic" : "password");
            setError(null);
            setMessage(null);
            setDevLink(null);
          }}
        >
          {mode !== "password"
            ? "Sign in with my password"
            : emailEnabled || devLinks
              ? "First time here, or no password yet? Email me a link"
              : "First time here? Use the invitation link you were sent."}
        </button>
        {message && (
          <p className="text-sm text-emerald-700 dark:text-emerald-400">
            {message}
            {devLink && (
              <>
                {" "}
                <a href={devLink} className="link">
                  Open the link
                </a>
              </>
            )}
          </p>
        )}
        {error && <p className="text-destructive text-sm">{error}</p>}
      </form>
      <p className="text-muted-foreground mt-6 text-xs leading-relaxed">
        No account yet? Ask your contact there to invite you — the invitation email has a link to
        set up your profile and password.
      </p>
      {demoLogins && (
        <DemoLoginList
          demo={demoLogins}
          picked={mode === "password" ? email : null}
          onPick={(account) => {
            setMode("password");
            setEmail(account.email);
            setPassword(demoLogins.password);
            setError(null);
            setMessage(null);
            setDevLink(null);
          }}
        />
      )}
    </div>
  );
}

/** Demo logins (testing only): every seeded account, its role, and the shared password. */
function DemoLoginList({
  demo,
  picked,
  onPick,
}: {
  demo: DemoLogins;
  picked: string | null;
  onPick: (account: DevUser) => void;
}) {
  const groups: Array<[string, typeof Building2, DevUser[]]> = [
    ["Media10 staff", Building2, demo.accounts.filter((a) => !a.isExternal)],
    ["External partners", UserRound, demo.accounts.filter((a) => a.isExternal)],
  ];
  return (
    <section
      aria-labelledby="demo-logins"
      className="mt-6 rounded-lg border border-amber-300 bg-amber-50/70 p-4 dark:border-amber-800 dark:bg-amber-950/40"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 id="demo-logins" className="text-sm font-semibold">
            Demo accounts
          </h3>
          <p className="text-muted-foreground mt-0.5 text-xs">
            For testing. Pick one to fill in the form, then press Sign in.
          </p>
        </div>
        <span className="shrink-0 rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800 dark:border-amber-800 dark:bg-amber-900 dark:text-amber-200">
          Testing
        </span>
      </div>
      <p className="mt-3 text-xs">
        Password for every demo account:{" "}
        <code className="bg-background rounded border px-1.5 py-0.5 font-mono text-xs select-all">
          {demo.password}
        </code>
      </p>
      {groups.map(
        ([title, Icon, accounts]) =>
          accounts.length > 0 && (
            <div key={title} className="mt-4">
              <p className="text-muted-foreground mb-1.5 flex items-center gap-1.5 text-xs font-semibold tracking-wide uppercase">
                <Icon className="size-3.5" aria-hidden /> {title}
              </p>
              <ul className="space-y-1">
                {accounts.map((a) => (
                  <li key={a.email}>
                    <button
                      type="button"
                      onClick={() => onPick(a)}
                      aria-pressed={picked === a.email}
                      className="bg-background hover:bg-muted/60 focus-visible:ring-ring/50 aria-pressed:border-primary flex w-full items-baseline justify-between gap-3 rounded-md border px-3 py-2 text-left transition-colors focus-visible:ring-[3px] focus-visible:outline-none"
                    >
                      <span className="min-w-0">
                        <span className="block text-sm font-medium">{a.role}</span>
                        <span className="text-muted-foreground block truncate text-xs">
                          {a.name}
                        </span>
                      </span>
                      <span className="text-muted-foreground min-w-0 truncate font-mono text-xs">
                        {a.email}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ),
      )}
    </section>
  );
}

function DevSignIn({
  users,
  passwordSignIn,
  emailEnabled,
  devLinks,
  next,
  demoLogins = null,
}: {
  users: DevUser[];
  passwordSignIn: boolean;
  emailEnabled: boolean;
  devLinks: boolean;
  next: string | null;
  demoLogins?: DemoLogins | null;
}) {
  const [error, setError] = useState<string | null>(null);
  const [pendingEmail, setPendingEmail] = useState<string | null>(null);
  const [showEmail, setShowEmail] = useState(false);
  const [pending, start] = useTransition();
  const staff = users.filter((u) => !u.isExternal);
  const externals = users.filter((u) => u.isExternal);

  if (showEmail) {
    return (
      <div>
        <button
          className="text-muted-foreground hover:text-foreground mb-4 text-xs underline-offset-2 hover:underline"
          onClick={() => setShowEmail(false)}
        >
          ← Back to demo sign-in
        </button>
        <EmailSignIn
          next={next}
          emailEnabled={emailEnabled}
          devLinks={devLinks}
          demoLogins={demoLogins}
        />
      </div>
    );
  }

  function go(email: string) {
    setError(null);
    setPendingEmail(email);
    start(async () => {
      const res = await devSignIn({ email, next: next ?? undefined });
      if (res && !res.ok) {
        setError(res.error);
        setPendingEmail(null);
      }
    });
  }

  return (
    <div>
      <div className="mb-5 flex items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">Choose who to sign in as</h2>
          <p className="text-muted-foreground mt-0.5 text-sm">
            Demo mode — every seeded role, one click.
          </p>
        </div>
        <span className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300">
          Demo
        </span>
      </div>

      <p className="text-muted-foreground mb-2 flex items-center gap-1.5 text-xs font-semibold tracking-wide uppercase">
        <Building2 className="size-3.5" aria-hidden /> Media10 staff
      </p>
      <div className="grid gap-1.5 sm:grid-cols-2">
        {staff.map((u) => (
          <PersonButton
            key={u.email}
            user={u}
            busy={pendingEmail === u.email}
            disabled={pending}
            onClick={() => go(u.email)}
          />
        ))}
      </div>

      {externals.length > 0 && (
        <>
          <p className="text-muted-foreground mt-5 mb-2 flex items-center gap-1.5 text-xs font-semibold tracking-wide uppercase">
            <UserRound className="size-3.5" aria-hidden /> External partners
          </p>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {externals.map((u) => (
              <PersonButton
                key={u.email}
                user={u}
                busy={pendingEmail === u.email}
                disabled={pending}
                onClick={() => go(u.email)}
              />
            ))}
          </div>
        </>
      )}

      {error && <p className="text-destructive mt-4 text-sm">{error}</p>}
      {passwordSignIn && (
        <button
          className="text-muted-foreground hover:text-foreground mt-5 text-xs underline-offset-2 hover:underline"
          onClick={() => setShowEmail(true)}
        >
          Sign in with email instead
        </button>
      )}
    </div>
  );
}

function PersonButton({
  user,
  busy,
  disabled,
  onClick,
}: {
  user: DevUser;
  busy: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className="hover:bg-muted/60 focus-visible:ring-ring/50 flex items-center gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors focus-visible:ring-[3px] focus-visible:outline-none disabled:opacity-60"
    >
      <span className="bg-muted text-muted-foreground flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold">
        {user.name
          .split(" ")
          .map((p) => p[0])
          .slice(0, 2)
          .join("")}
      </span>
      <span className="min-w-0">
        <span className="block truncate text-sm font-medium">
          {busy ? "Signing in…" : user.name}
        </span>
        <span className="text-muted-foreground block truncate text-xs">{user.role}</span>
      </span>
    </button>
  );
}

function SetupPanel({ status }: { status: ConfigStatus }) {
  const rows: Array<[string, boolean, string]> = [
    [
      "Database connected",
      status.databaseUrl && status.databaseReachable,
      status.databaseUrl
        ? (status.databaseError ??
          "The database is set but doesn't answer — check its URL and password")
        : (status.databaseError ??
          "Connect the database (the Neon integration's POSTGRES_URL with DATABASE_TARGET=neon, or DATABASE_URL locally)"),
    ],
    [
      "Sign-in method",
      status.devAuth || status.authSecret,
      "Set BETTER_AUTH_SECRET (openssl rand -base64 32) for real sign-in, or DEV_AUTH=1 for demo sign-in (never on Vercel production)",
    ],
  ];
  return (
    <div className="mx-auto max-w-sm">
      <h2 className="text-lg font-semibold tracking-tight">Almost there</h2>
      <p className="text-muted-foreground mt-1 mb-5 text-sm">
        This deployment needs its environment variables before anyone can sign in. Add them in your
        host&rsquo;s settings and redeploy — public variables only take effect on a fresh build.
      </p>
      <ul className="space-y-3">
        {rows.map(([label, ok, hint]) => (
          <li key={label} className="flex gap-3 rounded-lg border p-3">
            {ok ? (
              <Check className="mt-0.5 size-4 shrink-0 text-emerald-600" aria-hidden />
            ) : (
              <X className="text-destructive mt-0.5 size-4 shrink-0" aria-hidden />
            )}
            <div className="min-w-0 text-sm">
              <p className="font-medium">{label}</p>
              {!ok && <p className="text-muted-foreground mt-0.5 text-xs break-words">{hint}</p>}
            </div>
          </li>
        ))}
      </ul>
      <p className="text-muted-foreground mt-5 text-xs">
        Full instructions live in the repository&rsquo;s README under “Deploying to Vercel”.
      </p>
    </div>
  );
}
