-- 0101 · org — clients, commercial contracts, sites, dated departments, work packages
--
-- PRD §3.2.1, phase-1 spec §1.1. This is the skeleton every later phase hangs off:
-- rostering keys patterns on (site, department), attendance keys punches on a device
-- bound to a site, payroll keys pay on the employment contract that names both, and
-- billing keys invoices on the work package. Nothing here is a lookup list — every
-- one of these five tables is DATED, because the corpus is full of the questions a
-- flat table cannot answer: which price list applied in May, which departments existed
-- during the shutdown, which contract version the July invoice was raised under.
--
-- Two dating conventions live side by side, both half-open `[from, to)`:
--
--   commercial_contract  is versioned by SUCCESSOR ROWS. A renewal or an
--     effective-dated change closes the current row and opens another with the same
--     code, linked by supersedes_commercial_contract_id. A-1's version timeline is a
--     walk down that chain. Rows are never edited in place once valid_from has passed
--     (the service enforces it; the EXCLUDE below only stops the periods overlapping).
--
--   department  is dated in place: opened_on/closed_on. A department that closes and
--     comes back is a NEW row with the same code and a later opened_on — which is why
--     the exclusion is on (site_id, code, period) and not a UNIQUE on (site_id, code).
--     Cementra's التشدير/الشافطة/الغسيل are exactly this shape.
--
-- No DELETE grant is needed or wanted (INV-10): archival is `archived_at` on the
-- reference-shaped tables and `closed_on` on the dated ones. Phase 0's
-- ALTER DEFAULT PRIVILEGES (0002) already grants SELECT/INSERT/UPDATE on everything
-- created here, so this file issues no GRANT of its own — see the note in 0002 about
-- a forgotten REVOKE being the bug you do not notice.

-- ------------------------------------------------------------------ client
CREATE TABLE client (
  id                TEXT PRIMARY KEY,
  legal_entity_id   TEXT NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id),
  code              TEXT NOT NULL UNIQUE,
  name_ar           TEXT NOT NULL,
  name_en           TEXT,
  tags              TEXT[] NOT NULL DEFAULT '{}',
  status            TEXT NOT NULL DEFAULT 'active'
                      CHECK (status IN ('active', 'renewing', 'ended')),
  archived_at       TIMESTAMPTZ,
  created_by        TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON COLUMN client.tags IS
  'Free display labels on the CLIENT (the prototype''s client chips). Unrelated to the '
  '`tag` catalogue, whose applies_to is closed to person/contract/record/department '
  '(PD-10, third meeting §5.4): a tag that drives targeting is never a string in an array.';

-- ----------------------------------------------------- commercial contract
CREATE TABLE commercial_contract (
  id                                TEXT PRIMARY KEY,
  legal_entity_id                   TEXT NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id),
  client_id                         TEXT NOT NULL REFERENCES client(id),
  code                              TEXT NOT NULL,
  valid_from                        DATE NOT NULL,
  valid_to                          DATE,
  price_list_id                     TEXT,
  invoice_template_id               TEXT,
  holiday_recognition_policy_id     TEXT,
  special_month_billing_face        TEXT NOT NULL DEFAULT 'value'
                                      CHECK (special_month_billing_face IN ('value', 'ratio')),
  billable_default                  BOOLEAN NOT NULL DEFAULT true,
  client_approval_enabled           BOOLEAN NOT NULL DEFAULT false,
  supersedes_commercial_contract_id TEXT REFERENCES commercial_contract(id),
  quotation_id                      TEXT,
  correction_policy                 TEXT
                                      CHECK (correction_policy IS NULL
                                             OR correction_policy IN ('credit_note', 'next_period_adjustment')),
  status                            TEXT NOT NULL DEFAULT 'active'
                                      CHECK (status IN ('active', 'renewing', 'ended')),
  created_by                        TEXT,
  created_at                        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT commercial_contract_valid_range CHECK (valid_to IS NULL OR valid_from < valid_to)
);

-- Two versions of the same contract code may not both be live on one day: that is what
-- makes "the contract as of D" a single row and A-1's timeline a chain rather than a set.
ALTER TABLE commercial_contract ADD CONSTRAINT commercial_contract_no_overlap
  EXCLUDE USING gist (
    client_id WITH =, code WITH =,
    daterange(valid_from, valid_to, '[)') WITH &&
  );

CREATE INDEX commercial_contract_client ON commercial_contract (client_id, valid_from DESC);
CREATE INDEX commercial_contract_supersedes ON commercial_contract (supersedes_commercial_contract_id)
  WHERE supersedes_commercial_contract_id IS NOT NULL;

COMMENT ON COLUMN commercial_contract.quotation_id IS
  'RESERVED for phase 7 (third meeting §4.4: quotation → contract → billing rate). No FK '
  'and no reader in phases 1–6 — the column exists now so the chain is not a migration '
  'against a populated billing schema later.';
COMMENT ON COLUMN commercial_contract.correction_policy IS
  'PRD-INV-19 / DD-18. Phase 7 owns the behaviour and ships next_period_adjustment as the '
  'default; NULL here means "not stated on this contract, fall back to the rule".';
COMMENT ON COLUMN commercial_contract.holiday_recognition_policy_id IS
  'Written by phase 2 (BR-22, FR-FRI-11 client holiday recognition). A-1 renders the face '
  'read-only until then.';
COMMENT ON COLUMN commercial_contract.supersedes_commercial_contract_id IS
  'The predecessor this row replaced. A renewal or an effective-dated change is a NEW ROW, '
  'never an edit: the July invoice must still be explicable by the contract version that '
  'was live in July.';

-- -------------------------------------------------------------------- site
CREATE TABLE site (
  id                TEXT PRIMARY KEY,
  legal_entity_id   TEXT NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id),
  client_id         TEXT NOT NULL REFERENCES client(id),
  code              TEXT NOT NULL UNIQUE,
  name_ar           TEXT NOT NULL,
  name_en           TEXT,
  geo_label         TEXT,
  geo_lat           NUMERIC(9, 6),
  geo_lng           NUMERIC(9, 6),
  timezone          TEXT NOT NULL DEFAULT 'Asia/Amman',
  profile_id        TEXT REFERENCES site_profile(id),
  tone              TEXT,
  archived_at       TIMESTAMPTZ,
  created_by        TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX site_client ON site (client_id);

COMMENT ON COLUMN site.geo_lat IS
  'NUMERIC, not a float and not a `point`: INV-5''s schema scan rejects every '
  'floating-point column in this database without asking what it measures. The '
  'coordinates are informational here; phase 3''s travel-time matrix keys on site PAIRS, '
  'not on a computed distance.';
COMMENT ON COLUMN site.timezone IS
  'Present for completeness and set to Asia/Amman everywhere. Business dates are computed '
  'in ONE helper (platform/time.ts, CONVENTIONS §3) — this column is not a second clock.';

-- -------------------------------------------------------------- department
CREATE TABLE department (
  id                      TEXT PRIMARY KEY,
  legal_entity_id         TEXT NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id),
  site_id                 TEXT NOT NULL REFERENCES site(id),
  code                    TEXT NOT NULL,
  name_ar                 TEXT NOT NULL,
  name_en                 TEXT,
  opened_on               DATE NOT NULL,
  closed_on               DATE,
  outside_base_contract   BOOLEAN NOT NULL DEFAULT false,
  price_list_override_id  TEXT,
  cost_centre             TEXT,
  created_by              TEXT,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT department_open_range CHECK (closed_on IS NULL OR opened_on < closed_on)
);

ALTER TABLE department ADD CONSTRAINT department_no_overlap
  EXCLUDE USING gist (
    site_id WITH =, code WITH =,
    daterange(opened_on, closed_on, '[)') WITH &&
  );

CREATE INDEX department_site ON department (site_id, opened_on DESC);

COMMENT ON TABLE department IS
  'A DATED entity, not a lookup (phase-1 spec §1.1, screens.md A-2). Closing a department '
  'sets closed_on and keeps every row that ever pointed at it; a department that reopens is '
  'a new row with the same code and a later opened_on. Rostering (phase 2) assigns patterns '
  'at department level and needs the department that was live on the day, not the one that '
  'is live now.';
COMMENT ON COLUMN department.outside_base_contract IS
  'The work in this department is not covered by the client''s base commercial contract — '
  'it bills against a work package instead (FR-BIL-9).';

-- ------------------------------------------------------------ work package
CREATE TABLE work_package (
  id                      TEXT PRIMARY KEY,
  legal_entity_id         TEXT NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id),
  client_id               TEXT NOT NULL REFERENCES client(id),
  commercial_contract_id  TEXT REFERENCES commercial_contract(id),
  po_number               TEXT,
  name                    TEXT NOT NULL,
  valid_from              DATE NOT NULL,
  valid_to                DATE,
  status                  TEXT NOT NULL DEFAULT 'active'
                            CHECK (status IN ('active', 'completed', 'suspended')),
  budget                  NUMERIC(18, 4),
  created_by              TEXT,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT work_package_valid_range CHECK (valid_to IS NULL OR valid_from < valid_to)
);

CREATE INDEX work_package_client ON work_package (client_id, status);
CREATE INDEX work_package_contract ON work_package (commercial_contract_id)
  WHERE commercial_contract_id IS NOT NULL;

COMMENT ON TABLE work_package IS
  'FR-BIL-9. The shutdown ran nine packages against client PO numbers and one settlement '
  'spanned two client entities (OMCO 866 / AMCO 66), so billing keys on the PACKAGE rather '
  'than on the site. budget is NUMERIC(18,4) like every other money column; consumption is '
  'computed by phase 7 and is not stored here.';
COMMENT ON COLUMN work_package.valid_from IS
  'The PRD writes this pair as a single `valid_range daterange`. It is stored as two DATE '
  'columns for the same reason every other dated table in this schema does: `valid_to IS NULL` '
  'reads as open-ended in a WHERE clause without unpacking a range, and the exclusion '
  'constraints elsewhere build the daterange at index time anyway.';
