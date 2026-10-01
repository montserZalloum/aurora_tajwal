-- 1112 · Classification run failure auditability.
-- The 1102 freshness helper is the latest definition of this function. Keep its row shape
-- and resolver logic; only a completed run can supply latest-result halt evidence.

ALTER TABLE public.classification_run
  ADD COLUMN classification_request_id TEXT
    REFERENCES public.classification_request(id),
  ADD COLUMN error TEXT;

CREATE INDEX classification_run_classification_request_id_idx
  ON public.classification_run (classification_request_id);

ALTER TABLE public.classification_run
  ALTER COLUMN rule_set_id DROP NOT NULL,
  ADD CONSTRAINT classification_run_error_only_when_failed
    CHECK (error IS NULL OR status = 'failed'),
  ADD CONSTRAINT classification_run_rule_set_required_unless_failed
    CHECK (status = 'failed' OR rule_set_id IS NOT NULL);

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
             AND cr.status = 'complete'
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
