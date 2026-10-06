-- 1185 · OD-6: re-price attendance in periods that remain open after the no-rounding default.
--
-- The request drainer handles `rule_activation` by running the payable layer and then
-- classification in one transaction. Closed and proposed periods are intentionally omitted;
-- no attendance or approval snapshot is edited in this migration.
WITH eligible AS (
  SELECT DISTINCT
         ar.legal_entity_id,
         ar.department_id,
         ar.employment_contract_id,
         to_char(ar.entry_date, 'YYYY-MM') AS period
    FROM attendance_record ar
    JOIN employment_contract ec ON ec.id = ar.employment_contract_id
    LEFT JOIN accounting_period ap
      ON ap.legal_entity_id = ar.legal_entity_id
     AND ap.department_id = ar.department_id
     AND ap.year_month = to_char(ar.entry_date, 'YYYY-MM')
   WHERE COALESCE(ap.status, 'open') IN ('open', 'reopened')
), scopes AS (
  SELECT legal_entity_id,
         CASE WHEN department_id IS NULL THEN 'contract' ELSE 'department' END AS scope_kind,
         COALESCE(department_id, employment_contract_id) AS scope_ref,
         period
    FROM eligible
   GROUP BY legal_entity_id,
            CASE WHEN department_id IS NULL THEN 'contract' ELSE 'department' END,
            COALESCE(department_id, employment_contract_id),
            period
)
INSERT INTO classification_request
  (id, legal_entity_id, scope_kind, scope_ref, period, source_kind, source_kinds,
   source_ref, source_refs, requested_by)
SELECT 'od697-round-' || md5(legal_entity_id || '|' || scope_kind || '|' || scope_ref || '|' || period),
       legal_entity_id, scope_kind, scope_ref, period, 'rule_activation',
       ARRAY['rule_activation']::text[], 'OD-6 no-rounding default',
       ARRAY['OD-6 no-rounding default']::text[], NULL
  FROM scopes
ON CONFLICT (legal_entity_id, scope_kind, scope_ref, period)
  WHERE status = 'pending'
DO UPDATE SET
  source_ref = COALESCE(classification_request.source_ref, EXCLUDED.source_ref),
  source_refs = (
    SELECT COALESCE(array_agg(source_ref ORDER BY source_ref), '{}'::text[])
      FROM (
        SELECT DISTINCT source_ref
          FROM unnest(classification_request.source_refs || EXCLUDED.source_refs ||
                      CASE WHEN classification_request.source_ref IS NULL
                           THEN '{}'::text[] ELSE ARRAY[classification_request.source_ref]::text[] END)
               AS refs(source_ref)
         WHERE source_ref IS NOT NULL
      ) merged_refs
  ),
  source_kinds = (
    SELECT array_agg(source_kind ORDER BY source_kind)
      FROM (
        SELECT DISTINCT source_kind
          FROM unnest(classification_request.source_kinds ||
                      ARRAY[classification_request.source_kind]::text[] || EXCLUDED.source_kinds)
               AS kinds(source_kind)
      ) merged_kinds
  );
