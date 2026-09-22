-- 0709 · the two queue kinds phase 7's billing run raises
--
-- Phase-7 spec §2.2 step 5 and §2.7. Both are review_queue_item kinds like every other
-- (0302/0500): TEXT + CHECK by design (CONVENTIONS §3), so a new kind is a migration and
-- never a Postgres enum redeploy.
--
-- The twenty-six 0500 left, verbatim and in order, plus phase 7's two:
--   billing_no_rate           §2.2 step 5 — a line with NO sale rate is HELD and raises
--                             this item; the line is never priced at zero (PRD §5.8,
--                             «silent-zero must be impossible»). The commercial owner
--                             supplies the missing rate.
--   billing_correction_choice §2.7 — under `correction_policy = client_choice` the
--                             correction waits for the commercial owner's choice
--                             (credit note vs next-period adjustment); B-6 lists it.
--
-- BOTH ARE `blocks_close = false`, and that is the point rather than a default: a missing
-- sale rate or a pending client choice never stops a PAYROLL close — it bites at the
-- INVOICE, which §2.6 already blocks on. This is stated in 0500's own terms: exactly the
-- kinds spec §3 names block a close, and neither of phase 7's does. They resolve through
-- the same `queue_sla` rule as every non-blocking kind (48 h, department head, false).
--
-- Grants are unchanged: `review_queue_item` inherits 0002's default privileges
-- (SELECT, INSERT, UPDATE, REFERENCES and never DELETE — INV-10) and is untouched here.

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
    -- phase 5 (spec §3, last paragraph)
    'negative_net', 'tax_brackets_missing', 'roster_exceeds_nominal',
    'cycle_window_breach', 'ss_pot_divergence', 'advance_reconciliation_gap',
    -- phase 7 (spec §2.2 step 5, §2.7)
    'billing_no_rate', 'billing_correction_choice'));

COMMENT ON CONSTRAINT review_queue_item_kind_check ON review_queue_item IS
  'The queue vocabulary. Twenty kinds landed by 0302; phase 5 appends six (spec §3) and '
  'phase 7 appends two (spec §2.2 step 5, §2.7): billing_no_rate (a line with no sale rate '
  'is held, never priced at zero) and billing_correction_choice (a client_choice correction '
  'waits for the commercial owner). BOTH phase-7 kinds are blocks_close = false — the '
  'invoice, not the payroll close, is where a missing rate or a pending choice bites. '
  'TEXT + CHECK by design (CONVENTIONS §3): a new kind is a migration, never a Postgres '
  'enum redeploy.';
