-- PD-661 · physical person-day intervals, repair-only overlap queue, and freshness bump.
--
-- Existing rows are retained as historical snapshots. Their summed value is known because
-- it was the old total; their interval union and overlap are deliberately NULL because 0401
-- stored only per-contract envelopes and cannot reconstruct the original pair intervals.

ALTER TABLE person_day_classification
  ADD COLUMN summed_contract_seconds INTEGER,
  ADD COLUMN interval_union_seconds INTEGER,
  ADD COLUMN overlap_seconds INTEGER;

UPDATE person_day_classification
   SET summed_contract_seconds = total_actual_seconds;

ALTER TABLE person_day_classification
  ALTER COLUMN summed_contract_seconds SET NOT NULL,
  ADD CONSTRAINT person_day_classification_interval_seconds_nonnegative CHECK (
    summed_contract_seconds >= 0
    AND (interval_union_seconds IS NULL OR interval_union_seconds >= 0)
    AND (overlap_seconds IS NULL OR overlap_seconds >= 0)
  ),
  ADD CONSTRAINT person_day_classification_interval_check_matches_kind CHECK (
    (interval_union_seconds IS NULL) = (overlap_seconds IS NULL)
    AND (concurrency_check_kind <> 'day_sum_only'
      OR (interval_union_seconds IS NULL AND overlap_seconds IS NULL))
  );

-- Older/internal insert paths that only know the statutory day total still get a truthful
-- summed value. The classifier and merge mover provide the contract sum explicitly.
CREATE FUNCTION public.person_day_default_summed_contract_seconds() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = public
  AS $$
  BEGIN
    IF NEW.summed_contract_seconds IS NULL THEN
      NEW.summed_contract_seconds := NEW.total_actual_seconds;
    END IF;
    RETURN NEW;
  END;
  $$;

CREATE TRIGGER person_day_default_summed_contract_seconds
  BEFORE INSERT ON person_day_classification
  FOR EACH ROW EXECUTE FUNCTION public.person_day_default_summed_contract_seconds();

COMMENT ON COLUMN person_day_classification.summed_contract_seconds IS
  'PD-661. Sum of day_classification.actual_seconds before person-level physical-time de-duplication.';
COMMENT ON COLUMN person_day_classification.interval_union_seconds IS
  'PD-661. Exact union of active punch_pair/manual intervals on fully timed days; NULL for the documented day_sum_only fallback or unreconstructable pre-1140 snapshots.';
COMMENT ON COLUMN person_day_classification.overlap_seconds IS
  'PD-661. Time counted in more than one contract-level interval union; NULL when exact union time is unavailable.';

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
    'classification_missing', 'cross_contract_overlap'
  ));

COMMENT ON CONSTRAINT review_queue_item_kind_check ON review_queue_item IS
  'PD-661 adds cross_contract_overlap as a dedicated, repair-only blocker. It remains separate from phase-3 attribution_ambiguous findings, which carry candidate_contract_ids.';

-- Convert unresolved legacy person-day overlap findings while their department-month is
-- mutable. Proposed and closed months are frozen by PD-631 and keep their original queue
-- history. Use the contribution contracts only: an unrelated contract held by the same
-- person must not freeze this person's overlap subject. Existing blockers win if a prior
-- deploy or repair has already created the dedicated item.
CREATE FUNCTION public.convert_legacy_person_day_overlap_items() RETURNS INTEGER
  LANGUAGE plpgsql
  SET search_path = public
  AS $$
DECLARE converted_count INTEGER;
BEGIN
  WITH converted AS (
    UPDATE review_queue_item legacy
       SET kind = 'cross_contract_overlap', blocks_close = true, updated_at = now()
     WHERE legacy.status <> 'resolved'
       AND legacy.kind = 'attribution_ambiguous'
       AND legacy.subject_ref ? 'person_id'
       AND legacy.subject_ref->>'entry_date' ~ '^\d{4}-\d{2}-\d{2}$'
       AND legacy.evidence ? 'contributions'
       AND jsonb_typeof(legacy.evidence->'contributions') = 'array'
       AND NOT (legacy.evidence ? 'candidate_contract_ids')
       AND NOT (legacy.evidence ? 'candidate_contracts')
       AND NOT EXISTS (
         SELECT 1
           FROM jsonb_array_elements(legacy.evidence->'contributions') AS contribution(value)
           JOIN employment_contract ec
             ON ec.id = contribution.value->>'employment_contract_id'
            AND ec.legal_entity_id = legacy.legal_entity_id
           JOIN accounting_period ap
             ON ap.department_id = ec.department_id
            AND trim(ap.year_month) = to_char((legacy.subject_ref->>'entry_date')::date, 'YYYY-MM')
          WHERE ap.status IN ('proposed', 'closed')
       )
       AND NOT EXISTS (
         SELECT 1
           FROM review_queue_item current_item
          WHERE current_item.legal_entity_id = legacy.legal_entity_id
            AND current_item.kind = 'cross_contract_overlap'
            AND current_item.status <> 'resolved'
            AND current_item.subject_ref->>'person_id' = legacy.subject_ref->>'person_id'
            AND current_item.subject_ref->>'entry_date' = legacy.subject_ref->>'entry_date'
       )
     RETURNING id, legal_entity_id, evidence, subject_ref
  ), audited AS (
    INSERT INTO audit_event
      (id, actor_id, actor_role, realm, entity_type, entity_id, action, before, after, reason, legal_entity_id)
    SELECT md5('PD-661 migration 1140: ' || id), NULL, 'migration:1140', 'staff',
           'review_queue_item', id, 'update',
           jsonb_build_object('kind', 'attribution_ambiguous', 'subject_ref', subject_ref, 'evidence', evidence),
           jsonb_build_object('kind', 'cross_contract_overlap', 'blocks_close', true,
                              'legacy_person_day_overlap_converted', true),
           'PD-661 migration: legacy person-day overlap converted to repair-only blocker',
           legal_entity_id
      FROM converted
    RETURNING entity_id
  )
  SELECT count(*)::integer INTO converted_count FROM audited;
  RETURN converted_count;
END;
  $$;

SELECT public.convert_legacy_person_day_overlap_items();

COMMENT ON FUNCTION public.convert_legacy_person_day_overlap_items() IS
  'PD-661/PD-631. Idempotently converts unresolved legacy person-day overlap items only for mutable department-months, retaining identity and auditing each conversion. Frozen and phase-3 candidate items remain untouched.';

-- Open live months are refreshed by the existing PD-631 version-aware sweep. Frozen months
-- remain untouched; the sweep does not reclassify proposed or closed periods.
CREATE OR REPLACE FUNCTION public.classifier_version() RETURNS INTEGER
  LANGUAGE sql STABLE PARALLEL SAFE
  SET search_path = public
  AS $$ SELECT 2::integer $$;

COMMENT ON FUNCTION public.classifier_version() IS
  'Classification freshness (PD-631/PD-661). Version 2 uses physical interval unions for fully timed person-days; live months go stale and the sweep heals them, while proposed and closed history stays frozen.';
