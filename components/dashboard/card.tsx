import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * One dashboard card: a heading (a link when there is a page behind it),
 * an optional muted count beside it, the content, and a footer link.
 */
export function DashCard({
  title,
  titleHref,
  count,
  footer,
  className,
  children,
}: {
  title: string;
  titleHref?: string | null;
  count?: React.ReactNode;
  footer?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className={cn("bg-card flex min-w-0 flex-col gap-3 rounded-xl border p-4 sm:p-5", className)}
    >
      <div className="flex min-w-0 flex-col gap-3">
        <h2 className="-mx-4 -mt-4 border-b px-4 py-4 text-lg font-semibold tracking-tight sm:-mx-5 sm:-mt-5 sm:px-5">
          {titleHref ? (
            <Link href={titleHref} className="hover:underline">
              {title}
            </Link>
          ) : (
            title
          )}
          {count != null && <span className="ml-1.5">{count}</span>}
        </h2>
        {children}
      </div>
      {footer && <div className="mt-auto">{footer}</div>}
    </section>
  );
}

/** "See all 69 overdue →" at the foot of a card. */
export function CardFooterLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      className="text-link hover:underline inline-flex w-fit items-center gap-1 text-sm"
    >
      {children}
      <ArrowRight className="size-3.5" aria-hidden />
    </Link>
  );
}
