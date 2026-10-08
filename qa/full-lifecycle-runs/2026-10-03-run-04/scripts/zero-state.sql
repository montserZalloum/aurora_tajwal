BEGIN READ ONLY;
SELECT jsonb_pretty(jsonb_build_object(
  'captured_at_utc', to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
  'database', current_database(),
  'seed_mode', 'clean-install baseline; TAJWAL_SEED_SKIP_WALK=1',
  'segments_required_from', (SELECT segments_required_from::text FROM attendance_segment_cutover WHERE id),
  'counts', jsonb_build_object(
    'client', (SELECT count(*) FROM client),
    'site', (SELECT count(*) FROM site),
    'department', (SELECT count(*) FROM department),
    'person', (SELECT count(*) FROM person),
    'employment_contract', (SELECT count(*) FROM employment_contract),
    'attendance_record', (SELECT count(*) FROM attendance_record),
    'punch_pair', (SELECT count(*) FROM punch_pair),
    'punch_event', (SELECT count(*) FROM punch_event),
    'import_batch', (SELECT count(*) FROM import_batch),
    'payroll_run', (SELECT count(*) FROM payroll_run),
    'payslip', (SELECT count(*) FROM payslip),
    'settlement', (SELECT count(*) FROM settlement),
    'payment_instruction', (SELECT count(*) FROM payment_instruction)
  ),
  'segment_invariants', jsonb_build_object(
    'attendance_with_pair_id', (SELECT count(*) FROM attendance_record WHERE punch_pair_id IS NOT NULL),
    'attendance_times_unknown', (SELECT count(*) FROM attendance_record WHERE times_unknown),
    'unbacked_non_reattribution_records', (
      SELECT count(*)
        FROM attendance_record ar
       WHERE ar.entry_date >= (SELECT segments_required_from FROM attendance_segment_cutover WHERE id)
         AND NOT ar.voided_by_reattribution
         AND NOT EXISTS (
           SELECT 1 FROM punch_pair p
            WHERE p.employment_contract_id = ar.employment_contract_id
              AND p.entry_date = ar.entry_date
              AND p.superseded_by_pair_id IS NULL
              AND p.held_by_item_id IS NULL
              AND p.out_at IS NOT NULL
         )
    ),
    'pairs_with_origin', (SELECT count(*) FROM punch_pair WHERE origin IS NOT NULL),
    'accepted_suggestion_segments', (SELECT count(*) FROM punch_pair WHERE origin = 'roster_suggestion_accepted')
  ),
  'run03_cohort_markers_before_configuration', jsonb_build_object(
    'client', (SELECT count(*) FROM client WHERE code = 'QA-PHX-R03'),
    'commercial_contract', (SELECT count(*) FROM commercial_contract WHERE code = 'QA-PHX-R03-CC1'),
    'site', (SELECT count(*) FROM site WHERE code = 'QA-PHX-R03-S1'),
    'department', (SELECT count(*) FROM department WHERE code = 'QA-PHX-R03-D1'),
    'employees', (SELECT count(*) FROM person WHERE master_job_number IN ('QA-E01','QA-E02','QA-E03','QA-E04')),
    'cohort_attendance', (
      SELECT count(*) FROM attendance_record ar
       WHERE ar.site_id IN (SELECT id FROM site WHERE code = 'QA-PHX-R03-S1')
          OR ar.person_id IN (SELECT id FROM person WHERE master_job_number IN ('QA-E01','QA-E02','QA-E03','QA-E04'))
    )
  )
));
ROLLBACK;
