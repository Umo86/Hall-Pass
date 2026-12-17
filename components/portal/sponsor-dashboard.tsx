import Link from "next/link";
import { Page, PageHeader } from "@/components/page-header";
import { PrintReport } from "./print-report";
import { formatDate } from "@/lib/format";
import { todayInLondon } from "@/lib/today";
import type { sponsorReports } from "@/lib/queries/sponsor-portal";
export function SponsorDashboard({
  reports,
  preview,
}: {
  reports: Awaited<ReturnType<typeof sponsorReports>>;
  preview?: string;
}) {
  const today = todayInLondon();
  return (
    <Page width="narrow" className="mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link
          className="text-sm underline"
          href={preview ? `/${preview}/sponsorship?tab=sponsors` : "/portal/approvals"}
        >
          {preview ? "← Back to sponsors" : "My sign-offs →"}
        </Link>
      </div>
      <PageHeader
        title={preview ? "Sponsor preview" : "My sponsorship"}
        description={
          preview
            ? "Read-only preview. Only invited sponsors can open items from this page."
            : "Check your artwork requests and follow each benefit through to delivery."
        }
      />
      {reports.map((r, i) => {
        const done = r.benefits.filter((b) => b.done).length;
        const requests = r.assets.filter((a) => !a.action.startsWith("View")).length;
        return (
          <article
            key={i}
            data-sponsor-report=""
            className="overflow-hidden rounded-2xl border bg-card print:break-before-page print:first-of-type:break-before-auto"
          >
            <div className="bg-sidebar p-6 text-white print:bg-white print:text-black">
              <div className="float-right ml-2 text-foreground print:hidden">
                <PrintReport />
              </div>
              <p className="text-sm">
                {r.event} · Opens {formatDate(r.start)}
              </p>
              <h2 className="mt-2 text-2xl font-semibold break-words">{r.company}</h2>
              <p className="mt-1 text-sm">
                {r.packageName || "Sponsorship"} · Report for {formatDate(today)}
              </p>
              {r.benefits.length > 0 && (
                <div className="mt-5">
                  <p className="text-sm font-medium">
                    {done} of {r.benefits.length} benefits delivered
                  </p>
                  <progress
                    className="mt-2 h-2 w-full accent-emerald-400"
                    aria-label="Benefits delivered"
                    value={done}
                    max={r.benefits.length}
                  />
                </div>
              )}
            </div>
            <section className="border-b p-5">
              <h3 className="font-semibold">Artwork</h3>
              <p className="text-muted-foreground mt-1 text-sm">
                {requests
                  ? requests === 1
                    ? "1 file needs your attention."
                    : requests + " files need your attention."
                  : "No artwork uploads requested."}
              </p>
              {r.assets.map((a) => (
                <div
                  key={a.ref}
                  className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t pt-3 text-sm"
                >
                  <div>
                    <p className="font-medium">{a.name}</p>
                    <p className="text-muted-foreground">
                      {a.ref}
                      {a.due && !a.action.startsWith("View") ? " · Due " + formatDate(a.due) : ""}
                    </p>
                  </div>
                  {preview ? (
                    <span>{a.action}</span>
                  ) : (
                    <Link
                      className="font-medium underline"
                      href={`/portal/items/${encodeURIComponent(a.ref)}`}
                    >
                      {a.action}
                    </Link>
                  )}
                </div>
              ))}
            </section>
            <section className="p-5">
              <h3 className="font-semibold">Package benefits</h3>
              {!r.benefits.length && (
                <p className="mt-2 text-sm text-muted-foreground">No package benefits listed.</p>
              )}
              {r.benefits.map((b, j) => (
                <div
                  key={j}
                  className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t pt-3 text-sm print:break-inside-avoid"
                >
                  <div className="min-w-0 flex-1">
                    <p className="font-medium break-words">{b.name}</p>
                    {b.due && <p className="text-muted-foreground">Target {formatDate(b.due)}</p>}
                  </div>
                  <span
                    className={
                      b.done
                        ? "rounded-full bg-emerald-50 px-3 py-1 text-emerald-800"
                        : "rounded-full bg-muted px-3 py-1"
                    }
                  >
                    {b.status}
                  </span>
                </div>
              ))}
            </section>
          </article>
        );
      })}
    </Page>
  );
}
