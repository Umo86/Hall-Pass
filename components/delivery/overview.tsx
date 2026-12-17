"use client";
import { useSales } from "@/components/sponsorship/sales-context";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/format";
import { deliveryCounts, categoryFor, isOpen, needsHelp } from "@/lib/domain/delivery";
import { teamNames, type DeliveryTeam } from "@/lib/domain/handovers";
import type { SalesView } from "@/lib/queries/sales";
import { ArrowRight, Download } from "lucide-react";

type Rows = SalesView["work"];

export function Workload({ open }: { open: (owner: string) => void }) {
  const { people, work, today } = useSales();
  const ids = new Map(work.map((r) => [r.ownerId ?? "queue", r.owner ?? "Team queue"]));
  for (const p of people) if (p.team === work[0]?.team) ids.set(p.id, p.name);
  const totals = Array.from(ids, ([id, name]) => ({
    id,
    name,
    ...deliveryCounts(
      work.filter((r) => (r.ownerId ?? "queue") === id),
      today,
    ),
  })).sort((a, b) => b.active - a.active || b.late - a.late);
  return (
    <section aria-label="Workload by owner" className="bg-card divide-y rounded-xl border">
      <h2 className="p-4 font-semibold">Workload by owner</h2>
      {totals.length === 0 && <p className="p-4 text-sm">No work yet</p>}
      {totals.map((r) => (
        <button
          key={r.id}
          type="button"
          onClick={() => open(r.id)}
          className="flex w-full items-center gap-3 p-4 text-left text-sm hover:bg-muted"
        >
          <span className="min-w-0 flex-1">
            <strong className="wrap-anywhere">{r.name}</strong>
            <span className="mt-1 block text-muted-foreground">
              {r.active} active · {r.delivered} delivered
            </span>
            <span className="bg-muted mt-2 block h-1.5 rounded-full">
              <span
                className="bg-primary block h-full rounded-full"
                style={{ width: (r.active * 100) / Math.max(1, totals[0].active) + "%" }}
              />
            </span>
          </span>
          <span className="text-right">
            <span className={r.late ? "text-destructive font-semibold" : ""}>{r.late} overdue</span>
            <span className="block">{r.blocked} need help</span>
          </span>
          <ArrowRight className="size-4" />
        </button>
      ))}
    </section>
  );
}

export function Schedule({
  rows,
  team,
  open,
  exportable,
}: {
  exportable: boolean;
  rows: Rows;
  team: DeliveryTeam;
  open: (id: string) => void;
}) {
  const { code, today, directory } = useSales();
  const title = team === "ops" ? "Run sheet" : "Campaign schedule";
  const entries = rows.map((r) => ({
    row: r,
    type: r.category ?? categoryFor(team, r.benefit),
    context: [
      !r.internal ? r.company : null,
      r.location,
      directory.find((s) => s.id === r.supplierId)?.name,
    ]
      .filter(Boolean)
      .join(" · "),
    status: needsHelp(r)
      ? r.blocker
        ? "Blocked"
        : "Returned"
      : r.status === "accepted"
        ? (r.stage ?? "In progress")
        : r.status === "pending"
          ? "Awaiting acceptance"
          : r.status === "delivered"
            ? "Delivered"
            : "Withdrawn",
  }));
  async function download() {
    const { Workbook } = await import("exceljs");
    const book = new Workbook();
    const sheet = book.addWorksheet(title, { views: [{ state: "frozen", ySplit: 1 }] });
    sheet.columns = [
      "Due",
      "Work",
      team === "marketing" ? "Channel" : "Type",
      "Sponsor / location / supplier",
      "Owner",
      "Status",
      "Blocker or reason",
      "Brief",
      "Evidence",
    ].map((header, i) => ({ header, width: [16, 44, 20, 36, 24, 25, 35, 50, 32][i] }));
    sheet.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
    sheet.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF203A60" } };
    for (const { row: r, type, context, status } of entries)
      sheet.addRow([
        new Date(r.due + "T00:00:00Z"),
        r.benefit,
        type,
        context,
        r.owner ?? "Team queue",
        status,
        r.blocker || r.reason,
        r.brief,
        r.evidence,
      ]);
    sheet.getColumn(1).numFmt = "dd mmm yyyy";
    sheet.autoFilter = "A1:I1";
    const href = URL.createObjectURL(
      new Blob([await book.xlsx.writeBuffer()], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      }),
    );
    const a = document.createElement("a");
    a.href = href;
    a.download = code + "-" + teamNames[team] + "-" + today + ".xlsx";
    a.click();
    setTimeout(() => URL.revokeObjectURL(href), 30000);
  }
  return (
    <section aria-label={title} className="bg-card divide-y rounded-xl border">
      <div className="flex flex-wrap items-center justify-between gap-2 p-4">
        <h2 className="font-semibold">
          {title} · {rows.length}
        </h2>
        {exportable && (
          <Button size="sm" variant="outline" onClick={download}>
            <Download />
            Export Excel
          </Button>
        )}
      </div>
      {entries.map(({ row: r, type, context, status }) => (
        <button
          type="button"
          key={r.id}
          onClick={() => open(r.id)}
          className="grid w-full items-center gap-2 p-4 text-left text-sm wrap-anywhere hover:bg-muted md:grid-cols-[7rem_1fr_10rem_9rem]"
        >
          <span className={isOpen(r) && r.due < today ? "text-destructive font-semibold" : ""}>
            {formatDate(r.due)}
          </span>
          <span>
            <strong>{r.benefit}</strong>
            <span className="text-muted-foreground block">
              {[type, context].filter(Boolean).join(" · ")}
            </span>
          </span>
          <span>{r.owner ?? "Team queue"}</span>
          <span className={needsHelp(r) ? "text-amber-800 font-semibold" : "text-link"}>
            {status}
          </span>
        </button>
      ))}
    </section>
  );
}
