"use client";
import { createContext, useContext, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { salesAction } from "@/app/actions/sales";
import type { SalesView } from "@/lib/queries/sales";
import { Button } from "@/components/ui/button";
import { SelectNative } from "@/components/ui/select-native";
import { teamNames, type DeliveryTeam } from "@/lib/domain/handovers";

export const SalesContext = createContext<SalesView | null>(null);
export function SalesProvider({ value, children }: { value: SalesView; children: ReactNode }) {
  return <SalesContext.Provider value={value}>{children}</SalesContext.Provider>;
}
export function useSales() {
  const sales = useContext(SalesContext);
  if (!sales) throw new Error("Missing sales data");
  return sales;
}
export const field = "grid min-w-0 content-start gap-1.5 text-[13px] font-medium";
export const panel = "rounded-xl border bg-card p-4 sm:p-5";
export const money = (amount: number, currency: string) =>
  new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency,
    minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
  }).format(amount);

export function ActionForm({
  action,
  extra,
  children,
  label,
  className = "",
  onSaved,
  variant = "default",
}: {
  action: string;
  extra?: Record<string, unknown>;
  children?: ReactNode;
  label: string;
  className?: string;
  onSaved?: () => void;
  variant?: "default" | "outline" | "destructive";
}) {
  const { editionId } = useSales();
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <form
      className={className}
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const data = Object.fromEntries(new FormData(form));
        const values =
          action === "settings"
            ? {
                ...data,
                standSales: data.standSales === "on",
                marketingLead: data.marketingLead || null,
                opsLead: data.opsLead || null,
              }
            : data;
        setError("");
        start(async () => {
          const result = await salesAction(editionId, { ...values, ...extra, action });
          if (!result.ok) {
            setError(result.error);
            return;
          }
          if (action === "add") form.reset();
          toast.success(result.message);
          onSaved?.();
          router.refresh();
        });
      }}
    >
      {children}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" type="submit" variant={variant} disabled={pending}>
          {pending ? "Saving…" : label}
        </Button>
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
      </div>
    </form>
  );
}

export function SalesSettings() {
  const data = useSales();
  if (!data.manager) return null;
  function lead(team: DeliveryTeam) {
    const options = data.people.filter((p) => p.team === team);
    return (
      <label className={field}>
        {teamNames[team]} owner
        <SelectNative
          name={team === "marketing" ? "marketingLead" : "opsLead"}
          defaultValue={(team === "marketing" ? data.marketingLead : data.opsLead) ?? ""}
        >
          <option value="">Team queue</option>
          {options.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </SelectNative>
        {!options.length && (
          <span className="text-amber-800">
            No eligible team members yet. Sales will be alerted.
          </span>
        )}
      </label>
    );
  }
  return (
    <details className={panel}>
      <summary className="cursor-pointer text-sm font-semibold">
        Sales settings · Stand sales {data.enabled ? "on" : "off"}
      </summary>
      <ActionForm
        action="settings"
        label="Save settings"
        key={String(data.enabled) + data.marketingLead + data.opsLead}
        className="mt-4 grid gap-4"
      >
        <label className="flex items-center gap-2 text-sm font-medium">
          <input
            type="checkbox"
            name="standSales"
            defaultChecked={data.enabled}
            className="accent-primary size-4"
          />
          Enable stand sales for this event
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          {lead("marketing")}
          {lead("ops")}
        </div>
        <p className="text-muted-foreground text-sm">
          New sales go to the selected owner or the team queue. A sole eligible team member gets the
          work directly. Changes apply to future sales.
        </p>
      </ActionForm>
    </details>
  );
}
