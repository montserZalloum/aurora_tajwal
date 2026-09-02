-- 0102 · lookups, job titles and grades, default rates, price lists
--
-- FR-EMP-6 and phase-1 spec §1.4. Everything a screen offers as a dropdown lives in a
-- table with its own A-6 editor, because the corpus proves the alternative: a bank
-- typed by hand is a payment that bounces on a spelling, and §7-7 of the requirements
-- says banks are a LOOKUP, never free text.
--
-- Named `lookups_and_price_lists` rather than `lookups` (the phase plan's tasks.md
-- calls it 0102_lookups.sql) because price_list_item's foreign keys point at
-- job_title and grade, which are created here. Splitting the two would need either a
-- seventh migration or an ALTER in a later file to add the constraints; one honestly
-- named file is better than either. It is still exactly the scope of task P1-T04.
--
-- Every one of these tables archives rather than deletes (INV-10): `archived_at` keeps
-- the row, the row keeps every historical reference to it pointing somewhere real, and
-- the service refuses NEW references to an archived row. A lookup you can delete is a
-- payslip you cannot explain two years later.

-- ----------------------------------------------------------------- lookups
CREATE TABLE nationality (
  id            TEXT PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,
  name_ar       TEXT NOT NULL,
  name_en       TEXT,
  archived_at   TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE contract_type (
  id            TEXT PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,
  name_ar       TEXT NOT NULL,
  name_en       TEXT,
  archived_at   TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE contract_type IS
  'A-6 «أنواع العقود» (دائم · موسمي · مؤقت · تدريب). Distinct from employment_contract.'
  'attendance_type, which is HOW the man is paid and is a mandatory column on the '
  'contract itself — never a tag, never a lookup row (PD-10, third meeting §5.4).';

CREATE TABLE bank (
  id            TEXT PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,
  name_ar       TEXT NOT NULL,
  name_en       TEXT,
  swift         TEXT,
  archived_at   TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE bank IS
  'Requirements §7-7: a lookup, never free text. person_disbursement_profile.bank_id is a '
  'foreign key into this table precisely so a payment file cannot be built from a bank '
  'name somebody typed twice, two different ways.';

CREATE TABLE allowance_type (
  id            TEXT PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,
  name_ar       TEXT NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('allowance', 'reimbursement', 'bonus')),
  taxable       BOOLEAN NOT NULL DEFAULT false,
  prorated      BOOLEAN NOT NULL DEFAULT true,
  archived_at   TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE allowance_type IS
  'The catalogue only. Phase 5 prices allowances through the allowance_proration rule '
  'kind (DD-14 shipped default, tagged unconfirmed); no amount lives here.';

CREATE TABLE settlement_category (
  id            TEXT PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,
  name_ar       TEXT NOT NULL,
  sign          SMALLINT NOT NULL CHECK (sign IN (-1, 1)),
  archived_at   TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON COLUMN settlement_category.sign IS
  '+1 adds to the settlement, -1 deducts. A SMALLINT rather than a boolean because the '
  'sheets read «فئات المخالصة» as signed lines and a boolean named is_deduction inverts '
  'itself in somebody''s head every time it is used.';

CREATE TABLE non_labor_kind (
  id            TEXT PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,
  name_ar       TEXT NOT NULL,
  archived_at   TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE non_labor_kind IS
  'Phase 7''s non_labor_item.kind. The catalogue is here because A-6 owns every lookup '
  'editor; the items and their prices are billing''s.';

-- ------------------------------------------------- job titles and grades
CREATE TABLE job_title (
  id                TEXT PRIMARY KEY,
  legal_entity_id   TEXT NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id),
  code              TEXT NOT NULL UNIQUE,
  name_ar           TEXT NOT NULL,
  name_en           TEXT,
  is_billing_title  BOOLEAN NOT NULL DEFAULT false,
  archived_at       TIMESTAMPTZ,
  created_by        TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON COLUMN job_title.is_billing_title IS
  'FR-BIL-1: what the client is billed for is not always what the man is called. The '
  'contract carries both — job_title_id and billing_title_id — and they routinely differ.';

CREATE TABLE grade (
  id            TEXT PRIMARY KEY,
  job_title_id  TEXT NOT NULL REFERENCES job_title(id),
  code          TEXT NOT NULL,
  name_ar       TEXT,
  sort_order    INTEGER NOT NULL DEFAULT 0,
  archived_at   TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (job_title_id, code)
);

COMMENT ON TABLE grade IS
  'Per title, not global: an LP welder at 40/day and an HP welder at 80/day are the same '
  'title at two grades, and the grade letters mean different things under different titles.';

CREATE TABLE job_title_grade_rate (
  id                      TEXT PRIMARY KEY,
  job_title_id            TEXT NOT NULL REFERENCES job_title(id),
  grade_id                TEXT NOT NULL REFERENCES grade(id),
  valid_from              DATE NOT NULL,
  valid_to                DATE,
  default_pay_rate_kind   TEXT NOT NULL CHECK (default_pay_rate_kind IN ('monthly', 'daily', 'hourly')),
  default_pay_rate        NUMERIC(18, 4) NOT NULL,
  default_billing_rate    NUMERIC(18, 4),
  created_by              TEXT,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT job_title_grade_rate_valid_range CHECK (valid_to IS NULL OR valid_from < valid_to)
);

ALTER TABLE job_title_grade_rate ADD CONSTRAINT job_title_grade_rate_no_overlap
  EXCLUDE USING gist (
    job_title_id WITH =, grade_id WITH =,
    daterange(valid_from, valid_to, '[)') WITH &&
  );

COMMENT ON TABLE job_title_grade_rate IS
  'DEFAULTS, for prefilling a new contract form, and nothing else. The contract''s own '
  'pay_rate is authoritative — «ممكن ميكانيكي يكون فيه أربعة ريتات» — and a gate test '
  '(title-rate-not-in-money-path.spec.ts) scans api/src/money/** and api/src/operations/** '
  'and fails on any reference to this table. It exists because FR-EMP-6 asks for '
  'effective-dated rate changes and A-5 shows a rate column; it must never become the '
  'place a payslip reads its rate from.';

-- ------------------------------------------------------------ price lists
CREATE TABLE price_list (
  id                      TEXT PRIMARY KEY,
  legal_entity_id         TEXT NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id),
  commercial_contract_id  TEXT NOT NULL REFERENCES commercial_contract(id),
  code                    TEXT NOT NULL,
  valid_from              DATE NOT NULL,
  valid_to                DATE,
  status                  TEXT NOT NULL DEFAULT 'draft'
                            CHECK (status IN ('draft', 'active', 'superseded')),
  cloned_from_id          TEXT REFERENCES price_list(id),
  created_by              TEXT,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT price_list_valid_range CHECK (valid_to IS NULL OR valid_from < valid_to)
);

CREATE INDEX price_list_contract ON price_list (commercial_contract_id, valid_from DESC);

COMMENT ON TABLE price_list IS
  'An ACTIVE price list is immutable (A-4, gate price-list-preview-diff.spec.ts): changing '
  'a rate means cloning to a new list with a later valid_from, exactly as an activated rule '
  'set is forked rather than edited (INV-15''s reasoning, applied to money the client agreed '
  'to). Editing an active list in place would silently reprice invoices already issued.';

CREATE TABLE price_list_item (
  price_list_id     TEXT NOT NULL REFERENCES price_list(id),
  billing_title_id  TEXT NOT NULL REFERENCES job_title(id),
  grade_id          TEXT NOT NULL REFERENCES grade(id),
  hour_class        TEXT NOT NULL
                      CHECK (hour_class IN ('regular', 'overtime', 'overtime_holiday',
                                            'rest_pay', 'holiday_unworked', 'non_labor')),
  unit_rate         NUMERIC(18, 4) NOT NULL,
  uom               TEXT NOT NULL DEFAULT 'hour',
  PRIMARY KEY (price_list_id, billing_title_id, grade_id, hour_class)
);

COMMENT ON TABLE price_list_item IS
  'The A-4 matrix: billing title × grade × hour class → rate. hour_class is closed here '
  'and phase 7 maps classification buckets onto it; a bucket with no matching row is a '
  'billing gap the invoice run must report rather than price at zero.';

-- The contract points back at its list, and a department may override it. Both are added
-- now that price_list exists; 0101 created the columns without the constraints because
-- the two tables reference each other.
ALTER TABLE commercial_contract
  ADD CONSTRAINT commercial_contract_price_list_fk
  FOREIGN KEY (price_list_id) REFERENCES price_list(id);

ALTER TABLE department
  ADD CONSTRAINT department_price_list_override_fk
  FOREIGN KEY (price_list_override_id) REFERENCES price_list(id);
