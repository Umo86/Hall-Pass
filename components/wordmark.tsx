import { cn } from "@/lib/utils";

export function Wordmark({
  name,
  size = "md",
  className,
}: {
  name: string;
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex min-w-0 max-w-full items-center gap-[0.45em] font-bold tracking-[-0.04em] select-none",
        size === "sm" && "text-lg",
        size === "md" && "text-2xl",
        size === "lg" && "text-3xl sm:text-4xl",
        className,
      )}
    >
      <span aria-hidden className="mx-[0.12em] flex shrink-0 -skew-x-[18deg] gap-[0.12em]">
        <span className="h-[0.9em] w-[0.43em] rounded-[0.08em] bg-[#b9ef71]" />
        <span className="mt-[0.2em] h-[0.9em] w-[0.43em] rounded-[0.08em] bg-[#87b7ff]" />
      </span>
      <span className="truncate">{name}</span>
    </span>
  );
}

export function AccentRule({ className }: { className?: string }) {
  return (
    <span className={cn("flex h-1 w-full overflow-hidden rounded-full", className)} aria-hidden>
      <span className="flex-1 bg-[#b9ef71]" />
      <span className="flex-1 bg-[#87b7ff]" />
    </span>
  );
}
