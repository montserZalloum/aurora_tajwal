-- PD-542 adds the durable queue item that owns a department-month classification gap.
-- This replaces the CHECK in full, preserving every kind from migration 0709.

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
  'The queue vocabulary. PD-542 appends classification_missing, a department-month blocker '
  'owned by payroll_accountant with project_manager visibility. TEXT + CHECK by design '
  '(CONVENTIONS §3): a new kind is a migration, never a Postgres enum redeploy.';
