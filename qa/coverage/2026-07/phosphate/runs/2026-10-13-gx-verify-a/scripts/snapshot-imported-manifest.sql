SELECT jsonb_pretty(jsonb_build_object(
  'database', current_database(),
  'migration_head', (SELECT max(version) FROM schema_migration),
  'imports', jsonb_build_object(
    'batch_count', (SELECT count(*) FROM import_batch),
    'source_rows', (SELECT coalesce(sum(row_count), 0) FROM import_batch),
    'inserted', (SELECT coalesce(sum(inserted_count), 0) FROM import_batch),
    'quarantined', (SELECT coalesce(sum(quarantined_count), 0) FROM import_batch),
    'by_device_role', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'role', CASE d.serial
          WHEN 'BRMC225360022' THEN 'Restaurant'
          WHEN 'BRMC220860113' THEN 'Karaj'
          ELSE 'other'
        END,
        'source_rows', b.row_count,
        'inserted', b.inserted_count,
        'quarantined', b.quarantined_count
      ) ORDER BY CASE d.serial WHEN 'BRMC225360022' THEN 1 WHEN 'BRMC220860113' THEN 2 ELSE 3 END), '[]'::jsonb)
      FROM import_batch b JOIN device d ON d.id = b.device_id
    )
  ),
  'punch_events_by_resolution', (
    SELECT coalesce(jsonb_object_agg(resolution_status, n), '{}'::jsonb)
    FROM (SELECT resolution_status, count(*) n FROM punch_event GROUP BY resolution_status) q
  ),
  'badge_sightings_by_status', (
    SELECT coalesce(jsonb_object_agg(status, n), '{}'::jsonb)
    FROM (SELECT status, count(*) n FROM unresolved_badge_sighting GROUP BY status) q
  ),
  'mapped_badge_alias_matches', (
    SELECT count(*) FROM unresolved_badge_sighting u JOIN person p ON p.id = u.resolved_person_id
    WHERE u.status = 'mapped'
      AND p.name_ar = 'موظف اختبار ' || regexp_replace(u.raw_badge, '^PHO-', '')
  ),
  'open_review_queue_by_kind', (
    SELECT coalesce(jsonb_object_agg(kind, n), '{}'::jsonb)
    FROM (SELECT kind, count(*) n FROM review_queue_item WHERE status = 'open' GROUP BY kind) q
  ),
  'july_attendance_records', (
    SELECT count(*) FROM attendance_record
    WHERE entry_date >= DATE '2026-07-01' AND entry_date < DATE '2026-08-01'
  ),
  'july_daily_sheets', (
    SELECT count(*) FROM daily_sheet
    WHERE sheet_date >= DATE '2026-07-01' AND sheet_date < DATE '2026-08-01'
  )
));
