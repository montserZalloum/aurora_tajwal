-- 0103 · identity — persons, the four ID chains, employment contracts, merge
--
-- PRD §3.2.2 and §3.5, phase-1 spec §1.2. The corpus's central lesson is that a
-- person is not a row in a payroll sheet: he is one master job number with four
-- parallel identifier chains (case A1), as many concurrent contracts as the work
-- needs (A2, A3), and a history that survives being merged with his own duplicate
-- (A5, A6). Every one of those was a real defect in the customer's spreadsheets, and
-- each is closed here by a constraint rather than by a convention.
--
-- Three constraints carry most of the weight:
--
--   person.national_id is UNIQUE among live persons. A duplicate on create is a 409
--     that OFFERS a merge candidate — never an automatic merge. INV-8's spirit is that
--     a machine may present evidence and may not reach a verdict.
--
--   person_identifier's EXCLUDE stops one badge having two live owners of the SAME
--     kind in one scope. Badge numbers are unique only within (kind, scope, period) —
--     never globally — so the constraint is scoped exactly that far and no further.
--     Ambiguity therefore survives where it is real: two DIFFERENT kinds (a client
--     badge and a BioTime id) can carry the same digits on one device, and resolve()
--     quarantines that rather than guessing (A1: BioTime ids 8–68 are a disjoint space
--     from job numbers, and nothing stops them colliding with a client's badge series).
--
--   employment_contract's EXCLUDE rejects only a SAME (site, department, title)
--     overlap for one person. That shape is a data-entry error — A8's "twin rows split
--     cleanly, 0 overlapping days". Two live contracts at one site with different
--     titles (A2, عتويل) or at different sites (A3, زيد) are the normal case and must
--     be inserted without complaint; E-3 shows them as a warning, not an error.

-- ------------------------------------------------------------------ person
CREATE TABLE person (
  id                      TEXT PRIMARY KEY,
  legal_entity_id         TEXT NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id),
  master_job_number       TEXT UNIQUE,
  name_ar                 TEXT NOT NULL,
  name_en                 TEXT,
  national_id             TEXT,
  passport_no             TEXT,
  nationality_id          TEXT REFERENCES nationality(id),
  hire_date               DATE NOT NULL,
  birth_date              DATE,
  gender                  TEXT CHECK (gender IS NULL OR gender IN ('male', 'female')),
  status                  TEXT NOT NULL DEFAULT 'draft'
                            CHECK (status IN ('draft', 'probation', 'active', 'suspended', 'archived')),
  ss_registered_wage      NUMERIC(18, 4),
  ss_enrolled             BOOLEAN NOT NULL DEFAULT false,
  ss_number               TEXT,
  fingerprint_exempt      BOOLEAN NOT NULL DEFAULT false,
  primary_contract_id     TEXT,
  phone                   TEXT,
  notes                   TEXT,
  merged_into_person_id   TEXT REFERENCES person(id),
  archived_at             TIMESTAMPTZ,
  created_by              TEXT,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT person_merged_is_archived
    CHECK (merged_into_person_id IS NULL OR status = 'archived'),
  CONSTRAINT person_not_merged_into_self
    CHECK (merged_into_person_id IS NULL OR merged_into_person_id <> id)
);

-- The merge scorer's strongest signal, and the reason a duplicate cannot be created
-- silently. Archived persons are excluded so a merged duplicate does not block the
-- survivor from holding the same national id.
CREATE UNIQUE INDEX person_national_id_live
  ON person (national_id)
  WHERE national_id IS NOT NULL AND status <> 'archived';

CREATE INDEX person_job_number_prefix ON person (master_job_number text_pattern_ops);
CREATE INDEX person_merged_into ON person (merged_into_person_id)
  WHERE merged_into_person_id IS NOT NULL;
CREATE INDEX person_status ON person (status);

COMMENT ON COLUMN person.hire_date IS
  'NOT NULL, at the schema (FR-MIG-2, case A10). End of service cannot be computed '
  'without it, and the Tadamon sheets kept hire dates INSIDE the name string — so the '
  'person form rejects a name_ar carrying a date-like token and points at this field.';
COMMENT ON COLUMN person.master_job_number IS
  'Assigned on promotion from draft (or on direct HR creation), never reused, never '
  'edited. NULLABLE only because a draft person does not have one yet: field onboarding '
  'creates the person before HR has approved him.';
COMMENT ON COLUMN person.merged_into_person_id IS
  'The REDIRECT. Every lookup by id, master job number or identifier follows it, forever '
  '— E-1''s search for a merged job number lands on the survivor with a «مدموج» badge, and '
  'a punch on the merged man''s old badge still resolves (FR-EMP-5).';
COMMENT ON COLUMN person.fingerprint_exempt IS
  'FR-EMP-11. A TARGETING ATTRIBUTE only: what it does to pay is the fingerprint_exempt_policy '
  'rule kind (phase 5). Attendance is still captured for these people (phase 3).';
COMMENT ON COLUMN person.ss_registered_wage IS
  'On the PERSON, not the contract (requirements §13 IR-1): one social-security subscription '
  'per person, however many contracts he holds. Sensitive — masked for supervisory roles by '
  'field_visibility, and the authorisation matrix fails if any role has no explicit row.';
COMMENT ON COLUMN person.status IS
  'draft = created by field onboarding or bulk mobilization and not yet approved by HR '
  '(FR-EMP-8). A trigger (0106) rejects INSERT of an employment_contract for a draft person, '
  'and phase 5 refuses payment instructions for one.';

-- ------------------------------------------------------- person identifier
CREATE TABLE person_identifier (
  id                    TEXT PRIMARY KEY,
  person_id             TEXT NOT NULL REFERENCES person(id),
  kind                  TEXT NOT NULL
                          CHECK (kind IN ('internal_reference', 'client_badge', 'biotime_id',
                                          'statement_serial', 'national_id')),
  value                 TEXT NOT NULL,
  scope_device_serial   TEXT,
  scope_site_id         TEXT REFERENCES site(id),
  valid_from            DATE NOT NULL,
  valid_to              DATE,
  source                TEXT,
  created_by            TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT person_identifier_valid_range CHECK (valid_to IS NULL OR valid_from < valid_to)
);

-- One badge, one live owner, within its own kind and scope. COALESCE rather than a
-- nullable key because in SQL two NULL scopes are not equal to each other, and an
-- unscoped badge duplicated across the estate is exactly the case this must catch.
ALTER TABLE person_identifier ADD CONSTRAINT person_identifier_one_live_owner
  EXCLUDE USING gist (
    kind WITH =,
    value WITH =,
    COALESCE(scope_device_serial, '') WITH =,
    COALESCE(scope_site_id, '') WITH =,
    daterange(valid_from, valid_to, '[)') WITH &&
  );

CREATE INDEX person_identifier_person ON person_identifier (person_id, kind);
CREATE INDEX person_identifier_lookup
  ON person_identifier (value, kind, valid_from DESC);

COMMENT ON TABLE person_identifier IS
  'FR-EMP-1, case A1: حسام is 82308 internally, TB121 on the Attarat device, and BioTime 12 '
  'at Maintenance — four parallel chains, one man. Uniqueness holds only within '
  '(kind, scope, period): the same digits belong to different people on different devices, '
  'and that is not a defect to be normalised away, it is how the client''s hardware works.';
COMMENT ON COLUMN person_identifier.scope_device_serial IS
  'TEXT until phase 3 creates `device` and adds the foreign key in its own migration (A-15). '
  'Kept as the serial rather than a surrogate id because the BioTime export carries the '
  'serial and nothing else — the export has no site identity at all.';

-- ------------------------------------------------------ employment contract
CREATE TABLE employment_contract (
  id                      TEXT PRIMARY KEY,
  legal_entity_id         TEXT NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id),
  person_id               TEXT NOT NULL REFERENCES person(id),
  site_id                 TEXT NOT NULL REFERENCES site(id),
  department_id           TEXT REFERENCES department(id),
  work_package_id         TEXT REFERENCES work_package(id),
  job_title_id            TEXT NOT NULL REFERENCES job_title(id),
  grade_id                TEXT REFERENCES grade(id),
  contract_type_id        TEXT REFERENCES contract_type(id),
  attendance_type         TEXT NOT NULL
                            CHECK (attendance_type IN ('شهري', 'شفتات', 'يوميات', 'مقطوع')),
  effective_from          DATE NOT NULL,
  effective_to            DATE,
  pay_rate_kind           TEXT NOT NULL CHECK (pay_rate_kind IN ('monthly', 'daily', 'hourly')),
  pay_rate                NUMERIC(18, 4) NOT NULL,
  billing_title_id        TEXT REFERENCES job_title(id),
  billing_rate            NUMERIC(18, 4),
  overtime_eligible       BOOLEAN NOT NULL DEFAULT true,
  is_primary              BOOLEAN NOT NULL DEFAULT false,
  pay_model_override_id   TEXT REFERENCES rule(id),
  device_work_code        TEXT,
  supersedes_contract_id  TEXT REFERENCES employment_contract(id),
  status                  TEXT NOT NULL DEFAULT 'active'
                            CHECK (status IN ('active', 'ended', 'suspended')),
  closed_reason_code_id   TEXT REFERENCES reason_code(id),
  created_by              TEXT,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT employment_contract_effective_range
    CHECK (effective_to IS NULL OR effective_from < effective_to)
);

-- A person may not hold two contracts for the same job at the same place at the same
-- time. Everything wider than that — same site different title, different site — is
-- legal and common; E-3 warns, the database does not.
ALTER TABLE employment_contract ADD CONSTRAINT employment_contract_no_same_post_overlap
  EXCLUDE USING gist (
    person_id WITH =, site_id WITH =,
    COALESCE(department_id, '') WITH =,
    job_title_id WITH =,
    daterange(effective_from, effective_to, '[)') WITH &&
  );

CREATE INDEX employment_contract_person ON employment_contract (person_id, effective_from DESC);
CREATE INDEX employment_contract_site ON employment_contract (site_id, department_id);
CREATE INDEX employment_contract_live
  ON employment_contract (site_id, effective_from, effective_to);
CREATE INDEX employment_contract_work_package ON employment_contract (work_package_id)
  WHERE work_package_id IS NOT NULL;

COMMENT ON TABLE employment_contract IS
  'FR-EMP-2: many concurrent contracts per person is the NORMAL case, not an exception. '
  'Rates live HERE and nowhere else — «ممكن ميكانيكي يكون فيه أربعة ريتات» — which is why '
  'job_title_grade_rate is defaults-only and why an effective-dated change closes this row '
  'and opens a successor rather than updating pay_rate in place (case A8).';
COMMENT ON COLUMN employment_contract.attendance_type IS
  'MANDATORY on the contract and never a tag (PD-10, third meeting §5.4). The four values '
  'are the customer''s own terms and are stored as written: a translation layer here would '
  'be one more place for شفتات and يوميات to be confused with each other.';
COMMENT ON COLUMN employment_contract.device_work_code IS
  'FR-EMP-15 step 1: the BioTime Work Code that attributes a punch to THIS contract rather '
  'than to the person''s other one. Stored here in phase 1, consumed by phase 3''s attribution '
  'chain.';
COMMENT ON COLUMN employment_contract.supersedes_contract_id IS
  'Case A8. An effective-dated title, grade or rate change is close + successor in one '
  'transaction, half-open [from, to) so the two rows share zero days: the memo day is paid '
  'at the OLD rate (DD-9 shipped default) and the successor starts the day after.';
COMMENT ON COLUMN employment_contract.pay_model_override_id IS
  'A rule this contract is pinned to, overriding normal resolution. Points at `rule` (phase 0); '
  'phase 5 reads it.';

-- Tag membership for a contract is tag_membership(subject_kind = 'contract') — phase 0's
-- table already admits that subject kind. The PRD's `employment_contract.tags[]` array is
-- deliberately NOT created: ContractCohortSource builds its tag_set from tag_membership and
-- A-16 lists members from the same place, so a second denormalised copy could only ever
-- drift, and targeting silently disagreeing with the tag screen is the exact failure this
-- project keeps finding. The contract READ MODEL exposes `tags`, joined at query time.

-- ----------------------------------------------------------------- merge
CREATE TABLE person_merge (
  id                    TEXT PRIMARY KEY,
  surviving_person_id   TEXT NOT NULL REFERENCES person(id),
  merged_person_id      TEXT NOT NULL REFERENCES person(id),
  merged_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  actor_id              TEXT NOT NULL,
  reason_code_id        TEXT NOT NULL REFERENCES reason_code(id),
  note                  TEXT,
  moved                 JSONB NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT person_merge_distinct CHECK (surviving_person_id <> merged_person_id)
);

CREATE INDEX person_merge_survivor ON person_merge (surviving_person_id);
CREATE UNIQUE INDEX person_merge_merged ON person_merge (merged_person_id);

COMMENT ON COLUMN person_merge.moved IS
  'What each registered Mover actually moved, per entity, at the moment of the merge. '
  'Written from the same transaction that moves it, so the record cannot disagree with '
  'the result; movers-registered.spec.ts fails a later phase that adds a person_id table '
  'without registering one.';

CREATE TABLE merge_candidate (
  id            TEXT PRIMARY KEY,
  person_a_id   TEXT NOT NULL REFERENCES person(id),
  person_b_id   TEXT NOT NULL REFERENCES person(id),
  score         NUMERIC(5, 2) NOT NULL,
  matched_on    TEXT[] NOT NULL,
  status        TEXT NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending', 'weak', 'confirmed', 'dismissed', 'merged')),
  detected_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_by   TEXT,
  reviewed_at   TIMESTAMPTZ,
  merge_id      TEXT REFERENCES person_merge(id),
  CONSTRAINT merge_candidate_distinct CHECK (person_a_id <> person_b_id),
  CONSTRAINT merge_candidate_matched_on_is_evidence
    CHECK (cardinality(matched_on) > 0
           AND matched_on <@ ARRAY['national_id', 'passport_no',
                                   'birth_date_phone', 'identifier_value']::text[])
);

-- One candidate per unordered pair, however the scanner happens to order it.
CREATE UNIQUE INDEX merge_candidate_pair
  ON merge_candidate (LEAST(person_a_id, person_b_id), GREATEST(person_a_id, person_b_id));

COMMENT ON CONSTRAINT merge_candidate_matched_on_is_evidence ON merge_candidate IS
  'INV-8 and case A5, at the schema. سامي العموش appears twice with the identical name '
  'string and two different national ids: they are two men, and a scanner that scored on '
  'name similarity would propose merging them. `name` is not in the allowed set, so the '
  'database refuses to record it as a reason — not the service, not the UI, the database. '
  'Name similarity may be computed for DISPLAY and may never enter matched_on or score.';
