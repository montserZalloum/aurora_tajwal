-- 1282 · PD-702: payroll reads preserved client-final classifications.
-- Predicate matches kernel/approval/client-final-attendance.ts; regression pins both.
CREATE FUNCTION public.client_final_attendance_day(
  p_legal_entity_id TEXT, p_department_id TEXT, p_date DATE
) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = public
AS $$
SELECT EXISTS (
    SELECT 1
      FROM daily_sheet ds
      JOIN approval_instance ai
        ON ai.daily_sheet_id = ds.id
       AND ai.legal_entity_id = ds.legal_entity_id
       AND ai.state = 'completed'
      JOIN approval_chain ac
        ON ac.id = ai.chain_id
       AND ac.legal_entity_id = ai.legal_entity_id
     WHERE ds.legal_entity_id = p_legal_entity_id
       AND ds.department_id = p_department_id
       AND ds.sheet_date = p_date
       AND EXISTS (
         SELECT 1 FROM approval_station station
          WHERE station.chain_id = ac.id
            AND station.station_kind = 'client_rep'
            AND station.sequence = (SELECT max(last_station.sequence)
                                      FROM approval_station last_station
                                     WHERE last_station.chain_id = ac.id)
       )
       AND NOT EXISTS (
         SELECT 1 FROM approval_instance newer
          WHERE newer.daily_sheet_id = ds.id
            AND newer.legal_entity_id = ds.legal_entity_id
            AND newer.cycle > ai.cycle
            AND newer.state <> 'superseded'
       )
  )
$$;

CREATE FUNCTION public.classification_coverage_facts(
  p_contract_ids TEXT[],
  p_from DATE,
  p_to DATE
) RETURNS TABLE (
  attendance_record_id TEXT,
  employment_contract_id TEXT,
  entry_date DATE,
  day_classification_id TEXT,
  gap TEXT,
  halt JSONB,
  client_final_preserved BOOLEAN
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
         ar.legal_entity_id AS attendance_legal_entity_id,
         ec.legal_entity_id,
         ar.payable_seconds,
         dc.id AS day_classification_id,
         dc.actual_seconds,
         dc.rule_set_id,
         dc.rule_set_version,
         dc.classifier_version,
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
), client_final_day_keys AS MATERIALIZED (
  SELECT DISTINCT attendance_legal_entity_id, department_id, entry_date
    FROM eligible_base
), client_final_days AS MATERIALIZED (
  -- Approval is a department-day fact, shared by every attendance row on that day.
  SELECT k.*,
         public.client_final_attendance_day(
           k.attendance_legal_entity_id, k.department_id, k.entry_date
         ) AS client_final
    FROM client_final_day_keys k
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
         cf.client_final,
         ers.rule_set_id AS effective_rule_set_id,
         ers.rule_set_version AS effective_rule_set_version,
         cv.version AS current_classifier_version
    FROM eligible_base b
    JOIN client_final_days cf
      ON cf.attendance_legal_entity_id = b.attendance_legal_entity_id
     AND cf.department_id IS NOT DISTINCT FROM b.department_id
     AND cf.entry_date = b.entry_date
    JOIN effective_rule_sets ers
      ON ers.legal_entity_id = b.legal_entity_id
     AND ers.entry_date = b.entry_date
    CROSS JOIN (SELECT public.classifier_version() AS version) cv
), classified AS MATERIALIZED (
  SELECT e.*,
         CASE
           WHEN e.day_classification_id IS NULL THEN 'missing'
           WHEN e.client_final THEN NULL
           WHEN e.frozen_status IS DISTINCT FROM 'closed' AND (
             e.actual_seconds IS DISTINCT FROM e.payable_seconds
             OR e.refresh_outstanding
           ) THEN 'stale'
           WHEN e.frozen_status IS NULL AND (
             e.classifier_version IS DISTINCT FROM e.current_classifier_version
             OR (e.effective_rule_set_id IS NOT NULL AND (
                   e.rule_set_id IS DISTINCT FROM e.effective_rule_set_id
                   OR e.rule_set_version IS DISTINCT FROM e.effective_rule_set_version))
           ) THEN 'stale'
           ELSE NULL
         END AS gap_kind
    FROM eligible e
), missing_with_halt AS MATERIALIZED (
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
             AND (cr.selection_contract_ids IS NULL
               OR m.employment_contract_id = ANY(cr.selection_contract_ids))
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
       WHERE (h.entry ->> 'employment_contract_id' = m.employment_contract_id)
          OR (h.entry ->> 'employment_contract_id' IS NULL
            AND h.entry ->> 'subject' = m.person_id)
       LIMIT 1
    ) latest_halt ON TRUE
   WHERE m.gap_kind = 'missing'

)
SELECT c.attendance_record_id, c.employment_contract_id, c.entry_date,
       c.day_classification_id, c.gap_kind, m.halt,
       c.client_final AND c.day_classification_id IS NOT NULL AND (
         c.classifier_version IS DISTINCT FROM c.current_classifier_version
         OR (c.effective_rule_set_id IS NOT NULL AND (
           c.rule_set_id IS DISTINCT FROM c.effective_rule_set_id
           OR c.rule_set_version IS DISTINCT FROM c.effective_rule_set_version))
       ) AS client_final_preserved
  FROM classified c
  LEFT JOIN missing_with_halt m ON m.attendance_record_id = c.attendance_record_id
 ORDER BY c.employment_contract_id, c.entry_date, c.attendance_record_id
$$;

-- Preserve the internal and public gap signatures for all existing gates.
CREATE OR REPLACE FUNCTION public.classification_coverage_freshness_rows(
  p_contract_ids TEXT[], p_from DATE, p_to DATE
) RETURNS TABLE (
  attendance_record_id TEXT, employment_contract_id TEXT, entry_date DATE,
  day_classification_id TEXT, gap TEXT, halt JSONB
)
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = public
AS $$
SELECT f.attendance_record_id, f.employment_contract_id, f.entry_date,
       f.day_classification_id, f.gap, f.halt
  FROM public.classification_coverage_facts(p_contract_ids, p_from, p_to) f
 WHERE f.gap IS NOT NULL
$$;

-- Return-type extension requires recreation; no CASCADE and grants restored below.
DROP FUNCTION public.classification_coverage(TEXT[], DATE, DATE);
CREATE FUNCTION public.classification_coverage(
  p_contract_ids TEXT[], p_from DATE, p_to DATE
) RETURNS TABLE (
  employment_contract_id TEXT, records INTEGER, classified INTEGER,
  missing INTEGER, stale INTEGER, halted INTEGER, client_final_preserved INTEGER
)
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = public
AS $$
WITH requested AS MATERIALIZED (
  SELECT DISTINCT unnest(COALESCE(p_contract_ids, ARRAY[]::TEXT[])) AS contract_id
), counts AS (
  SELECT f.employment_contract_id,
         COUNT(*)::INTEGER AS records,
         COUNT(f.day_classification_id)::INTEGER AS classified,
         COUNT(*) FILTER (WHERE f.gap = 'missing')::INTEGER AS missing,
         COUNT(*) FILTER (WHERE f.gap = 'stale')::INTEGER AS stale,
         COUNT(*) FILTER (WHERE f.gap = 'missing' AND f.halt IS NOT NULL)::INTEGER AS halted,
         COUNT(*) FILTER (WHERE f.client_final_preserved)::INTEGER AS client_final_preserved
    FROM public.classification_coverage_facts(p_contract_ids, p_from, p_to) f
   GROUP BY f.employment_contract_id
)
SELECT r.contract_id, COALESCE(c.records, 0), COALESCE(c.classified, 0),
       COALESCE(c.missing, 0), COALESCE(c.stale, 0), COALESCE(c.halted, 0),
       COALESCE(c.client_final_preserved, 0)
  FROM requested r
  LEFT JOIN counts c ON c.employment_contract_id = r.contract_id
 ORDER BY r.contract_id
$$;

COMMENT ON FUNCTION public.classification_coverage(TEXT[], DATE, DATE) IS
  'Shared record coverage. Client-final classified rows preserve approved values despite '
  'seconds, refresh or version drift; absent classification remains missing. '
  'client_final_preserved counts classified final rows with rule-set or classifier-version drift.';
COMMENT ON FUNCTION public.classification_coverage_freshness_rows(TEXT[], DATE, DATE) IS
  'Shared missing/stale gaps; client-final classified rows are preserved (PD-702). '
  'Non-final proposed/closed freshness remains unchanged (PD-631).';

DO $$
DECLARE app TEXT := current_setting('tajwal.app_role');
BEGIN
  EXECUTE format('GRANT EXECUTE ON FUNCTION public.client_final_attendance_day(TEXT, TEXT, DATE) TO %I', app);
  EXECUTE format('GRANT EXECUTE ON FUNCTION public.classification_coverage_facts(TEXT[], DATE, DATE) TO %I', app);
  EXECUTE format('GRANT EXECUTE ON FUNCTION public.classification_coverage(TEXT[], DATE, DATE) TO %I', app);
END
$$;
