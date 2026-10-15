import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t7 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_shut0405_202605' || config.apiPort !== 3650 || config.appPort !== 4823) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 duration-alert resolution requires the guarded DB and ports 3650/4823.')
}
const runDir = config.runDir
const queue = JSON.parse(readFileSync(path.join(runDir, 'data/stage3-current-open-queue-review.json'), 'utf8')) as {
  database: string; reviewed: Array<{ id: string; databaseKind: string; databaseAlias: string | null; databaseDate: string | null; evidence: Record<string, any>; admissibleResolutions: string[] }>
}
const expected = JSON.parse(readFileSync(path.join(runDir, 'calc/expected.json'), 'utf8')) as {
  employees: Array<{ alias: string; days: Array<{ date: string; hours: string }> }>
}
if (queue.database !== config.expectedDb) throw new HarnessError('CONFIGURATION', 'SHUT0405 expected the latest stage-3 queue review.')
const alerts = queue.reviewed.filter(row => row.databaseKind === 'over_16h_person_day' || row.databaseKind === 'over_24h_person_day')
if (alerts.length !== 5) throw new HarnessError('CONFIGURATION', `Expected four >16-hour alerts and the refreshed S325 >24-hour hold, found ${alerts.length}.`)
for (const item of alerts) {
  if (!item.databaseAlias || !item.databaseDate || !item.admissibleResolutions.includes('acknowledged')) {
    throw new HarnessError('CONFIGURATION', `Duration alert ${item.id} is missing an expected alias/date or no longer offers acknowledgement.`)
  }
  const expectedDay = expected.employees.find(row => row.alias === item.databaseAlias)?.days.find(row => row.date === item.databaseDate)
  const observed = Number(item.evidence.total_actual_seconds ?? item.evidence.duration_seconds) / 3600
  if (!expectedDay || Number(expectedDay.hours) !== observed) {
    throw new HarnessError('DATABASE', `Duration alert ${item.databaseAlias}/${item.databaseDate} does not match REF: ${observed} h.`)
  }
}
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-SHUT0405-SUPERVISOR' })
const outcomes: Array<Record<string, unknown>> = []
try {
  const page = await loginAs(context, 'QA-SHUT0405-SUPERVISOR', config)
  for (const [index, item] of alerts.entries()) {
    const outcome: Record<string, unknown> = { id: item.id, kind: item.databaseKind, alias: item.databaseAlias,
      date: item.databaseDate, hours: Number(item.evidence.total_actual_seconds ?? item.evidence.duration_seconds) / 3600,
      classification: item.databaseAlias === 'S325' ? 'uncertain-synthetic: K-105 long-span input matches REF; acknowledge the synthetic threshold item without changing punches'
        : 'input: long-span input matches REF; acknowledge the expected alert without changing punches', resolution: 'acknowledged' }
    try {
      const detail = await t7.openDeepLinkedItem(page, { id: item.id }, index === alerts.length - 1
        ? { config, evidence: 'shot', evidenceKey: 'stage3-t7-s325-refreshed-fr-att-9-acknowledged' } : { config })
      if (detail.kind !== item.databaseKind || detail.status !== 'open' || !Array.isArray(detail.admissible_resolutions)
        || !detail.admissible_resolutions.includes('acknowledged')) throw new HarnessError('DATABASE', `Queue item ${item.id} changed after review.`)
      const result = await t7.resolveItem(page, { resolution: 'acknowledged' }, { config })
      outcome.httpStatus = result.status
      outcome.response = result.json
    } catch (error) {
      outcome.failure = { name: error instanceof Error ? error.name : 'UnknownError', message: error instanceof Error ? error.message : String(error),
        kind: typeof error === 'object' && error !== null && 'kind' in error ? String((error as { kind: unknown }).kind) : null }
    }
    outcomes.push(outcome)
  }
} finally {
  await closeContext(context)
  await browser.close()
}
const ids = alerts.map(row => `'${row.id.replaceAll("'", "''")}'`).join(',')
const raw = readonlyQuery(`
  SELECT coalesce(json_agg(json_build_object('id',q.id,'kind',q.kind,'status',q.status,'resolution',q.resolution_kind,'resolvedBy',u.login)
    ORDER BY q.id),'[]'::json)::text FROM review_queue_item q LEFT JOIN user_account u ON u.id=q.resolved_by WHERE q.id IN (${ids})
`, { name: 'stage3-shut0405-duration-alert-resolutions-readback', config })
const readback = JSON.parse(raw.result.trim()) as Array<{ id: string; kind: string; status: string; resolution: string; resolvedBy: string }>
const valid = readback.length === alerts.length && readback.every(row => row.status === 'resolved' && row.resolution === 'acknowledged'
  && row.resolvedBy === 'QA-SHUT0405-SUPERVISOR') && outcomes.every(row => !row.failure)
const report = { database: config.expectedDb, actor: 'QA-SHUT0405-SUPERVISOR', resolutions: outcomes, readback, valid, sqlEvidence: raw.path,
  excluded: queue.reviewed.filter(row => row.databaseKind === 'advance_reconciliation_gap').map(row => ({ id: row.id,
    classification: 'input/workflow: one May 60 JOD advance is not yet withheld at audit sequence 2; keep open until settlement recovery is finalized',
    resolutionOffered: row.admissibleResolutions })) }
const outputPath = path.join(runDir, 'data/stage3-duration-alert-resolutions.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(JSON.stringify({ database: report.database, alerts: outcomes.length, resolved: readback.filter(row => row.status === 'resolved').length,
  advanceGapLeftOpen: report.excluded.length, valid }) + '\n')
if (!valid) throw new HarnessError('DATABASE', 'SHUT0405 duration-alert resolutions did not match the requested acknowledged outcomes.')
