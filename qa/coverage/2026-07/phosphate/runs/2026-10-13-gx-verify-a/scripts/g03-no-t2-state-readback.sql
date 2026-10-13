BEGIN READ ONLY;
SELECT
  'E18' AS alias,
  ar.entry_date,
  ar.out_of_roster,
  ar.device_seconds,
  ar.payable_seconds,
  ar.version AS attendance_version,
  COUNT(adj.id) FILTER (WHERE adj.kind = 'correction') AS correction_count,
  COUNT(adj.id) FILTER (WHERE adj.kind = 'repair') AS repair_count
FROM person p
JOIN attendance_record ar ON ar.person_id = p.id
LEFT JOIN attendance_adjustment adj ON adj.attendance_record_id = ar.id
WHERE p.name_ar ~ 'E18'
  AND ar.entry_date = DATE '2026-07-06'
  AND ar.out_of_roster
GROUP BY ar.entry_date, ar.out_of_roster, ar.device_seconds, ar.payable_seconds, ar.version;

SELECT ds.sheet_date, ds.status AS sheet_status, ai.state AS approval_state,
  COALESCE(r.code, 'none') AS current_station_role
FROM daily_sheet ds
LEFT JOIN approval_instance ai ON ai.daily_sheet_id = ds.id AND ai.state <> 'superseded'
LEFT JOIN approval_station s ON s.id = ai.current_station_id
LEFT JOIN role r ON r.id = s.role_id
WHERE ds.sheet_date = DATE '2026-07-06';
ROLLBACK;
