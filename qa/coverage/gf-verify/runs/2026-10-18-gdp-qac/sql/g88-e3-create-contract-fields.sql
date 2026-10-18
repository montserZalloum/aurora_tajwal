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

SELECT json_build_object(
  'database', current_database(),
  'alias', 'S002',
  'contracts', coalesce(json_agg(json_build_object(
    'from', ec.effective_from::text,
    'to', ec.effective_to::text,
    'status', ec.status,
    'attendanceType', ec.attendance_type,
    'payRateKind', ec.pay_rate_kind,
    'payRate', ec.pay_rate::text,
    'site', s.name_ar,
    'department', d.name_ar,
    'departmentOpened', d.opened_on::text,
    'departmentClosed', d.closed_on::text,
    'jobTitle', jt.name_ar,
    'workPackage', wp.name,
    'grade', gr.name_ar,
    'contractType', ct.name_ar,
    'primary', ec.is_primary
  ) ORDER BY ec.effective_from), '[]'::json)
)::text
FROM employment_contract ec
LEFT JOIN site s ON s.id = ec.site_id
LEFT JOIN department d ON d.id = ec.department_id
LEFT JOIN job_title jt ON jt.id = ec.job_title_id
LEFT JOIN work_package wp ON wp.id = ec.work_package_id
LEFT JOIN grade gr ON gr.id = ec.grade_id
LEFT JOIN contract_type ct ON ct.id = ec.contract_type_id
WHERE ec.person_id = (SELECT person_id FROM advance WHERE voucher_no = 'QA-SHUT0405-ADV-S002');
