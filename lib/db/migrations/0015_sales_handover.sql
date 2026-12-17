-- Additive only. Historical sales stay as recorded and do not trigger retrospective notifications.
CREATE TABLE sales_settings (
  edition_id uuid PRIMARY KEY REFERENCES editions(id) ON DELETE CASCADE,
  stand_sales boolean NOT NULL DEFAULT false,
  marketing_lead uuid REFERENCES users(id) ON DELETE SET NULL,
  ops_lead uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE stand_spaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  edition_id uuid NOT NULL REFERENCES editions(id) ON DELETE CASCADE,
  hall_id uuid NOT NULL REFERENCES halls(id),
  number text NOT NULL CHECK (btrim(number) <> ''),
  type stand_type NOT NULL,
  area numeric(8,2) NOT NULL CHECK (area > 0),
  list_price numeric(12,2) NOT NULL CHECK (list_price >= 0),
  company text, contact text, hold_until date,
  agreed numeric(12,2) CHECK (agreed >= 0),
  reason text, seller_id uuid REFERENCES users(id),
  exhibitor_id uuid REFERENCES exhibitors(id), sold_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((sold_at IS NULL AND exhibitor_id IS NULL AND agreed IS NULL)
    OR (sold_at IS NOT NULL AND exhibitor_id IS NOT NULL AND agreed IS NOT NULL AND hold_until IS NULL AND company IS NOT NULL AND seller_id IS NOT NULL)),
  CHECK (hold_until IS NULL OR (company IS NOT NULL AND seller_id IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX stand_spaces_number_idx ON stand_spaces (edition_id, upper(btrim(number)));
--> statement-breakpoint
CREATE TABLE sale_handovers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  edition_id uuid NOT NULL REFERENCES editions(id) ON DELETE CASCADE,
  source text NOT NULL CHECK (source IN ('package','item','stand')),
  source_id uuid NOT NULL, seller_id uuid NOT NULL REFERENCES users(id),
  company text NOT NULL, product text NOT NULL, benefit text NOT NULL,
  team text NOT NULL CHECK (team IN ('marketing','ops')), due date NOT NULL,
  owner_id uuid REFERENCES users(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','returned','delivered','cancelled')),
  reason text, evidence text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'delivered' OR nullif(btrim(evidence),'') IS NOT NULL),
  CHECK (status <> 'returned' OR nullif(btrim(reason),'') IS NOT NULL)
);
--> statement-breakpoint
CREATE INDEX sale_handovers_queue_idx ON sale_handovers (edition_id, status, due);
--> statement-breakpoint
CREATE UNIQUE INDEX sale_handovers_active_idx ON sale_handovers (edition_id, source, source_id, team, md5(benefit)) WHERE status <> 'cancelled';
--> statement-breakpoint
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['sales_settings','stand_spaces','sale_handovers'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE ALL ON %I FROM anon', t);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
      EXECUTE format('REVOKE ALL ON %I FROM authenticated', t);
    END IF;
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_updated_at()', t || '_set_updated_at', t);
  END LOOP;
END $$;

