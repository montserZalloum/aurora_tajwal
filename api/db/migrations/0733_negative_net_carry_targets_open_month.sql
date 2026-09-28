-- A later decision on an open suspension carries to the next month that can accept payroll.
-- Initial carry decisions still refuse when the immediately following month is proposed/closed.

ALTER TABLE payroll_negative_net_decision
  DROP CONSTRAINT payroll_negative_net_decision_month_step;

ALTER TABLE payroll_negative_net_decision
  ADD CONSTRAINT payroll_negative_net_decision_month_step CHECK (
    target_period IS NULL OR target_period >= to_char((period_ref || '-01')::date + INTERVAL '1 month', 'YYYY-MM')
  );

ALTER TABLE payroll_carried_negative_net
  DROP CONSTRAINT payroll_carried_negative_net_month_step;

ALTER TABLE payroll_carried_negative_net
  ADD CONSTRAINT payroll_carried_negative_net_month_step CHECK (
    to_period >= to_char((from_period || '-01')::date + INTERVAL '1 month', 'YYYY-MM')
  );
