-- 0506 · leave_type, leave_tier, leave_accrual_window, leave_balance, leave_request
--
-- Phase-5 spec §1.4, FR-PAY-2 / FR-PAY-15 / BR-10 / FR-FRI-12. Balances are in DAYS
-- (BR-10a): one leave day is the roster hours of the day actually taken, so the
-- `pattern_day` value is what a day is worth and no hour total is stored here.
--
-- SICK TIERS 2 AND 3 ARE CONDITIONAL, NOT DAY RANGES (v1.1). `condition_kind` is
-- therefore TEXT and NOT a CHECK enum: spec §1.4 marks it `<extensible>` and the
-- contiguity assertion runs PER condition_kind (phase-0 completeness), so a new
-- condition — a new evidence regime — is data, not a migration. Tier 2 is «14 full IF
-- hospitalised», tier 3 «14 half BY medical committee»; a (from, to, pct) grid cannot
-- express them and v1.0''s unconditional fill paid full salary on day 20.
--
-- `counts_toward_rest_week` is NULL until approval resolves it from the
-- (scope × leave type) parameter (spec §1.4 PLAN) — NULL means «not decided yet»,
-- which a default of false would erase.
--
-- Grants: inherited from 0002 — SELECT, INSERT, UPDATE, never DELETE (INV-10). Leave
-- types archive by `archived_at`, requests decide in place.

CREATE TABLE leave_type (
  id                        TEXT PRIMARY KEY,
  legal_entity_id           TEXT NOT NULL DEFAULT default_legal_entity_id()
                              REFERENCES legal_entity(id),
  code                      TEXT NOT NULL,
  name_ar                   TEXT NOT NULL,
  -- Days are NUMERIC(8,2) / NUMERIC(6,2) (spec §1.4 PLAN), never integers.
  annual_entitlement_days   NUMERIC(6, 2) NOT NULL CHECK (annual_entitlement_days >= 0),
  accrual_rule              TEXT NOT NULL DEFAULT 'monthly_pro_rata'
                              CHECK (accrual_rule IN ('monthly_pro_rata', 'annual_grant', 'none')),
  carries_over              BOOLEAN NOT NULL,
  expires_with_contract_year BOOLEAN NOT NULL,
  balance_cap_days          NUMERIC(6, 2),
  requires_document         BOOLEAN NOT NULL DEFAULT false,
  -- Bereavement ships as a direct grant (spec §2.7): 24 h = 3 days' credit observed,
  -- no accrual ledger.
  direct_grant              BOOLEAN NOT NULL DEFAULT false,
  -- FR-FRI-12 default per type; consumed by rest_proration §2.5.
  counts_toward_rest_week   BOOLEAN NOT NULL DEFAULT true,
  archived_at               TIMESTAMPTZ,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT leave_type_entity_code UNIQUE (legal_entity_id, code)
);

COMMENT ON TABLE leave_type IS
  'Spec §1.4, FR-FRI-12. The catalogue of leave types, per legal entity. Annual '
  'carries over, sick lapses with the contract year — those are the type''s own '
  'booleans, not a global rule. `direct_grant` (bereavement) skips the accrual ledger.';

CREATE TABLE leave_tier (
  leave_type_id             TEXT NOT NULL REFERENCES leave_type(id),
  legal_entity_id           TEXT NOT NULL DEFAULT default_legal_entity_id()
                              REFERENCES legal_entity(id),
  sequence                  INTEGER NOT NULL,
  from_day                  INTEGER NOT NULL CHECK (from_day >= 1),
  to_day                    INTEGER CHECK (to_day IS NULL OR to_day >= from_day),
  pay_percentage            NUMERIC(5, 2) NOT NULL CHECK (pay_percentage BETWEEN 0 AND 100),
  -- TEXT, NOT a CHECK enum: spec §1.4 marks it <extensible>, and the statutory sick
  -- schedule's tiers are conditional rather than ranges. A new condition_kind must
  -- not require a migration.
  condition_kind            TEXT NOT NULL DEFAULT 'none',
  condition_evidence_required BOOLEAN NOT NULL DEFAULT false,

  CONSTRAINT leave_tier_type_sequence UNIQUE (leave_type_id, sequence)
);

COMMENT ON TABLE leave_tier IS
  'Spec §1.4, v1.1. Tier 2 is «14 full IF hospitalised», tier 3 «14 half BY medical '
  'committee» — conditional, not day ranges. condition_kind is deliberately TEXT (no '
  'CHECK): <extensible> in the spec, and contiguity is asserted per condition_kind by '
  'the phase-0 completeness check, not by this table.';
COMMENT ON COLUMN leave_tier.condition_kind IS
  'none | hospitalised | medical_committee | <extensible>. TEXT because spec §1.4 marks '
  'it extensible — a new condition must be data, not a schema change.';

CREATE TABLE leave_accrual_window (
  leave_type_id             TEXT PRIMARY KEY REFERENCES leave_type(id),
  legal_entity_id           TEXT NOT NULL DEFAULT default_legal_entity_id()
                              REFERENCES legal_entity(id),
  window_kind               TEXT NOT NULL DEFAULT 'per_contract_year'
                              CHECK (window_kind IN ('per_contract_year', 'per_request', 'lifetime'))
);

COMMENT ON TABLE leave_accrual_window IS
  'Spec §1.4, v1.1. Over WHAT from_day accumulates. Ships as per_contract_year '
  '[D, DD-15 — confirm with counsel]: `per_request` lets an employee reset to tier 1 '
  'indefinitely, which is the defect v1.0 left unstated.';

CREATE TABLE leave_balance (
  id                        TEXT PRIMARY KEY,
  legal_entity_id           TEXT NOT NULL DEFAULT default_legal_entity_id()
                              REFERENCES legal_entity(id),
  person_id                 TEXT NOT NULL REFERENCES person(id),
  leave_type_id             TEXT NOT NULL REFERENCES leave_type(id),
  as_of                     DATE NOT NULL,
  opening_days              NUMERIC(8, 2) NOT NULL DEFAULT 0,
  accrued                   NUMERIC(8, 2) NOT NULL DEFAULT 0,
  taken                     NUMERIC(8, 2) NOT NULL DEFAULT 0,
  adjusted                  NUMERIC(8, 2) NOT NULL DEFAULT 0,
  available                 NUMERIC(8, 2) NOT NULL DEFAULT 0,
  -- §5.11: the accrual anchor a phase-8 migration must supply.
  contract_year_anchor      DATE NOT NULL,
  source                    TEXT NOT NULL
                              CHECK (source IN ('opening', 'accrual', 'request', 'adjustment')),
  reason_code_id            TEXT REFERENCES reason_code(id),
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- The balance is the ledger, as an equation. A row whose parts do not sum to
  -- `available` is not a balance.
  CONSTRAINT leave_balance_arithmetic CHECK (
    available = opening_days + accrued - taken + adjusted)
);

COMMENT ON TABLE leave_balance IS
  'Spec §1.4 PLAN. Days are NUMERIC(8,2); `contract_year_anchor` is the accrual anchor '
  'a phase-8 migration must supply (§5.11). `available` is the sum of the ledger parts '
  'as a CHECK, so a drifted balance cannot be stored.';

CREATE TABLE leave_request (
  id                        TEXT PRIMARY KEY,
  legal_entity_id           TEXT NOT NULL DEFAULT default_legal_entity_id()
                              REFERENCES legal_entity(id),
  person_id                 TEXT NOT NULL REFERENCES person(id),
  employment_contract_id    TEXT NOT NULL REFERENCES employment_contract(id),
  leave_type_id             TEXT NOT NULL REFERENCES leave_type(id),
  from_date                 DATE NOT NULL,
  to_date                   DATE NOT NULL,
  -- BR-10a: balance in DAYS.
  days                      NUMERIC(6, 2) NOT NULL CHECK (days > 0),
  status                    TEXT NOT NULL DEFAULT 'requested'
                              CHECK (status IN ('requested', 'approved', 'rejected', 'cancelled')),
  document_key              TEXT,
  approved_by               TEXT REFERENCES user_account(id),
  -- §2.7: cap at balance for ALL types symmetrically (F2's asymmetry is not
  -- reproduced); the flag makes the cap visible on the request.
  capped_at_balance         BOOLEAN NOT NULL DEFAULT false,
  -- Per day: tier sequence, pct, condition evidence key.
  tier_applied              JSONB NOT NULL DEFAULT '[]'::jsonb,
  requested_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_at                TIMESTAMPTZ,
  -- NULL until approval resolves it from (scope × leave type) — NULL is meaningful.
  counts_toward_rest_week   BOOLEAN,

  CONSTRAINT leave_request_dates CHECK (to_date >= from_date),
  CONSTRAINT leave_request_decided_has_time CHECK (
    status NOT IN ('approved', 'rejected') OR decided_at IS NOT NULL)
);

COMMENT ON TABLE leave_request IS
  'Spec §1.4, FR-PAY-15. BR-10a: balance in DAYS; BR-10b: pay = roster_hours × '
  'basic_hourly_rate × tier_pct, one formula for every site. `tier_applied` records, '
  'per day, the tier sequence, percentage and condition evidence key. '
  '`counts_toward_rest_week` is NULL until approval resolves it — NULL is «not decided», '
  'which a default would erase.';
COMMENT ON COLUMN leave_request.counts_toward_rest_week IS
  'Resolved from the (scope × leave type) parameter at approval (spec §1.4 PLAN, '
  'FR-FRI-12). NULL before that decision — deliberately, because false would read as '
  '«decided not to count».';
