import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

type World = { persons: Array<{ alias: string; personId: string }> }
const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_cem05_202605' || config.apiPort !== 3600 || config.appPort !== 4773) {
  throw new HarnessError('CONFIGURATION', 'CEM05 2-person readback requires the guarded main DB and ports 3600/4773.')
}

const runDir = config.runDir
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as World
const byAlias = new Map(world.persons.map(person => [person.alias, person]))
const probes = [
  { alias: 'M04', date: '2026-05-04', expectedHours: 16 },
  { alias: 'M01', date: '2026-05-11', expectedHours: 24 },
]
if (world.persons.length !== 60 || probes.some(row => !byAlias.get(row.alias)?.personId)) {
  throw new HarnessError('CONFIGURATION', 'The accepted Cementra world must contain M01 and M04 person IDs.')
}
const q = (value: string) => `'${value.replaceAll("'", "''")}'`
const values = probes.map(row => `(${q(row.alias)}, ${q(byAlias.get(row.alias)!.personId)}, DATE ${q(row.date)}, ${row.expectedHours})`).join(',')
const raw = readonlyQuery(`
  WITH batch AS (
    SELECT ib.id, ib.status, ib.row_count, ib.inserted_count, ib.quarantined_count,
      ib.source_file_name, d.serial, s.name_ar AS site_name
    FROM import_batch ib
    JOIN device d ON d.id=ib.device_id
    JOIN site s ON s.id=d.site_id
    WHERE ib.source_file_name='CEMENTRA-2026-05-SYNTHETIC-2p.xlsx'
      AND d.serial='CEM05-MAY-SYNTH-01'
    ORDER BY ib.imported_at DESC LIMIT 1
  ), probe(alias, person_id, entry_date, expected_hours) AS (VALUES ${values})
  SELECT json_build_object(
    'database', current_database(),
    'batchCount', (SELECT count(*)::int FROM import_batch WHERE source_file_name='CEMENTRA-2026-05-SYNTHETIC-2p.xlsx'),
    'batch', (SELECT json_build_object('id',id,'status',status,'rowCount',row_count,'insertedCount',inserted_count,
      'quarantinedCount',quarantined_count,'sourceFileName',source_file_name,'deviceSerial',serial,'siteName',site_name) FROM batch),
    'eventCounts', (SELECT json_build_object('events',count(*)::int,
      'resolved',count(*) FILTER (WHERE pe.resolution_status='resolved')::int,
      'quarantined',count(*) FILTER (WHERE pe.resolution_status='quarantined')::int)
      FROM punch_event pe WHERE pe.import_batch_id=(SELECT id FROM batch)),
    'pairCounts', (SELECT json_build_object('pairs',count(*)::int,
      'attributed',count(*) FILTER (WHERE pp.person_id IS NOT NULL AND pp.employment_contract_id IS NOT NULL)::int,
      'held',count(*) FILTER (WHERE pp.held_by_item_id IS NOT NULL)::int)
      FROM punch_pair pp WHERE pp.import_batch_id=(SELECT id FROM batch)),
    'dayProbes', COALESCE((SELECT json_agg(json_build_object(
      'alias', pr.alias, 'entryDate', pp.entry_date::text,
      'inAt', to_char(pp.in_at AT TIME ZONE 'Asia/Amman','YYYY-MM-DD HH24:MI:SS'),
      'outAt', to_char(pp.out_at AT TIME ZONE 'Asia/Amman','YYYY-MM-DD HH24:MI:SS'),
      'durationSeconds', pp.duration_seconds, 'crossesMidnight', pp.crosses_midnight,
      'personId', pp.person_id, 'contractId', pp.employment_contract_id,
      'heldByItemId', pp.held_by_item_id,
      'attendanceRows', (SELECT count(*)::int FROM attendance_record ar WHERE ar.person_id=pp.person_id
        AND ar.employment_contract_id=pp.employment_contract_id AND ar.entry_date=pp.entry_date AND NOT ar.voided_by_reattribution),
      'attendance', (SELECT json_build_object('id',ar.id,'deviceSeconds',ar.device_seconds,'payableSeconds',ar.payable_seconds,
        'outOfRoster',ar.out_of_roster) FROM attendance_record ar WHERE ar.person_id=pp.person_id
        AND ar.employment_contract_id=pp.employment_contract_id AND ar.entry_date=pp.entry_date AND NOT ar.voided_by_reattribution LIMIT 1)
    ) ORDER BY pp.entry_date, pp.in_at)
      FROM probe pr JOIN punch_pair pp ON pp.person_id=pr.person_id AND pp.entry_date=pr.entry_date
      WHERE pp.import_batch_id=(SELECT id FROM batch)), '[]'::json)
  )::text
`, { name: 'stage2-cem05-t5-two-person-recovery-readback', config })
const readback = JSON.parse(raw.result.trim()) as {
  database: string
  batchCount: number
  batch: { id: string; status: string; rowCount: number; insertedCount: number; quarantinedCount: number; sourceFileName: string; deviceSerial: string; siteName: string } | null
  eventCounts: { events: number; resolved: number; quarantined: number }
  pairCounts: { pairs: number; attributed: number; held: number }
  dayProbes: Array<{ alias: string; entryDate: string; inAt: string; outAt: string; durationSeconds: number; crossesMidnight: boolean; heldByItemId: string | null; attendanceRows: number; attendance: { id: string; deviceSeconds: number; payableSeconds: number; outOfRoster: boolean } | null }>
}
const annotated = readback.dayProbes.map(row => ({ ...row, expectedHours: probes.find(probe => probe.alias === row.alias)!.expectedHours }))
const problems = annotated.filter(row => row.durationSeconds !== row.expectedHours * 3600
  || row.entryDate !== probes.find(probe => probe.alias === row.alias)!.date
  || row.attendanceRows !== 1 || !row.attendance || row.attendance.deviceSeconds !== row.expectedHours * 3600
  || row.attendance.payableSeconds !== row.expectedHours * 3600 || row.heldByItemId !== null)
if (readback.database !== config.expectedDb || readback.batchCount !== 1 || !readback.batch
  || !['completed', 'completed_with_warnings'].includes(readback.batch.status)
  || readback.batch.rowCount !== 94 || readback.batch.insertedCount !== 94 || readback.batch.quarantinedCount !== 0
  || readback.eventCounts.events !== 94 || readback.pairCounts.pairs !== 47 || readback.pairCounts.attributed !== 47
  || readback.pairCounts.held !== 0 || annotated.length !== 2 || problems.length) {
  throw new HarnessError('DATABASE', `CEM05 2-person import recovery readback mismatch: ${JSON.stringify({ readback, annotated, problems })}.`)
}

const output = {
  database: config.expectedDb,
  sourceFile: 'CEMENTRA-2026-05-SYNTHETIC-2p.xlsx',
  harnessRecovery: 'T-5 committed; the importing script failed while resolving world.person.id after import. This readback uses world.personId; the import was not repeated.',
  batchReadback: readback.batch,
  eventCounts: readback.eventCounts,
  pairCounts: readback.pairCounts,
  readback,
  probes: annotated,
  sqlEvidence: raw.path,
}
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage2-import-2p-cem05.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: output.database, batch: readback.batch, eventCounts: readback.eventCounts, pairCounts: readback.pairCounts, probes: annotated, sqlEvidence: raw.path })}\n`)
