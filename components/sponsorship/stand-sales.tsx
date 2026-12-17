"use client";
import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SelectNative } from "@/components/ui/select-native";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogHeader,
} from "@/components/ui/dialog";
import { currencySymbol, formatDate } from "@/lib/format";
import type { SalesView } from "@/lib/queries/sales";
import { ActionForm, field, money, panel, SalesSettings, useSales } from "./sales-context";
import { WorkPreview } from "./work-preview";
import { standardWork } from "@/lib/domain/handovers";

type Space = SalesView["spaces"][number];
const types = { space_only: "Space only", shell: "Shell scheme", custom_shell: "Custom shell" };

function AddStand() {
  const { locations, currency, code } = useSales();
  const [open, setOpen] = useState(false);
  if (!locations.length)
    return (
      <p className={panel}>
        Add an event hall before listing stands.{" "}
        <Link className="text-link underline" href={`/${code}/halls`}>
          Halls &amp; locations
        </Link>
      </p>
    );
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button size="sm" onClick={() => setOpen(true)}>
        Add stand
      </Button>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Add stand</DialogTitle>
          <DialogDescription>
            List a space for this event. Its number must be unique across all halls.
          </DialogDescription>
        </DialogHeader>
        <ActionForm
          action="add"
          label="List stand"
          onSaved={() => setOpen(false)}
          className="grid gap-4"
        >
          <label className={field}>
            Stand number
            <Input name="number" placeholder="A12" maxLength={40} required />
          </label>
          <label className={field}>
            Hall
            <SelectNative name="hallId" required>
              {locations.map((h) => (
                <option value={h.id} key={h.id}>
                  {h.name}
                </option>
              ))}
            </SelectNative>
          </label>
          <label className={field}>
            Stand type
            <SelectNative name="type">
              {Object.entries(types).map(([value, name]) => (
                <option value={value} key={value}>
                  {name}
                </option>
              ))}
            </SelectNative>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className={field}>
              Area (m²)
              <Input type="number" name="area" min="0.01" step="0.01" required />
            </label>
            <label className={field}>
              List price ({currencySymbol(currency)})
              <Input type="number" name="listPrice" min="0" step="0.01" required />
            </label>
          </div>
        </ActionForm>
      </DialogContent>
    </Dialog>
  );
}
function StandRow({ space: s }: { space: Space }) {
  const data = useSales(),
    { currency } = data;
  const [mode, setMode] = useState<"sell" | "hold" | "cancel" | null>(null);
  const [price, setPrice] = useState(String(s.listPrice));
  const extra = { spaceId: s.id, version: s.version };
  const held = s.state === "On hold",
    sold = s.state === "Sold";
  const title =
    mode === "hold" ? "Hold stand" : mode === "cancel" ? "Cancel booking" : "Sell stand";
  return (
    <li className="flex flex-wrap items-center justify-between gap-4 p-4 sm:p-5">
      <div className="min-w-0 flex-1 space-y-1 wrap-anywhere">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-semibold">{s.number}</h3>
          <span
            className={`rounded-md px-2 py-1 text-xs font-semibold ${sold ? "bg-accent text-accent-foreground" : held ? "bg-amber-50 text-amber-900" : "bg-emerald-50 text-emerald-800"}`}
          >
            {s.state}
          </span>
        </div>
        <p className="text-muted-foreground text-sm">
          {s.hall} · {types[s.type]} · {s.area} m²
        </p>
        {s.company && (
          <p className="text-sm">
            {s.company}
            {s.holdUntil && ` · Held through ${formatDate(s.holdUntil)}`} · {s.seller}
          </p>
        )}
        {s.contact && <p className="text-muted-foreground text-sm">{s.contact}</p>}
      </div>
      <div className="text-right">
        <p className="text-muted-foreground text-xs">{sold ? "Agreed" : "List price"}</p>
        <strong className="tabular-nums">{money(s.agreed ?? s.listPrice, currency)}</strong>
      </div>
      {data.sell && data.enabled && (
        <div className="flex flex-wrap items-center gap-2">
          {s.available && (
            <>
              {held ? (
                <ActionForm variant="outline" action="release" label="Release hold" extra={extra} />
              ) : (
                <Button size="sm" variant="outline" onClick={() => setMode("hold")}>
                  Hold
                </Button>
              )}
              <Button
                size="sm"
                onClick={() => {
                  setPrice(String(s.listPrice));
                  setMode("sell");
                }}
              >
                Sell stand
              </Button>
            </>
          )}
          {sold && data.manager && (
            <Button size="sm" variant="outline" onClick={() => setMode("cancel")}>
              Cancel booking
            </Button>
          )}
        </div>
      )}
      <Dialog
        open={!!mode}
        onOpenChange={(o) => {
          if (!o) setMode(null);
        }}
      >
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {title} · {s.number}
            </DialogTitle>
            <DialogDescription>
              {s.hall} · {s.area} m² · {money(s.listPrice, currency)} list price
            </DialogDescription>
          </DialogHeader>
          {mode && (
            <ActionForm
              action={mode}
              extra={extra}
              className="grid gap-4"
              variant={mode === "cancel" ? "destructive" : "default"}
              label={
                mode === "cancel"
                  ? "Confirm cancellation"
                  : mode === "hold"
                    ? "Reserve stand"
                    : "Confirm stand sale"
              }
              onSaved={() => setMode(null)}
            >
              {mode === "cancel" ? (
                <>
                  <p className="text-sm">
                    Release this stand, withdraw its handovers and remove the automatically created
                    exhibitor for {s.company}. A linked submission or edited exhibitor prevents
                    cancellation.
                  </p>
                  <label className={field}>
                    Reason
                    <Input name="reason" required maxLength={300} />
                  </label>
                </>
              ) : (
                <>
                  <label className={field}>
                    Exhibitor
                    <Input
                      name="company"
                      required
                      defaultValue={s.company ?? ""}
                      readOnly={held}
                      maxLength={200}
                    />
                  </label>
                  <label className={field}>
                    Contact email (optional)
                    <Input type="email" name="contact" defaultValue={s.contact ?? ""} />
                  </label>
                  {mode === "hold" ? (
                    <label className={field}>
                      Reserve through
                      <Input
                        type="date"
                        name="holdUntil"
                        min={data.today}
                        max={data.opening}
                        required
                      />
                      <span className="text-muted-foreground font-normal">
                        Available again the next day, London time.
                      </span>
                    </label>
                  ) : (
                    <>
                      <label className={field}>
                        Agreed price ({currencySymbol(currency)})
                        <Input
                          name="agreed"
                          type="number"
                          step="0.01"
                          min="0"
                          required
                          value={price}
                          onChange={(e) => setPrice(e.target.value)}
                        />
                      </label>
                      {Number(price) !== s.listPrice && (
                        <label className={field}>
                          Reason for price change
                          <Input name="reason" maxLength={300} required />
                        </label>
                      )}
                      <WorkPreview work={standardWork("stand", data.opening)} />
                    </>
                  )}
                </>
              )}
            </ActionForm>
          )}
        </DialogContent>
      </Dialog>
    </li>
  );
}

export function StandSales() {
  const { enabled, spaces, sell, currency } = useSales();
  const [filter, setFilter] = useState("");
  const [search, setSearch] = useState("");
  const filtered = spaces.filter(
    (s) =>
      (!filter || filter === s.state) &&
      [s.number, s.hall, s.company].join(" ").toLowerCase().includes(search.trim().toLowerCase()),
  );
  const sold = spaces.filter((s) => s.state === "Sold");
  return (
    <>
      <SalesSettings />
      {!enabled && (
        <p className={panel}>
          Stand sales are off for this event. Existing records remain available to review.
        </p>
      )}
      {(enabled || spaces.length > 0) && (
        <>
          <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {["Available", "On hold", "Sold", "Stand revenue"].map((label) => (
              <div key={label} className={panel}>
                <dt className="text-muted-foreground text-sm">{label}</dt>
                <dd className="mt-1 text-2xl font-bold wrap-anywhere tabular-nums">
                  {label === "Stand revenue"
                    ? money(
                        sold.reduce((sum, s) => sum + (s.agreed ?? 0), 0),
                        currency,
                      )
                    : spaces.filter((s) => s.state === label).length}
                </dd>
              </div>
            ))}
          </dl>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              aria-label="Search stands"
              placeholder="Stand, hall or exhibitor"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="min-w-44 flex-1"
            />
            <SelectNative
              aria-label="Stand status"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              className="w-auto"
            >
              <option value="">All stands</option>
              <option>Available</option>
              <option>On hold</option>
              <option>Sold</option>
            </SelectNative>
            {sell && enabled && <AddStand />}
          </div>
          {filtered.length ? (
            <ul aria-label="Stand inventory" className="bg-card divide-y rounded-xl border">
              {filtered.map((s) => (
                <StandRow key={s.id + s.version} space={s} />
              ))}
            </ul>
          ) : (
            <p className={panel}>
              {spaces.length
                ? "No stands match this filter."
                : "No stands listed for this event yet."}
            </p>
          )}
        </>
      )}
    </>
  );
}
