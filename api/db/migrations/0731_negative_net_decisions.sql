-- BR-9e: reviewed negative-net decisions are durable run inputs.

ALTER TABLE payslip DROP CONSTRAINT payslip_status_check;
ALTER TABLE payslip ADD CONSTRAINT payslip_status_check
  CHECK (status IN ('computed', 'halted', 'approved', 'settled', 'held', 'suspended'));

ALTER TABLE payslip ADD CONSTRAINT payslip_suspended_net_zero
  CHECK (status <> 'suspended' OR net = 0);

ALTER TABLE payslip_line DROP CONSTRAINT payslip_line_line_type_check;
ALTER TABLE payslip_line ADD CONSTRAINT payslip_line_line_type_check CHECK (line_type IN (
  'basic', 'rest_entitlement', 'holiday_allowance', 'overtime', 'rest_day_work', 'holiday_work',
  'allowance_general', 'allowance_personal', 'allowance_purpose', 'bonus', 'leave_pay',
  'difference_positive', 'difference_negative', 'advance_repayment', 'penalty', 'ss_employee',
  'ss_employer_display', 'income_tax', 'eos_accrual', 'settlement_component', 'transfer_in',
  'transfer_out', 'negative_net_carry', 'employer_absorbed', 'carried_negative_net'));

CREATE TABLE payroll_negative_net_decision (
  override_id TEXT PRIMARY KEY REFERENCES "override"(id),
  legal_entity_id TEXT NOT NULL REFERENCES legal_entity(id),
  person_id TEXT NOT NULL REFERENCES person(id),
  period_ref CHAR(7) NOT NULL CHECK (period_ref ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  decision TEXT NOT NULL CHECK (decision IN ('carry_forward', 'employer_absorbs', 'documented_suspension')),
  amount NUMERIC(18, 4) NOT NULL CHECK (amount > 0),
  target_period CHAR(7) CHECK (target_period IS NULL OR target_period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  source_queue_item_id TEXT REFERENCES review_queue_item(id),
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT payroll_negative_net_decision_carry_target CHECK (
    (decision = 'carry_forward') = (target_period IS NOT NULL)),
  CONSTRAINT payroll_negative_net_decision_month_step CHECK (
    target_period IS NULL OR target_period = to_char((period_ref || '-01')::date + INTERVAL '1 month', 'YYYY-MM'))
);

CREATE INDEX payroll_negative_net_decision_scope_idx
  ON payroll_negative_net_decision (legal_entity_id, period_ref, person_id, applied_at);

CREATE TABLE payroll_negative_net_suspension (
  id TEXT PRIMARY KEY,
  legal_entity_id TEXT NOT NULL REFERENCES legal_entity(id),
  person_id TEXT NOT NULL REFERENCES person(id),
  department_id TEXT NOT NULL REFERENCES department(id),
  period_ref CHAR(7) NOT NULL CHECK (period_ref ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  amount NUMERIC(18, 4) NOT NULL CHECK (amount > 0),
  source_override_id TEXT NOT NULL UNIQUE REFERENCES payroll_negative_net_decision(override_id),
  queue_item_id TEXT NOT NULL REFERENCES review_queue_item(id),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  resolved_by_override_id TEXT REFERENCES payroll_negative_net_decision(override_id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ,
  CONSTRAINT payroll_negative_net_suspension_resolution_consistent CHECK (
    (status = 'open' AND resolved_by_override_id IS NULL AND resolved_at IS NULL) OR
    (status = 'resolved' AND resolved_by_override_id IS NOT NULL AND resolved_at IS NOT NULL))
);

CREATE INDEX payroll_negative_net_suspension_open_idx
  ON payroll_negative_net_suspension (legal_entity_id, department_id, period_ref, person_id)
  WHERE status = 'open';

CREATE TABLE payroll_carried_negative_net (
  id TEXT PRIMARY KEY,
  legal_entity_id TEXT NOT NULL REFERENCES legal_entity(id),
  department_id TEXT NOT NULL REFERENCES department(id),
  person_id TEXT NOT NULL REFERENCES person(id),
  from_period CHAR(7) NOT NULL CHECK (from_period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  to_period CHAR(7) NOT NULL CHECK (to_period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  amount NUMERIC(18, 4) NOT NULL CHECK (amount > 0),
  override_id TEXT NOT NULL UNIQUE REFERENCES payroll_negative_net_decision(override_id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT payroll_carried_negative_net_month_step CHECK (
    to_period = to_char((from_period || '-01')::date + INTERVAL '1 month', 'YYYY-MM'))
);

CREATE INDEX payroll_carried_negative_net_target_idx
  ON payroll_carried_negative_net (legal_entity_id, department_id, to_period, person_id);

COMMENT ON TABLE payroll_negative_net_decision IS
  'BR-9e. The approved override decision captured at apply time and read as a later run input. '
  'A decision row is unique per override, so run replays cannot duplicate its exception ledger entry.';
COMMENT ON TABLE payroll_negative_net_suspension IS
  'BR-9e documented suspension. The open amount remains visible until a later applied override resolves it.';
COMMENT ON TABLE payroll_carried_negative_net IS
  'BR-9e carry-forward obligation. One row per applied override; every run version reads it once as an input.';
