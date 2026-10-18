SELECT json_agg(json_build_object(
  'table', table_name,
  'columns', columns
) ORDER BY table_name)::text
FROM (
  SELECT table_name, string_agg(column_name, ',' ORDER BY ordinal_position) AS columns
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name IN ('payroll_run', 'payslip', 'payslip_line', 'payment_instruction', 'settlement', 'advance_instalment_allocation_event')
  GROUP BY table_name
) fields;
