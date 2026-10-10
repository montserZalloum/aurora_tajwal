import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig } from '../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../tools/e2e/sql.js'

const config = loadConfig()
if (!config.expectedDb || !/^tajwal_qa_phos_run02(?:_proof)?(?:_setup)?$/.test(config.expectedDb)) throw new Error('Snapshot readback requires a guarded Run-02 source or snapshot database.')
const outputPath = process.argv[2]
if (!outputPath) throw new Error('Pass an output JSON path for the deterministic readback.')
const query = (sql: string, name: string) => readonlyQuery(sql, { name, config }).result.trim()
const countTables = [
  'schema_migration','client','commercial_contract','site','department','job_title','bank','leave_type','leave_tier','rule_set','rule',
  'shift_type','cycle_definition','roster_pattern','device','site_profile','person','employment_contract',
  'person_disbursement_profile','contract_allowance','pattern_assignment','data_scope','external_user_link',
  'approval_chain','approval_station','ss_wage_bound','settlement_category','reason_code','opening_balance_batch',
  'opening_balance_plan','opening_balance_installment','migration_control_total','leave_balance','overtime_authorization','advance_request_window',
  'person_identifier','unresolved_badge_sighting','attendance_record','payroll_run',
]
const rowCounts: Record<string, number> = {}
for (const table of countTables) {
  if (!/^[a-z_]+$/.test(table)) throw new Error('Unsafe table name in snapshot inventory.')
  rowCounts[table] = Number(query(`SELECT count(*)::text FROM public.${table}`, `snapshot-count-${table}`))
}
const migrationHead = Number(query('SELECT max(version)::text FROM schema_migration', 'snapshot-migration-head'))
const keyQueries = {
  world: `SELECT json_build_object(
    'client',(SELECT count(*) FROM client WHERE code='PHOSPHATE'),
    'commercialContract',(SELECT count(*) FROM commercial_contract WHERE code='PHOSPHATE-2026'),
    'site',(SELECT count(*) FROM site WHERE code='PH-001'),
    'department',(SELECT count(*) FROM department WHERE code='PHOSPHATE'),
    'profile',(SELECT sp.code FROM site s JOIN site_profile sp ON sp.id=s.profile_id WHERE s.code='PH-001'),
    'jobs',(SELECT count(*) FROM job_title WHERE code LIKE 'PH-JT-%' AND archived_at IS NULL),
    'banks',(SELECT count(*) FROM bank WHERE code LIKE 'PH-BANK-%' AND archived_at IS NULL),
    'devices',(SELECT count(*) FROM device WHERE serial IN ('BRMC225360022','BRMC220860113')),
    'profileRules',(SELECT COALESCE(json_agg(json_build_object('kind',r.kind,'parameters',r.parameters) ORDER BY r.kind),'[]'::json)
      FROM site s JOIN site_profile sp ON sp.id=s.profile_id JOIN rule r ON r.rule_set_id=sp.rule_set_id
      WHERE s.code='PH-001' AND sp.code='PHOSPHATE' AND r.kind IN ('ot_rule','ot_authorization','ss_policy','rest_day_multiplier'))
  )::text`,
  cohort: `SELECT COALESCE(json_agg(json_build_object(
    'alias',regexp_replace(p.name_ar,'^موظف اختبار ',''),
    'attendanceType',ec.attendance_type,'payRateKind',ec.pay_rate_kind,'payRate',ec.pay_rate::text,
    'registeredWage',p.ss_registered_wage::text,'hireDate',p.hire_date::text,'pattern',rp.code
  ) ORDER BY regexp_replace(p.name_ar,'^موظف اختبار ','')),'[]'::json)::text
  FROM person p JOIN employment_contract ec ON ec.person_id=p.id AND ec.is_primary=true
  JOIN pattern_assignment pa ON pa.employment_contract_id=ec.id AND pa.valid_from=DATE '2026-07-01'
  JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id WHERE p.name_ar LIKE 'موظف اختبار E%'`,
  scopes: `SELECT COALESCE(json_agg(json_build_object('login',u.login,'kind',ds.scope_kind,
    'scope',CASE WHEN ds.scope_kind='legal_entity' THEN 'default' ELSE COALESCE(c.code,s.code,d.code,wp.po_number,wp.name,'unknown') END,
    'validFrom',ds.valid_from::text,'validTo',ds.valid_to::text) ORDER BY u.login,ds.scope_kind), '[]'::json)::text
  FROM data_scope ds JOIN user_account u ON u.id=ds.user_account_id
  LEFT JOIN client c ON ds.scope_kind='client' AND c.id=ds.scope_ref
  LEFT JOIN site s ON ds.scope_kind='site' AND s.id=ds.scope_ref
  LEFT JOIN department d ON ds.scope_kind='department' AND d.id=ds.scope_ref
  LEFT JOIN work_package wp ON ds.scope_kind='work_package' AND wp.id=ds.scope_ref
  WHERE ds.withdrawn_at IS NULL AND u.login IN ('U-140','U-121','U-112','U-133','U-104','U-171b')`,
  representative: `SELECT json_build_object(
    'status',(SELECT status FROM user_account WHERE login='U-171b'),
    'link',(SELECT count(*) FROM external_user_link l JOIN user_account u ON u.id=l.user_account_id JOIN client c ON c.id=l.client_id WHERE u.login='U-171b' AND c.code='PHOSPHATE' AND l.offboarded_at IS NULL),
    'clientScope',(SELECT count(*) FROM data_scope ds JOIN user_account u ON u.id=ds.user_account_id WHERE u.login='U-171b' AND ds.scope_kind='client' AND ds.scope_ref=(SELECT id FROM client WHERE code='PHOSPHATE') AND ds.withdrawn_at IS NULL)
  )::text`,
  leaveTiers: `SELECT COALESCE(json_agg(json_build_object('type',lt.code,'fromDay',t.from_day,'toDay',t.to_day,
    'percentage',t.pay_percentage::text,'condition',t.condition_kind,'evidenceRequired',t.condition_evidence_required)
    ORDER BY lt.code,t.sequence),'[]'::json)::text FROM leave_tier t JOIN leave_type lt ON lt.id=t.leave_type_id WHERE lt.code IN ('ANNUAL','SICK')`,
  ssBounds: `SELECT COALESCE(json_agg(json_build_object('from',valid_from::text,'to',valid_to::text,'ceiling',ceiling::text,'floor',floor::text,
    'employeeRate',employee_rate::text,'employerRate',employer_rate::text,'confirmed',confirmed) ORDER BY valid_from),'[]'::json)::text
  FROM ss_wage_bound WHERE valid_from IN (DATE '2025-01-01',DATE '2026-01-01')`,
  reasons: `SELECT COALESCE(json_agg(json_build_object('domain',domain,'code',code) ORDER BY domain,code),'[]'::json)::text
  FROM reason_code WHERE (domain='workflow' AND code LIKE 'RC-W%') OR (domain='overtime_authorization' AND code='OT-01')`,
  settlementCategory: `SELECT COALESCE(json_agg(json_build_object('code',code,'sign',sign::text) ORDER BY code),'[]'::json)::text
  FROM settlement_category WHERE code='PHOS-C16-OTHER-DEDUCTION'`,
  approvalChain: `SELECT COALESCE(json_agg(json_build_object('sequence',st.sequence,'kind',st.station_kind,'role',r.code,
    'external',st.is_external,'holdsSubject',st.holds_subject,'gates',st.gates) ORDER BY st.sequence),'[]'::json)::text
  FROM approval_chain ac JOIN client c ON c.id=ac.scope_ref JOIN approval_station st ON st.chain_id=ac.id JOIN role r ON r.id=st.role_id
  WHERE c.code='PHOSPHATE' AND ac.scope_kind='client' AND ac.valid_from=DATE '2026-07-01'`,
  openingBalances: `SELECT json_build_object('batchStatus',(SELECT status FROM opening_balance_batch WHERE label_ar='PHOS-JUL26-OPENING-02'),
    'plans',(SELECT count(*) FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='PHOS-JUL26-OPENING-02' AND p.status='posted'),
    'advanceAmount',(SELECT amount::text FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='PHOS-JUL26-OPENING-02' AND p.source_ref='PHOS-JUL26-E40-ADV-OPEN'),
    'leaveDays',(SELECT COALESCE(sum(days),0)::text FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='PHOS-JUL26-OPENING-02' AND p.kind='leave_balance'),
    'planValues',(SELECT COALESCE(json_agg(json_build_object('alias',regexp_replace(person.name_ar,'^موظف اختبار ',''),'kind',p.kind,'sourceRef',p.source_ref,'status',p.status,'amount',p.amount::text,'days',p.days::text,'leaveType',lt.code,'hireDate',p.hire_date::text,'installmentsTotal',p.installments_total,'installmentsPosted',p.installments_posted) ORDER BY p.source_ref),'[]'::json) FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id JOIN person ON person.id=p.person_id LEFT JOIN leave_type lt ON lt.id=p.leave_type_id WHERE b.label_ar='PHOS-JUL26-OPENING-02'),
    'advanceInstallments',(SELECT COALESCE(json_agg(json_build_object('sequence',i.sequence,'duePeriod',i.due_period,'amount',i.amount::text,'state',i.state) ORDER BY i.sequence),'[]'::json) FROM opening_balance_installment i JOIN opening_balance_plan p ON p.id=i.plan_id JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='PHOS-JUL26-OPENING-02' AND p.source_ref='PHOS-JUL26-E40-ADV-OPEN'),
    'controlTotals',(SELECT COALESCE(json_agg(json_build_object('key',m.key,'unit',m.unit,'controlValue',m.control_value::text,'systemValue',m.system_value::text,'difference',m.difference::text,'status',m.status) ORDER BY m.key),'[]'::json) FROM migration_control_total m JOIN opening_balance_batch b ON b.id=m.batch_id WHERE b.label_ar='PHOS-JUL26-OPENING-02'))::text`,
  importedAttendance: `SELECT count(*)::text FROM attendance_record WHERE entry_date >= DATE '2026-07-01' AND entry_date < DATE '2026-08-01'`,
}
const configValues: Record<string, unknown> = {}
for (const [key, sql] of Object.entries(keyQueries)) {
  const value = query(sql, `snapshot-key-${key}`)
  configValues[key] = key === 'importedAttendance' ? Number(value) : JSON.parse(value)
}
if (migrationHead !== 1191) throw new Error(`Snapshot migration head ${migrationHead} does not match required head 1191.`)
if (configValues.importedAttendance !== 0) throw new Error('July attendance is present; Run-02 setup must leave attendance unimported.')
const output = { database: config.expectedDb, migrationHead, rowCounts, configValues }
mkdirSync(path.dirname(path.resolve(outputPath)), { recursive: true, mode: 0o700 })
writeFileSync(path.resolve(outputPath), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`DETERMINISTIC READBACK PASS database=${config.expectedDb} migration=${migrationHead}\n`)
