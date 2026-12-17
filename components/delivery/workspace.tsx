"use client";
import { useState } from "react";
import { Schedule, Workload } from "./overview";
import Link from "next/link";
import { CalendarDays, Plus, Search } from "lucide-react";
import { Page, PageHeader } from "@/components/page-header";
import { ActionForm, field, useSales } from "@/components/sponsorship/sales-context";
import { Assignment } from "@/components/sponsorship/handovers";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { SelectNative } from "@/components/ui/select-native";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import {
  categories,
  categoryFor,
  deliveryCounts,
  isOpen,
  needsHelp,
  stages,
} from "@/lib/domain/delivery";
import { teamNames, type DeliveryTeam } from "@/lib/domain/handovers";
import type { SalesView } from "@/lib/queries/sales";

type Row = SalesView["work"][number];
type Props = {
  team: DeliveryTeam;
  initial?: string;
  plan: boolean;
  assign: boolean;
  admin: boolean;
  calendar: boolean;
  upload: boolean;
  showInternal: boolean;
  exportable: boolean;
};

function Fields({ team, row }: { team: DeliveryTeam; row?: Row }) {
  const data = useSales();
  return (
    <>
      {(!row || row.internal) && (
        <label className={field + " sm:col-span-2"}>
          {team === "ops" ? "Job title" : "Campaign name"}
          <Input name="title" required maxLength={180} defaultValue={row?.benefit} />
        </label>
      )}
      <label className={field}>
        {team === "ops" ? "Work type" : "Channel"}
        <SelectNative
          name="category"
          defaultValue={row ? (row.category ?? categoryFor(team, row.benefit)) : undefined}
        >
          {categories[team].map((v) => (
            <option key={v}>{v}</option>
          ))}
        </SelectNative>
      </label>
      {(!row || row.internal) && (
        <label className={field}>
          Due date
          <Input name="due" required type="date" defaultValue={row?.due} />
        </label>
      )}
      {row && (
        <label className={field}>
          Stage
          <SelectNative name="stage" defaultValue={row.stage ?? stages[team][0]}>
            {stages[team].map((v) => (
              <option key={v}>{v}</option>
            ))}
          </SelectNative>
        </label>
      )}
      {team === "ops" && (
        <>
          <label className={field}>
            Location
            <Input name="location" maxLength={180} defaultValue={row?.location ?? ""} />
          </label>
          {data.canUseSuppliers && (
            <label className={field}>
              Supplier
              <SelectNative name="supplierId" defaultValue={row?.supplierId ?? ""}>
                <option value="">Unassigned</option>
                {data.directory
                  .filter((s) => !s.archived || s.id === row?.supplierId)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
              </SelectNative>
            </label>
          )}
        </>
      )}
      <label className={field + " sm:col-span-2"}>
        Brief and progress notes
        <Textarea name="brief" maxLength={2000} defaultValue={row?.brief ?? ""} />
      </label>
      {row && (
        <label className={field + " sm:col-span-2"}>
          Blocker
          <Input
            name="blocker"
            maxLength={500}
            defaultValue={row.blocker ?? ""}
            placeholder="Leave blank when resolved"
          />
        </label>
      )}
    </>
  );
}
function Plan({ row: r }: { row: Row }) {
  const data = useSales();
  const supplier = data.directory.find((s) => s.id === r.supplierId)?.name;
  return (
    <div className="grid min-w-0 gap-2 text-sm">
      <div className="flex flex-wrap gap-2">
        {[
          r.category ?? categoryFor(r.team, r.benefit),
          r.status === "accepted" ? (r.stage ?? stages[r.team][0]) : null,
          r.location,
          r.evidence,
          r.proofName,
          supplier,
        ].map((v, i) =>
          v ? (
            <span
              key={i}
              className="bg-muted rounded-md px-2 py-1 text-xs font-medium wrap-anywhere"
            >
              {v}
            </span>
          ) : null,
        )}
      </div>
      {r.brief && <p className="whitespace-pre-line wrap-anywhere">{r.brief}</p>}
      {r.canAct && r.status === "accepted" && (
        <details>
          <summary className="text-link cursor-pointer py-1 font-semibold">Update plan</summary>
          <ActionForm
            className="mt-2 grid gap-3 rounded-lg border p-4 sm:grid-cols-2"
            action="planJob"
            extra={{ id: r.id, version: r.version }}
            label="Save plan"
          >
            <Fields team={r.team} row={r} />
          </ActionForm>
        </details>
      )}
    </div>
  );
}

export function TeamWorkspace({
  team,
  plan,
  assign,
  initial,
  admin,
  upload,
  calendar,
  showInternal,
  exportable,
}: Props) {
  const { work, code, userId, today, people, locked } = useSales();
  const [mode, setMode] = useState("work");
  const [selected, setSelected] = useState(initial);
  const [request, setRequest] = useState("");
  const [filter, setFilter] = useState(initial ? "selected" : "active");
  const [search, setSearch] = useState("");
  const [owner, setOwner] = useState("");
  const marketing = team === "marketing";
  const title = marketing ? "Add campaign" : "Add job";
  const counts = deliveryCounts(work, today);
  const members = people.filter((p) => p.team === team && (assign || p.id === userId));
  const visible = work.filter(
    (r) =>
      (filter === "selected"
        ? r.id === selected
        : filter === "all"
          ? true
          : filter === "active"
            ? isOpen(r)
            : filter === "late"
              ? isOpen(r) && r.due < today
              : filter === "blocked"
                ? needsHelp(r)
                : r.status === filter) &&
      (!owner || (r.ownerId ?? "queue") === owner) &&
      [
        r.company,
        r.benefit,
        r.owner,
        r.category ?? categoryFor(team, r.benefit),
        r.location,
        r.stage,
        r.brief,
        r.blocker,
      ]
        .join(" ")
        .toLowerCase()
        .includes(search.toLowerCase().trim()),
  );
  function reset(value: string) {
    setMode("work");
    setFilter(value);
    setSearch("");
    setOwner("");
  }
  return (
    <Page>
      <PageHeader
        title={teamNames[team]}
        description={
          locked
            ? "Archived event · Read only"
            : !showInternal
              ? "Sponsorship handovers for this team."
              : marketing
                ? "Plan campaigns and track sponsor content through to publication."
                : "Coordinate suppliers, production and on-site delivery."
        }
        actions={
          <>
            {calendar && (
              <Button asChild variant="outline">
                <Link href={`/${code}/calendar?f=${team}`}>
                  <CalendarDays />
                  Calendar
                </Link>
              </Button>
            )}
            {plan && (
              <Button onClick={() => setRequest(crypto.randomUUID())}>
                <Plus />
                {title}
              </Button>
            )}
          </>
        }
      />
      <Dialog
        open={!!request}
        onOpenChange={(open) => {
          if (!open) setRequest("");
        }}
      >
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            Plan independent work for {code}. This will also appear in the owner’s My Work list.
          </DialogDescription>
          <ActionForm
            action="createJob"
            extra={{ team, requestId: request }}
            label={marketing ? "Save campaign" : "Save job"}
            className="grid min-w-0 gap-3 sm:grid-cols-2"
            onSaved={() => {
              setRequest("");
              reset("active");
            }}
          >
            <label className={field + " sm:col-span-2"}>
              Owner
              <SelectNative name="ownerId" required defaultValue={userId}>
                {admin && <option value={userId}>Me</option>}
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </SelectNative>
            </label>
            <Fields team={team} />
          </ActionForm>
        </DialogContent>
      </Dialog>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {(
          [
            ["active", "Active"],
            ["late", "Overdue"],
            ["blocked", "Needs help"],
            ["delivered", "Delivered"],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            aria-pressed={filter === k}
            onClick={() => reset(k)}
            className="bg-card hover:border-primary aria-pressed:border-primary rounded-xl border p-4 text-left aria-pressed:ring-1 aria-pressed:ring-primary"
          >
            <span className="text-muted-foreground text-sm font-medium">{label}</span>
            <strong
              className={
                "mt-1 block text-2xl " +
                (k === "late" && counts[k]
                  ? "text-destructive"
                  : k === "delivered"
                    ? "text-emerald-700"
                    : "")
              }
            >
              {counts[k]}
            </strong>
          </button>
        ))}
      </div>
      <div className="flex flex-wrap gap-1 rounded-xl border bg-card p-1 w-fit">
        {Object.entries({
          work: "Assignments",
          schedule: marketing ? "Campaign schedule" : "Run sheet",
          load: "Workload",
          proof: "Proof library",
        }).map(([key, label]) => (
          <Button
            key={key}
            size="sm"
            aria-pressed={mode === key}
            variant={mode === key ? "secondary" : "ghost"}
            onClick={() => {
              reset(key === "proof" ? "delivered" : "active");
              setMode(key);
            }}
          >
            {label}
          </Button>
        ))}
      </div>
      {mode === "load" ? (
        <Workload
          open={(id) => {
            reset("active");
            setOwner(id);
          }}
        />
      ) : (
        <>
          <div className="grid gap-2 sm:grid-cols-[1fr_11rem_11rem]">
            <label className="relative min-w-0">
              <Search className="text-muted-foreground absolute top-2.5 left-3 size-4" />
              <Input
                aria-label="Search work"
                placeholder="Search work, sponsor or owner"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-9"
              />
            </label>
            <SelectNative
              aria-label="Filter by owner"
              value={owner}
              onChange={(e) => setOwner(e.target.value)}
            >
              <option value="">All owners</option>
              <option value={userId}>My work</option>
              <option value="queue">Team queue</option>
              {Array.from(
                new Map(
                  work
                    .filter((r) => r.ownerId && r.ownerId !== userId)
                    .map((r) => [r.ownerId, r.owner]),
                ),
              ).map(([id, name]) => (
                <option key={id} value={id!}>
                  {name}
                </option>
              ))}
            </SelectNative>
            <SelectNative
              disabled={mode === "proof"}
              aria-label="Filter by status"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            >
              {selected && <option value="selected">Selected work</option>}
              <option value="active">Active work</option>
              <option value="pending">Awaiting acceptance</option>
              <option value="accepted">In progress</option>
              <option value="late">Overdue</option>
              <option value="blocked">Needs help</option>
              <option value="delivered">Delivered</option>
              <option value="cancelled">Withdrawn</option>
              <option value="all">All statuses</option>
            </SelectNative>
          </div>
          {visible.length && mode === "schedule" ? (
            <Schedule
              exportable={exportable}
              team={team}
              rows={visible}
              open={(id) => {
                setSelected(id);
                reset("selected");
              }}
            />
          ) : visible.length ? (
            <ul
              aria-label={teamNames[team] + " work"}
              className="bg-card divide-y rounded-xl border"
            >
              {visible.map((r) => (
                <Assignment key={r.id + r.version} row={r} upload={upload}>
                  <Plan row={r} />
                </Assignment>
              ))}
            </ul>
          ) : (
            <div className="bg-card rounded-xl border p-8 text-center">
              <h2 className="font-semibold">{work.length ? "No matches" : "No work yet"}</h2>
              {work.length ? (
                <Button variant="link" onClick={() => reset("all")}>
                  Show all work
                </Button>
              ) : (
                <p className="text-muted-foreground mt-1 text-sm">
                  New sponsorship handovers for {teamNames[team]} will appear here.
                </p>
              )}
            </div>
          )}
        </>
      )}
    </Page>
  );
}
