-- G-93: a sick-leave approval cannot overlap a payroll-attended person-day.
-- The measured queue item and per-person run halt are explicit; no winner is selected.

ALTER TABLE review_queue_item DROP CONSTRAINT review_queue_item_kind_check;
ALTER TABLE review_queue_item ADD CONSTRAINT review_queue_item_kind_check
  CHECK (kind IN (
    'unpaired_punch', 'orphan_out', 'over_20h_span',
    'over_16h_person_day', 'over_24h_person_day',
    'attribution_ambiguous', 'unknown_badge', 'ambiguous_badge',
    'foreign_candidate', 'department_string_mismatch',
    'roster_mismatch', 'punch_state_breach',
    'geographic_implausibility',
    'sync_conflict', 'stale_reference_disagreement',
    'midnight_ph_choice', 'unauthorised_overtime',
    'cross_statement_duplicate',
    'negative_rest_gap', 'advance_recovery',
    'negative_net', 'tax_brackets_missing', 'roster_exceeds_nominal',
    'cycle_window_breach', 'ss_pot_divergence', 'advance_reconciliation_gap',
    'billing_no_rate', 'billing_correction_choice',
    'classification_missing', 'cross_contract_overlap',
    'segment_conflict', 'sick_leave_attendance_conflict'
  ));

COMMENT ON CONSTRAINT review_queue_item_kind_check ON review_queue_item IS
  'G-93 adds sick_leave_attendance_conflict: a payroll-attended day overlaps an approved sick-leave request. The attendance remains evidence; only a T-6 attendance correction can clear the measured condition.';

ALTER TABLE payslip DROP CONSTRAINT payslip_halt_reason_check;
ALTER TABLE payslip ADD CONSTRAINT payslip_halt_reason_check CHECK (halt_reason IN (
  'negative_net', 'continuity', 'no_rule', 'ambiguous_rule',
  'tax_brackets_empty', 'roster_exceeds_nominal', 'ss_reservation_pending',
  'denominator_inversion', 'ss_pot_missing', 'override_unmatched',
  'negative_net_suspended', 'segment_conflict', 'required_seconds_zero', 'pay_model_error',
  'sick_leave_attendance_conflict'));

COMMENT ON COLUMN payslip.halt_reason IS
  'The per-contract halt reason. sick_leave_attendance_conflict means approved sick leave overlaps a payroll-attended day; the person-window slip is zero until attendance is corrected and a new run prices it.';

CREATE INDEX review_queue_sick_leave_conflict_open_person_period
  ON review_queue_item (legal_entity_id, person_id, period)
  WHERE kind = 'sick_leave_attendance_conflict' AND status <> 'resolved';
