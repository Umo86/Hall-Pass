import Link from "next/link";
import { cn } from "@/lib/utils";
import { CardFooterLink, DashCard } from "./card";
import { lateLabel } from "./rules";
import type { OverdueSignoff } from "@/lib/queries/dashboard";

/**
 * Who the event's open sign-offs are sitting with. Each line opens the
 * Approvals list where they can be chased: that person's or team's
 * sign-offs for the team view (admins, Operations; `row.href`), else the
 * artwork waiting for sign-off (`href`).
 */
const SITTING_ROWS = 8;

export function SittingWithCard({
  rows,
  total,
  href,
}: {
  rows: { label: string; count: number; overdue: number; href?: string }[];
  total: number;
  href: string;
}) {
  const more = rows.length - SITTING_ROWS;
  return (
    <DashCard
      title="Sitting with"
      count={
        <span className="text-muted-foreground text-sm font-normal">({total} open sign-offs)</span>
      }
      footer={
        more > 0 ? (
          <CardFooterLink href={href}>
            {more} more {more === 1 ? "person or team" : "people and teams"}
          </CardFooterLink>
        ) : null
      }
    >
      {rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">Nothing is waiting on anyone.</p>
      ) : (
        <div className="text-sm">
          <div className="text-muted-foreground grid grid-cols-[minmax(0,1fr)_4rem_5rem] gap-2 px-2 pb-2 text-xs font-semibold sm:grid-cols-[minmax(0,2fr)_1fr_1fr_1fr]">
            <span>Person or team</span>
            <span className="hidden text-right sm:block">On time</span>
            <span className="text-right">Overdue</span>
            <span className="text-right">Open</span>
          </div>
          <ul className="divide-y border-t">
            {rows.slice(0, SITTING_ROWS).map((row) => (
              <li key={row.label}>
                <Link
                  href={row.href ?? href}
                  className="hover:bg-muted/50 grid min-h-11 grid-cols-[minmax(0,1fr)_4rem_5rem] items-center gap-2 px-2 py-2 text-right tabular-nums sm:grid-cols-[minmax(0,2fr)_1fr_1fr_1fr]"
                >
                  <span className="text-link truncate text-left font-semibold">{row.label}</span>
                  <span className="hidden sm:block">
                    {row.count - row.overdue}
                    <span className="sr-only"> on time</span>
                  </span>
                  <span className={cn(row.overdue > 0 && "text-destructive font-semibold")}>
                    {row.overdue}
                    <span className="sr-only"> overdue</span>
                  </span>
                  <span className="font-semibold">
                    {row.count}
                    <span className="sr-only"> open</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </DashCard>
  );
}

/**
 * Overdue sign-offs, most overdue first (highlighted): the item's name,
 * then its ref, who it is with and how late.
 */
export function OverdueCard({
  rows,
  total,
  seeAllHref,
}: {
  rows: OverdueSignoff[];
  total: number;
  seeAllHref: string;
}) {
  return (
    <DashCard
      title="Overdue sign-offs"
      count={
        total > 0 ? (
          <span className="bg-destructive/10 text-destructive rounded-md px-2 py-1 text-xs font-semibold tabular-nums">
            {total}
          </span>
        ) : undefined
      }
      footer={
        total > rows.length ? (
          <CardFooterLink href={seeAllHref}>See all {total} overdue</CardFooterLink>
        ) : null
      }
    >
      {rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">Nothing is overdue.</p>
      ) : (
        <ul className="-mx-2 divide-y text-sm">
          {rows.map((row, i) => (
            <li key={row.id}>
              <Link
                href={row.href}
                title={`${row.stepName} — ${row.name}`}
                className={cn(
                  "hover:bg-muted/50 block rounded-lg px-3 py-2.5",
                  i === 0 && "bg-destructive/5 hover:bg-destructive/10",
                )}
              >
                <span className="block font-semibold">{row.name}</span>
                <span className="text-muted-foreground mt-1 block text-xs">
                  {row.ref} · with {row.waitingOn} ·{" "}
                  <span className="text-destructive">{lateLabel(row.daysLate)}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </DashCard>
  );
}
