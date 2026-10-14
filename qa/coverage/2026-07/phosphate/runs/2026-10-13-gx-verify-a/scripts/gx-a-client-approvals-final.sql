BEGIN READ ONLY;
WITH selected_department AS (
  SELECT id FROM department WHERE name_ar = 'الفوسفات' LIMIT 1
), sheets AS (
  SELECT ds.* FROM daily_sheet ds
  WHERE ds.sheet_date >= DATE '2026-07-01' AND ds.sheet_date < DATE '2026-08-01'
    AND ds.department_id = (SELECT id FROM selected_department)
)
SELECT json_build_object(
  'database', current_database(),
  'july', json_build_object(
    'sheetCount', (SELECT count(*) FROM sheets),
    'clientSignedCount', (SELECT count(*) FROM sheets WHERE client_signed_at IS NOT NULL),
    'statusCounts', (
      SELECT json_object_agg(status_count.status, status_count.count)
      FROM (SELECT status, count(*) AS count FROM sheets GROUP BY status) status_count
    ),
    'dates', (
      SELECT json_agg(json_build_object(
        'date', to_char(s.sheet_date, 'YYYY-MM-DD'),
        'sheetStatus', s.status,
        'clientSigned', s.client_signed_at IS NOT NULL,
        'approvalState', ai.state
      ) ORDER BY s.sheet_date)
      FROM sheets s JOIN approval_instance ai ON ai.daily_sheet_id = s.id
    )
  ),
  'helper', (
    SELECT json_build_object('login', ua.login, 'status', ua.status, 'linked', eul.client_id IS NOT NULL)
    FROM user_account ua
    LEFT JOIN external_user_link eul ON eul.user_account_id = ua.id
    WHERE ua.login = 'gx-a-u171h2'
  )
)::text;
ROLLBACK;
