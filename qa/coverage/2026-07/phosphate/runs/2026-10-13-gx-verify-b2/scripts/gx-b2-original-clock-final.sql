BEGIN READ ONLY;
SELECT json_build_object('database',current_database(),'capturedAt',now(),
'cutoff','2026-10-13T13:58:38.998229+00:00',
'originalPunchEvents',(SELECT count(*) FROM punch_event WHERE created_at <= '2026-10-13T13:58:38.998229+00:00'),
'originalPunchClockDigest',(SELECT md5(string_agg(id||':'||punched_at::text,'|' ORDER BY id)) FROM punch_event WHERE created_at <= '2026-10-13T13:58:38.998229+00:00'),
'originalPunchPairs',(SELECT count(*) FROM punch_pair WHERE created_at <= '2026-10-13T13:58:38.998229+00:00'),
'originalPairClockDigest',(SELECT md5(string_agg(id||':'||in_at::text||':'||out_at::text||':'||duration_seconds::text,'|' ORDER BY id)) FROM punch_pair WHERE created_at <= '2026-10-13T13:58:38.998229+00:00'),
'completedOriginalJulyInstances',(SELECT count(*) FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id WHERE ai.state='completed' AND ds.sheet_date BETWEEN '2026-07-01' AND '2026-07-31' AND ds.department_id=(SELECT id FROM department WHERE name_ar='الفوسفات' LIMIT 1)),
'payrollRuns',(SELECT count(*) FROM payroll_run));
ROLLBACK;
