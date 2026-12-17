"use client";
import { useContext, useState } from "react";
import { SalesContext, field, money } from "./sales-context";
import { formatDate } from "@/lib/format";
import { Input } from "@/components/ui/input";
import { SelectNative } from "@/components/ui/select-native";
import {
  teamNames,
  suggestRouting,
  standardWork,
  packageWork,
  type Route,
  type WorkLine,
} from "@/lib/domain/handovers";
import type { SellPackage } from "@/lib/domain/sponsorship-packages";

export function WorkPreview({ work }: { work: WorkLine[] }) {
  const data = useContext(SalesContext);
  if (!data) return null;
  return (
    <div className="bg-muted rounded-lg p-3 text-sm">
      <h3 className="font-semibold">
        Automatic handover · {work.length} {work.length === 1 ? "assignment" : "assignments"}
      </h3>
      <p className="mt-1 text-xs text-muted-foreground">
        Eligible Marketing and Operations colleagues receive a team notification. Scope checks are
        internal and add no charge.
      </p>
      <ul className="mt-2 space-y-2">
        {work.map((r, i) => {
          const members = data.people.filter((p) => p.team === r.team);
          const lead =
            members.find(
              (p) => p.id === (r.team === "marketing" ? data.marketingLead : data.opsLead),
            ) ?? (members.length === 1 ? members[0] : null);
          return (
            <li key={i} className="text-[13px] wrap-anywhere">
              <p>{r.benefit}</p>
              <div className="flex flex-wrap justify-between gap-1 text-xs">
                <span className="text-muted-foreground">
                  {teamNames[r.team]} ·{" "}
                  {lead?.name ?? (members.length ? "Team queue" : "No recipient")}
                </span>
                <span className={r.due < data.today ? "text-destructive font-medium" : ""}>
                  {r.due < data.today ? "Overdue · " : ""}
                  {formatDate(r.due)}
                </span>
              </div>
            </li>
          );
        })}
      </ul>
      {work.some((r) => !data.people.some((p) => p.team === r.team)) && (
        <p className="mt-3 text-xs font-medium text-amber-800">
          A team has no eligible recipient. The work stays in its queue and Sales receives an alert.
        </p>
      )}
    </div>
  );
}

export function BookingPreview({
  pkg,
  price,
  company,
}: {
  pkg: SellPackage;
  price: number;
  company: string;
}) {
  const data = useContext(SalesContext);
  const [routes, setRoutes] = useState(() => suggestRouting(pkg.lines));
  const [id, setId] = useState("");
  const [standPrice, setStandPrice] = useState("");
  if (!data) return null;
  const choices = data.spaces.filter(
    (s) => s.available && (!s.company || s.company.toLowerCase() === company.trim().toLowerCase()),
  );
  const selected = choices.find((s) => s.id === id);
  const work = [
    ...packageWork(routes, data.opening),
    ...(selected ? standardWork("stand", data.opening) : []),
  ];
  return (
    <>
      <RouteFields routes={routes} setRoutes={setRoutes} />
      {data.enabled && (
        <label className={field}>
          Add stand (optional)
          <SelectNative
            name="spaceId"
            value={selected?.id ?? ""}
            onChange={(e) => {
              setId(e.target.value);
              setStandPrice(String(choices.find((s) => s.id === e.target.value)?.listPrice ?? ""));
            }}
          >
            <option value="">Package only</option>
            {choices.map((s) => (
              <option key={s.id} value={s.id}>
                {s.number} · {s.hall} · {s.area} m² · {money(s.listPrice, data.currency)}
              </option>
            ))}
          </SelectNative>
        </label>
      )}
      {selected && (
        <>
          <input type="hidden" name="version" value={selected.version} />
          <label className={field}>
            Stand price
            <Input
              name="standPrice"
              type="number"
              min={0}
              step="0.01"
              required
              value={standPrice}
              onChange={(e) => setStandPrice(e.target.value)}
            />
          </label>
          {Number(standPrice) !== selected.listPrice && (
            <label className={field}>
              Reason for stand price change
              <Input name="standReason" required maxLength={300} />
            </label>
          )}
          <label className={field}>
            Exhibitor email (optional)
            <Input name="standContact" type="email" defaultValue={selected.contact ?? ""} />
          </label>
          <p className="flex justify-between gap-2 font-semibold">
            Total booking <span>{money(price + Number(standPrice), data.currency)}</span>
          </p>
        </>
      )}
      <WorkPreview work={work} />
    </>
  );
}

export function bookingFields(form: FormData, pkg: SellPackage) {
  const spaceId = form.get("spaceId");
  return {
    routing: form.has("route0")
      ? suggestRouting(pkg.lines).map((r, i) => ({
          ...r,
          route: form.get(`route${i}`),
          days: Number(form.get(`days${i}`)),
        }))
      : undefined,
    stand: spaceId
      ? {
          spaceId,
          version: form.get("version"),
          agreed: form.get("standPrice"),
          reason: form.get("standReason") ?? "",
          contact: form.get("standContact") ?? "",
        }
      : undefined,
  };
}

export function RouteFields({
  routes,
  setRoutes,
}: {
  routes: ReturnType<typeof suggestRouting>;
  setRoutes: (next: ReturnType<typeof suggestRouting>) => void;
}) {
  return (
    <details className="rounded-lg border px-3 py-2 text-sm">
      <summary className="text-link cursor-pointer font-semibold">
        Adjust delivery teams and deadlines
      </summary>
      {routes.map((line, i) => (
        <div key={line.description + i} className="mt-3 space-y-1">
          <p className="font-medium wrap-anywhere">{line.description}</p>
          <div className="grid grid-cols-2 gap-2">
            <label className={field}>
              Team
              <SelectNative
                name={`route${i}`}
                value={line.route}
                onChange={(e) =>
                  setRoutes(
                    routes.map((r, j) => (j === i ? { ...r, route: e.target.value as Route } : r)),
                  )
                }
              >
                <option value="marketing">Marketing</option>
                <option value="ops">Operations</option>
                <option value="both">Both teams</option>
              </SelectNative>
            </label>
            <label className={field}>
              Days before opening
              <Input
                name={`days${i}`}
                type="number"
                min={0}
                max={730}
                required
                defaultValue={line.days}
                onChange={(e) =>
                  setRoutes(
                    routes.map((r, j) =>
                      j === i
                        ? { ...r, days: Math.min(730, Math.max(0, Number(e.target.value) || 0)) }
                        : r,
                    ),
                  )
                }
              />
            </label>
          </div>
        </div>
      ))}
    </details>
  );
}
