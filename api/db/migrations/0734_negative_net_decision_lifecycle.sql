-- A BR-9e decision is a replayable input only while it still matches the current net.
-- Lifecycle facts stay on the durable decision/obligation rows for audit and snapshots.

ALTER TABLE payroll_negative_net_decision
  ADD COLUMN status TEXT NOT NULL DEFAULT 'applied'
    CHECK (status IN ('applied', 'stale', 'voided')),
  ADD COLUMN stale_run_id TEXT REFERENCES payroll_run(id),
  ADD COLUMN stale_current_net NUMERIC(18, 4),
  ADD COLUMN stale_at TIMESTAMPTZ,
  ADD COLUMN voided_at TIMESTAMPTZ,
  ADD CONSTRAINT payroll_negative_net_decision_lifecycle_consistent CHECK (
    (status = 'applied' AND stale_run_id IS NULL AND stale_current_net IS NULL AND stale_at IS NULL AND voided_at IS NULL) OR
    (status = 'stale' AND stale_run_id IS NOT NULL AND stale_current_net IS NOT NULL AND stale_at IS NOT NULL AND voided_at IS NULL) OR
    (status = 'voided' AND voided_at IS NOT NULL AND stale_run_id IS NULL AND stale_current_net IS NULL AND stale_at IS NULL)
  );

CREATE INDEX payroll_negative_net_decision_lifecycle_scope_idx
  ON payroll_negative_net_decision (legal_entity_id, period_ref, person_id, applied_at DESC, override_id);

ALTER TABLE payroll_carried_negative_net
  ADD COLUMN status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
  ADD COLUMN cancelled_at TIMESTAMPTZ,
  ADD COLUMN cancelled_by_run_id TEXT REFERENCES payroll_run(id),
  ADD COLUMN cancelled_reason TEXT,
  ADD CONSTRAINT payroll_carried_negative_net_cancellation_consistent CHECK (
    (status = 'active' AND cancelled_at IS NULL AND cancelled_by_run_id IS NULL AND cancelled_reason IS NULL) OR
    (status = 'cancelled' AND cancelled_at IS NOT NULL AND cancelled_reason IS NOT NULL)
  );

CREATE INDEX payroll_carried_negative_net_active_target_idx
  ON payroll_carried_negative_net (legal_entity_id, department_id, to_period, person_id)
  WHERE status = 'active';

ALTER TABLE payroll_negative_net_suspension
  DROP CONSTRAINT payroll_negative_net_suspension_status_check,
  DROP CONSTRAINT payroll_negative_net_suspension_resolution_consistent;

ALTER TABLE payroll_negative_net_suspension
  ADD COLUMN cancelled_at TIMESTAMPTZ,
  ADD COLUMN cancelled_by_run_id TEXT REFERENCES payroll_run(id),
  ADD COLUMN cancelled_by_override_id TEXT REFERENCES "override"(id),
  ADD COLUMN cancelled_reason TEXT;

ALTER TABLE payroll_negative_net_suspension
  ADD CONSTRAINT payroll_negative_net_suspension_status_check CHECK (status IN ('open', 'resolved', 'cancelled')),
  ADD CONSTRAINT payroll_negative_net_suspension_resolution_consistent CHECK (
    (status = 'open' AND resolved_by_override_id IS NULL AND resolved_at IS NULL AND cancelled_at IS NULL AND cancelled_reason IS NULL) OR
    (status = 'resolved' AND resolved_by_override_id IS NOT NULL AND resolved_at IS NOT NULL AND cancelled_at IS NULL AND cancelled_reason IS NULL) OR
    (status = 'cancelled' AND resolved_by_override_id IS NULL AND resolved_at IS NULL AND cancelled_at IS NOT NULL AND cancelled_reason IS NOT NULL)
  );

COMMENT ON COLUMN payroll_negative_net_decision.status IS
  'applied decisions replay only when current pre-decision net equals exactly -amount; stale and voided are durable tombstones.';
COMMENT ON COLUMN payroll_carried_negative_net.status IS
  'Cancelled obligations are excluded from later payroll input snapshots; cancellation records retain their rerun or void reason.';
COMMENT ON COLUMN payroll_negative_net_suspension.status IS
  'An open suspension may be resolved by a later decision or cancelled when its source decision is stale or voided.';
