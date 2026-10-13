import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_cemo_202607' || config.apiPort !== 3590 || config.appPort !== 4763) {
  throw new HarnessError('CONFIGURATION', 'CEMO attendance readback requires the guarded DB and 3590/4763 stack.')
}
const world = JSON.parse(readFileSync(path.join(config.runDir, 'system/world-wc.json'), 'utf8')) as {
  contracts: Array<{ id: string; sourceContractId: string; contractKey: string; alias: string; contractRole: string; jobTitle: string; payRate: string; siteId: string }>
  persons: Array<{ id: string; alias: string; jobNumber: string; name: string }>
}
const siteId = String(world.contracts[0]?.siteId ?? '')
if (!siteId) throw new HarnessError('CONFIGURATION', 'Stage-1 world readback has no site ID.')
const raw = readonlyQuery(`
  SELECT json_build_object(
    'database',current_database(),
    'rows',COALESCE((SELECT json_agg(json_build_object(
        'id',ar.id,'personId',ar.person_id,'contractId',ar.employment_contract_id,
        'date',ar.entry_date::text,'deviceSeconds',ar.device_seconds,'payableSeconds',ar.payable_seconds,
        'outOfRoster',ar.out_of_roster,'acceptedBy',ar.out_of_roster_accepted_by,
        'acceptedAt',ar.out_of_roster_accepted_at,'voidedByReattribution',ar.voided_by_reattribution,
        'punchPairId',ar.punch_pair_id
      ) ORDER BY ar.entry_date,p.master_job_number,ar.employment_contract_id)
      FROM attendance_record ar JOIN person p ON p.id=ar.person_id
      WHERE ar.site_id='${siteId.replaceAll("'", "''")}' AND ar.entry_date>=DATE '2026-07-01' AND ar.entry_date<DATE '2026-08-01'), '[]'::json),
    'pairs',COALESCE((SELECT json_agg(json_build_object(
        'id',pp.id,'personId',pp.person_id,'contractId',pp.employment_contract_id,
        'date',pp.entry_date::text,'inAt',to_char(pp.in_at AT TIME ZONE 'Asia/Amman','YYYY-MM-DD HH24:MI:SS'),
        'outAt',to_char(pp.out_at AT TIME ZONE 'Asia/Amman','YYYY-MM-DD HH24:MI:SS'),
        'durationSeconds',pp.duration_seconds,'heldByItemId',pp.held_by_item_id,
        'workCode',(SELECT pe.work_code FROM punch_event pe WHERE pe.id=pp.in_event_id AND pe.punched_at=pp.in_event_punched_at)
      ) ORDER BY pp.entry_date,pp.in_at,p.master_job_number)
      FROM punch_pair pp JOIN person p ON p.id=pp.person_id
      WHERE pp.entry_date>=DATE '2026-07-01' AND pp.entry_date<DATE '2026-08-01'
        AND EXISTS (SELECT 1 FROM employment_contract ec WHERE ec.id=pp.employment_contract_id AND ec.site_id='${siteId.replaceAll("'", "''")}')), '[]'::json)
  )::text
`, { name: 'stage3-cemo-import-attendance-and-pairs', config }).result.trim()
const report = JSON.parse(raw) as { database: string; rows: Array<Record<string, unknown> & { personId: string; contractId: string }>; pairs: Array<Record<string, unknown> & { personId: string; contractId: string | null }> }
if (report.database !== config.expectedDb) throw new HarnessError('DATABASE', `CEMO attendance readback got ${report.database}.`)
const people = new Map(world.persons.map(person => [person.id, person]))
const contracts = new Map(world.contracts.flatMap(contract => [[contract.id, contract] as const, [contract.sourceContractId, contract] as const]))
const annotate = <T extends { personId: string; contractId: string | null }>(rows: T[]) => rows.map(row => {
  const person = people.get(row.personId)
  const contract = row.contractId ? contracts.get(row.contractId) : null
  return { ...row, alias: person?.alias ?? null, contractKey: contract?.contractKey ?? null, rateJodPerHour: contract?.payRate ?? null }
})
const attendance = annotate(report.rows)
const pairs = annotate(report.pairs)
const output = {
  database: report.database,
  source: 'Read-only attendance_record and active punch_pair readback after full import and before additional T-7/T-2 decisions.',
  attendanceCount: attendance.length,
  pairCount: pairs.length,
  attendance,
  pairs,
}
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/stage3-attendance-before-queue-decisions.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: output.database, attendanceCount: output.attendanceCount, pairCount: output.pairCount, c12Jul27: attendance.filter(row => row.alias === 'C12' && row.date === '2026-07-27'), c07Jul3: attendance.filter(row => row.alias === 'C07' && row.date === '2026-07-03') })}\n`)
