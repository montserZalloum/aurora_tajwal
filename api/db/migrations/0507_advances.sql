-- 0507 · advance_request_window, advance, advance_installment, advance_recovery
--
-- Phase-5 spec §1.5, FR-PAY-10 / BR-12 / INV-17, PRD §5.5.6. Three separate problems
-- the corpus pays for:
--
--   INV-17 — «every voucher carries a person key». `person_id NOT NULL REFERENCES
--   person(id)` is the key half; `voucher_no` non-empty is the voucher half. The H4
--   finding is sixteen numberless vouchers that cannot be created here at all.
--
--   BR-12 — balance = approved − Σ POSTED installments, never future-scheduled ones
--   (the 2,650 «remaining» mirage). `advance_installment.posted_payslip_line_id` is
--   what «posted» means.
--
--   Case H2 — an advance holder absent from EVERY pay cycle. v1.0 gave recovery no
--   states, no actor and no write-off path; here `advance_recovery` has stages, and
--   `advance_recovery_event` is the append-only history of them. Write-off needs a
--   reason code and a SECOND approver (§7.3).
--
-- FK ORDERING. `advance_request_window` is created first so `advance.request_window_id`
-- is an inline FK; `pay_cycle.advance_batch_id` (0501) is added here with ALTER TABLE,
-- now that the window exists — the 0400/0402 pattern.
--
-- Grants: inherited from 0002 — SELECT, INSERT, UPDATE, never DELETE (INV-10).
-- advance_recovery_event is append-only: UPDATE is revoked below with 0004's form.

CREATE TABLE advance_request_window (
  id                 TEXT PRIMARY KEY,
  legal_entity_id    TEXT NOT NULL DEFAULT default_legal_entity_id()
                       REFERENCES legal_entity(id),
  -- The population the window is open to (a cycle batch, a site, a department) —
  -- typed by the caller, not five nullable foreign keys (0303's scope_ref argument).
  scope_ref          TEXT NOT NULL,
  opens_at           TIMESTAMPTZ NOT NULL,
  closes_at          TIMESTAMPTZ NOT NULL,
  -- FK so «who opened the window» is checkable rather than typed (0303's phrasing).
  opened_by          TEXT NOT NULL REFERENCES user_account(id),

  CONSTRAINT advance_request_window_open_range CHECK (closes_at > opens_at)
);

COMMENT ON TABLE advance_request_window IS
  'Spec §1.5 PLAN, FR-PAY-10 «request window → request». The window state P-6 renders. '
  'A request outside its window is not a row the API will create.';
COMMENT ON COLUMN advance_request_window.opened_by IS
  'The actor who opened the window. The FK is what makes «who» checkable rather than '
  'typed (0303''s phrasing).';

CREATE TABLE advance (
  id                 TEXT PRIMARY KEY,
  legal_entity_id    TEXT NOT NULL DEFAULT default_legal_entity_id()
                       REFERENCES legal_entity(id),
  -- INV-17: the person key is NOT NULL. A voucher to nobody cannot exist.
  person_id          TEXT NOT NULL REFERENCES person(id),
  requested_amount   NUMERIC(18, 4) NOT NULL CHECK (requested_amount > 0),
  -- Review may adjust the amount (50→40 observed, spec §2.12).
  approved_amount    NUMERIC(18, 4)
                       CHECK (approved_amount IS NULL OR approved_amount > 0),
  -- NULL until disbursement; the two CHECKs below make an empty string unstoreable at
  -- ANY status and a disbursed advance carry a non-empty voucher.
  voucher_no         TEXT,
  pay_cycle_id       TEXT REFERENCES pay_cycle(id),
  channel            TEXT CHECK (channel IN ('bank', 'cash', 'exchange_house', 'wallet')),
  disbursed_at       TIMESTAMPTZ,
  status             TEXT NOT NULL DEFAULT 'requested'
                       CHECK (status IN ('requested', 'under_review', 'approved',
                                         'disbursed', 'completed', 'rejected', 'cancelled')),
  recovery_status    TEXT NOT NULL DEFAULT 'none'
                       CHECK (recovery_status IN ('none', 'in_recovery', 'written_off', 'recovered')),
  recovery_opened_at TIMESTAMPTZ,
  requested_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_by        TEXT REFERENCES user_account(id),
  approved_by        TEXT REFERENCES user_account(id),
  -- رقم الكشف.
  statement_ref      TEXT,
  request_window_id  TEXT REFERENCES advance_request_window(id),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- INV-17's voucher half: a disbursed/completed advance names a non-empty voucher.
  CONSTRAINT advance_voucher_has_key CHECK (
    status NOT IN ('disbursed', 'completed')
    OR (voucher_no IS NOT NULL AND voucher_no <> '')),
  -- …and an empty string is NEVER storable, at any status. Both the INV-17 sentence
  -- and «voucher_no must not be a blank» are schema facts.
  CONSTRAINT advance_voucher_not_blank CHECK (voucher_no IS NULL OR voucher_no <> '')
);

-- One voucher number per legal entity, where present. Partial, because the many
-- advances that have not been disbursed carry NULL and are not competing.
CREATE UNIQUE INDEX advance_voucher_unique
  ON advance (legal_entity_id, voucher_no) WHERE voucher_no IS NOT NULL;

COMMENT ON TABLE advance IS
  'Spec §1.5, FR-PAY-10 / BR-12 / INV-17. person_id NOT NULL and a non-empty '
  'voucher_no are the two halves of «every voucher carries a person key»; the H4 '
  'numberless-voucher defect is unrepresentable. `recovery_status` is driven by '
  'advance_recovery, not by hand.';
COMMENT ON COLUMN advance.status IS
  'requested → under_review → approved → disbursed → completed, with rejected and '
  'cancelled as exits. `recovery_status` is a separate lifecycle (the H2 case), so a '
  'disbursed advance can be in_recovery without leaving its own state machine.';

CREATE TABLE advance_installment (
  advance_id             TEXT NOT NULL REFERENCES advance(id),
  legal_entity_id        TEXT NOT NULL DEFAULT default_legal_entity_id()
                           REFERENCES legal_entity(id),
  sequence               INTEGER NOT NULL,
  due_period             CHAR(7) NOT NULL
                           CHECK (due_period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  amount                 NUMERIC(18, 4) NOT NULL CHECK (amount > 0),
  -- BR-12: «posted» means on a payslip line. A future-scheduled installment is not
  -- deducted from the balance.
  posted_payslip_line_id TEXT REFERENCES payslip_line(id),

  CONSTRAINT advance_installment_sequence UNIQUE (advance_id, sequence)
);

COMMENT ON TABLE advance_installment IS
  'Spec §1.5, BR-12. balance = approved − Σ installments whose '
  'posted_payslip_line_id is set — never future-scheduled ones (H6''s 2,650 mirage). '
  'due_period is year_month, CHAR(7).';

CREATE TABLE advance_recovery (
  id                     TEXT PRIMARY KEY,
  legal_entity_id        TEXT NOT NULL DEFAULT default_legal_entity_id()
                           REFERENCES legal_entity(id),
  advance_id             TEXT NOT NULL REFERENCES advance(id),
  opened_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  opened_by              TEXT REFERENCES user_account(id),
  last_known_contact     TEXT,
  stage                  TEXT NOT NULL DEFAULT 'detected'
                           CHECK (stage IN ('detected', 'contacted', 'deduction_scheduled',
                                            'escalated', 'legal', 'closed')),
  next_action_due        DATE,
  actor_id               TEXT REFERENCES user_account(id),
  outcome                TEXT CHECK (outcome IS NULL OR outcome IN ('recovered', 'written_off')),
  written_off_by         TEXT REFERENCES user_account(id),
  write_off_reason_code_id TEXT REFERENCES reason_code(id),
  write_off_approved_by  TEXT REFERENCES user_account(id),

  -- §7.3: the write-off's second approver is a DIFFERENT actor.
  CONSTRAINT advance_recovery_write_off_segregated CHECK (
    written_off_by IS NULL OR write_off_approved_by IS NULL
    OR written_off_by <> write_off_approved_by),
  -- A write-off is complete: writer, second approver and a reason code, together.
  CONSTRAINT advance_recovery_write_off_is_complete CHECK (
    outcome <> 'written_off'
    OR (written_off_by IS NOT NULL AND write_off_approved_by IS NOT NULL
        AND write_off_reason_code_id IS NOT NULL))
);

-- One OPEN recovery per advance. Closed rows accumulate as history.
CREATE UNIQUE INDEX advance_recovery_one_open
  ON advance_recovery (advance_id) WHERE stage <> 'closed';

COMMENT ON TABLE advance_recovery IS
  'Spec §1.5, case H2 (السبايله). Detection is automatic: an open advance with no '
  'payslip for N periods (payroll_setting.advance_recovery_detect_after_periods) '
  'becomes in_recovery. Stages are recorded in advance_recovery_event; write-off needs '
  'a reason code and a SECOND approver (§7.3), and posts to the exceptions ledger.';

CREATE TABLE advance_recovery_event (
  id                 TEXT PRIMARY KEY,
  legal_entity_id    TEXT NOT NULL DEFAULT default_legal_entity_id()
                       REFERENCES legal_entity(id),
  recovery_id        TEXT NOT NULL REFERENCES advance_recovery(id),
  at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
  actor_id           TEXT REFERENCES user_account(id),
  from_stage         TEXT CHECK (from_stage IS NULL OR from_stage IN (
                       'detected', 'contacted', 'deduction_scheduled',
                       'escalated', 'legal', 'closed')),
  to_stage           TEXT NOT NULL CHECK (to_stage IN (
                       'detected', 'contacted', 'deduction_scheduled',
                       'escalated', 'legal', 'closed')),
  note               TEXT
);

COMMENT ON TABLE advance_recovery_event IS
  'Spec §1.5 PLAN. The stage history of an advance recovery: each transition records '
  'its actor, its time and its note. Append-only — UPDATE is revoked below, so a stage '
  'change cannot be rewritten after the fact (INV-10).';

-- ------------------------------------- the deferred foreign key (see the header)
ALTER TABLE pay_cycle
  ADD CONSTRAINT pay_cycle_advance_batch_fk
    FOREIGN KEY (advance_batch_id) REFERENCES advance_request_window(id);

-- ------------------------------------------------- append-only, by privilege
-- 0004's REVOKE form verbatim.
REVOKE UPDATE, DELETE, TRUNCATE ON advance_recovery_event FROM PUBLIC;

DO $$
DECLARE app text := current_setting('tajwal.app_role');
BEGIN
  EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON advance_recovery_event FROM %I', app);
  EXECUTE format('GRANT SELECT, INSERT ON advance_recovery_event TO %I', app);
END
$$;
