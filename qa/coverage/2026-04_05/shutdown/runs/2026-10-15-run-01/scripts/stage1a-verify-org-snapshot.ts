import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
const expectedDb = 'tajwal_qa_shut0405_202605_snap_org'
if (config.expectedDb !== expectedDb || config.apiPort !== 3650 || config.appPort !== 4823) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 org-snapshot verification requires the exact _snap_org database and 3650/4823 lane settings.')
}
const query = (sql: string, name: string) => readonlyQuery(sql, { name: `shut0405-org-snapshot-${name}`, config }).result.trim()
const parse = <T>(raw: string, label: string): T => {
  if (!raw) throw new HarnessError('DATABASE', `SHUT0405 _snap_org returned no ${label}.`)
  return JSON.parse(raw) as T
}
const database = query('SELECT current_database()', 'database')
const migrationHead = Number(query('SELECT max(version)::text FROM schema_migration', 'migration-head'))
const state = parse<Record<string, unknown>>(query(`SELECT json_build_object(
  'client',(SELECT count(*)::int FROM client WHERE id='01M4ZNEWTVX4VN4239X9E5H4E3' AND name_ar='شركة العطارات للتشغيل والصيانة (OMCO)' AND archived_at IS NULL),
  'site',(SELECT count(*)::int FROM site WHERE id='01M4ZNEXMTWPNAVC5Q1CX89F3X' AND name_ar='العطارات — شت داون 2026' AND archived_at IS NULL),
  'department',(SELECT count(*)::int FROM department WHERE id='01M4ZNEYGQS6WY0ZJW5T7KT0K3' AND name_ar='Shutdown' AND closed_on IS NULL),
  'qaAccounts',(SELECT count(*)::int FROM user_account WHERE login LIKE 'QA-SHUT0405-%' AND status='active'),
  'activeSiteRuleSet',(SELECT count(*)::int FROM rule_set WHERE id='01M4ZPFW361WRKTFGDDVXP7HHX' AND status='active' AND effective_from=DATE '2026-04-13'),
  'profile',(SELECT count(*)::int FROM site_profile WHERE id='01M4ZPBGQ97FQ2F5VE2DKW04RQ' AND rule_set_id='01M4ZPBGQ9A8AQP20DHQ6XDYPP'),
  'payCycle',(SELECT count(*)::int FROM pay_cycle WHERE id='01M4ZPK1FYCNXTTF8GR5YWX4G0' AND kind='free_date' AND period_start=DATE '2026-04-13' AND period_end=DATE '2026-05-17' AND end_mode='planned_editable'),
  'payCycleParticipants',(SELECT count(*)::int FROM pay_cycle_participation WHERE pay_cycle_id='01M4ZPK1FYCNXTTF8GR5YWX4G0'),
  'shift',(SELECT count(*)::int FROM shift_type WHERE id='01M4ZQ2K9QF9Y06TVDC2FNAS5A' AND window_start=TIME '07:00' AND window_end=TIME '19:00' AND nominal_seconds=43200),
  'rosterCycle',(SELECT count(*)::int FROM cycle_definition WHERE id='01M4ZQ2M7319B63ZZGKJWXDHGW' AND cycle_length_days=1 AND anchor_date=DATE '2026-04-13'),
  'pattern',(SELECT count(*)::int FROM roster_pattern WHERE id='01M4ZQ2N1SW4BK93BS8ZVQR3MC' AND code='SHUT-12D' AND period_kind='date_range' AND period_start=DATE '2026-04-13' AND period_end=DATE '2026-05-17'),
  'patternWorkDays',(SELECT count(*)::int FROM pattern_day WHERE roster_pattern_id='01M4ZQ2N1SW4BK93BS8ZVQR3MC' AND day_kind='work'),
  'patternAssignments',(SELECT count(*)::int FROM pattern_assignment WHERE roster_pattern_id='01M4ZQ2N1SW4BK93BS8ZVQR3MC'),
  'taxBrackets',(SELECT count(*)::int FROM income_tax_bracket WHERE legal_entity_id='00000000000000000000000000' AND valid_from=DATE '2026-01-01'),
  'ssBounds',(SELECT count(*)::int FROM ss_wage_bound WHERE legal_entity_id='00000000000000000000000000' AND valid_from=DATE '2026-01-01'),
  'holidays',(SELECT count(*)::int FROM holiday h JOIN holiday_calendar hc ON hc.id=h.calendar_id WHERE hc.legal_entity_id='00000000000000000000000000' AND h.date BETWEEN DATE '2026-04-13' AND DATE '2026-05-17'),
  'otReason',(SELECT count(*)::int FROM reason_code WHERE domain='overtime_authorization' AND name_ar='ساعات شت داون فوق 12' AND retired_at IS NULL),
  'approvalChain',(SELECT count(*)::int FROM approval_chain WHERE id='01M4ZPXSPHM4H1GQC1EPN4PBG3' AND scope_kind='client' AND scope_ref='01M4ZNEWTVX4VN4239X9E5H4E3'),
  'dailySheets',(SELECT count(*)::int FROM daily_sheet),
  'device',(SELECT count(*)::int FROM device WHERE serial='SHUT0405-BIO-01' AND site_id='01M4ZNEXMTWPNAVC5Q1CX89F3X' AND retired_at IS NULL),
  'people',(SELECT count(*)::int FROM person),
  'contracts',(SELECT count(*)::int FROM employment_contract),
  'badges',(SELECT count(*)::int FROM person_identifier WHERE kind='client_badge' AND scope_site_id='01M4ZNEXMTWPNAVC5Q1CX89F3X'),
  'workPackages',(SELECT count(*)::int FROM work_package WHERE client_id='01M4ZNEWTVX4VN4239X9E5H4E3'),
  'commercialContracts',(SELECT count(*)::int FROM commercial_contract WHERE client_id='01M4ZNEWTVX4VN4239X9E5H4E3'),
  'advanceBatches',(SELECT count(*)::int FROM advance_request_window WHERE legal_entity_id='00000000000000000000000000')
)::text`, 'state'), 'snapshot state')
const dbInventory = parse<string[]>(query(`SELECT coalesce(json_agg(datname ORDER BY datname),'[]'::json)::text FROM pg_database
  WHERE datname IN ('tajwal_qa_shut0405_202605','tajwal_qa_shut0405_202605_snap_p0','tajwal_qa_shut0405_202605_snap_org',
    'tajwal_qa_shut0405_202605_snap_smoke_actions','tajwal_qa_shut0405_202605_snap_smoke_p9')`, 'database-inventory'), 'database inventory')
const expectedCounts = {
  client: 1, site: 1, department: 1, qaAccounts: 6, activeSiteRuleSet: 1, profile: 1, payCycle: 1, payCycleParticipants: 0,
  shift: 1, rosterCycle: 1, pattern: 1, patternWorkDays: 35, patternAssignments: 0, taxBrackets: 6, ssBounds: 1, holidays: 0,
  otReason: 1, approvalChain: 1, dailySheets: 0, device: 1, people: 0, contracts: 0, badges: 0, workPackages: 0,
  commercialContracts: 0, advanceBatches: 0,
}
const mismatches = Object.entries(expectedCounts).filter(([key, expected]) => Number(state[key]) !== expected)
if (database !== expectedDb || migrationHead !== 1282 || mismatches.length || !dbInventory.includes('tajwal_qa_shut0405_202605')
  || !dbInventory.includes('tajwal_qa_shut0405_202605_snap_p0') || !dbInventory.includes(expectedDb)
  || dbInventory.includes('tajwal_qa_shut0405_202605_snap_smoke_actions') || dbInventory.includes('tajwal_qa_shut0405_202605_snap_smoke_p9')) {
  throw new HarnessError('DATABASE', `SHUT0405 _snap_org verification failed: ${JSON.stringify({ database, migrationHead, mismatches, state, dbInventory })}.`)
}
const outputPath = path.join(config.runDir, 'snapshots', `${expectedDb}.readback.json`)
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify({ database, migrationHead, state, dbInventory, verifiedBy: 'read-only exact-row/count checks' }, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS SHUT0405 _snap_org ${JSON.stringify({ database, migrationHead, dbInventory, state, output: `snapshots/${expectedDb}.readback.json` })}\n`)
