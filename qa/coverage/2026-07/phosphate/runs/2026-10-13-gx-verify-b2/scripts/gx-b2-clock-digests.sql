BEGIN READ ONLY;
SELECT json_build_object('database',current_database(),'capturedAt',now(),
'punchEvents',(SELECT count(*) FROM punch_event),'punchClockDigest',(SELECT md5(string_agg(id||':'||punched_at::text,'|' ORDER BY id)) FROM punch_event),
'punchPairs',(SELECT count(*) FROM punch_pair),'pairClockDigest',(SELECT md5(string_agg(id||':'||in_at::text||':'||out_at::text||':'||duration_seconds::text,'|' ORDER BY id)) FROM punch_pair),
'completedJulyInstances',(SELECT count(*) FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id WHERE ai.state='completed' AND ds.sheet_date BETWEEN '2026-07-01' AND '2026-07-31' AND ds.department_id=(SELECT id FROM department WHERE name_ar='الفوسفات' LIMIT 1)));
ROLLBACK;
