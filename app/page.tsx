import Link from "next/link";
import { cookies } from "next/headers";
import { editionScope } from "@/lib/authz";
import { todayInLondon } from "@/lib/today";
import { listEditions, pickDefaultEdition, LAST_EVENT_COOKIE } from "@/lib/queries/editions";
import { redirect } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Wordmark } from "@/components/wordmark";
import { Scene } from "@/components/scene";
import { brandImage } from "@/lib/brand-images";
import { brandName } from "@/lib/config";
import { getSession } from "@/lib/auth/actor";
import { PORTAL_HOME, STAFF_HOME } from "@/lib/edition-path";

export const dynamic = "force-dynamic";

export default async function Home() {
  const session = await getSession().catch(() => null);
  if (
    session?.actor.kind === "staff" &&
    (session.actor.role === "admin" || session.actor.managerScope)
  ) {
    const rows = await listEditions(session.organisation.id, editionScope(session.actor));
    const code = pickDefaultEdition(
      rows.map((r) => r.edition),
      { today: todayInLondon(), lastCode: (await cookies()).get(LAST_EVENT_COOKIE)?.value },
    );
    redirect(code ? "/" + code + "/dashboard" : "/events");
  }
  if (session) redirect(session.actor.kind === "staff" ? STAFF_HOME : PORTAL_HOME);

  return (
    <div className="bg-workspace flex min-h-screen flex-col">
      <header className="bg-sidebar text-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-5 sm:px-8">
          <Wordmark name={brandName} />
          <Button asChild variant="ghost">
            <Link href="/login">
              Sign in <ArrowRight aria-hidden />
            </Link>
          </Button>
        </div>
      </header>
      <main
        id="main"
        className="mx-auto grid w-full max-w-6xl flex-1 items-center gap-8 px-5 py-12 sm:px-8 lg:grid-cols-2 lg:gap-16"
      >
        <section>
          <h1 className="max-w-md text-4xl leading-tight font-bold tracking-tight text-balance sm:text-5xl">
            Manage your event from first sale to opening day
          </h1>
          <p className="text-muted-foreground mt-5 max-w-lg text-lg leading-relaxed">
            Track sponsorship sales, check artwork and see what still needs delivering at the venue.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Button asChild size="lg">
              <Link href="/login">
                Staff sign in <ArrowRight aria-hidden />
              </Link>
            </Button>
            <Button asChild size="lg" variant="outline">
              <Link href="/login">Exhibitor &amp; partner portal</Link>
            </Button>
          </div>
          <p className="text-muted-foreground mt-6 text-sm">
            Contact the operations team for an invitation.
          </p>
        </section>
        <Scene
          kind="hall"
          photo={brandImage("hero")}
          alt="Visitors exploring a timber pavilion on an exhibition floor"
          className="aspect-[4/3] rounded-2xl shadow-lg"
        />
      </main>
    </div>
  );
}
