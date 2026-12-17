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
  contractorKinds,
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
type Options = {
  jobs: { id: string; name: string; due: string }[];
  partners: { id: string; name: string; role: string }[];
};
function Form({ source, jobs, partners }: { source?: SafetyForm } & Options) {
  const [ask, setAsk] = useState(!!source?.grantId);
  const [kind, setKind] = useState<SafetyForm["kind"]>(source?.kind ?? "Risk assessment");
  return (
    <>
      <label className={field}>
        Record type
        <SelectNative
          disabled={!!source}
          value={kind}
          onChange={(e) => {
            setAsk(false);
            setKind(e.target.value as SafetyForm["kind"]);
          }}
        >
          {safetyKinds.map((k) => (
            <option key={k}>{k}</option>
          ))}
        </SelectNative>
      </label>
      <input type="hidden" name="kind" value={kind} />
      <div key={kind} className="grid gap-3">
        {(jobs.length > 0 || source?.jobId) && (
          <label className={field}>
            Operations job
            {source?.jobId ? (
              <>
                <input type="hidden" name="jobId" value={source.jobId} />
                <span>{source.jobName}</span>
              </>
            ) : source ? (
              <span>Event-wide</span>
            ) : (
              <SelectNative name="jobId">
                <option value="">Event-wide</option>
                {jobs.map((j) => (
                  <option key={j.id} value={j.id}>
                    {j.name} · {formatDate(j.due)}
                  </option>
                ))}
              </SelectNative>
            )}
            <span className="text-xs font-normal text-muted-foreground">
              Linked jobs need current approval before production or delivery. Links remain fixed
              for all versions.
            </span>
          </label>
        )}
        {contractorKinds.some((k) => k === kind) &&
          partners.length > 0 &&
          (!source || source.grantId) && (
            <label className={field}>
              Request a file from the portal
              <SelectNative
                name="partner"
                required={!!source?.grantId}
                defaultValue={source?.grantId}
                onChange={(e) => setAsk(!!e.target.value)}
              >
                <option value="">Record internally</option>
                {partners.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} · {p.role}
                  </option>
                ))}
              </SelectNative>
              {ask && (
                <span className="text-xs">
                  The recipient sees the title, deadline and review feedback. Use a clear title
                  without private details.
                </span>
              )}
            </label>
          )}
        {!ask && (
          <label className={field}>
            Supporting file · PDF, JPEG or PNG up to 4 MB
            <Input
              type="file"
              name="attachment"
              accept="application/pdf,image/png,image/jpeg"
              required={!!source?.attachment}
            />
          </label>
        )}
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
            <details className="mb-3 text-xs">
              <summary className="cursor-pointer">Risk matrix · likelihood by severity</summary>
              <table className="mt-2 w-full text-center">
                <thead>
                  <tr>
                    <th>L / S</th>
                    {[1, 2, 3, 4, 5].map((s) => (
                      <th key={s}>{s}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {[1, 2, 3, 4, 5].map((l) => (
                    <tr key={l}>
                      <th>{l}</th>
                      {[1, 2, 3, 4, 5].map((s) => (
                        <td className="border p-1" key={s}>
                          {s * l}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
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
            ? ask
              ? "Submission deadline"
              : "Expiry date"
            : ask
              ? "Submission deadline"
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
  jobs,
  partners,
  entries,
  code,
  exportable,
  today,
  edit,
  training = false,
  editionId,
  reviewer,
  userId,
}: {
  entries: Entry[];
  code: string;
  exportable: boolean;
  today: string;
  edit: boolean;
  training?: boolean;
  editionId: string;
  reviewer?: string | null;
  userId: string;
} & Options) {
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
  function send(payload: unknown, file?: File) {
    setError("");
    start(async () => {
      const result = await saveSafety(payload, file);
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
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-6">
        {[
          "All records",
          "Awaiting file",
          "Awaiting review",
          "Changes requested",
          "Review due",
          "Approved",
        ].map((label) => (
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
        ))}
      </div>
      {current.some(
        (r) =>
          r.contents.reviewDate <=
          new Date(Date.parse(today) + 30 * 86400000).toISOString().slice(0, 10),
      ) && (
        <p className="rounded-lg border bg-muted p-3 text-sm">
          Due or overdue within 30 days ·{" "}
          {
            current.filter(
              (r) =>
                r.contents.reviewDate <=
                new Date(Date.parse(today) + 30 * 86400000).toISOString().slice(0, 10),
            ).length
          }{" "}
          records. Earliest dates appear first.
        </p>
      )}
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
            {form.jobName && (
              <a className="text-sm text-link" href={"/" + code + "/operations?work=" + form.jobId}>
                Operations · {form.jobName}
              </a>
            )}
            {form.contractor && <p className="text-sm">Portal · {form.contractor}</p>}
            {form.attachment && (
              <a className="text-link text-sm underline" href={"/api/safety-file/" + r.id}>
                Download {form.attachment.name}
              </a>
            )}
            {r.comment && <p className="rounded-lg bg-muted p-3 text-sm">{r.comment}</p>}
            <details>
              <summary className="cursor-pointer font-medium text-link text-sm">
                Review details and history
              </summary>
              <div className="mt-3 grid gap-4">
                <Details data={form} />
                {edit &&
                  !form.requested &&
                  r.status === "pending" &&
                  r.authorId !== userId &&
                  reviewer !== undefined &&
                  reviewer !== userId && (
                    <p className="text-sm">
                      {reviewer
                        ? "Waiting for the assigned safety reviewer."
                        : "The event director needs to assign a safety reviewer."}
                    </p>
                  )}
                {edit &&
                  (reviewer === undefined || reviewer === userId) &&
                  !form.requested &&
                  r.status === "pending" &&
                  r.authorId !== userId && (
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
                          competent: training ? "simulation" : data.has("competent"),
                        });
                      }}
                    >
                      <label className={field}>
                        {form.grantId ? "Review notes shared with the contractor" : "Review notes"}
                        <Textarea name="comment" required maxLength={1500} />
                      </label>
                      <label className="text-sm">
                        <input type="checkbox" name="competent" required />{" "}
                        {training
                          ? "Simulate a review of this fictional record. This has no operational validity."
                          : "I am competent and authorised to review this work and have checked this version."}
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
                {!form.requested && r.status === "pending" && r.authorId === userId && (
                  <p className="text-sm">A different authorised reviewer must make the decision.</p>
                )}
                {history.get(r.recordId)?.map(({ entry, actor }) => (
                  <details key={entry.id} className="border-t pt-2 text-sm">
                    <summary className="cursor-pointer">
                      v{entry.version} · {entry.status} · {actor} · {formatDate(entry.createdAt)}
                    </summary>
                    <p>{entry.comment}</p>
                    <Details data={entry.contents} />
                    {entry.contents.attachment && (
                      <a className="text-link underline" href={"/api/safety-file/" + entry.id}>
                        {entry.contents.attachment.name}
                      </a>
                    )}
                    <p className="text-muted-foreground text-xs">SHA-256 · {entry.digest}</p>
                  </details>
                ))}
              </div>
            </details>
            {edit && (!form.grantId || partners.length > 0) && (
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
                    template: {
                      ...form,
                      jobId: undefined,
                      jobName: undefined,
                      supplier: undefined,
                      attachment: undefined,
                      title: "",
                      location: "",
                      responsible: "",
                      reviewDate: "",
                    },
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
                const fd = new FormData(e.currentTarget);
                const file = fd.get("attachment");
                send(
                  {
                    grantId: fd.get("partner") || undefined,
                    editionId,
                    recordId: draft.id,
                    sequence: draft.source?.sequence ?? 0,
                    action: "submit",
                    contents: Object.fromEntries(fd),
                  },
                  file instanceof File && file.size ? file : undefined,
                );
              }}
            >
              <Form
                jobs={jobs}
                partners={partners}
                source={draft.source?.contents ?? draft.template}
              />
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
