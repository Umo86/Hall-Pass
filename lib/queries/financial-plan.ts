import "server-only";
import { and, eq, isNotNull, isNull, inArray } from "drizzle-orm";
import { db, type Tx } from "@/lib/db/client";
import {
  financialPlans as f,
  standSpaces as b,
  sponsors as s,
  signageItems as i,
  departments as d,
  users as u,
  memberships as m,
} from "@/lib/db/schema";
import { activeMembership, memberSeesEditionSql } from "@/lib/users/active";
import { pennies, costs } from "@/lib/domain/portfolio";
import { emptyPlan, forecast, type Sale } from "@/lib/domain/financial-plan";
import { todayInLondon } from "@/lib/today";
export async function financeData(ids: string[], exec: Tx | typeof db = db) {
  const [packages, stands, items, plans] = await Promise.all([
    exec
      .select({ event: s.editionId, id: s.id, label: s.companyName, price: s.packagePrice })
      .from(s)
      .where(and(inArray(s.editionId, ids), isNotNull(s.packageId))),
    exec
      .select({
        event: b.editionId,
        id: b.id,
        label: b.number,
        company: b.company,
        price: b.agreed,
        sold: b.soldAt,
        hold: b.holdUntil,
        list: b.listPrice,
      })
      .from(b)
      .where(inArray(b.editionId, ids)),
    exec
      .select({
        event: i.editionId,
        id: i.id,
        label: i.name,
        kind: i.kind,
        sponsor: i.sponsorId,
        sale: i.salePrice,
        costActual: i.costActual,
        costEstimate: i.costEstimate,
        poNumber: i.poNumber,
      })
      .from(i)
      .where(
        and(
          inArray(i.editionId, ids),
          isNull(i.deletedAt),
          inArray(i.kind, ["signage", "sponsorship_item"]),
        ),
      ),
    exec.select().from(f).where(inArray(f.editionId, ids)),
  ]);
  return (event: { id: string; signageBudget: string | null }, today = todayInLondon()) => {
    const id = event.id,
      record = plans.find((x) => x.editionId === id),
      plan = record?.plan ?? emptyPlan;
    const deals = packages.filter((x) => x.event === id),
      spaces = stands.filter((x) => x.event === id),
      money = items.filter((x) => x.event === id);
    const sold = money.filter(
      (x) => x.sponsor && (x.kind === "sponsorship_item" || x.sale !== null),
    );
    const sales: Sale[] = [
      ...deals.map((x) => ({
        id: "package-" + x.id,
        kind: "sponsor" as const,
        label: "Package · " + x.label,
      })),
      ...sold.map((x) => ({
        id: "item-" + x.id,
        kind: "sponsor" as const,
        label: "Item · " + x.label,
      })),
      ...spaces
        .filter((x) => x.sold)
        .map((x) => ({
          id: "stand-" + x.id,
          kind: "stand" as const,
          label: "Stand " + x.label + " · " + x.company,
        })),
    ];
    const sponsorship =
      sold.reduce((n, x) => n + pennies(x.sale), 0) +
      deals.reduce((n, x) => n + pennies(x.price), 0);
    const stand = spaces.filter((x) => x.sold).reduce((n, x) => n + pennies(x.price), 0);
    const held = spaces
      .filter((x) => !x.sold && x.hold && x.hold >= today)
      .reduce((n, x) => n + pennies(x.list), 0);
    const unpriced =
      deals.filter((x) => x.price === null).length +
      spaces.filter((x) => x.sold && x.price === null).length +
      sold.filter((x) => x.sale === null).length;
    const signs = money.filter((x) => x.kind === "signage");
    const orders = signs.map((x) => x.poNumber || "").filter(Boolean);
    const base = {
      sponsorship,
      stand,
      held,
      unpriced,
      budget: event.signageBudget === null ? null : pennies(event.signageBudget),
      ...costs(signs),
    };
    return {
      version: record?.version ?? 0,
      plan,
      sales,
      orders,
      base,
      figures: forecast(plan, { ...base, today, saleIds: sales.map((x) => x.id), orders }),
    };
  };
}
export async function planOptions(org: string, id: string, exec: Tx | typeof db = db) {
  const [people, teams] = await Promise.all([
    exec
      .select({ id: u.id, name: u.fullName, role: m.role })
      .from(m)
      .innerJoin(u, eq(m.userId, u.id))
      .where(
        and(
          eq(m.organisationId, org),
          eq(m.role, "sales"),
          activeMembership(),
          memberSeesEditionSql(id),
        ),
      )
      .orderBy(u.fullName),
    exec
      .select({ id: d.id, name: d.name })
      .from(d)
      .where(and(eq(d.organisationId, org), eq(d.isArchived, false)))
      .orderBy(d.name),
  ]);
  return { people, teams };
}
