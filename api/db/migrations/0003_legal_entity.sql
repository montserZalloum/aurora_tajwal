-- 0003 · legal_entity — the reserved «الشركة» dimension
--
-- PRD §3.2.1 / FR-PAY-17(f). Third meeting §2.4 deferred multi-company operation
-- but kept the dimension: every scoped business table created in ANY phase carries
-- legal_entity_id NOT NULL DEFAULT (the default row). Retrofitting a tenant column
-- across a payroll schema is a migration nobody wants to run twice; adding it now
-- costs one column.
--
-- The table is initialised to exactly one row, and a partial unique index keeps it
-- that way: there can only ever be one default entity.

CREATE TABLE IF NOT EXISTS legal_entity (
  id           TEXT PRIMARY KEY,
  code         TEXT NOT NULL UNIQUE,
  name_ar      TEXT NOT NULL,
  name_en      TEXT,
  tax_id       TEXT,
  is_default   BOOLEAN NOT NULL DEFAULT false,
  status       TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS legal_entity_one_default
  ON legal_entity ((true)) WHERE is_default;

INSERT INTO legal_entity (id, code, name_ar, name_en, is_default)
VALUES ('00000000000000000000000000', 'TAJWAL', 'تجوال', 'Tajwal', true)
ON CONFLICT (code) DO NOTHING;

-- The default entity's id, resolved once, so later migrations can write
--   legal_entity_id TEXT NOT NULL REFERENCES legal_entity(id) DEFAULT default_legal_entity_id()
-- without hard-coding the literal in ninety places.
CREATE OR REPLACE FUNCTION default_legal_entity_id() RETURNS TEXT
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT id FROM legal_entity WHERE is_default $$;
