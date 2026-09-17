-- 0501 · pay_cycle and pay_cycle_participation — a free-date cycle is first-class
--
-- Phase-5 spec §1.1, FR-PAY-16 / BR-19(1) and the BR-18 PLAN. A «دورة» is a declared
-- start, an editable-or-open end, its own population, its own pay model and its OWN
-- one settlement — NOT scoped to one client (FR-PAY-16). The monthly cycle is the
-- same object with `kind = 'monthly'`; the shutdown is a `free_date` cycle
-- (13 Apr–17 May) whose halves close with their calendar months (BR-19).
--
-- «على راتبه» IS A ROUTING ATTRIBUTE, NOT A BLANKED RATE (spec §1.1 PLAN, BR-18).
-- With `routing = على_راتبه` the cycle slip is produced and then MOVED into the
-- person's monthly settlement through an `internal_transfer` (0511), so the rate
-- stays on the contract and the move is visible. A rate that a screen zeroed is
-- exactly the I2 defect this column answers.
--
-- FK ORDERING. `advance_batch_id` names an `advance_request_window` created in 0507;
-- the column is nullable and the constraint is added there with ALTER TABLE, the
-- 0400/0402 pattern. Nothing is weakened to make the ordering work.
--
-- `rate_source_document_key` is a `stored_object(key)` FK: 0008 declares `key` as the
-- PRIMARY KEY of `stored_object`, so the reference is to a unique column and the FK
-- holds. A personal daily rate without its المباشرات memo is flagged at assignment
-- time (§5.8 "missing source documents"), and the FK is what makes «the document
-- exists» checkable rather than a string somebody typed (0303's own argument).
--
-- Grants: inherited from 0002 — SELECT, INSERT, UPDATE, never DELETE (INV-10).
-- Participant rows take `left_at`, cycles move draft → open → closed, so UPDATE stays.

CREATE TABLE pay_cycle (
  id                 TEXT PRIMARY KEY,
  legal_entity_id    TEXT NOT NULL DEFAULT default_legal_entity_id()
                       REFERENCES legal_entity(id),
  kind               TEXT NOT NULL CHECK (kind IN ('monthly', 'free_date')),
  period_start       DATE NOT NULL,
  -- NULL is legal ONLY for an open cycle that will be closed by decision (FR-PAY-16);
  -- the CHECK below stops a planned cycle from having no end.
  period_end         DATE,
  end_mode           TEXT NOT NULL
                       CHECK (end_mode IN ('planned_editable', 'open_closed_by_decision')),
  status             TEXT NOT NULL DEFAULT 'draft'
                       CHECK (status IN ('draft', 'open', 'closed')),
  -- Actor FKs so «who» is checkable rather than typed (0303's phrasing).
  opened_by          TEXT REFERENCES user_account(id),
  closed_by          TEXT REFERENCES user_account(id),
  work_package_ids   TEXT[] NOT NULL DEFAULT '{}',

  -- ------------------------------------------------------- PLAN additions (spec §1.1)
  -- The cycle's pay model as a rule reference. NULL = resolve normally.
  pay_model_rule_id  TEXT REFERENCES rule(id),
  -- The advance batch this cycle repays (FR-PAY-10). FK added in 0507 once
  -- `advance_request_window` exists.
  advance_batch_id   TEXT,
  -- BR-20: the declared standard day the shutdown profile runs at 12 h. NULL = the
  -- cohort's rule resolves it; > 0 because a declared day of zero is not a day.
  declared_standard_day_hours INTEGER
                       CHECK (declared_standard_day_hours IS NULL
                              OR declared_standard_day_hours > 0),
  -- `open_closed_by_decision` only (FR-PAY-16): when the end was decided and by whom.
  closed_at          TIMESTAMPTZ,
  close_decided_by   TEXT REFERENCES user_account(id),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- A cycle's window never runs backwards.
  CONSTRAINT pay_cycle_period_order CHECK (period_end IS NULL OR period_end >= period_start),
  -- Only an open-ended cycle may have no end; everything else names its end date.
  CONSTRAINT pay_cycle_open_ended_is_decided CHECK (
    end_mode = 'open_closed_by_decision' OR period_end IS NOT NULL)
);

COMMENT ON TABLE pay_cycle IS
  'Spec §1.1, FR-PAY-16 / BR-19. A declared payroll window — monthly or free-date — '
  'with its own population, pay model and one settlement, NOT scoped to a client. A '
  'free-date cycle closes as per-calendar-month halves because accounting_period is '
  'monthly (BR-19(1)); its `kind` is what makes 13 Apr–17 May first-class rather than a '
  'pair of hand-carved monthly cycles. `routing` on a participation record carries '
  '«على راتبه» (BR-18); the cycle itself never blanks a rate.';
COMMENT ON COLUMN pay_cycle.declared_standard_day_hours IS
  'BR-20: the declared standard day for this cycle''s population. The shutdown profile '
  'runs 12; NULL falls through to the cohort''s rule. Classification still runs, so the '
  'slip shows the overtime hours paid at plain rate (spec §2.14).';
COMMENT ON COLUMN pay_cycle.pay_model_rule_id IS
  'Spec §1.1 PLAN: the cycle''s pay model as a rule reference (flat_cycle for the '
  'shutdown). NULL = resolve the model normally.';
COMMENT ON COLUMN pay_cycle.opened_by IS
  'The actor who opened the cycle. The FK is what makes «who» checkable rather than '
  'typed (0303''s phrasing).';
COMMENT ON COLUMN pay_cycle.closed_by IS
  'The actor who closed the cycle. The FK is what makes «who» checkable rather than '
  'typed (0303''s phrasing).';
COMMENT ON COLUMN pay_cycle.close_decided_by IS
  'FR-PAY-16: for an `open_closed_by_decision` cycle, who decided the end. The FK is '
  'what makes «who» checkable rather than typed (0303''s phrasing).';

CREATE TABLE pay_cycle_participation (
  -- The PK the spec names: one participant per contract per cycle.
  pay_cycle_id          TEXT NOT NULL REFERENCES pay_cycle(id),
  employment_contract_id TEXT NOT NULL REFERENCES employment_contract(id),
  legal_entity_id       TEXT NOT NULL DEFAULT default_legal_entity_id()
                          REFERENCES legal_entity(id),
  person_id             TEXT NOT NULL REFERENCES person(id),
  work_package_id       TEXT REFERENCES work_package(id),
  -- BR-18, third meeting §5.2 «لا، يرجع على الرواتب»: the routing attribute.
  routing               TEXT NOT NULL CHECK (routing IN ('direct', 'على_راتبه')),
  joined_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  left_at               TIMESTAMPTZ,
  -- J3 / BR-18: the shutdown's personal (not occupational) rate, with the memo that
  -- backs it. A rate without a document is flagged at assignment (§5.8).
  personal_daily_rate   NUMERIC(18, 4),
  rate_source_document_key TEXT REFERENCES stored_object(key),

  PRIMARY KEY (pay_cycle_id, employment_contract_id)
);

COMMENT ON TABLE pay_cycle_participation IS
  'Spec §1.1 PLAN (BR-18). «على راتبه» is a ROUTING ATTRIBUTE on the person''s '
  'cycle-participation record, not a blanked contract rate: with `routing = على_راتبه` '
  'the cycle''s slip is produced and then MOVED into the person''s monthly settlement by '
  'an internal_transfer (0511). `personal_daily_rate` carries the shutdown''s personal '
  'rates with the المباشرات memo that backs them; a rate with no document is flagged.';
COMMENT ON COLUMN pay_cycle_participation.rate_source_document_key IS
  'The stored_object key of the memo behind a personal rate. FK because stored_object.key '
  'is its PRIMARY KEY (0008:44), so «the document exists» is checkable rather than typed.';
COMMENT ON COLUMN pay_cycle_participation.personal_daily_rate IS
  'BR-18 / J3: the shutdown''s personal daily rate, rated per person rather than per '
  'occupation. NULL for a contract on a normal rate.';
