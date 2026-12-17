"use client";
import { useState, type ReactNode } from "react";
import { Clock3, CalendarDays, ArrowRightLeft } from "lucide-react";
import { formatDate } from "@/lib/format";
import { teamNames } from "@/lib/domain/handovers";
import type { SalesView } from "@/lib/queries/sales";
import { Input } from "@/components/ui/input";
import { SelectNative } from "@/components/ui/select-native";
import { ActionForm, useSales, SalesSettings, panel, field } from "./sales-context";

const statuses = {
  pending: "Awaiting acceptance",
  accepted: "In progress",
  returned: "Returned",
  delivered: "Delivered",
  cancelled: "Withdrawn",
};
type Row = SalesView["work"][number];

export function Assignment({
  row: r,
  children,
  upload = false,
}: {
  row: Row;
  children?: ReactNode;
  upload?: boolean;
}) {
  const data = useSales();
  const extra = { id: r.id, version: r.version };
  const available = data.people.filter((p) => p.team === r.team);
  const closed = r.status === "delivered" || r.status === "cancelled";
  const overdue = !closed && r.due < data.today;
  return (
    <li className="flex min-w-0 flex-col gap-3 p-4 sm:p-5">
      <div className="flex flex-wrap justify-between gap-3">
        <div className="min-w-0 space-y-1 wrap-anywhere">
          <p className="text-muted-foreground text-xs font-medium">
            {r.internal ? "Team plan" : r.company} · {r.product}
          </p>
          <h3 className="font-semibold">{r.benefit}</h3>
          <p className="text-sm">
            {teamNames[r.team]} · {r.owner || "Team queue"}{" "}
            <span className="text-muted-foreground">
              {" "}
              · {r.internal ? "Added" : "Sold"} by {r.soldBy}
            </span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span className={overdue ? "text-destructive font-semibold" : "text-muted-foreground"}>
            {overdue ? "Overdue · " : "Due "}
            {formatDate(r.due)}
          </span>
          <span
            className={`rounded-md px-2 py-1 text-xs font-semibold ${r.status === "delivered" ? "bg-emerald-50 text-emerald-800" : r.status === "returned" ? "bg-amber-50 text-amber-900" : r.status === "cancelled" ? "bg-muted text-muted-foreground" : "bg-accent text-accent-foreground"}`}
          >
            {statuses[r.status]}
          </span>
        </div>
      </div>
      {children}
      {r.blocker && !closed && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 wrap-anywhere">
          <strong>Blocked</strong> · {r.blocker}
        </p>
      )}
      {r.proofName && (
        <a
          href={`/api/delivery-proof/${r.id}`}
          download
          className="text-link text-sm font-medium wrap-anywhere"
        >
          Download proof · {r.proofName}
        </a>
      )}
      {r.reason && <p className="bg-muted rounded-lg p-3 text-sm wrap-anywhere">{r.reason}</p>}
      {r.evidence && r.evidence !== r.proofName && (
        <p className="text-sm wrap-anywhere">
          <strong>Evidence</strong> · {r.evidence}
        </p>
      )}
      {!closed && (
        <div className="flex flex-wrap items-start gap-3">
          {r.canAct && r.status === "pending" && (
            <ActionForm label="Accept work" action="accept" extra={extra} />
          )}
          {r.canAct && !r.blocker && r.status === "accepted" && (
            <ActionForm
              label="Mark delivered"
              action="deliver"
              extra={extra}
              className="flex min-w-0 flex-1 flex-wrap items-center gap-2"
            >
              <Input
                name="note"
                className="min-w-40 flex-1"
                required={!upload}
                maxLength={1500}
                aria-label="Evidence"
                placeholder="Proof link or delivery reference"
              />
              {upload && (
                <label className="text-muted-foreground grid min-w-0 gap-1 text-xs">
                  Or attach a JPEG, PNG or PDF up to 4 MB
                  <Input
                    type="file"
                    name="proof"
                    accept="image/png,image/jpeg,application/pdf"
                    className="max-w-60"
                  />
                </label>
              )}
            </ActionForm>
          )}
          {!r.internal && r.canAct && r.status !== "returned" && (
            <details className="min-w-0 text-sm">
              <summary className="text-link cursor-pointer py-1.5 font-medium">
                Return to sales
              </summary>
              <ActionForm
                label="Send back"
                action="return"
                extra={extra}
                className="mt-2 grid gap-2"
              >
                <Input
                  name="note"
                  aria-label="Reason for return"
                  required
                  maxLength={1500}
                  placeholder="What needs to change?"
                />
              </ActionForm>
            </details>
          )}
          {r.editJob && (
            <details className="text-sm">
              <summary className="cursor-pointer py-1.5 text-destructive">Withdraw</summary>
              <ActionForm
                action="cancelJob"
                label="Confirm withdrawal"
                variant="destructive"
                extra={extra}
                className="mt-2 grid gap-2"
              >
                <Input
                  name="note"
                  required
                  aria-label="Withdrawal reason"
                  placeholder="Reason for withdrawal"
                  maxLength={1500}
                />
              </ActionForm>
            </details>
          )}
          {(r.internal ? r.canAssignJob : data.assign) && (
            <details className="min-w-0 text-sm">
              <summary className="text-link cursor-pointer py-1.5 font-medium">Reassign</summary>
              <ActionForm
                label="Save assignment"
                action="assign"
                extra={extra}
                className="mt-2 flex flex-wrap items-end gap-2"
              >
                <label className={field}>
                  Owner
                  <SelectNative required name="ownerId" defaultValue={r.ownerId ?? ""}>
                    <option value="">Choose a colleague</option>
                    {available.map((p) => (
                      <option value={p.id} key={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </SelectNative>
                </label>
                <label className={field}>
                  Due date
                  <Input type="date" required name="due" defaultValue={r.due} />
                </label>
              </ActionForm>
            </details>
          )}
        </div>
      )}
    </li>
  );
}

export function Handovers() {
  const { work, active, today } = useSales();
  const [team, setTeam] = useState("");
  const [status, setStatus] = useState("active");
  const [search, setSearch] = useState("");
  const open = (r: Row) => r.status !== "delivered" && r.status !== "cancelled";
  const visible = work.filter(
    (r) =>
      (!team || r.team === team) &&
      (status === "all" ||
        (status === "active" && open(r)) ||
        (status === "late" && open(r) && r.due < today) ||
        r.status === status) &&
      [r.company, r.product, r.owner, r.benefit]
        .join(" ")
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
  );
  return (
    <>
      <div className="grid grid-cols-3 gap-2 sm:gap-4">
        {(
          [
            ["Active", active, "active", ArrowRightLeft],
            ["Overdue", work.filter((r) => open(r) && r.due < today).length, "late", Clock3],
            [
              "Delivered",
              work.filter((r) => r.status === "delivered").length,
              "delivered",
              CalendarDays,
            ],
          ] as const
        ).map(([label, n, filter, Icon]) => (
          <button
            type="button"
            key={label}
            onClick={() => {
              setStatus(filter);
              setTeam("");
              setSearch("");
            }}
            aria-pressed={status === filter}
            className="bg-card hover:border-primary aria-pressed:border-primary rounded-xl border p-3 text-left sm:p-4"
          >
            <span className="text-muted-foreground flex items-center gap-2 text-xs font-medium sm:text-sm">
              <Icon className="hidden size-4 sm:block" />
              {label}
            </span>
            <strong
              className={`mt-1 block text-2xl ${filter === "late" && n ? "text-destructive" : ""}`}
            >
              {n}
            </strong>
          </button>
        ))}
      </div>
      <div className="grid gap-2 sm:grid-cols-[1fr_11rem_13rem]">
        <Input
          aria-label="Search handovers"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search company, benefit or owner"
        />
        <SelectNative
          aria-label="Delivery team"
          value={team}
          onChange={(e) => setTeam(e.target.value)}
        >
          <option value="">All teams</option>
          <option value="marketing">Marketing</option>
          <option value="ops">Operations</option>
        </SelectNative>
        <SelectNative
          aria-label="Handover status"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="active">Active work</option>
          <option value="late">Overdue</option>
          <option value="all">All statuses</option>
          {Object.entries(statuses).map(([key, label]) => (
            <option value={key} key={key}>
              {label}
            </option>
          ))}
        </SelectNative>
      </div>
      {visible.length ? (
        <ul aria-label="Sale handovers" className="bg-card divide-y rounded-xl border">
          {visible.map((r) => (
            <Assignment key={r.id + r.version} row={r} />
          ))}
        </ul>
      ) : (
        <div className={panel}>
          <h2 className="font-semibold">
            {work.length ? "No matching assignments" : "No handovers yet"}
          </h2>
          <p className="text-muted-foreground mt-1 text-sm">
            {work.length
              ? "Change a filter to see other work."
              : "New sales will appear here with the delivery team, owner and due date."}
          </p>
        </div>
      )}
      <SalesSettings />
    </>
  );
}
