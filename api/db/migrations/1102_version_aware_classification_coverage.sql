-- 1102 · Classification freshness (30 Sep 2026) — version-aware shared coverage.
--
-- Keep both public function signatures and row shapes from 0408. One set-oriented helper
-- resolves the runner's active/superseded rule-set window once per (entity, entry_date),
-- then both the gap and aggregate readers consume the same result. The resolver predicate
-- intentionally mirrors operations/classification/runner.ts: resolveActiveRuleSet().

CREATE OR REPLACE FUNCTION public.classification_coverage_freshness_rows(
  p_contract_ids TEXT[],
  p_from DATE,
  p_to DATE
) RETURNS TABLE (
  attendance_record_id TEXT,
  employment_contract_id TEXT,
  entry_date DATE,
  day_classification_id TEXT,
  gap TEXT,
  halt JSONB
)
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = public
AS $$
WITH requested AS MATERIALIZED (
  SELECT DISTINCT unnest(COALESCE(p_contract_ids, ARRAY[]::TEXT[])) AS contract_id
), eligible_base AS MATERIALIZED (
  SELECT ar.id AS attendance_record_id,
         ar.employment_contract_id,
         ar.entry_date,
         ar.person_id,
         ar.department_id,
         ar.site_id,
         ec.legal_entity_id,
         ar.payable_seconds,
         dc.id AS day_classification_id,
         dc.actual_seconds,
         dc.rule_set_id,
         dc.rule_set_version,
         dc.classifier_version,
         -- Frozen state of the record's department-month: 'proposed', 'closed' or NULL (live).
         (SELECT ap.status
            FROM public.accounting_period ap
           WHERE ap.legal_entity_id = ec.legal_entity_id
             AND ap.department_id = ec.department_id
             AND ap.year_month = to_char(ar.entry_date, 'YYYY-MM')
             AND ap.status IN ('proposed', 'closed')
           LIMIT 1) AS frozen_status,
         EXISTS (
           SELECT 1
             FROM public.rostering_projection_refresh_queue q
            WHERE q.employment_contract_id = ar.employment_contract_id
              AND q.period = to_char(ar.entry_date, 'YYYY-MM')
              AND q.generation > COALESCE(
                (SELECT c.consumed_generation
                   FROM public.rostering_refresh_consumption c
                  WHERE c.employment_contract_id = q.employment_contract_id
                    AND c.period = q.period
                    AND c.consumer = 'classification'),
                0
              )
         ) AS refresh_outstanding
    FROM public.attendance_record ar
    JOIN public.employment_contract ec ON ec.id = ar.employment_contract_id
    JOIN requested r ON r.contract_id = ec.id
    LEFT JOIN public.day_classification dc ON dc.attendance_record_id = ar.id
   WHERE ar.entry_date BETWEEN p_from AND p_to
     AND ec.effective_from <= ar.entry_date
     AND (ec.effective_to IS NULL OR ar.entry_date < ec.effective_to)
), resolution_dates AS MATERIALIZED (
  SELECT DISTINCT legal_entity_id, entry_date
    FROM eligible_base
), effective_rule_sets AS MATERIALIZED (
  SELECT rd.legal_entity_id,
         rd.entry_date,
         effective.id AS rule_set_id,
         effective.version AS rule_set_version
    FROM resolution_dates rd
    LEFT JOIN LATERAL (
      SELECT rs.id, rs.version
        FROM public.rule_set rs
       WHERE rs.legal_entity_id = rd.legal_entity_id
         AND rs.kind = 'system'
         AND rs.status IN ('active', 'superseded')
         AND rs.effective_from <= rd.entry_date
         AND (rs.effective_to IS NULL OR rd.entry_date < rs.effective_to)
       LIMIT 1
    ) effective ON TRUE
), eligible AS MATERIALIZED (
  SELECT b.*,
         ers.rule_set_id AS effective_rule_set_id,
         ers.rule_set_version AS effective_rule_set_version,
         cv.version AS current_classifier_version
    FROM eligible_base b
    JOIN effective_rule_sets ers
      ON ers.legal_entity_id = b.legal_entity_id
     AND ers.entry_date = b.entry_date
    CROSS JOIN (SELECT public.classifier_version() AS version) cv
), classified AS MATERIALIZED (
  SELECT e.*,
         CASE
           WHEN e.day_classification_id IS NULL THEN 'missing'
           -- Input drift (the record or its roster moved after classification) is a real
           -- inconsistency in a live OR proposed month: a proposed month is frozen, so drift
           -- there means a writer bypassed the freeze and the close approval must see it.
           -- A closed month is history — never operationally stale.
           WHEN e.frozen_status IS DISTINCT FROM 'closed' AND (
             e.actual_seconds IS DISTINCT FROM e.payable_seconds
             OR e.refresh_outstanding
           ) THEN 'stale'
           -- Classifier/rule-set drift only makes a LIVE month stale: proposed and closed
           -- months keep the results they were proposed/closed with.
           -- Rule-set drift counts only when a system rule set governs the date: with none,
           -- the runner cannot reclassify (NoActiveRuleSet), so «stale» would never heal.
           WHEN e.frozen_status IS NULL AND (
             e.classifier_version IS DISTINCT FROM e.current_classifier_version
             OR (e.effective_rule_set_id IS NOT NULL AND (
                   e.rule_set_id IS DISTINCT FROM e.effective_rule_set_id
                   OR e.rule_set_version IS DISTINCT FROM e.effective_rule_set_version))
           ) THEN 'stale'
           ELSE NULL
         END AS gap_kind
    FROM eligible e
), missing_with_halt AS (
  SELECT m.attendance_record_id,
         m.employment_contract_id,
         m.entry_date,
         m.day_classification_id,
         'missing'::TEXT AS gap,
         latest_halt.halt
    FROM classified m
    LEFT JOIN LATERAL (
      SELECT h.entry AS halt
        FROM (
          SELECT cr.halts
            FROM public.classification_run cr
           WHERE cr.legal_entity_id = m.legal_entity_id
             AND cr.period = to_char(m.entry_date, 'YYYY-MM')
             AND (
               (cr.scope_kind = 'legal_entity' AND cr.scope_ref = m.legal_entity_id)
               OR (cr.scope_kind = 'department' AND cr.scope_ref = m.department_id)
               OR (cr.scope_kind = 'site' AND cr.scope_ref = m.site_id)
               OR (cr.scope_kind = 'person' AND cr.scope_ref = m.person_id)
               OR (cr.scope_kind = 'contract' AND cr.scope_ref = m.employment_contract_id)
               OR (cr.scope_kind = 'record' AND cr.scope_ref = m.attendance_record_id)
             )
           ORDER BY cr.started_at DESC, cr.id DESC
           LIMIT 1
        ) latest_run
        CROSS JOIN LATERAL jsonb_array_elements(latest_run.halts) AS h(entry)
       WHERE h.entry ->> 'subject' = m.person_id
       LIMIT 1
    ) latest_halt ON TRUE
   WHERE m.gap_kind = 'missing'
), all_gaps AS (
  SELECT attendance_record_id, employment_contract_id, entry_date,
         day_classification_id, gap, halt
    FROM missing_with_halt
  UNION ALL
  SELECT s.attendance_record_id, s.employment_contract_id, s.entry_date,
         s.day_classification_id, 'stale'::TEXT, NULL::JSONB
    FROM classified s
   WHERE s.gap_kind = 'stale'
)
SELECT g.attendance_record_id,
       g.employment_contract_id,
       g.entry_date,
       g.day_classification_id,
       g.gap,
       g.halt
  FROM all_gaps g
 ORDER BY g.employment_contract_id, g.entry_date, g.attendance_record_id
$$;

CREATE OR REPLACE FUNCTION public.classification_coverage_gaps(
  p_contract_ids TEXT[],
  p_from DATE,
  p_to DATE
) RETURNS TABLE (
  attendance_record_id TEXT,
  employment_contract_id TEXT,
  entry_date DATE,
  gap TEXT,
  halt JSONB
)
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = public
AS $$
  SELECT f.attendance_record_id, f.employment_contract_id, f.entry_date, f.gap, f.halt
    FROM public.classification_coverage_freshness_rows(p_contract_ids, p_from, p_to) f
   WHERE f.gap IS NOT NULL
$$;

CREATE OR REPLACE FUNCTION public.classification_coverage(
  p_contract_ids TEXT[],
  p_from DATE,
  p_to DATE
) RETURNS TABLE (
  employment_contract_id TEXT,
  records INTEGER,
  classified INTEGER,
  missing INTEGER,
  stale INTEGER,
  halted INTEGER
)
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = public
AS $$
WITH requested AS MATERIALIZED (
  SELECT DISTINCT unnest(COALESCE(p_contract_ids, ARRAY[]::TEXT[])) AS contract_id
), eligible_counts AS (
  SELECT ec.id AS employment_contract_id,
         COUNT(*)::INTEGER AS records,
         COUNT(dc.id)::INTEGER AS classified
    FROM public.attendance_record ar
    JOIN public.employment_contract ec ON ec.id = ar.employment_contract_id
    JOIN requested r ON r.contract_id = ec.id
    LEFT JOIN public.day_classification dc ON dc.attendance_record_id = ar.id
   WHERE ar.entry_date BETWEEN p_from AND p_to
     AND ec.effective_from <= ar.entry_date
     AND (ec.effective_to IS NULL OR ar.entry_date < ec.effective_to)
   GROUP BY ec.id
), gap_counts AS (
  SELECT g.employment_contract_id,
         COUNT(*) FILTER (WHERE g.gap = 'missing')::INTEGER AS missing,
         COUNT(*) FILTER (WHERE g.gap = 'stale')::INTEGER AS stale,
         COUNT(*) FILTER (WHERE g.gap = 'missing' AND g.halt IS NOT NULL)::INTEGER AS halted
    FROM public.classification_coverage_freshness_rows(p_contract_ids, p_from, p_to) g
   WHERE g.gap IS NOT NULL
   GROUP BY g.employment_contract_id
)
SELECT r.contract_id,
       COALESCE(c.records, 0)::INTEGER,
       COALESCE(c.classified, 0)::INTEGER,
       COALESCE(g.missing, 0)::INTEGER,
       COALESCE(g.stale, 0)::INTEGER,
       COALESCE(g.halted, 0)::INTEGER
  FROM requested r
  LEFT JOIN eligible_counts c ON c.employment_contract_id = r.contract_id
  LEFT JOIN gap_counts g ON g.employment_contract_id = r.contract_id
 ORDER BY r.contract_id
$$;

COMMENT ON FUNCTION public.classification_coverage_freshness_rows(TEXT[], DATE, DATE) IS
  'Internal shared freshness rows for 1102. The effective system set uses the runner''s '
  'active/superseded status and [effective_from, effective_to) predicate once per '
  '(legal_entity_id, entry_date). Staleness (seconds, refresh generation, classifier version, '
  'or rule-set drift) applies only to live periods; proposed and closed history is frozen.';
COMMENT ON FUNCTION public.classification_coverage_gaps(TEXT[], DATE, DATE) IS
  'Missing/stale attendance-record gaps for 0408 consumers. Preserves the original return '
  'shape; live rows also compare classifier_version and the runner-resolved rule set for the '
  'record date. Proposed and closed periods are frozen history.';
COMMENT ON FUNCTION public.classification_coverage(TEXT[], DATE, DATE) IS
  'Per-contract live-date coverage for payroll, attendance and classification. Preserves the '
  '0408 return shape and treats live classifier-version/rule-set drift as stale.';

DO $$
DECLARE app TEXT := current_setting('tajwal.app_role');
BEGIN
  EXECUTE format(
    'GRANT EXECUTE ON FUNCTION public.classification_coverage_freshness_rows(TEXT[], DATE, DATE) TO %I', app);
  EXECUTE format(
    'GRANT EXECUTE ON FUNCTION public.classification_coverage_gaps(TEXT[], DATE, DATE) TO %I', app);
  EXECUTE format(
    'GRANT EXECUTE ON FUNCTION public.classification_coverage(TEXT[], DATE, DATE) TO %I', app);
END
$$;
