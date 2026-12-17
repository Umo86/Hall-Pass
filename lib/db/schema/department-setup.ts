import { pgTable, uuid, integer, date, text, unique, index } from "drizzle-orm/pg-core";
import { editions } from "./events";
import { departments, users, timestamps } from "./tenancy";
export const departmentPlans = pgTable(
  "department_plans",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    editionId: uuid("edition_id")
      .notNull()
      .references(() => editions.id),
    departmentId: uuid("department_id")
      .notNull()
      .references(() => departments.id),
    checks: text("checks").array().notNull().default([]),
    due: date("due"),
    note: text("note").notNull().default(""),
    waitingFor: uuid("waiting_for").references(() => departments.id),
    version: integer("version").notNull().default(1),
    updatedBy: uuid("updated_by")
      .notNull()
      .references(() => users.id),
    ...timestamps,
  },
  (t) => [
    unique("department_plan_event_team").on(t.editionId, t.departmentId),
    index("department_plan_team").on(t.departmentId),
    index("department_plan_dependency").on(t.waitingFor),
    index("department_plan_editor").on(t.updatedBy),
  ],
);
