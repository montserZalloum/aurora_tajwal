-- 0408 · shared classification coverage (PD-CLASSCOV; phase-4 §2.9, PD-436)
--
-- Coverage is defined on the contract's half-open employment interval, the same
-- `effective_from <= d < effective_to` test as payroll's `isEmployedOn()` in
-- `money/payroll/run/inputs.ts` (PD-436). `day_classification.attendance_record_id`
-- is unique (0400), so one row is the complete classification answer for one record.
--
-- A classified row is stale when its persisted actual seconds no longer equal the
-- already-rounded `attendance_record.payable_seconds` that `day-input.ts` hands to the
-- runner, or when its (contract, month) has an unconsumed `classification` roster-refresh
-- generation. The latter uses the same generation comparison as `projections/drain.ts`:
-- `q.generation > COALESCE(consumed_generation, 0)`, not merely absence of a consumption row.
--
-- `loadScopeRecords()` includes zero-payable and out-of-roster attendance rows; neither has
-- a special exclusion in phase 4. They therefore count as records and require a
-- classification row like every other attendance record. Halt evidence is best effort: only
-- missing records look at the latest run whose persisted scope selected that record, then
-- inspect that run's `{subject, code, rules}` entries.

CREATE FUNCTION classification_coverage_gaps(
  p_contract_ids TEXT[],
  p_from         DATE,
  p_to           DATE
) RETURNS TABLE (
  attendance_record_id   TEXT,
  employment_contract_id TEXT,
  entry_date             DATE,
  gap                    TEXT,
  halt                   JSONB
)
LANGUAGE sql STABLE SECURITY INVOKER AS $$
WITH requested AS (
  SELECT DISTINCT unnest(COALESCE(p_contract_ids, ARRAY[]::TEXT[])) AS contract_id
), eligible AS (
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
         EXISTS (
           SELECT 1
             FROM rostering_projection_refresh_queue q
            WHERE q.employment_contract_id = ar.employment_contract_id
              AND q.period = to_char(ar.entry_date, 'YYYY-MM')
              AND q.generation > COALESCE(
                (SELECT c.consumed_generation
                   FROM rostering_refresh_consumption c
                  WHERE c.employment_contract_id = q.employment_contract_id
                    AND c.period = q.period
                    AND c.consumer = 'classification'),
                0
              )
         ) AS refresh_outstanding
    FROM attendance_record ar
    JOIN employment_contract ec
      ON ec.id = ar.employment_contract_id
    JOIN requested r
      ON r.contract_id = ec.id
    LEFT JOIN day_classification dc
      ON dc.attendance_record_id = ar.id
   WHERE ar.entry_date BETWEEN p_from AND p_to
     AND ec.effective_from <= ar.entry_date
     AND (ec.effective_to IS NULL OR ar.entry_date < ec.effective_to)
), classified_gaps AS (
  SELECT e.*,
         CASE
           WHEN e.day_classification_id IS NULL THEN 'missing'
           WHEN e.actual_seconds IS DISTINCT FROM e.payable_seconds OR e.refresh_outstanding
             THEN 'stale'
           ELSE NULL
         END AS gap_kind
    FROM eligible e
), missing_gaps AS MATERIALIZED (
  SELECT * FROM classified_gaps WHERE gap_kind = 'missing'
), stale_gaps AS (
  SELECT * FROM classified_gaps WHERE gap_kind = 'stale'
), missing_with_halt AS (
  SELECT m.attendance_record_id,
         m.employment_contract_id,
         m.entry_date,
         'missing'::TEXT AS gap,
         latest_halt.halt
    FROM missing_gaps m
    LEFT JOIN LATERAL (
      SELECT h.entry AS halt
        FROM (
          SELECT cr.halts
            FROM classification_run cr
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
), all_gaps AS (
  SELECT attendance_record_id, employment_contract_id, entry_date, gap, halt
    FROM missing_with_halt
  UNION ALL
  SELECT s.attendance_record_id,
         s.employment_contract_id,
         s.entry_date,
         'stale'::TEXT,
         NULL::JSONB
    FROM stale_gaps s
)
SELECT g.attendance_record_id,
       g.employment_contract_id,
       g.entry_date,
       g.gap,
       g.halt
  FROM all_gaps g
 ORDER BY g.employment_contract_id, g.entry_date, g.attendance_record_id
$$;

COMMENT ON FUNCTION classification_coverage_gaps(TEXT[], DATE, DATE) IS
  'Missing/stale attendance-record gaps for live contract-days (PD-436). Zero-payable and '
  'out-of-roster records count because classification runner loadScopeRecords() selects them. '
  'A missing-row halt is best-effort evidence from the latest matching classification_run: '
  '{subject, code, rules}. Stale is seconds drift or an outstanding classification refresh '
  'generation (0309/0405). Halt JSON is read only after missing rows have been isolated.';

CREATE FUNCTION classification_coverage(
  p_contract_ids TEXT[],
  p_from         DATE,
  p_to           DATE
) RETURNS TABLE (
  employment_contract_id TEXT,
  records                INTEGER,
  classified             INTEGER,
  missing                INTEGER,
  stale                  INTEGER,
  halted                 INTEGER
)
LANGUAGE sql STABLE SECURITY INVOKER AS $$
WITH requested AS (
  SELECT DISTINCT unnest(COALESCE(p_contract_ids, ARRAY[]::TEXT[])) AS contract_id
), eligible AS (
  SELECT ar.id AS attendance_record_id,
         ec.id AS employment_contract_id,
         ar.entry_date,
         ar.person_id,
         ar.department_id,
         ar.site_id,
         ec.legal_entity_id,
         ar.payable_seconds,
         dc.id AS day_classification_id,
         dc.actual_seconds,
         EXISTS (
           SELECT 1
             FROM rostering_projection_refresh_queue q
            WHERE q.employment_contract_id = ar.employment_contract_id
              AND q.period = to_char(ar.entry_date, 'YYYY-MM')
              AND q.generation > COALESCE(
                (SELECT c.consumed_generation
                   FROM rostering_refresh_consumption c
                  WHERE c.employment_contract_id = q.employment_contract_id
                    AND c.period = q.period
                    AND c.consumer = 'classification'),
                0
              )
         ) AS refresh_outstanding
    FROM attendance_record ar
    JOIN employment_contract ec
      ON ec.id = ar.employment_contract_id
    JOIN requested r
      ON r.contract_id = ec.id
    LEFT JOIN day_classification dc
      ON dc.attendance_record_id = ar.id
   WHERE ar.entry_date BETWEEN p_from AND p_to
     AND ec.effective_from <= ar.entry_date
     AND (ec.effective_to IS NULL OR ar.entry_date < ec.effective_to)
), classified AS (
  SELECT e.*,
         CASE
           WHEN e.day_classification_id IS NULL THEN 'missing'
           WHEN e.actual_seconds IS DISTINCT FROM e.payable_seconds OR e.refresh_outstanding
             THEN 'stale'
           ELSE NULL
         END AS gap_kind
    FROM eligible e
), counts AS (
  SELECT c.employment_contract_id,
         COUNT(*)::INTEGER AS records,
         COUNT(c.day_classification_id)::INTEGER AS classified,
         COUNT(*) FILTER (WHERE c.gap_kind = 'missing')::INTEGER AS missing,
         COUNT(*) FILTER (WHERE c.gap_kind = 'stale')::INTEGER AS stale
    FROM classified c
   GROUP BY c.employment_contract_id
), missing_records AS MATERIALIZED (
  SELECT c.attendance_record_id,
         c.employment_contract_id,
         c.entry_date,
         c.person_id,
         c.department_id,
         c.site_id,
         c.legal_entity_id
    FROM classified c
   WHERE c.gap_kind = 'missing'
), halted_counts AS (
  SELECT m.employment_contract_id,
         COUNT(*)::INTEGER AS halted
    FROM missing_records m
   WHERE EXISTS (
     SELECT 1
       FROM (
         SELECT cr.halts
           FROM classification_run cr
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
   )
   GROUP BY m.employment_contract_id
)
SELECT r.contract_id,
       COALESCE(c.records, 0)::INTEGER,
       COALESCE(c.classified, 0)::INTEGER,
       COALESCE(c.missing, 0)::INTEGER,
       COALESCE(c.stale, 0)::INTEGER,
       COALESCE(h.halted, 0)::INTEGER
  FROM requested r
  LEFT JOIN counts c
    ON c.employment_contract_id = r.contract_id
  LEFT JOIN halted_counts h
    ON h.employment_contract_id = r.contract_id
 ORDER BY r.contract_id
$$;

COMMENT ON FUNCTION classification_coverage(TEXT[], DATE, DATE) IS
  'Per-contract live-date coverage for payroll, attendance and classification. Counts include '
  'all runner-selected attendance records, including zero-payable and out-of-roster records. '
  '`classified` counts existing day_classification rows; `missing`/`stale` are disjoint gaps. '
  'Halt evidence is not materialised here: only the `halted` count probes the latest run for '
  'missing records.';

DO $$
DECLARE app TEXT := current_setting('tajwal.app_role');
BEGIN
  EXECUTE format(
    'GRANT EXECUTE ON FUNCTION classification_coverage_gaps(TEXT[], DATE, DATE) TO %I', app);
  EXECUTE format(
    'GRANT EXECUTE ON FUNCTION classification_coverage(TEXT[], DATE, DATE) TO %I', app);
END
$$;
