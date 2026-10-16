SELECT json_build_object(
  'database', current_database(),
  'migrationHead', (SELECT max(version) FROM schema_migration),
  'clientNameAr', c.name_ar,
  'clientNameEn', c.name_en,
  'commercialContractNumber', cc.contract_number,
  'commercialContractFrom', cc.valid_from::text,
  'commercialContractTo', cc.valid_to::text,
  'clientId', c.id,
  'commercialContractId', cc.id
)::text AS package_picker_input
FROM commercial_contract cc
JOIN client c ON c.id = cc.client_id
WHERE cc.valid_from = DATE '2026-07-01'
ORDER BY cc.created_at, cc.id;

SELECT coalesce(json_agg(to_jsonb(x) ORDER BY x.title), '[]'::json)::text AS title_grade_setup
FROM (
  SELECT jt.name_ar AS title,
         count(DISTINCT ec.id) AS contract_count,
         count(DISTINCT ec.id) FILTER (WHERE ec.work_package_id IS NULL) AS contracts_without_work_package,
         count(DISTINCT ec.id) FILTER (WHERE ec.grade_id IS NULL) AS contracts_without_grade
  FROM job_title jt
  JOIN employment_contract ec ON ec.job_title_id = jt.id
  WHERE ec.effective_from = DATE '2026-07-01'
  GROUP BY jt.id, jt.name_ar
) x;
