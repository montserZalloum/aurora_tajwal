-- 0104 · person-adjacent data: disbursement, documents, onboarding, mobilization, sightings
--
-- Phase-1 spec §1.3. Every table here is marked `PLAN:` in the spec — the PRD names
-- the FIELDS (FR-EMP-8, FR-EMP-9) but gives them no entity, because the prototype drew
-- them as parts of the E-2 employee file. They need homes of their own for one reason
-- each:
--
--   person_disbursement_profile  is DATED. A man who moves from cash to a bank account
--     in March must still be explicable in February, and phase 5's payment instruction
--     reads the profile as-of the settlement date. A channel change that overwrote the
--     row would rewrite last month's payment file.
--
--   person_document  stores a KEY, never bytes. The ObjectStore (phase 0) puts the file
--     on a volume separate from the database disk — third meeting §5.5's storage split.
--
--   onboarding_draft / mobilization_batch  are the two ways a person enters the system
--     from the field, and both are PREVIEWED before they commit (CONVENTIONS §4: no bulk
--     change without a preview). Case A6 is what happens when they are not: the shutdown
--     went in as 456 rows of which 452 were real people, and the four spelling variants
--     were found by hand, months later, in an advances aggregation.
--
--   unresolved_badge_sighting  is created and seeded here and WRITTEN by phase 3. E-4 is
--     a phase-1 screen; the importer that quarantines a punch is a phase-3 component. The
--     table has to exist before the screen can be wired to anything real.

-- ------------------------------------------------------ disbursement profile
CREATE TABLE person_disbursement_profile (
  id                TEXT PRIMARY KEY,
  person_id         TEXT NOT NULL REFERENCES person(id),
  channel           TEXT NOT NULL
                      CHECK (channel IN ('bank', 'cash', 'exchange_house', 'wallet', 'cheque')),
  bank_id           TEXT REFERENCES bank(id),
  iban              TEXT,
  swift             TEXT,
  account_name_en   TEXT,
  exchange_house    TEXT,
  wallet_provider   TEXT,
  wallet_phone      TEXT,
  valid_from        DATE NOT NULL,
  valid_to          DATE,
  created_by        TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT person_disbursement_profile_valid_range
    CHECK (valid_to IS NULL OR valid_from < valid_to)
);

ALTER TABLE person_disbursement_profile ADD CONSTRAINT person_disbursement_profile_no_overlap
  EXCLUDE USING gist (
    person_id WITH =,
    daterange(valid_from, valid_to, '[)') WITH &&
  );

CREATE INDEX person_disbursement_profile_person
  ON person_disbursement_profile (person_id, valid_from DESC);

COMMENT ON COLUMN person_disbursement_profile.bank_id IS
  'A foreign key, because requirements §7-7 says banks are a lookup and never free text. '
  'The per-channel required fields (bank → iban + swift; wallet → provider + phone; '
  'exchange_house → house) are validated in the service rather than as a CHECK: the rule '
  'is per channel, the channels will grow, and a CHECK that has to be migrated every time '
  'a payment method is added is a CHECK people work around.';

-- ---------------------------------------------------------------- documents
CREATE TABLE person_document (
  id            TEXT PRIMARY KEY,
  person_id     TEXT NOT NULL REFERENCES person(id),
  kind          TEXT NOT NULL
                  CHECK (kind IN ('id_passport', 'photo', 'birth_cert', 'certificate',
                                  'contract_scan', 'other')),
  object_key    TEXT NOT NULL REFERENCES stored_object(key),
  content_type  TEXT NOT NULL,
  uploaded_by   TEXT NOT NULL,
  uploaded_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  verified_by   TEXT,
  verified_at   TIMESTAMPTZ,
  ocr_fields    JSONB,
  expires_on    DATE,
  archived_at   TIMESTAMPTZ
);

CREATE INDEX person_document_person ON person_document (person_id, kind);

-- --------------------------------------------------------------- onboarding
CREATE TABLE onboarding_draft (
  id                TEXT PRIMARY KEY,
  person_id         TEXT NOT NULL REFERENCES person(id),
  site_id           TEXT NOT NULL REFERENCES site(id),
  submitted_by      TEXT NOT NULL,
  submitted_at      TIMESTAMPTZ,
  status            TEXT NOT NULL DEFAULT 'in_progress'
                      CHECK (status IN ('in_progress', 'submitted', 'approved', 'rejected')),
  reviewed_by       TEXT,
  reviewed_at       TIMESTAMPTZ,
  rejection_reason  TEXT,
  ocr_suggestions   JSONB,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT onboarding_draft_rejection_has_reason
    CHECK (status <> 'rejected' OR rejection_reason IS NOT NULL)
);

CREATE INDEX onboarding_draft_status ON onboarding_draft (status, site_id);

COMMENT ON TABLE onboarding_draft IS
  'FR-EMP-8, screen E-7 (Touch). A site engineer photographs documents on a tablet and the '
  'person exists as `draft` from that moment — with no job number and, by the 0106 trigger, '
  'no ability to hold a contract. HR approval is what turns him into somebody who can be '
  'paid. OCR is an interface (OcrAssist) with a stub; the Civil Status API is a feature flag '
  'with no implementation.';

-- ------------------------------------------------------------- mobilization
CREATE TABLE mobilization_batch (
  id                TEXT PRIMARY KEY,
  site_id           TEXT NOT NULL REFERENCES site(id),
  work_package_id   TEXT REFERENCES work_package(id),
  department_id     TEXT REFERENCES department(id),
  submitted_by      TEXT NOT NULL,
  submitted_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  status            TEXT NOT NULL DEFAULT 'previewed'
                      CHECK (status IN ('previewed', 'committed', 'abandoned')),
  preview           JSONB NOT NULL,
  preview_hash      TEXT NOT NULL,
  committed_at      TIMESTAMPTZ,
  committed_by      TEXT
);

CREATE TABLE mobilization_row (
  batch_id              TEXT NOT NULL REFERENCES mobilization_batch(id),
  row_no                INTEGER NOT NULL,
  name_ar               TEXT NOT NULL,
  national_id           TEXT,
  id_or_passport        TEXT,
  job_title_id          TEXT REFERENCES job_title(id),
  grade_id              TEXT REFERENCES grade(id),
  daily_rate            NUMERIC(18, 4),
  start_date            DATE,
  readiness             JSONB NOT NULL DEFAULT '{}'::jsonb,
  notes                 TEXT,
  outcome               TEXT NOT NULL
                          CHECK (outcome IN ('new_person', 'matched_existing',
                                             'duplicate_candidate', 'invalid')),
  invalid_reasons       TEXT[] NOT NULL DEFAULT '{}',
  person_id             TEXT REFERENCES person(id),
  contract_id           TEXT REFERENCES employment_contract(id),
  candidate_person_id   TEXT REFERENCES person(id),
  PRIMARY KEY (batch_id, row_no)
);

COMMENT ON COLUMN mobilization_batch.preview_hash IS
  'Commit carries the hash of the preview the operator actually looked at. If the '
  'population moved underneath it — somebody else created one of these people in the '
  'meantime — the hash no longer matches and the commit is refused with PreviewStale (409). '
  'A bulk action that applies something other than what was previewed is worse than one '
  'that fails.';
COMMENT ON COLUMN mobilization_row.outcome IS
  'Computed server-side, matched by national id or passport ONLY. Name similarity may '
  'ANNOTATE a duplicate_candidate row and may never decide one (INV-8, case A6: 452 real '
  'people in 456 rows, the four extras being spellings of men already there).';

-- ------------------------------------------------- unresolved badge sightings
CREATE TABLE unresolved_badge_sighting (
  id                    TEXT PRIMARY KEY,
  raw_badge             TEXT NOT NULL,
  device_serial         TEXT NOT NULL,
  site_id               TEXT REFERENCES site(id),
  first_seen_at         TIMESTAMPTZ NOT NULL,
  last_seen_at          TIMESTAMPTZ NOT NULL,
  punch_count           INTEGER NOT NULL DEFAULT 1,
  status                TEXT NOT NULL DEFAULT 'open'
                          CHECK (status IN ('open', 'mapped', 'foreign_candidate', 'dismissed')),
  resolved_person_id    TEXT REFERENCES person(id),
  resolved_by           TEXT,
  resolved_at           TIMESTAMPTZ,
  UNIQUE (raw_badge, device_serial)
);

CREATE INDEX unresolved_badge_sighting_open
  ON unresolved_badge_sighting (site_id, status)
  WHERE status = 'open';

COMMENT ON TABLE unresolved_badge_sighting IS
  'What resolve() could not place, kept as EVIDENCE rather than discarded or auto-created '
  '(§7-13: a badge is never turned into a person by a machine). Phase 3''s importer writes '
  'these; phase 1 owns the table, the E-4 screen and the mapping action, which creates a '
  'person_identifier scoped to the sighting''s device with the validity a human chooses.';
