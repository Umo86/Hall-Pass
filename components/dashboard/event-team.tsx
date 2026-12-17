"use client";
import { useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { saveStaffing } from "@/app/actions/staffing";
import type { Panel } from "@/lib/queries/staffing";
export function EventTeam({
  event,
  p,
  teams,
}: {
  event: string;
  p: Panel;
  teams: { id: string; name: string }[];
}) {
  const [busy, start] = useTransition();
  return (
    <section id="event-team" className="rounded-xl border bg-card p-5 space-y-3">
      <h2 className="text-lg font-semibold">Event team</h2>
      <div className="flex flex-wrap gap-x-8 gap-y-1 text-sm">
        <span>
          Event director · <strong>{p.owner || "Unassigned"}</strong>
        </span>
        <span>
          Safety reviewer · <strong>{p.reviewer || "Unassigned"}</strong>
        </span>
      </div>
      {!p.edit ? (
        <p className="text-sm text-muted-foreground">
          The event director assigns department leads and a competent independent safety reviewer.
          Department leads complete the checklists below.
        </p>
      ) : (
        <details>
          <summary className="cursor-pointer text-sm font-medium text-link">
            Assign event team
          </summary>
          <form
            className="mt-4 space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              start(async () => {
                const leads = Object.fromEntries(
                  teams.map((t) => [t.id, String(data.get(t.id) || "")]).filter((pair) => pair[1]),
                );
                const result = await saveStaffing({
                  event,
                  version: p.version,
                  leads,
                  reviewer: data.get("reviewer") || null,
                });
                if (!result.ok) toast.error(result.error);
                else toast.success("Event team saved");
              });
            }}
          >
            <p className="text-sm text-muted-foreground">
              Choose active colleagues with event access. Each lead can update their department
              checklist for this event. Saving names you as director and notifies new assignees in
              HallPass.
            </p>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {[...teams, { id: "reviewer", name: "Independent safety reviewer" }].map((t) => {
                const review = t.id === "reviewer",
                  people = review ? p.reviewers : p.options.filter((o) => o.team === t.id);
                return (
                  <label className="text-sm font-medium grid gap-1" key={t.id}>
                    {t.name}
                    <select
                      className="rounded-md border bg-background p-2 font-normal min-w-0"
                      name={t.id}
                      defaultValue={review ? p.reviewerId : p.leads[t.id] || ""}
                    >
                      <option value="">{people.length ? "Unassigned" : "No eligible staff"}</option>
                      {people.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.name}
                        </option>
                      ))}
                    </select>
                  </label>
                );
              })}
            </div>
            <p className="text-sm text-muted-foreground">
              Only select a competent reviewer with safety editing access. Nobody can decide their
              own submission. You can leave vacancies open.
            </p>
            <Button disabled={busy} type="submit">
              {busy ? "Saving…" : "Save event team"}
            </Button>
          </form>
        </details>
      )}
    </section>
  );
}
