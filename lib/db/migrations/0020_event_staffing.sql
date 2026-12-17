CREATE TABLE "event_staffing" (
	"edition_id" uuid PRIMARY KEY NOT NULL,
	"director_id" uuid,
	"leads" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"reviewer_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "event_staffing" ADD CONSTRAINT "event_staffing_edition_id_editions_id_fk" FOREIGN KEY ("edition_id") REFERENCES "public"."editions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_staffing" ADD CONSTRAINT "event_staffing_director_id_users_id_fk" FOREIGN KEY ("director_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_staffing" ADD CONSTRAINT "event_staffing_reviewer_id_users_id_fk" FOREIGN KEY ("reviewer_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "staffing_director" ON "event_staffing" USING btree ("director_id");--> statement-breakpoint
CREATE INDEX "staffing_reviewer" ON "event_staffing" USING btree ("reviewer_id");
--> statement-breakpoint
ALTER TABLE event_staffing ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $staffing$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON event_staffing FROM anon; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON event_staffing FROM authenticated; END IF;
END $staffing$;
--> statement-breakpoint
INSERT INTO event_staffing(edition_id)
SELECT e.id FROM editions e JOIN events parent ON parent.id=e.event_id
WHERE parent.organisation_id <> '38271ad4-8064-49c3-9a10-2857cf3a9650'
ON CONFLICT DO NOTHING;