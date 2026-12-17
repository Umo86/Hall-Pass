-- Keep the handover as the single delivery record. Team jobs never represent a sale.
ALTER TABLE sale_handovers DROP CONSTRAINT sale_handovers_source_check,
  ADD CONSTRAINT sale_handovers_source_check CHECK (source IN ('package','item','stand','team')),
  ADD COLUMN category text;--> statement-breakpoint
ALTER TABLE "sale_handovers" ADD COLUMN "stage" text;--> statement-breakpoint
ALTER TABLE "sale_handovers" ADD COLUMN "brief" text;--> statement-breakpoint
ALTER TABLE "sale_handovers" ADD COLUMN "blocker" text;--> statement-breakpoint
ALTER TABLE "sale_handovers" ADD COLUMN "location" text;--> statement-breakpoint
ALTER TABLE "sale_handovers" ADD COLUMN "supplier_id" uuid;--> statement-breakpoint
ALTER TABLE "sale_handovers" ADD COLUMN "proof_path" text;--> statement-breakpoint
ALTER TABLE "sale_handovers" ADD COLUMN "proof_name" text;--> statement-breakpoint
ALTER TABLE "sale_handovers" ADD CONSTRAINT "sale_handovers_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE sale_handovers ADD CONSTRAINT delivery_proof_pair CHECK ((proof_path IS NULL) = (proof_name IS NULL)),
  ADD CONSTRAINT delivery_no_open_blocker CHECK (status <> 'delivered' OR blocker IS NULL);
--> statement-breakpoint
CREATE UNIQUE INDEX "team_job_request_idx" ON "sale_handovers" USING btree ("edition_id","source_id") WHERE "sale_handovers"."source" = 'team';