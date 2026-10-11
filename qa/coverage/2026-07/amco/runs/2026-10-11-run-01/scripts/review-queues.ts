import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t6, t7 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607_r2' || config.apiPort !== 3560 || config.appPort !== 4733) {
  throw new Error('AMCO T-6/T-7 review requires the guarded working DB and 3560/4733 stack.')
}
const runDir = config.runDir
const registered = JSON.parse(readFileSync(path.join(runDir, 'data/registered-people.json'), 'utf8')) as Array<{ alias: string; personId: string; jobNumber: string }>
const a01 = registered.find((person) => person.alias === 'A01')
if (!a01) throw new Error('AMCO T-6 read-back cannot find A01 in the alias map.')
const siteId = readonlyQuery("SELECT id FROM site WHERE code='AMCO-HK-SITE'", { name: 'amco-t7-site-id', config }).result.trim()
if (!siteId) throw new Error('AMCO T-7 read-back cannot find the stage-1 site.')

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
let t6Sample: Awaited<ReturnType<typeof t6.readPunchesForPersonDay>>
let t7Overview: Awaited<ReturnType<typeof t7.readQueueOverview>>
try {
  const page = await loginAs(context, 'U-140', config)
  t6Sample = await t6.readPunchesForPersonDay(page, { alias: a01.jobNumber, date: '2026-07-01' }, {
    config, evidence: 'shot', evidenceKey: 'stage2-t6-a01-july-01',
  })
  t7Overview = await t7.readQueueOverview(page, { siteId }, {
    config, evidence: 'shot', evidenceKey: 'stage2-t7-queue-overview',
  })
} finally {
  await closeContext(context)
  await browser.close()
}

const queueKinds = t7Overview!.kinds
const queueSummary = queueKinds.map((value) => {
  const row = value as Record<string, unknown>
  return {
    kind: String(row.kind ?? row.code ?? ''),
    count: Number(row.open_count ?? row.count ?? row.total ?? 0),
    overdue: Number(row.overdue_count ?? 0),
    detectorShipped: row.detector_shipped ?? null,
  }
})
const openItems = t7Overview!.rows.filter((row) => row.status !== 'resolved')
const queueReadbackRaw = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('id',id,'kind',kind,'status',status,'subject_ref',subject_ref)
           ORDER BY kind,id), '[]'::json)
    FROM review_queue_item
   WHERE site_id=(SELECT id FROM site WHERE code='AMCO-HK-SITE')
     AND status='open'
`, { name: 'amco-t7-open-queue-readback', config }).result.trim()
const queueSql = JSON.parse(queueReadbackRaw) as Array<Record<string, unknown>>

const actualPunchesRaw = readonlyQuery(`
  SELECT json_build_object(
    'events', count(*),
    'paired_events', count(*) FILTER (WHERE EXISTS (
      SELECT 1 FROM punch_pair pp
       WHERE (pp.in_event_id=pe.id AND pp.in_event_punched_at=pe.punched_at)
          OR (pp.out_event_id=pe.id AND pp.out_event_punched_at=pe.punched_at)
    )),
    'quarantined_events', count(*) FILTER (WHERE pe.resolution_status='quarantined'),
    'unresolved_sightings', (SELECT count(*) FROM unresolved_badge_sighting WHERE device_serial='AMCO-SYNTH-01' AND status='open')
  )
    FROM punch_event pe
   WHERE pe.device_serial='AMCO-SYNTH-01'
`, { name: 'amco-t6-punch-state-readback', config }).result.trim()
const actualPunches = JSON.parse(actualPunchesRaw) as Record<string, number>
const attendanceRecordsRaw = readonlyQuery(`
  SELECT json_build_object(
    'records', count(*),
    'pair_linked_records', count(*) FILTER (WHERE punch_pair_id IS NOT NULL),
    'friday_records', count(*) FILTER (WHERE EXTRACT(DOW FROM entry_date)=5),
    'friday_out_of_roster', count(*) FILTER (WHERE EXTRACT(DOW FROM entry_date)=5 AND out_of_roster),
    'friday_unaccepted', count(*) FILTER (WHERE EXTRACT(DOW FROM entry_date)=5 AND out_of_roster AND out_of_roster_accepted_by IS NULL),
    'out_of_roster_unaccepted', count(*) FILTER (WHERE out_of_roster AND out_of_roster_accepted_by IS NULL),
    'source_counts', (SELECT COALESCE(json_object_agg(source_flag, n), '{}'::json) FROM (
      SELECT source_flag, count(*)::int AS n FROM attendance_record WHERE entry_date >= DATE '2026-07-01' AND entry_date < DATE '2026-08-01' GROUP BY source_flag
    ) s)
  )
    FROM attendance_record
   WHERE site_id=(SELECT id FROM site WHERE code='AMCO-HK-SITE')
     AND entry_date >= DATE '2026-07-01' AND entry_date < DATE '2026-08-01'
`, { name: 'amco-attendance-records-july-readback', config }).result.trim()
const attendanceRecords = JSON.parse(attendanceRecordsRaw) as Record<string, unknown>

const output = {
  t6Sample: {
    alias: 'A01', jobNumber: a01.jobNumber, date: t6Sample!.date,
    eventCount: t6Sample!.rows.length, pairCount: t6Sample!.pairs.length,
    availableIn: t6Sample!.availableIn.length, availableOut: t6Sample!.availableOut.length,
    totals: t6Sample!.totals,
  },
  t7: {
    kinds: queueSummary,
    uiKinds: t7Overview!.uiKinds,
    selectedKind: t7Overview!.selectedKind,
    site: t7Overview!.site,
    listRowsReturned: t7Overview!.rows.length,
    listTotalRowCount: t7Overview!.total_row_count,
    listTotals: t7Overview!.totals,
    openRowsReturned: openItems.length,
    openSqlRows: queueSql,
  },
  databaseReadback: actualPunches,
  attendanceRecords,
}
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/review-queues.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`AMCO T-6/T-7 queue read ${JSON.stringify({ t6Sample: output.t6Sample, t7Kinds: queueSummary.length, uiKinds: t7Overview!.uiKinds.length, selectedKind: t7Overview!.selectedKind, openSqlRows: queueSql.length, databaseReadback: actualPunches, attendanceRecords })}\n`)
