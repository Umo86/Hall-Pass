"use client";
import Link from "next/link";
import { useState, useTransition, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, ArrowUpRight } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SelectNative } from "@/components/ui/select-native";
import { Textarea } from "@/components/ui/textarea";
import { formatDate } from "@/lib/format";
import type { BoardRow } from "@/lib/queries/department-setup";
import { updateDepartment } from "@/app/actions/department-setup";

type Props = {
  rows: BoardRow[];
  code: string;
  event: string;
  admin: boolean;
  locked: boolean;
  today: string;
  mine: string | null;
};
export function DepartmentBoard(props: Props) {
  const { admin, mine, today, code } = props;
  const rows = props.rows.filter((r) => r.visible);
  const [focus, setFocus] = useState(false);
  if (!rows.length) return null;
  const count = rows.filter((r) => r.ready).length;
  const missing = rows.filter((r) => !r.owners.length).length;
  const blocked = rows.filter((r) => r.waiting).length;
  const late = rows.filter((r) => !r.ready && r.due && r.due < today).length;
  const selected = rows
    .filter((r) => !focus || !r.ready)
    .sort(
      (a, b) =>
        Number(b.id === mine) - Number(a.id === mine) || Number(!!b.waiting) - Number(!!a.waiting),
    );
  return (
    <section id="departments" className="scroll-mt-20 overflow-hidden rounded-xl border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-3 p-5">
        <div>
          <h2 className="text-lg font-semibold">
            {rows.length === 1 ? rows[0].name + " readiness" : "Department readiness"}
          </h2>
          <p className="text-muted-foreground text-sm">
            {admin
              ? "Department admins own setup. You can review or update any team."
              : "Department admins confirm their own checklist and request help here."}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {admin && (
            <>
              <Button asChild size="sm" variant="outline">
                <Link href="/users">Manage people</Link>
              </Button>
              <Button asChild size="sm" variant="outline">
                <Link href={"/" + code + "/setup"}>Event setup</Link>
              </Button>
            </>
          )}
          <Button size="sm" variant="outline" aria-pressed={focus} onClick={() => setFocus(!focus)}>
            {focus ? "Show all" : "Needs attention"}
          </Button>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-px border-y bg-border sm:grid-cols-4">
        {[
          ["Ready", count + " / " + rows.length],
          ["No owner", missing],
          ["Waiting on a team", blocked],
          ["Overdue", late],
        ].map(([label, value]) => (
          <div key={label} className="bg-muted/70 px-5 py-3">
            <div className="text-xs font-medium text-muted-foreground">{label}</div>
            <strong className="text-xl tabular-nums">{value}</strong>
          </div>
        ))}
      </div>
      {!selected.length && (
        <p className="p-5 text-sm">
          {rows.length
            ? "All departments have confirmed their checklists."
            : "No active departments. Add one in Users."}
        </p>
      )}
      {selected.map((r) => (
        <Team key={r.id + ":" + r.version} {...props} row={r} />
      ))}
    </section>
  );
}
function Team({
  row: r,
  rows,
  code,
  event,
  admin,
  locked,
  today,
  mine,
}: Props & { row: BoardRow }) {
  const hydrated = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  const [busy, start] = useTransition(),
    router = useRouter();
  const [error, setError] = useState("");
  const waiting = rows.find((t) => t.id === r.waiting);
  const late = !r.ready && r.due && r.due < today;
  const state = r.waiting
    ? "Waiting on " + (waiting?.name ?? "archived team")
    : !r.owners.length
      ? "Owner needed"
      : r.ready
        ? "Ready"
        : r.done.length
          ? "In progress"
          : "To do";
  const writable = r.editable && !locked;
  const requests = rows.filter((t) => t.waiting === r.id);
  return (
    <details
      id={"team-" + r.id}
      open={!admin && !!mine && (r.id === mine || r.waiting === mine)}
      className="group scroll-mt-20 border-b text-sm last:border-0"
    >
      <summary className="grid cursor-pointer list-none grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 px-5 py-3 hover:bg-muted/40 sm:grid-cols-[1.3fr_1fr_1fr_1.3fr_auto]">
        <span className="font-semibold wrap-anywhere">
          {r.name}
          {requests.length > 0 && (
            <span className="block text-xs text-link">{requests.length} incoming</span>
          )}
        </span>
        <span className="text-xs text-muted-foreground wrap-anywhere">
          {r.owners.join(", ") || "Unassigned"}
        </span>
        <span className="flex items-center gap-2 tabular-nums">
          <progress
            className="h-1.5 w-14 max-w-full accent-teal-700"
            value={r.done.length}
            max={r.brief.checks.length}
            aria-label={r.name + " checklist"}
          />
          {r.done.length}/{r.brief.checks.length}
        </span>
        <span
          className={
            r.ready
              ? "text-emerald-700"
              : r.waiting || late
                ? "text-destructive"
                : "text-muted-foreground"
          }
        >
          {state}
          {r.due && (
            <span className="block text-xs">
              {late ? "Overdue · " : "Due "}
              {formatDate(r.due)}
            </span>
          )}
        </span>
        <ChevronDown className="hidden size-4 group-open:rotate-180 sm:block" />
      </summary>
      <form
        method="post"
        className="grid gap-4 bg-muted/25 px-5 pb-5 pt-3 md:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          start(async () => {
            setError("");
            const result = await updateDepartment({
              event,
              team: r.id,
              version: r.version,
              checks: f.getAll("checks"),
              due: f.get("due"),
              waiting: f.get("waiting"),
              note: f.get("note"),
            });
            if (!result.ok) {
              setError(result.error);
              return;
            }
            toast.success(result.message);
            router.refresh();
          });
        }}
      >
        <div className="grid content-start gap-3">
          {requests.map((t) => (
            <p key={t.id} className="rounded-md border bg-card p-3 wrap-anywhere">
              <b>{t.name} needs this team</b> {t.note}{" "}
              {t.due && <span> · Due {formatDate(t.due)}</span>}
            </p>
          ))}
          {r.brief.checks.map((c) => (
            <label key={c} className="flex items-start gap-2">
              <input
                name="checks"
                value={c}
                type="checkbox"
                disabled={!writable}
                defaultChecked={r.done.includes(c)}
                className="mt-1 accent-teal-700"
              />
              {c}
            </label>
          ))}
          {!r.owners.length && (
            <p className="text-xs text-muted-foreground">
              A manager with this department and event access is required for readiness.
            </p>
          )}
          <div className="flex flex-wrap gap-4">
            {r.brief.path !== "dashboard" && (
              <Link
                className="flex items-center gap-1 font-medium text-link"
                href={
                  r.brief.path === "my-work"
                    ? "/my-work?event=" + code
                    : "/" + code + "/" + r.brief.path
                }
              >
                {r.brief.link}
                <ArrowUpRight className="size-4" />
              </Link>
            )}
            {admin && !r.owners.length && (
              <Link href="/users/new" className="text-link">
                Add department admin
              </Link>
            )}
          </div>
        </div>
        {writable ? (
          <div className="grid gap-3">
            <div className="grid gap-2 sm:grid-cols-2">
              <label>
                Setup due
                <Input type="date" name="due" defaultValue={r.due} />
              </label>
              <label>
                Waiting on
                <SelectNative name="waiting" defaultValue={r.waiting}>
                  <option value="">No dependency</option>
                  {rows
                    .filter((t) => t.id !== r.id)
                    .map((t) => (
                      <option value={t.id} key={t.id}>
                        {t.name}
                      </option>
                    ))}
                </SelectNative>
              </label>
            </div>
            <label>
              Update or request
              <Textarea
                name="note"
                maxLength={600}
                defaultValue={r.note}
                placeholder="What does the other team need to do?"
              />
            </label>
            <p className="text-xs text-muted-foreground">
              Saving a new request notifies the other department admins. Clear the dependency once
              resolved.
            </p>
            {error && (
              <p role="alert" className="text-destructive">
                {error}
              </p>
            )}
            <Button className="justify-self-start" type="submit" disabled={busy || !hydrated}>
              Save {r.name} setup
            </Button>
          </div>
        ) : (
          <p className="whitespace-pre-wrap wrap-anywhere">{r.note}</p>
        )}
      </form>
    </details>
  );
}
