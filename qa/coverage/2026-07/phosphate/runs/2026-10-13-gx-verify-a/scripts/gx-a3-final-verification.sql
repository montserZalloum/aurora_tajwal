\set ON_ERROR_STOP on
BEGIN READ ONLY;
WITH target_events(date, alias, event_hash, queue_hash) AS (
  VALUES
    ('2026-07-01', 'E04', 'fbf576c5cdf05b25fb9aaf367c42443d', '9c78313185439ef51c547d4c6be5b04d'),
    ('2026-07-01', 'E37', '6c03ed38f40c0a16cc4d7873a8e56756', '1067576d25391f61b5792f83f2fa06dc'),
    ('2026-07-01', 'E39', 'e178db250e50000b4f95655d0428b805', '68fcf9c474c1337495f4d0c79d3c9f93'),
    ('2026-07-10', 'E20', '21e5044d10090301305bf2f13b3c1120', '80d6e989264d5a4d68f08446364c082c'),
    ('2026-07-12', 'E20', '7c57c59d1ad099afc79a56d011de25e1', '451d8b07f6a646f1ea45eed6e2c70fac'),
    ('2026-07-15', 'E25', 'd884fe289115a9c3185b9605448297f1', 'cd2cfb938b6a1098c9a2e46b65c5019b'),
    ('2026-07-22', 'E05', '3a7a21271c62e72815ed77990eaa960a', '36d1ac069605d35f08108e44f02dedfe'),
    ('2026-07-23', 'E20', '94301f41a2827216d4a9c733e141e8ca', 'a2571d5376f8ca4648d03947c88d2d8a'),
    ('2026-07-27', 'E25', '54214822f5c1fe1becbb6443128fcf54', '52e5ee33c853a81321a0b0b4f19dbe23'),
    ('2026-07-28', 'E04', '2294e5433fbd45eb2d5a535e9563630f', '600a963b763556aea18fb0c6e7c49bc2'),
    ('2026-07-31', 'E04', '08dc1ebc14ce3c1959e8cc1f4692275c', 'dd30fb449ca349abe3bd5052067d532d'),
    ('2026-07-31', 'E25', '49dbd0ff8cccf67af2c25cba36542025', 'b2a55145b10ef43fbc54b1edfc67da4a'),
    ('2026-07-31', 'E37', '30385c566d29d499eb37d3e224ffcd67', '0983bc0294aa3f393d38c206660ef54b'),
    ('2026-07-31', 'E39', '99270cfaea86a51065270ea0d85fb46c', '537d1d0b35c00b6aa4d6f4cde8400f4d')
), target_rows AS (
  SELECT t.*, pe.id AS event_id, pe.punched_at, pe.punch_state,
         pe.resolution_status AS event_resolution, q.status AS queue_status,
         q.resolution_kind, q.resolution_ref, q.resolved_at,
         ua.realm AS reviewer_realm,
         (SELECT count(*) FROM punch_pair pp
          WHERE pp.superseded_by_pair_id IS NULL
            AND ((pp.in_event_id=pe.id AND pp.in_event_punched_at=pe.punched_at)
              OR (pp.out_event_id=pe.id AND pp.out_event_punched_at=pe.punched_at))) AS active_pair_owners
  FROM target_events t
  JOIN punch_event pe ON md5('gx-a-source-audit:' || pe.id)=t.event_hash
  JOIN review_queue_item q ON md5('gx-a-source-audit:' || q.id)=t.queue_hash
    AND q.subject_ref->>'punch_event_id'=pe.id
  LEFT JOIN user_account ua ON ua.id=q.resolved_by
), selected_department AS (
  SELECT id FROM department WHERE name_ar='الفوسفات'
), sheets AS (
  SELECT ds.* FROM daily_sheet ds JOIN selected_department d ON d.id=ds.department_id
  WHERE ds.sheet_date >= DATE '2026-07-01' AND ds.sheet_date < DATE '2026-08-01'
), per_date AS (
  SELECT to_char(s.sheet_date,'YYYY-MM-DD') AS date, s.status AS sheet_status,
    count(ai.id) AS instances,
    count(ai.id) FILTER (WHERE ai.state='completed' AND ai.completed_at IS NOT NULL) AS completed_instances
  FROM sheets s LEFT JOIN approval_instance ai ON ai.daily_sheet_id=s.id
  GROUP BY s.sheet_date,s.status
), new_rep AS (
  SELECT ua.*, l.client_id AS linked_client_id, l.verified_at, l.reverify_due_at,
    l.reverify_interval_days, l.offboarded_at,
    EXISTS (SELECT 1 FROM data_scope ds WHERE ds.user_account_id=ua.id
      AND ds.scope_kind='client' AND ds.scope_ref=l.client_id::text
      AND ds.withdrawn_at IS NULL AND ds.valid_from<=CURRENT_DATE
      AND (ds.valid_to IS NULL OR CURRENT_DATE<ds.valid_to)) AS active_matching_client_scope
  FROM user_account ua LEFT JOIN external_user_link l ON l.user_account_id=ua.id
  WHERE ua.login=:'new_rep_login'
)
SELECT jsonb_pretty(jsonb_build_object(
  'database',current_database(),
  'migrationHead',(SELECT max(version) FROM schema_migration),
  'departmentMatches',(SELECT count(*) FROM selected_department),
  'julySheets',(SELECT count(*) FROM sheets),
  'distinctJulyDates',(SELECT count(DISTINCT sheet_date) FROM sheets),
  'approvalInstanceCount',(SELECT count(*) FROM approval_instance ai JOIN sheets s ON s.id=ai.daily_sheet_id),
  'completedInstances',(SELECT count(*) FROM approval_instance ai JOIN sheets s ON s.id=ai.daily_sheet_id WHERE ai.state='completed' AND ai.completed_at IS NOT NULL),
  'dates',(SELECT jsonb_agg(to_jsonb(d) ORDER BY date) FROM per_date d),
  'incompleteOrAmbiguousDates',COALESCE((SELECT jsonb_agg(to_jsonb(d) ORDER BY date) FROM per_date d WHERE instances<>1 OR completed_instances<>1),'[]'::jsonb),
  'dispositionRows',(SELECT jsonb_agg(jsonb_build_object(
    'date',date,'alias',alias,'eventKeyHash',event_hash,'queueKeyHash',queue_hash,
    'direction',punch_state,'localTime',to_char(punched_at AT TIME ZONE 'Asia/Amman','HH24:MI:SS'),
    'eventResolution',event_resolution,'queueStatus',queue_status,'resolution',resolution_kind,
    'resolutionRef',resolution_ref,'reviewerRealm',reviewer_realm,'resolvedAt',resolved_at,'activePairOwners',active_pair_owners
  ) ORDER BY date,alias) FROM target_rows),
  'matchedDispositionEvents',(SELECT count(*) FROM target_rows),
  'resolvedDiscards',(SELECT count(*) FROM target_rows WHERE queue_status='resolved' AND resolution_kind='discarded' AND active_pair_owners=0),
  'july30Over24',COALESCE((SELECT jsonb_agg(jsonb_build_object(
    'date','2026-07-30','alias','E04','queueItemKeyHash',md5('gx-a-source-audit:' || q.id),'kind',q.kind,
    'status',q.status,'resolution',q.resolution_kind,'resolvedAt',q.resolved_at
  )) FROM review_queue_item q JOIN person p ON p.id=q.person_id
    WHERE q.kind='over_24h_person_day' AND q.subject_ref->>'entry_date'='2026-07-30'
      AND p.name_ar='موظف اختبار E04'),'[]'::jsonb),
  'sourceCounts',jsonb_build_object('punchEvents',(SELECT count(*) FROM punch_event),'punchPairs',(SELECT count(*) FROM punch_pair),'attendanceRecords',(SELECT count(*) FROM attendance_record)),
  'activeRepresentative',(SELECT jsonb_agg(jsonb_build_object(
    'alias','U-171a3','login',login,'realm',realm,'status',status,'linked',linked_client_id IS NOT NULL,
    'activeMatchingClientScope',active_matching_client_scope,'verifiedAt',verified_at,'reverifyDueAt',reverify_due_at,
    'reverifyIntervalDays',reverify_interval_days,'offboarded',offboarded_at IS NOT NULL
  )) FROM new_rep),
  'payrollRuns',(SELECT count(*) FROM payroll_run),
  'readOnly',true
));
ROLLBACK;
