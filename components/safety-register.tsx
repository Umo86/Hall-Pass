"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { saveSafety } from "@/app/actions/safety";
import { Page, PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { SelectNative } from "@/components/ui/select-native";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import type { safetyRecords } from "@/lib/db/schema";
import { formatDate } from "@/lib/format";
import {
  safetyKinds,
  prompts,
  safetyState,
  riskScores,
  type SafetyForm,
} from "@/lib/domain/safety";

type Row = typeof safetyRecords.$inferSelect;
type Entry = { entry: Row; actor: string | null };
const field = "grid gap-1.5 text-sm font-medium";
const fields = ["hazard", "controls", "actions"] as const;
const ratings = {
  likelihood: "Initial likelihood",
  severity: "Initial severity",
  afterLikelihood: "Residual likelihood",
  afterSeverity: "Residual severity",
};
function Form({ source }: { source?: SafetyForm }) {
  const [kind, setKind] = useState<SafetyForm["kind"]>(source?.kind ?? "Risk assessment");
  return (
    <>
      <label className={field}>
        Record type
        <SelectNative
          disabled={!!source}
          value={kind}
          onChange={(e) => setKind(e.target.value as SafetyForm["kind"])}
        >
          {safetyKinds.map((k) => (
            <option key={k}>{k}</option>
          ))}
        </SelectNative>
      </label>
      <input type="hidden" name="kind" value={kind} />
      <div key={kind} className="grid gap-3">
        <label className={field}>
          Activity or title
          <Input name="title" required maxLength={160} defaultValue={source?.title} />
        </label>
        <label className={field}>
          Location
          <Input name="location" required maxLength={180} defaultValue={source?.location} />
        </label>
        <label className={field}>
          {kind === "Insurance" || kind === "Contractor certificate"
            ? "People and work covered"
            : "People affected and how"}
          <Input name="people" required maxLength={500} defaultValue={source?.people} />
        </label>
        {fields.map((name, i) => (
          <label className={field} key={name}>
            {prompts[kind][i]}
            <Textarea required name={name} maxLength={4000} defaultValue={source?.[name]} />
          </label>
        ))}
        {kind === "Risk assessment" && (
          <fieldset className="rounded-lg border p-3">
            <legend className="px-1 text-sm font-semibold">Risk scoring</legend>
            <p className="text-muted-foreground mb-3 text-sm">
              Use 1 (lowest) to 5 (highest) for likelihood and severity. Scores are multiplied for
              comparison. A score never grants approval.
            </p>
            <div className="grid grid-cols-2 gap-3">
              {Object.entries(ratings).map(([key, label]) => (
                <label className={field} key={key}>
                  {label}
                  <Input
                    name={key}
                    type="number"
                    required
                    min={1}
                    max={5}
                    defaultValue={
                      source?.kind === "Risk assessment"
                        ? source[key as keyof typeof ratings]
                        : undefined
                    }
                  />
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <label className={field}>
          Person responsible
          <Input name="responsible" required maxLength={160} defaultValue={source?.responsible} />
        </label>
        <label className={field}>
          {kind === "Insurance" || kind === "Contractor certificate"
            ? "Expiry date"
            : "Next review date"}
          <Input name="reviewDate" type="date" required defaultValue={source?.reviewDate} />
        </label>
      </div>
    </>
  );
}
function Details({ data }: { data: SafetyForm }) {
  const score = riskScores(data);
  return (
    <div className="grid gap-2 text-sm wrap-anywhere">
      <p>
        {data.title} · {data.location} · {data.responsible} · Review {formatDate(data.reviewDate)}
      </p>
      <p>
        <strong>People affected</strong> · {data.people}
      </p>
      {fields.map((k, i) => (
        <div key={k}>
          <strong>{prompts[data.kind][i]}</strong>
          <p className="whitespace-pre-wrap">{data[k]}</p>
        </div>
      ))}
      {score && data.kind === "Risk assessment" && (
        <p className="rounded-lg bg-muted p-3 font-medium">
          Initial {data.likelihood} × {data.severity} = {score.initial} · Residual{" "}
          {data.afterLikelihood} × {data.afterSeverity} = {score.residual}
        </p>
      )}
    </div>
  );
}
export function SafetyRegister({
  entries,
  code,
  exportable,
  today,
  edit,
  editionId,
  userId,
}: {
  entries: Entry[];
  code: string;
  exportable: boolean;
  today: string;
  edit: boolean;
  editionId: string;
  userId: string;
}) {
  const [draft, setDraft] = useState<{ id: string; source?: Row; template?: SafetyForm } | null>(
    null,
  );
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const [filter, setFilter] = useState("All records");
  const router = useRouter();
  const history = new Map<string, Entry[]>();
  for (const e of entries) {
    const list = history.get(e.entry.recordId) ?? [];
    list.push(e);
    history.set(e.entry.recordId, list);
  }
  const current = Array.from(history.values())
    .map((group) => group[0].entry)
    .sort((a, b) => a.contents.reviewDate.localeCompare(b.contents.reviewDate));
  function send(payload: unknown) {
    setError("");
    start(async () => {
      const result = await saveSafety(payload);
      if (!result.ok) {
        setError(result.error);
        toast.error(result.error);
        return;
      }
      setDraft(null);
      setFilter("All records");
      toast.success(result.message);
      router.refresh();
    });
  }
  const visible = current.filter(
    (r) => filter === "All records" || safetyState(r, today) === filter,
  );
  return (
    <Page>
      <PageHeader
        title="Event safety"
        description="Review risk assessments, method statements and event checks. Each revision needs a fresh decision."
        actions={
          <>
            {exportable && visible.length > 0 && (
              <>
                {" "}
                {(["xlsx", "pdf"] as const).map((kind) => (
                  <Button key={kind} variant="outline" asChild>
                    <a
                      href={`/api/exports/safety/${encodeURIComponent(code)}?kind=${kind}&filter=${encodeURIComponent(filter)}`}
                      download
                    >
                      {kind === "pdf" ? "Export PDF" : "Export Excel"}
                    </a>
                  </Button>
                ))}{" "}
              </>
            )}
            {edit ? (
              <Button
                onClick={() => {
                  setError("");
                  setDraft({ id: crypto.randomUUID() });
                }}
              >
                <Plus />
                New record
              </Button>
            ) : null}
          </>
        }
      />
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {["All records", "Awaiting review", "Changes requested", "Review due", "Approved"].map(
          (label) => (
            <button
              key={label}
              onClick={() => setFilter(label)}
              aria-pressed={filter === label}
              className="rounded-xl bg-card border p-3 text-left aria-pressed:border-primary"
            >
              <span className="text-muted-foreground text-sm">{label}</span>
              <strong className="block text-2xl">
                {
                  current.filter((r) => label === "All records" || safetyState(r, today) === label)
                    .length
                }
              </strong>
            </button>
          ),
        )}
      </div>
      {visible.length === 0 && (
        <p className="bg-card rounded-xl border p-6 text-sm">
          {current.length ? "No matching records" : "No safety records submitted for this event."}
        </p>
      )}
      {visible.map((r) => {
        const form = r.contents;
        const state = safetyState(r, today);
        return (
          <article key={r.id} className="grid gap-3 rounded-xl border bg-card p-5 wrap-anywhere">
            <div className="flex flex-wrap justify-between gap-2">
              <div>
                <p className="text-muted-foreground text-xs">
                  {form.kind} · Version {r.version}
                </p>
                <h2 className="font-semibold">{form.title}</h2>
              </div>
              <span className={state === "Approved" ? "text-emerald-700" : "text-amber-800"}>
                {state}
              </span>
            </div>
            <p className="text-sm">
              {form.location} · {form.responsible} · Review {formatDate(form.reviewDate)}
            </p>
            {r.comment && <p className="rounded-lg bg-muted p-3 text-sm">{r.comment}</p>}
            <details>
              <summary className="cursor-pointer font-medium text-link text-sm">
                Review details and history
              </summary>
              <div className="mt-3 grid gap-4">
                <Details data={form} />
                {edit && r.status === "pending" && r.authorId !== userId && (
                  <form
                    className="grid gap-3 rounded-lg border p-3"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const data = new FormData(
                        e.currentTarget,
                        e.nativeEvent instanceof SubmitEvent ? e.nativeEvent.submitter : null,
                      );
                      send({
                        editionId,
                        recordId: r.recordId,
                        sequence: r.sequence,
                        action: data.get("action"),
                        comment: data.get("comment"),
                        competent: data.has("competent"),
                      });
                    }}
                  >
                    <label className={field}>
                      Review notes
                      <Textarea name="comment" required maxLength={1500} />
                    </label>
                    <label className="text-sm">
                      <input type="checkbox" name="competent" required /> I am competent and
                      authorised to review this work and have checked this version.
                    </label>
                    <div className="flex flex-wrap gap-2">
                      <Button disabled={pending} name="action" value="returned" variant="outline">
                        Request changes
                      </Button>
                      <Button
                        disabled={pending || form.reviewDate <= today}
                        name="action"
                        value="approved"
                      >
                        <ShieldCheck />
                        Approve version
                      </Button>
                    </div>
                  </form>
                )}
                {r.status === "pending" && r.authorId === userId && (
                  <p className="text-sm">A different authorised reviewer must make the decision.</p>
                )}
                {history.get(r.recordId)?.map(({ entry, actor }) => (
                  <details key={entry.id} className="border-t pt-2 text-sm">
                    <summary className="cursor-pointer">
                      v{entry.version} · {entry.status} · {actor} · {formatDate(entry.createdAt)}
                    </summary>
                    <p>{entry.comment}</p>
                    <Details data={entry.contents} />
                    <p className="text-muted-foreground text-xs">SHA-256 · {entry.digest}</p>
                  </details>
                ))}
              </div>
            </details>
            {edit && (
              <Button
                className="w-fit"
                variant="outline"
                size="sm"
                onClick={() => {
                  setError("");
                  setDraft({ id: r.recordId, source: r });
                }}
              >
                Revise record
              </Button>
            )}
            {edit && (form.kind === "Risk assessment" || form.kind === "Method statement") && (
              <Button
                size="sm"
                variant="outline"
                className="w-fit"
                onClick={() => {
                  setError("");
                  setDraft({
                    id: crypto.randomUUID(),
                    template: { ...form, title: "", location: "", responsible: "", reviewDate: "" },
                  });
                }}
              >
                Use as template
              </Button>
            )}
          </article>
        );
      })}
      <Dialog
        open={!!draft}
        onOpenChange={(value) => {
          if (!value && !pending) setDraft(null);
        }}
      >
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
          <DialogTitle>{draft?.source ? "Revise record" : "New safety record"}</DialogTitle>
          <DialogDescription>
            Submit for competent review. Any previous approval will be superseded. Keep personal
            medical details out of this register.
          </DialogDescription>
          {draft && (
            <form
              className="grid min-w-0 gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                send({
                  editionId,
                  recordId: draft.id,
                  sequence: draft.source?.sequence ?? 0,
                  action: "submit",
                  contents: Object.fromEntries(new FormData(e.currentTarget)),
                });
              }}
            >
              <Form source={draft.source?.contents ?? draft.template} />
              {error && (
                <p role="alert" className="text-destructive text-sm">
                  {error}
                </p>
              )}
              <Button disabled={pending}>Submit for review</Button>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </Page>
  );
}
