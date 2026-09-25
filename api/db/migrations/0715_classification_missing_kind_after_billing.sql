-- 0409 (PD-542) was numbered below 0709, so on an EMPTY database it runs first and 0709's full
-- restatement of the CHECK drops classification_missing again (every PD-542 queue write then fails
-- the CHECK; tajwal_dev only works because 0409 was applied there after 0709). This restates the
-- CHECK once more, AFTER every earlier restatement. Idempotent on a database that already has it.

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
    'classification_missing'));

COMMENT ON CONSTRAINT review_queue_item_kind_check ON review_queue_item IS
  'The queue vocabulary. PD-542 appends classification_missing (restated by 0715 after 0709), a department-month blocker '
  'owned by payroll_accountant with project_manager visibility. TEXT + CHECK by design '
  '(CONVENTIONS §3): a new kind is a migration, never a Postgres enum redeploy.';
