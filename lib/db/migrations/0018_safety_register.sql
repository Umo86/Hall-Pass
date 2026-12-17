CREATE TABLE "safety_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"edition_id" uuid NOT NULL,
	"record_id" uuid NOT NULL,
	"sequence" integer NOT NULL,
	"version" integer NOT NULL,
	"author_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"status" text NOT NULL,
	"contents" jsonb NOT NULL,
	"digest" text NOT NULL,
	"comment" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "safety_record_sequence" UNIQUE("edition_id","record_id","sequence")
);
--> statement-breakpoint
ALTER TABLE "safety_records" ADD CONSTRAINT "safety_records_edition_id_editions_id_fk" FOREIGN KEY ("edition_id") REFERENCES "public"."editions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "safety_records" ADD CONSTRAINT "safety_records_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "safety_records" ADD CONSTRAINT "safety_records_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE safety_records ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON safety_records FROM anon; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON safety_records FROM authenticated; END IF;
END $$;
--> statement-breakpoint
CREATE TRIGGER safety_records_append_only BEFORE UPDATE OR DELETE ON safety_records FOR EACH ROW EXECUTE FUNCTION forbid_audit_mutation();
--> statement-breakpoint
ALTER TABLE safety_records ADD CONSTRAINT safety_decision_check CHECK (
 version > 0 AND sequence >= version AND
 ((status='pending' AND actor_id=author_id) OR
  (status IN ('approved','returned') AND actor_id<>author_id AND nullif(btrim(comment),'') IS NOT NULL))
);
