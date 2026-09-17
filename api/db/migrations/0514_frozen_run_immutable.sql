-- 0514 · a frozen payroll run's slips and lines are immutable — a rail, not a convention
--
-- gate.md §2.3 «frozen-payment-run-immutable»; spec §2.17 («audit → post_audit → payment;
-- each frozen when the next starts; the payment version is frozen at close»); FR-PAY-9's
-- «أخاف حدا يعدل وما أعرف». Lane L5 (P5-T03) found that 0503/0504 made `frozen` a flag on the
-- run and nothing in the schema refused a write under it — «immutable» was a sentence
-- (PD-374). Now it is a trigger:
--
--   · `payslip_line` under a frozen run: EVERY UPDATE is refused (SQLSTATE P5004). A line
--     that must change after close is a NEW line in the next period (a settlement_component,
--     spec §2.13) or a reopen that starts a NEW run sequence (spec §2.17) — never an edit.
--   · `payslip` under a frozen run: the money and identity columns (gross, deductions, net,
--     employment_contract_id, person_id, is_person_primary, period_ref, payroll_run_id)
--     are refused; `status` and `trace_id` may still move, because disbursement happens
--     AFTER the close (BR-19: «only disbursement waits») and settle() marks the slip
--     `settled` / hold marks it `held` on a run that is already frozen.
--
-- No GUC escape hatch, deliberately: the override apply path answers 409 PeriodClosed at
-- the service (spec §2.18) and the schema agrees with it. The only way past is a reopen,
-- which does not touch the frozen rows.

CREATE FUNCTION payroll_frozen_run_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  is_frozen BOOLEAN;
  run_id TEXT;
BEGIN
  IF TG_TABLE_NAME = 'payslip_line' THEN
    SELECT p.payroll_run_id INTO run_id FROM payslip p WHERE p.id = OLD.payslip_id;
  ELSE
    run_id := OLD.payroll_run_id;
  END IF;
  SELECT r.frozen INTO is_frozen FROM payroll_run r WHERE r.id = run_id;
  IF NOT COALESCE(is_frozen, false) THEN
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'payslip_line' THEN
    RAISE EXCEPTION 'payslip_line % belongs to frozen payroll_run % — a frozen run is immutable (PD-374)',
      OLD.id, run_id USING ERRCODE = 'P5004';
  END IF;
  IF NEW.gross IS DISTINCT FROM OLD.gross
     OR NEW.deductions IS DISTINCT FROM OLD.deductions
     OR NEW.net IS DISTINCT FROM OLD.net
     OR NEW.employment_contract_id IS DISTINCT FROM OLD.employment_contract_id
     OR NEW.person_id IS DISTINCT FROM OLD.person_id
     OR NEW.is_person_primary IS DISTINCT FROM OLD.is_person_primary
     OR NEW.period_ref IS DISTINCT FROM OLD.period_ref
     OR NEW.payroll_run_id IS DISTINCT FROM OLD.payroll_run_id
  THEN
    RAISE EXCEPTION 'payslip % belongs to frozen payroll_run % — its money and identity are immutable (PD-374)',
      OLD.id, run_id USING ERRCODE = 'P5004';
  END IF;
  RETURN NEW;
END
$$;

COMMENT ON FUNCTION payroll_frozen_run_guard() IS
  'PD-374, spec §2.17, FR-PAY-9. Refuses any UPDATE of a payslip_line, and any money or '
  'identity UPDATE of a payslip, whose payroll_run is frozen. SQLSTATE P5004 is the '
  'assertable contract. payslip.status and trace_id stay writable because disbursement '
  'runs after the close.';

CREATE TRIGGER payslip_line_frozen_run_guard
  BEFORE UPDATE ON payslip_line
  FOR EACH ROW EXECUTE FUNCTION payroll_frozen_run_guard();

CREATE TRIGGER payslip_frozen_run_guard
  BEFORE UPDATE ON payslip
  FOR EACH ROW EXECUTE FUNCTION payroll_frozen_run_guard();
