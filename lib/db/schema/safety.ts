import { integer, jsonb, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { editions } from "./events";
import { users } from "./tenancy";
import type { SafetyForm } from "../../domain/safety";

// Every submission and decision is a new immutable entry. A revision supersedes approval.
export const safetyRecords = pgTable(
  "safety_records",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    editionId: uuid("edition_id")
      .notNull()
      .references(() => editions.id),
    recordId: uuid("record_id").notNull(),
    sequence: integer("sequence").notNull(),
    version: integer("version").notNull(),
    authorId: uuid("author_id")
      .notNull()
      .references(() => users.id),
    actorId: uuid("actor_id")
      .notNull()
      .references(() => users.id),
    status: text("status", { enum: ["pending", "approved", "returned"] }).notNull(),
    contents: jsonb("contents").$type<SafetyForm>().notNull(),
    digest: text("digest").notNull(),
    comment: text("comment"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [unique("safety_record_sequence").on(t.editionId, t.recordId, t.sequence)],
);
