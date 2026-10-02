BEGIN READ ONLY;
SELECT jsonb_pretty(jsonb_build_object(
  'captured_at_utc', to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
  'database', current_database(),
  'seed_mode', 'clean-install baseline; TAJWAL_SEED_SKIP_WALK=1',
  'interpretation', 'Counts below are the clean-install seed baseline. Run 03 has not entered any business data. The clean-install seed includes source/reference fixtures, including attendance and punch fixtures; these are explicitly listed rather than represented as zero. Run 03 marker counts below are actual read-only selectors for the planned QA client, contracts, aliases, site, attendance, payroll runs, and payslips.',
  'counts', jsonb_build_object(
    'client', (SELECT count(*) FROM client),
    'commercial_contract', (SELECT count(*) FROM commercial_contract),
    'site', (SELECT count(*) FROM site),
    'department', (SELECT count(*) FROM department),
    'person', (SELECT count(*) FROM person),
    'employment_contract', (SELECT count(*) FROM employment_contract),
    'attendance_record', (SELECT count(*) FROM attendance_record),
    'punch_event', (SELECT count(*) FROM punch_event),
    'import_batch', (SELECT count(*) FROM import_batch),
    'pattern_assignment', (SELECT count(*) FROM pattern_assignment),
    'classification_request', (SELECT count(*) FROM classification_request),
    'classification_run', (SELECT count(*) FROM classification_run),
    'day_classification', (SELECT count(*) FROM day_classification),
    'payroll_run', (SELECT count(*) FROM payroll_run),
    'payslip', (SELECT count(*) FROM payslip),
    'payslip_line', (SELECT count(*) FROM payslip_line),
    'settlement', (SELECT count(*) FROM settlement),
    'payment_instruction', (SELECT count(*) FROM payment_instruction)
  ),
  'run03_marker_rows_at_capture', jsonb_build_object(
    'clients', (SELECT count(*) FROM client WHERE code = 'QA-PHX-R03'),
    'commercial_contracts', (SELECT count(*) FROM commercial_contract WHERE code = 'QA-PHX-R03-CC1'),
    'site', (SELECT count(*) FROM site WHERE code = 'QA-PHX-R03-S1'),
    'department', (SELECT count(*) FROM department WHERE code = 'QA-PHX-R03-D1'),
    'employees', (SELECT count(*) FROM person WHERE master_job_number IN ('QA-E01','QA-E02','QA-E03','QA-E04')),
    'employment_contracts', (SELECT count(*) FROM employment_contract ec WHERE ec.site_id IN (SELECT id FROM site WHERE code = 'QA-PHX-R03-S1') OR ec.person_id IN (SELECT id FROM person WHERE master_job_number IN ('QA-E01','QA-E02','QA-E03','QA-E04'))),
    'attendance', (SELECT count(*) FROM attendance_record ar WHERE ar.site_id IN (SELECT id FROM site WHERE code = 'QA-PHX-R03-S1') OR ar.person_id IN (SELECT id FROM person WHERE master_job_number IN ('QA-E01','QA-E02','QA-E03','QA-E04'))),
    'payroll_runs', (SELECT count(*) FROM payroll_run),
    'payslips', (SELECT count(*) FROM payslip)
  ),
  'proof_basis', 'Fresh database created from template0; migrations then clean-install seed; guarded read-only query before any UI/API workflow or customer import. QA marker counts are queried from the actual Run 03 client code, commercial-contract code, site/department codes, employee master-job aliases and linked attendance; payroll tables are counted in full because this isolated database belongs only to Run 03.'
));
ROLLBACK;
