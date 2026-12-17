import Link from "next/link";
import { cookies } from "next/headers";
import { editionScope } from "@/lib/authz";
import { todayInLondon } from "@/lib/today";
import { listEditions, pickDefaultEdition, LAST_EVENT_COOKIE } from "@/lib/queries/editions";
import { redirect } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Welcome } from "@/components/welcome";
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
    <Welcome brandName={brandName} home>
      <p className="mb-5 text-xs font-bold uppercase tracking-[0.18em] text-[#3254b7]">
        Event operations
      </p>
      <h1 className="text-balance text-4xl font-bold tracking-tight leading-[1.08] lg:text-5xl">
        From first sale to opening day
      </h1>
      <p className="my-6 text-base leading-7 text-slate-600">
        Bring sponsorship sales, artwork approvals, safety reviews and on-site delivery together in
        HallPass.
      </p>
      <Button asChild className="h-11 w-full rounded-lg bg-[#3154b5] text-white hover:bg-[#244394]">
        <Link href="/login">
          Staff sign in <ArrowRight aria-hidden />
        </Link>
      </Button>
      <Link
        href="/login"
        className="mt-4 inline-block text-sm font-semibold text-[#3051ad] hover:underline"
      >
        Exhibitor &amp; partner portal →
      </Link>
    </Welcome>
  );
}
