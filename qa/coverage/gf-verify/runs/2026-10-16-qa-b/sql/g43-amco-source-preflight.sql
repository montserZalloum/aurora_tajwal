\echo 'SOURCE SNAPSHOT MIGRATION HEAD'
SELECT current_database() AS database, max(version)::text AS migration_head
FROM schema_migration;

\echo 'LIVE HOUSEKEEPING JOB TITLES AND ASSIGNMENTS'
SELECT to_jsonb(j)::text AS job_title_row,
       (SELECT count(*) FROM employment_contract ec WHERE ec.job_title_id = j.id) AS contract_assignments,
       (SELECT count(*) FROM grade g WHERE g.job_title_id = j.id AND g.archived_at IS NULL) AS live_grades
FROM job_title j
WHERE j.archived_at IS NULL
  AND lower(btrim(j.name_ar)) = lower(btrim('Housekeeping'))
ORDER BY j.id;

\echo 'ALL 1230 NORMALIZED LOOKUP DUPLICATES'
WITH duplicates AS (
  SELECT 'job_title'::text AS table_name, legal_entity_id::text AS scope,
         lower(btrim(name_ar)) AS normalized_name, count(*) AS rows,
         string_agg(id::text, ', ' ORDER BY id) AS ids
    FROM job_title WHERE archived_at IS NULL
   GROUP BY legal_entity_id, lower(btrim(name_ar)) HAVING count(*) > 1
  UNION ALL
  SELECT 'contract_type', '<global>', lower(btrim(name_ar)), count(*), string_agg(id::text, ', ' ORDER BY id)
    FROM contract_type WHERE archived_at IS NULL GROUP BY lower(btrim(name_ar)) HAVING count(*) > 1
  UNION ALL
  SELECT 'bank', '<global>', lower(btrim(name_ar)), count(*), string_agg(id::text, ', ' ORDER BY id)
    FROM bank WHERE archived_at IS NULL GROUP BY lower(btrim(name_ar)) HAVING count(*) > 1
  UNION ALL
  SELECT 'allowance_type', '<global>', lower(btrim(name_ar)), count(*), string_agg(id::text, ', ' ORDER BY id)
    FROM allowance_type WHERE archived_at IS NULL GROUP BY lower(btrim(name_ar)) HAVING count(*) > 1
  UNION ALL
  SELECT 'settlement_category', '<global>', lower(btrim(name_ar)), count(*), string_agg(id::text, ', ' ORDER BY id)
    FROM settlement_category WHERE archived_at IS NULL GROUP BY lower(btrim(name_ar)) HAVING count(*) > 1
  UNION ALL
  SELECT 'non_labor_kind', '<global>', lower(btrim(name_ar)), count(*), string_agg(id::text, ', ' ORDER BY id)
    FROM non_labor_kind WHERE archived_at IS NULL GROUP BY lower(btrim(name_ar)) HAVING count(*) > 1
  UNION ALL
  SELECT 'exchange_house', '<global>', lower(btrim(name_ar)), count(*), string_agg(id::text, ', ' ORDER BY id)
    FROM exchange_house WHERE archived_at IS NULL GROUP BY lower(btrim(name_ar)) HAVING count(*) > 1
  UNION ALL
  SELECT 'shift_type', legal_entity_id::text || ':' || COALESCE(site_id, '<catalogue>'),
         lower(btrim(name_ar)), count(*), string_agg(id::text, ', ' ORDER BY id)
    FROM shift_type WHERE retired_at IS NULL
   GROUP BY legal_entity_id, COALESCE(site_id, '<catalogue>'), lower(btrim(name_ar)) HAVING count(*) > 1
  UNION ALL
  SELECT 'shift_type catalogue/site overlap', catalogue.legal_entity_id::text,
         lower(btrim(catalogue.name_ar)), count(*),
         string_agg(catalogue.id::text || ',' || site_row.id::text, '; ' ORDER BY catalogue.id, site_row.id)
    FROM shift_type catalogue
    JOIN shift_type site_row
      ON site_row.legal_entity_id = catalogue.legal_entity_id
     AND site_row.site_id IS NOT NULL AND catalogue.site_id IS NULL
     AND site_row.retired_at IS NULL AND catalogue.retired_at IS NULL
     AND lower(btrim(site_row.name_ar)) = lower(btrim(catalogue.name_ar))
   GROUP BY catalogue.legal_entity_id, lower(btrim(catalogue.name_ar))
)
SELECT table_name, scope, normalized_name, rows, ids
FROM duplicates
ORDER BY table_name, scope, normalized_name;

\echo 'AMCO ACCOUNTING PERIODS'
SELECT to_jsonb(ap)::text AS accounting_period
FROM accounting_period ap
ORDER BY to_jsonb(ap)::text;
