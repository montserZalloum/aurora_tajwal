SELECT json_agg(json_build_object(
  'table', table_name,
  'columns', columns
) ORDER BY table_name)::text
FROM (
  SELECT table_name, string_agg(column_name, ',' ORDER BY ordinal_position) AS columns
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name IN ('employment_contract', 'site', 'department', 'job_title', 'contract_type', 'work_package', 'grade')
  GROUP BY table_name
) fields;
