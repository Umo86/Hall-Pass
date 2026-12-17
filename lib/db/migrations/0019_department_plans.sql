CREATE TABLE "department_plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"edition_id" uuid NOT NULL,
	"department_id" uuid NOT NULL,
	"checks" text[] DEFAULT '{}' NOT NULL,
	"due" date,
	"note" text DEFAULT '' NOT NULL,
	"waiting_for" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "department_plan_event_team" UNIQUE("edition_id","department_id")
);
--> statement-breakpoint
ALTER TABLE "department_plans" ADD CONSTRAINT "department_plans_edition_id_editions_id_fk" FOREIGN KEY ("edition_id") REFERENCES "public"."editions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "department_plans" ADD CONSTRAINT "department_plans_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "department_plans" ADD CONSTRAINT "department_plans_waiting_for_departments_id_fk" FOREIGN KEY ("waiting_for") REFERENCES "public"."departments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "department_plans" ADD CONSTRAINT "department_plans_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "department_plan_team" ON "department_plans" USING btree ("department_id");--> statement-breakpoint
CREATE INDEX "department_plan_dependency" ON "department_plans" USING btree ("waiting_for");--> statement-breakpoint
CREATE INDEX "department_plan_editor" ON "department_plans" USING btree ("updated_by");
--> statement-breakpoint
ALTER TABLE department_plans ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON department_plans FROM anon; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON department_plans FROM authenticated; END IF;
END $$;
--> statement-breakpoint
INSERT INTO departments(organisation_id,name,sort_order,signs_off)
SELECT o.id,d.label,100+d.n,false FROM organisations o CROSS JOIN (VALUES ('Content',1),('Administration',2),('Finance',3),('Health and Safety',4)) d(label,n)
WHERE NOT EXISTS(SELECT 1 FROM departments old WHERE old.organisation_id=o.id AND replace(lower(trim(old.name)),'&','and')=lower(d.label))
ON CONFLICT DO NOTHING;
