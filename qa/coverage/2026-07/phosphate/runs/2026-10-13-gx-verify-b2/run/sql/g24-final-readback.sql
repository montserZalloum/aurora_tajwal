BEGIN READ ONLY;
WITH target_client AS (
  SELECT id FROM client WHERE name_ar = 'شركة مناجم الفوسفات الأردنية'
), target_department AS (
  SELECT d.id
    FROM department d
    JOIN site s ON s.id = d.site_id
    JOIN target_client c ON c.id = s.client_id
   WHERE d.name_ar = 'GX-B2-NOHOLDER-ATTENDANCE'
), july7 AS (
  SELECT ds.status AS sheet_status, ai.state AS approval_state, r.code AS current_station
    FROM daily_sheet ds
    LEFT JOIN approval_instance ai ON ai.daily_sheet_id = ds.id AND ai.state <> 'superseded'
    LEFT JOIN approval_station st ON st.id = ai.current_station_id
    LEFT JOIN role r ON r.id = st.role_id
   WHERE ds.department_id = (SELECT id FROM target_department)
     AND ds.sheet_date = DATE '2026-07-07'
), july8 AS (
  SELECT ds.status AS sheet_status, ai.state AS approval_state, r.code AS current_station
    FROM daily_sheet ds
    LEFT JOIN approval_instance ai ON ai.daily_sheet_id = ds.id AND ai.state <> 'superseded'
    LEFT JOIN approval_station st ON st.id = ai.current_station_id
    LEFT JOIN role r ON r.id = st.role_id
   WHERE ds.department_id = (SELECT id FROM target_department)
     AND ds.sheet_date = DATE '2026-07-08'
), billing_runs AS (
  SELECT br.scope_kind, br.status,
         COALESCE((br.counts->>'approval_incomplete')::int, 0) AS approval_incomplete,
         COALESCE((br.counts->>'records')::int, 0) AS records,
         count(bl.id)::int AS line_rows,
         COALESCE(sum(bl.amount), 0)::text AS line_amount_total
    FROM billing_run br
    LEFT JOIN billing_line bl ON bl.run_id = br.id
   WHERE br.period = '2026-07'
     AND br.scope_ref IN (
       SELECT cc.id FROM commercial_contract cc WHERE cc.client_id = (SELECT id FROM target_client)
       UNION SELECT id FROM target_client
     )
   GROUP BY br.id
   ORDER BY max(br.started_at) DESC
)
SELECT jsonb_build_object(
  'july7SheetCount', (SELECT count(*)::int FROM july7),
  'july7SheetStatus', (SELECT max(sheet_status) FROM july7),
  'july7ApprovalState', (SELECT max(approval_state) FROM july7),
  'july7CurrentStation', (SELECT max(current_station) FROM july7),
  'july8SheetCount', (SELECT count(*)::int FROM july8),
  'july8SheetStatus', (SELECT max(sheet_status) FROM july8),
  'july8ApprovalState', (SELECT max(approval_state) FROM july8),
  'july8CurrentStation', (SELECT max(current_station) FROM july8),
  'activeSyntheticClientRepresentativeCount', (
    SELECT count(DISTINCT ua.id)::int
      FROM external_user_link el
      JOIN user_account ua ON ua.id = el.user_account_id
      JOIN target_client c ON c.id = el.client_id
     WHERE el.offboarded_at IS NULL AND ua.status = 'active'
       AND ua.login ~ '^gx-b2-g24-[0-9]+$'
  ),
  'alternativeHolderRoleCount', (
    SELECT count(DISTINCT r.code)::int
      FROM external_user_link el
      JOIN user_account ua ON ua.id = el.user_account_id
      JOIN target_client c ON c.id = el.client_id
      JOIN user_role ur ON ur.user_account_id = ua.id
      JOIN role r ON r.id = ur.role_id
     WHERE el.offboarded_at IS NULL AND ua.status = 'active'
       AND ur.withdrawn_at IS NULL AND ur.valid_from <= CURRENT_DATE
       AND (ur.valid_to IS NULL OR ur.valid_to >= CURRENT_DATE)
       AND r.code <> 'external_client_rep'
  ),
  'dnhBillBillingLineCount', (
    SELECT count(*)::int
      FROM billing_line bl
      JOIN person p ON p.id = bl.person_id
     WHERE p.name_ar = 'موظف اختبار D-NH-BILL'
  ),
  'julyDraftInvoiceCount', (
    SELECT count(*)::int
      FROM invoice i
      JOIN target_client c ON c.id = i.client_id
     WHERE i.period = '2026-07' AND i.status = 'draft'
  ),
  'julyInvoiceStatusCounts', COALESCE((
    SELECT jsonb_object_agg(status, row_count)
      FROM (
        SELECT i.status, count(*)::int AS row_count
          FROM invoice i
          JOIN target_client c ON c.id = i.client_id
         WHERE i.period = '2026-07'
         GROUP BY i.status
      ) invoice_statuses
  ), '{}'::jsonb),
  'julyBillingRunSummaries', COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'scopeKind', scope_kind,
      'status', status,
      'approvalIncomplete', approval_incomplete,
      'records', records,
      'lineRows', line_rows,
      'lineAmountTotal', line_amount_total
    )) FROM billing_runs
  ), '[]'::jsonb)
)::text;
ROLLBACK;
