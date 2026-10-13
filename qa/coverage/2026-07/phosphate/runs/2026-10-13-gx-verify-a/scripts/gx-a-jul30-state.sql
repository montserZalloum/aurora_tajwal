BEGIN READ ONLY;
SELECT json_build_object(
  'database', current_database(),
  'rows', coalesce(json_agg(json_build_object(
    'date', to_char(ds.sheet_date, 'YYYY-MM-DD'),
    'sheetStatus', ds.status,
    'approvalState', ai.state
  )), '[]'::json)
)::text
FROM daily_sheet ds
JOIN approval_instance ai ON ai.daily_sheet_id = ds.id
WHERE ds.sheet_date = DATE '2026-07-30'
  AND ds.department_id = (SELECT id FROM department WHERE name_ar = 'الفوسفات' LIMIT 1);
ROLLBACK;
