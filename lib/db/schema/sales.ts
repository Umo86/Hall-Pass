import { sql } from "drizzle-orm";
import {
  boolean,
  date,
  index,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { editions } from "./events";
import { halls } from "./floorplans";
import { exhibitors, suppliers } from "./parties";
import { standType } from "./enums";
import { timestamps, users } from "./tenancy";

export const salesSettings = pgTable("sales_settings", {
  editionId: uuid("edition_id")
    .primaryKey()
    .references(() => editions.id, { onDelete: "cascade" }),
  standSales: boolean("stand_sales").notNull().default(false),
  marketingLead: uuid("marketing_lead").references(() => users.id, { onDelete: "set null" }),
  opsLead: uuid("ops_lead").references(() => users.id, { onDelete: "set null" }),
  ...timestamps,
});

// Inventory is separate from the exhibitor register. Only confirmation creates an exhibitor.
export const standSpaces = pgTable(
  "stand_spaces",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    editionId: uuid("edition_id")
      .notNull()
      .references(() => editions.id, { onDelete: "cascade" }),
    hallId: uuid("hall_id")
      .notNull()
      .references(() => halls.id),
    number: text("number").notNull(),
    type: standType("type").notNull(),
    area: numeric("area", { precision: 8, scale: 2 }).notNull(),
    listPrice: numeric("list_price", { precision: 12, scale: 2 }).notNull(),
    company: text("company"),
    contact: text("contact"),
    holdUntil: date("hold_until"),
    agreed: numeric("agreed", { precision: 12, scale: 2 }),
    reason: text("reason"),
    sellerId: uuid("seller_id").references(() => users.id),
    exhibitorId: uuid("exhibitor_id").references(() => exhibitors.id),
    soldAt: timestamp("sold_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [uniqueIndex("stand_spaces_number_idx").on(t.editionId, sql`upper(btrim(${t.number}))`)],
);

// Source ids are sponsor (one package per sponsor), inventory item, stand or
// a team job's creation token. For internal jobs sellerId is the creator.
// Snapshots survive changed and withdrawn sales. History never consumes current capacity.
export const saleHandovers = pgTable(
  "sale_handovers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    editionId: uuid("edition_id")
      .notNull()
      .references(() => editions.id, { onDelete: "cascade" }),
    source: text("source", { enum: ["package", "item", "stand", "team"] }).notNull(),
    sourceId: uuid("source_id").notNull(),
    sellerId: uuid("seller_id")
      .notNull()
      .references(() => users.id),
    company: text("company").notNull(),
    product: text("product").notNull(),
    benefit: text("benefit").notNull(),
    team: text("team", { enum: ["marketing", "ops"] }).notNull(),
    due: date("due").notNull(),
    ownerId: uuid("owner_id").references(() => users.id, { onDelete: "set null" }),
    status: text("status", { enum: ["pending", "accepted", "returned", "delivered", "cancelled"] })
      .notNull()
      .default("pending"),
    reason: text("reason"),
    evidence: text("evidence"),
    category: text("category"),
    stage: text("stage"),
    brief: text("brief"),
    blocker: text("blocker"),
    location: text("location"),
    supplierId: uuid("supplier_id").references(() => suppliers.id),
    proofPath: text("proof_path"),
    proofName: text("proof_name"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("team_job_request_idx")
      .on(t.editionId, t.sourceId)
      .where(sql`${t.source} = 'team'`),
    index("sale_handovers_queue_idx").on(t.editionId, t.status, t.due),
    uniqueIndex("sale_handovers_active_idx")
      .on(t.editionId, t.source, t.sourceId, t.team, sql`md5(${t.benefit})`)
      .where(sql`${t.status} <> 'cancelled'`),
  ],
);
