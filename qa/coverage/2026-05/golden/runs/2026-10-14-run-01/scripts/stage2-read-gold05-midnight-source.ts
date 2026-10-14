import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gold05_202605' || config.apiPort !== 3630 || config.appPort !== 4803) {
  throw new HarnessError('CONFIGURATION', 'GOLD05 midnight source read requires the guarded DB and API/app ports 3630/4803.')
}
const runDir = config.runDir
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  scope: { site: { id: string }; department: { id: string } }
  persons: Array<{ alias: string; id: string; jobNumber: string }>
}
const aliases = ['D06', 'D08', 'D09']
const ids = world.persons.filter(person => aliases.includes(person.alias)).map(person => `'${person.id.replaceAll("'", "''")}'`).join(',')
if (aliases.length !== 3 || world.persons.filter(person => aliases.includes(person.alias)).length !== 3) {
  throw new HarnessError('CONFIGURATION', 'Midnight source read requires the three readiness-linked Golden aliases.')
}
const siteId = world.scope.site.id.replaceAll("'", "''")
const departmentId = world.scope.department.id.replaceAll("'", "''")
const raw = readonlyQuery(`
  SELECT json_build_object('database',current_database(),
    'records',COALESCE(json_agg(json_build_object('alias',p.master_job_number,'personId',p.id,'contractId',ar.employment_contract_id,
      'entryDate',ar.entry_date::text,'deviceSeconds',ar.device_seconds,'payableSeconds',ar.payable_seconds,'outOfRoster',ar.out_of_roster,
      'rosterDayKind',dc.roster_day_kind,'actualSeconds',dc.actual_seconds,'basicSeconds',dc.basic_seconds,'overtimeSeconds',dc.overtime_seconds,
      'restDaySeconds',dc.rest_day_seconds,'holidaySeconds',dc.holiday_seconds,'phAllowanceSeconds',dc.ph_allowance_seconds,
      'midnightSplitApplied',dc.midnight_split_applied,'midnightSplitSource',dc.midnight_split_source,
      'reviewItems',COALESCE((SELECT json_agg(json_build_object('id',qi.id,'kind',qi.kind,'status',qi.status,'evidence',qi.evidence)
        ORDER BY qi.id) FROM review_queue_item qi WHERE qi.kind='midnight_ph_choice'
          AND qi.subject_ref->>'attendance_record_id'=ar.id),'[]'::json),
      'pairs',COALESCE((SELECT json_agg(json_build_object('id',pp.id,'entryDate',pp.entry_date::text,
        'inAt',to_char(pp.in_at AT TIME ZONE 'Asia/Amman','YYYY-MM-DD HH24:MI:SS'),
        'outAt',to_char(pp.out_at AT TIME ZONE 'Asia/Amman','YYYY-MM-DD HH24:MI:SS'),
        'durationSeconds',pp.duration_seconds,'crossesMidnight',pp.crosses_midnight)
        ORDER BY pp.in_at) FROM punch_pair pp WHERE pp.person_id=ar.person_id
          AND pp.employment_contract_id=ar.employment_contract_id AND pp.entry_date=ar.entry_date
          AND pp.held_by_item_id IS NULL AND pp.superseded_by_pair_id IS NULL),'[]'::json))
      ORDER BY p.master_job_number,ar.entry_date),'[]'::json))::text
  FROM attendance_record ar JOIN person p ON p.id=ar.person_id
    LEFT JOIN day_classification dc ON dc.attendance_record_id=ar.id
  WHERE ar.person_id IN (${ids}) AND ar.site_id='${siteId}' AND ar.department_id='${departmentId}'
    AND ar.entry_date IN (DATE '2026-05-29',DATE '2026-05-30') AND NOT ar.voided_by_reattribution
`, { name: 'stage2-gold05-midnight-source-readback', config })
const readback = JSON.parse(raw.result.trim()) as { database: string; records: Array<Record<string, any>> }
if (readback.database !== config.expectedDb || readback.records.length !== 6) {
  throw new HarnessError('DATABASE', `Expected six D06/D08/D09 person-day source records: ${JSON.stringify({ database: readback.database, count: readback.records.length })}.`)
}
const report = { database: config.expectedDb, aliases, dates: ['2026-05-29', '2026-05-30'], readback: readback.records,
  classification: 'Read-only source check for the readiness-linked BR-5a items; compare actual pair bounds with punches/README.md and the sidecar.', sqlEvidence: raw.path }
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage2-gold05-midnight-source.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, records: readback.records.map(row => ({ alias: row.alias,
  entryDate: row.entryDate, deviceHours: Number(row.deviceSeconds) / 3600, rosterDayKind: row.rosterDayKind, pairs: row.pairs,
  midnightSplitApplied: row.midnightSplitApplied, midnightSplitSource: row.midnightSplitSource })), sqlEvidence: raw.path })}\n`)
