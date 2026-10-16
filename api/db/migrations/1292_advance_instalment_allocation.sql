-- 1292 · one active payroll owner per advance instalment, with an append-only audit.

ALTER TABLE advance_installment
  ADD COLUMN allocation_payroll_run_id TEXT REFERENCES payroll_run(id),
  ADD COLUMN allocation_period_ref CHAR(7)
    CHECK (allocation_period_ref IS NULL OR allocation_period_ref ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  ADD COLUMN allocation_pay_cycle_id TEXT REFERENCES pay_cycle(id),
  ADD CONSTRAINT advance_installment_allocation_complete CHECK (
    (allocation_payroll_run_id IS NULL AND allocation_period_ref IS NULL AND allocation_pay_cycle_id IS NULL)
    OR allocation_payroll_run_id IS NOT NULL AND allocation_period_ref IS NOT NULL
  );

CREATE INDEX advance_installment_active_allocation
  ON advance_installment (allocation_payroll_run_id)
  WHERE allocation_payroll_run_id IS NOT NULL;

CREATE TABLE advance_instalment_allocation_event (
  id                 TEXT PRIMARY KEY,
  legal_entity_id    TEXT NOT NULL REFERENCES legal_entity(id),
  advance_id         TEXT NOT NULL,
  sequence           INTEGER NOT NULL,
  event_type         TEXT NOT NULL CHECK (event_type IN ('allocation', 'recovered', 'released', 'carried_forward')),
  payroll_run_id     TEXT NOT NULL REFERENCES payroll_run(id),
  related_run_id     TEXT REFERENCES payroll_run(id),
  pay_cycle_id       TEXT REFERENCES pay_cycle(id),
  period_ref         CHAR(7) NOT NULL CHECK (period_ref ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  target_period_ref  CHAR(7) CHECK (target_period_ref IS NULL OR target_period_ref ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  amount             NUMERIC(18, 4) NOT NULL CHECK (amount > 0),
  payslip_line_id    TEXT REFERENCES payslip_line(id),
  actor_id           TEXT NOT NULL REFERENCES user_account(id),
  occurred_at        TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT advance_instalment_allocation_event_installment_fk
    FOREIGN KEY (advance_id, sequence) REFERENCES advance_installment(advance_id, sequence)
);

CREATE INDEX advance_instalment_allocation_event_lookup
  ON advance_instalment_allocation_event (legal_entity_id, advance_id, sequence, occurred_at, id);

COMMENT ON TABLE advance_instalment_allocation_event IS
  'G-88: append-only allocation, recovery, release and carry-forward history. Each event names its actor, run, instalment, amount and cycle half where applicable.';

REVOKE UPDATE, DELETE, TRUNCATE ON advance_instalment_allocation_event FROM PUBLIC;
DO $$
DECLARE app text := current_setting('tajwal.app_role');
BEGIN
  EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON advance_instalment_allocation_event FROM %I', app);
  EXECUTE format('GRANT SELECT, INSERT ON advance_instalment_allocation_event TO %I', app);
END
$$;
