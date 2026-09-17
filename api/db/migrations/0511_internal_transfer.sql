-- 0511 · internal_transfer — the explicit transfer that MOVES, never copies
--
-- Phase-5 spec §1.7 / §2.15, IR-8 + §7-9 + BR-18, v1.1. The requirement is explicit
-- that «نقل» is an EXPLICIT TRANSFER TRANSACTION: the source is marked transferred with
-- payable = false and stays VISIBLE, the target receives a typed line, and
-- PRD-INV-4's duplicate detector reads THIS table to tell a legitimate move from a
-- double payment. v1.0 mentioned the transfer twice and gave it no entity.
--
-- `from_ref`/`to_ref` are TYPED JSONB refs ({payslip_id} | {department_id, period}),
-- the 0303-scope argument: a transfer endpoint names its two sides, not four nullable
-- foreign keys of which exactly one each is set.
--
-- FK ORDERING. `payslip_line.transfer_id` (0504) names this table, so the FK is added
-- here with ALTER TABLE, after both exist (0400/0402 pattern).
--
-- Grants: inherited from 0002 — SELECT, INSERT, UPDATE, never DELETE (INV-10). A
-- transfer moves draft → applied/void in place, so UPDATE stays.

CREATE TABLE internal_transfer (
  id                 TEXT PRIMARY KEY,
  legal_entity_id    TEXT NOT NULL DEFAULT default_legal_entity_id()
                       REFERENCES legal_entity(id),
  person_id          TEXT NOT NULL REFERENCES person(id),
  -- {payslip_id} | {department_id, period}
  from_ref           JSONB NOT NULL,
  to_ref             JSONB NOT NULL,
  kind               TEXT NOT NULL
                       CHECK (kind IN ('نقل_department_hours', 'على_راتبه_cycle_to_monthly')),
  -- Exactly one of hours/amount is carried, and it must be positive.
  hours_seconds      INTEGER CHECK (hours_seconds IS NULL OR hours_seconds > 0),
  amount             NUMERIC(18, 4) CHECK (amount IS NULL OR amount > 0),
  -- The attendance records the transfer moves; INV-4's detector matches on these.
  source_attendance_record_ids TEXT[] NOT NULL DEFAULT '{}',
  source_payslip_id  TEXT REFERENCES payslip(id),
  target_payslip_id  TEXT REFERENCES payslip(id),
  decided_by         TEXT NOT NULL REFERENCES user_account(id),
  decided_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  reason             TEXT NOT NULL,
  status             TEXT NOT NULL DEFAULT 'draft'
                       CHECK (status IN ('draft', 'applied', 'void')),
  applied_at         TIMESTAMPTZ,
  voided_by          TEXT REFERENCES user_account(id),
  voided_at          TIMESTAMPTZ,
  void_reason        TEXT,

  -- Something moves: hours or an amount, never neither.
  CONSTRAINT internal_transfer_moves_something CHECK (
    hours_seconds IS NOT NULL OR amount IS NOT NULL),
  -- A blank reason is not a reason (the corpus's unexplained adjustments, INV-8).
  CONSTRAINT internal_transfer_reason_not_blank CHECK (reason <> ''),
  -- apply() writes transfer_out on the source and transfer_in on the target in ONE
  -- transaction; both slips are then named, with the time.
  CONSTRAINT internal_transfer_applied_is_complete CHECK (
    status <> 'applied'
    OR (applied_at IS NOT NULL AND source_payslip_id IS NOT NULL
        AND target_payslip_id IS NOT NULL)),
  -- void reverses both lines: actor, time and reason, together.
  CONSTRAINT internal_transfer_void_is_complete CHECK (
    status <> 'void'
    OR (voided_by IS NOT NULL AND voided_at IS NOT NULL AND void_reason IS NOT NULL))
);

COMMENT ON TABLE internal_transfer IS
  'Spec §1.7/§2.15, IR-8 + BR-18. The only way hours or money leave one payroll object '
  'for another. apply() marks the source line payable = false with source_status = '
  '''transferred'' (visible, not deleted) and writes transfer_in on the target, both '
  'lines carrying transfer_id, in one transaction. INV-4''s detector reads this table to '
  'report nothing for a move and a cross_statement_duplicate for anything else.';

-- ------------------------------------- the deferred foreign key (see the header)
ALTER TABLE payslip_line
  ADD CONSTRAINT payslip_line_transfer_fk
    FOREIGN KEY (transfer_id) REFERENCES internal_transfer(id);
