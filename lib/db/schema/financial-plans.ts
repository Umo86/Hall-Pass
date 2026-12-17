import { pgTable, jsonb, uuid, integer } from "drizzle-orm/pg-core";
import { editions } from "./events";
import { timestamps } from "./tenancy";
import type { FinancialPlan } from "../../domain/financial-plan";
export const financialPlans = pgTable("financial_plans", {
  editionId: uuid("edition_id")
    .primaryKey()
    .references(() => editions.id, { onDelete: "cascade" }),
  plan: jsonb("plan").$type<FinancialPlan>().notNull(),
  version: integer("version").notNull(),
  ...timestamps,
});
