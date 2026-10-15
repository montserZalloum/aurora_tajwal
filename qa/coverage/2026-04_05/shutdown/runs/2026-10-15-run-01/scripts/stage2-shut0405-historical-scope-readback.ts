import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig, assertGuardedDatabase } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_shut0405_202605' || config.apiPort !== 3650 || config.appPort !== 4823) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 historical-scope readback requires the guarded working DB and API/app ports 3650/4823.')
}
const runDir = config.runDir
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  stage1aSetupReadback: { organization: { site: { id: string } }; device: { serial: string } }
}
const siteId = world.stage1aSetupReadback.organization.site.id.replaceAll("'", "''")
const serial = world.stage1aSetupReadback.device.serial.replaceAll("'", "''")
const result = readonlyQuery(`
  SELECT json_build_object(
    'database',current_database(),
    'currentDate',current_date::text,
    'siteContractsInWindow',(SELECT count(*)::int FROM employment_contract ec
      WHERE ec.site_id='${siteId}' AND ec.effective_from<=DATE '2026-05-17'
        AND (ec.effective_to IS NULL OR ec.effective_to>DATE '2026-04-13')),
    'peopleInWindow',(SELECT count(DISTINCT ec.person_id)::int FROM employment_contract ec
      WHERE ec.site_id='${siteId}' AND ec.effective_from<=DATE '2026-05-17'
        AND (ec.effective_to IS NULL OR ec.effective_to>DATE '2026-04-13')),
    'siteContractsEffectiveToday',(SELECT count(*)::int FROM employment_contract ec
      WHERE ec.site_id='${siteId}' AND ec.effective_from<=current_date
        AND (ec.effective_to IS NULL OR current_date<ec.effective_to)),
    'peopleEffectiveToday',(SELECT count(DISTINCT ec.person_id)::int FROM employment_contract ec
      WHERE ec.site_id='${siteId}' AND ec.effective_from<=current_date
        AND (ec.effective_to IS NULL OR current_date<ec.effective_to)),
    'activePairDates',(SELECT COALESCE(json_agg(json_build_object('date',x.entry_date::text,'pairs',x.pairs)
      ORDER BY x.entry_date),'[]'::json) FROM (
        SELECT pp.entry_date,count(*)::int AS pairs FROM punch_pair pp
        JOIN import_batch ib ON ib.id=pp.import_batch_id JOIN device d ON d.id=ib.device_id
        WHERE d.serial='${serial}' AND pp.superseded_by_pair_id IS NULL
          AND pp.entry_date BETWEEN DATE '2026-04-13' AND DATE '2026-05-17'
        GROUP BY pp.entry_date
      ) x),
    'activePairs',(SELECT count(*)::int FROM punch_pair pp JOIN import_batch ib ON ib.id=pp.import_batch_id
      JOIN device d ON d.id=ib.device_id WHERE d.serial='${serial}' AND pp.superseded_by_pair_id IS NULL
      AND pp.entry_date BETWEEN DATE '2026-04-13' AND DATE '2026-05-17'),
    'queueOpen',(SELECT count(*)::int FROM review_queue_item qi WHERE qi.site_id='${siteId}' AND qi.status='open'),
    'sheets',(SELECT count(*)::int FROM daily_sheet ds WHERE ds.site_id='${siteId}'
      AND ds.sheet_date BETWEEN DATE '2026-04-13' AND DATE '2026-05-17')
  )::text
`, { name: 'stage2-shut0405-historical-scope-and-attendance-dates', config })
type HistoricalScopeReadback = {
  database: string; currentDate: string; siteContractsInWindow: number; peopleInWindow: number
  siteContractsEffectiveToday: number; peopleEffectiveToday: number; activePairDates: Array<{ date: string; pairs: number }>
  activePairs: number; queueOpen: number; sheets: number
}
const readback = JSON.parse(result.result.trim()) as HistoricalScopeReadback
if (result.database !== config.expectedDb || readback.database !== config.expectedDb || readback.peopleInWindow !== 41
  || readback.peopleEffectiveToday !== 0 || readback.activePairs !== 640 || readback.sheets !== 0) {
  throw new HarnessError('DATABASE', `SHUT0405 historical-scope readback did not match the imported p0: ${JSON.stringify(readback)}.`)
}
const report: HistoricalScopeReadback & { interpretation: string; sqlEvidence: string } = { ...readback,
  interpretation: 'The site has a historical contract population for the shutdown window and no currently effective contracts on the run date; A-17 person-day picker uses current site membership.',
  sqlEvidence: result.path }
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage2-shut0405-historical-scope-readback.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, currentDate: report.currentDate, siteContractsInWindow: report.siteContractsInWindow,
  peopleInWindow: report.peopleInWindow, siteContractsEffectiveToday: report.siteContractsEffectiveToday,
  peopleEffectiveToday: report.peopleEffectiveToday, activePairs: report.activePairs, attendanceDates: report.activePairDates?.length ?? 0, sqlEvidence: report.sqlEvidence })}\n`)
