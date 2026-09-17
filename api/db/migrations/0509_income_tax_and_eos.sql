-- 0509 · income_tax_bracket, taxable_base_definition, eos_accrual
--
-- Phase-5 spec §1.6, FR-PAY-4 / DD-5 / DD-6 / FR-MIG-2. The tax mechanism is buildable
-- now even though the statutory values are the customer's: an EMPTY bracket set for a
-- period halts the tax line into `review_queue(tax_brackets_missing)` and never posts
-- an untaxed slip silently (spec §2.10). `confirmed = false` on the seed marks the
-- values as unconfirmed, not the mechanism as absent (spec §8).
--
-- EOS CANNOT SILENTLY RETURN ZERO. `person.hire_date` is NOT NULL (0103, FR-MIG-2), and
-- `eos_accrual.hire_date` is NOT NULL here, so a row with no service basis cannot
-- exist — «a person without hire_date cannot exist, so returning zero is impossible»
-- (spec §2.11). `enrolled_service_share` (shipped 0) applies to service after
-- `enrolment_date`.
--
-- Grants: inherited from 0002 — SELECT, INSERT, UPDATE, never DELETE (INV-10).

CREATE TABLE income_tax_bracket (
  id                 TEXT PRIMARY KEY,
  legal_entity_id    TEXT NOT NULL DEFAULT default_legal_entity_id()
                       REFERENCES legal_entity(id),
  valid_from         DATE NOT NULL,
  valid_to           DATE,
  sequence           INTEGER NOT NULL CHECK (sequence >= 1),
  lower              NUMERIC(18, 4) NOT NULL CHECK (lower >= 0),
  -- The top bracket is open-ended: upper NULL.
  upper              NUMERIC(18, 4) CHECK (upper IS NULL OR upper > lower),
  rate               NUMERIC(8, 6) NOT NULL CHECK (rate BETWEEN 0 AND 1),
  annual_exemption   NUMERIC(18, 4) NOT NULL DEFAULT 0,
  -- Named public source (DD-5: «the brackets are not in the corpus»).
  source             TEXT NOT NULL,
  confirmed          BOOLEAN NOT NULL DEFAULT false,

  CONSTRAINT income_tax_bracket_entity_date_sequence
    UNIQUE (legal_entity_id, valid_from, sequence)
);

COMMENT ON TABLE income_tax_bracket IS
  'Spec §1.6, DD-5, FR-PAY-4. Effective-dated brackets per legal entity, read by the '
  'income_tax template. An EMPTY set for a period halts the tax line into '
  'review_queue(tax_brackets_missing) — nothing is paid untaxed by default (§2.10). '
  '`confirmed = false` because the seed''s figures are unconfirmed, not because the '
  'mechanism is.';

CREATE TABLE taxable_base_definition (
  id                 TEXT PRIMARY KEY,
  legal_entity_id    TEXT NOT NULL DEFAULT default_legal_entity_id()
                       REFERENCES legal_entity(id),
  -- Which line types enter the base (default: every earning line except
  -- ss_employer_display and transfer_out, spec §1.6 PLAN).
  line_types_included TEXT[] NOT NULL,
  valid_from         DATE NOT NULL,
  valid_to           DATE,

  CONSTRAINT taxable_base_valid_range CHECK (valid_to IS NULL OR valid_to > valid_from),
  -- One base definition governs any date, per legal entity (0406's EXCLUDE pattern).
  CONSTRAINT taxable_base_no_overlap EXCLUDE USING gist (
    legal_entity_id WITH =,
    daterange(valid_from, valid_to, '[)') WITH &&
  )
);

COMMENT ON TABLE taxable_base_definition IS
  'Spec §1.6 PLAN. Which `payslip_line.line_type`s enter the taxable base, per legal '
  'entity and effective-dated. The default excludes ss_employer_display and transfer_out.';

CREATE TABLE eos_accrual (
  id                 TEXT PRIMARY KEY,
  legal_entity_id    TEXT NOT NULL DEFAULT default_legal_entity_id()
                       REFERENCES legal_entity(id),
  person_id          TEXT NOT NULL REFERENCES person(id),
  as_of              DATE NOT NULL,
  -- FR-MIG-2: NOT NULL, because «computed from hire_date; without it the row cannot
  -- exist — which is the requirement» (spec §2.11).
  hire_date          DATE NOT NULL,
  service_days       INTEGER NOT NULL CHECK (service_days >= 0),
  service_years      NUMERIC(10, 6),
  last_basic_wage    NUMERIC(18, 4),
  -- The configurable template (DD-6): years_of_service × last_wage with a statutory
  -- default requiring legal confirmation.
  template_code      TEXT NOT NULL,
  enrolment_date     DATE,
  -- Shipped 0 for enrolled service (unconfirmed, spec §1.6).
  enrolled_service_share NUMERIC(8, 6) NOT NULL DEFAULT 0,
  accrued            NUMERIC(18, 4) NOT NULL,
  trace_id           TEXT,
  confirmed          BOOLEAN NOT NULL DEFAULT false,

  CONSTRAINT eos_accrual_person_as_of UNIQUE (person_id, as_of)
);

COMMENT ON TABLE eos_accrual IS
  'Spec §1.6, FR-PAY-4 / FR-MIG-2 / DD-6. accrued = service_years × last_basic_wage × '
  'months_per_year ÷ 12, with service_years from person.hire_date in days ÷ 365.25. '
  'hire_date NOT NULL is FR-MIG-2 as a schema fact: a row without a service basis '
  'cannot exist, so EOS cannot silently return zero (§2.11). A termination posts an '
  'eos_accrual line via person_month_deduction.';
