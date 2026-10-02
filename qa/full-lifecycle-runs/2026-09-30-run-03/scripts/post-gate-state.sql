BEGIN READ ONLY;
SELECT jsonb_pretty(jsonb_build_object(
  'captured_at_utc', to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
  'database', current_database(),
  'interpretation', 'After guarded UI actions and smoke fixtures. Configuration rows below were created through @tajwal/e2e/actions; no target employees, employment contracts, attendance, T-5 batch, payroll, payslip, settlement, or payment instruction exists. Seed reference/attendance fixtures remain in the full database counts.',
  'run03_target_configuration', jsonb_build_object(
    'clients', (SELECT count(*) FROM client WHERE code='QA-PHX-R03'),
    'commercial_contracts', (SELECT count(*) FROM commercial_contract WHERE code='QA-PHX-R03-CC1'),
    'sites', (SELECT count(*) FROM site WHERE code='QA-PHX-R03-S1'),
    'departments', (SELECT count(*) FROM department WHERE code='QA-PHX-R03-D1'),
    'job_titles', (SELECT count(*) FROM job_title WHERE code='QA-PHX-R03-T1'),
    'grades', (SELECT count(*) FROM grade g JOIN job_title jt ON jt.id=g.job_title_id WHERE jt.code='QA-PHX-R03-T1' AND g.code='QA-1' AND g.archived_at IS NULL),
    'price_lists', (SELECT count(*) FROM price_list WHERE code='QA-PHX-R03-PL-01'),
    'price_list_items', (SELECT count(*) FROM price_list_item i JOIN price_list pl ON pl.id=i.price_list_id WHERE pl.code='QA-PHX-R03-PL-01' AND i.archived_at IS NULL),
    'derived_holiday', (SELECT count(*) FROM holiday WHERE date='2026-07-10' AND name_ar='QA-R03 Synthetic PH' AND archived_at IS NULL),
    'derived_holiday_confirmed', (SELECT count(*) FROM holiday WHERE date='2026-07-10' AND name_ar='QA-R03 Synthetic PH' AND confirmed_at IS NOT NULL AND archived_at IS NULL),
    'site_profile_assigned', (SELECT count(*) FROM site s JOIN site_profile sp ON sp.id=s.profile_id WHERE s.code='QA-PHX-R03-S1' AND sp.code='PHOSPHATE-QEWHHJ'),
    'employees', (SELECT count(*) FROM person WHERE master_job_number IN ('QA-E01','QA-E02','QA-E03','QA-E04')),
    'employment_contracts', (SELECT count(*) FROM employment_contract ec WHERE ec.site_id IN (SELECT id FROM site WHERE code='QA-PHX-R03-S1') OR ec.person_id IN (SELECT id FROM person WHERE master_job_number IN ('QA-E01','QA-E02','QA-E03','QA-E04'))),
    'attendance', (SELECT count(*) FROM attendance_record ar WHERE ar.site_id IN (SELECT id FROM site WHERE code='QA-PHX-R03-S1') OR ar.person_id IN (SELECT id FROM person WHERE master_job_number IN ('QA-E01','QA-E02','QA-E03','QA-E04')))
  ),
  'action_smoke_fixtures', jsonb_build_object(
    'clients', (SELECT count(*) FROM client WHERE code LIKE 'QA-R03-SMOKE-%'),
    'commercial_contracts', (SELECT count(*) FROM commercial_contract WHERE code LIKE 'QA-R03-SMOKE-%'),
    'sites', (SELECT count(*) FROM site WHERE code LIKE 'QA-R03-SMOKE-%'),
    'departments', (SELECT count(*) FROM department WHERE code LIKE 'QA-R03-SMOKE-%'),
    'job_titles', (SELECT count(*) FROM job_title WHERE code LIKE 'QA-R03-SMOKE-%'),
    'price_lists', (SELECT count(*) FROM price_list WHERE code LIKE 'QA-R03-SMOKE-%')
  ),
  'full_database_counts', jsonb_build_object(
    'clients', (SELECT count(*) FROM client),
    'commercial_contracts', (SELECT count(*) FROM commercial_contract),
    'sites', (SELECT count(*) FROM site),
    'departments', (SELECT count(*) FROM department),
    'people', (SELECT count(*) FROM person),
    'employment_contracts', (SELECT count(*) FROM employment_contract),
    'attendance_records', (SELECT count(*) FROM attendance_record),
    'punch_events', (SELECT count(*) FROM punch_event),
    'import_batches', (SELECT count(*) FROM import_batch),
    'payroll_runs', (SELECT count(*) FROM payroll_run),
    'payslips', (SELECT count(*) FROM payslip),
    'settlements', (SELECT count(*) FROM settlement),
    'payment_instructions', (SELECT count(*) FROM payment_instruction)
  )
));
ROLLBACK;
