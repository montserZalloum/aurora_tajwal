import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t7 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_shut0405_202605' || config.apiPort !== 3650 || config.appPort !== 4823) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 stage 3 T-7 resolution requires the guarded DB and ports 3650/4823.')
}
const runDir = config.runDir
const outputPath = path.join(runDir, 'data/stage3-t7-resolution-results.json')
const queueReview = JSON.parse(readFileSync(path.join(runDir, 'data/stage3-t7-item-action-review.json'), 'utf8')) as {
  database: string; items: Array<{ id: string; expectedKind: string; alias: string; date: string; admissibleResolutions: string[]; evidence: Record<string, any> }>
}
const expected = JSON.parse(readFileSync(path.join(runDir, 'calc/expected.json'), 'utf8')) as {
  employees: Array<{ alias: string; hours_by_month: Record<string, string>; days: Array<{ date: string; hours: string }> }>
}
if (queueReview.database !== config.expectedDb || queueReview.items.length !== 7) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 stage 3 resolution requires the seven reviewed queue items.')
}
const expectedByAlias = new Map(expected.employees.map(row => [row.alias, row]))
const classifications = new Map<string, string>()
for (const item of queueReview.items) {
  if (!item.admissibleResolutions.includes('acknowledged')) {
    throw new HarnessError('CONFIGURATION', 'The reviewed queue item no longer offers acknowledgement; no resolution was submitted.')
  }
  const oracle = expectedByAlias.get(item.alias)
  if (!oracle) throw new HarnessError('CONFIGURATION', 'A reviewed queue alias is not in REF expected.json.')
  if (item.expectedKind === 'roster_mismatch') {
    const expectedHours = Number(oracle.hours_by_month[item.date])
    const actualHours = Number(item.evidence.actual_seconds) / 3600
    if (!Number.isFinite(expectedHours) || actualHours !== expectedHours) {
      throw new HarnessError('DATABASE', `T-7 roster mismatch actual does not match REF for ${item.alias}/${item.date}.`)
    }
    classifications.set(item.id, 'input: actual hours match REF; acknowledge the evidenced roster/actual difference without editing punches or assignments')
  } else {
    const day = oracle.days.find(row => row.date === item.date)
    const expectedSeconds = Number(day?.hours) * 3600
    const observedSeconds = Number(item.expectedKind === 'over_24h_person_day'
      ? item.evidence.total_actual_seconds : item.evidence.duration_seconds)
    if (!day || expectedSeconds !== observedSeconds) {
      throw new HarnessError('DATABASE', `T-7 long-span duration does not match REF for ${item.alias}/${item.date}.`)
    }
    classifications.set(item.id, item.alias === 'S325'
      ? 'uncertain-synthetic: K-105 FR-ATT-9 hours match REF; acknowledge the synthetic source item without altering punches'
      : 'uncertain-synthetic: S237 24-hour punch duration matches REF; acknowledge the synthetic alert without altering punches')
  }
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-SHUT0405-SUPERVISOR' })
const results: Array<Record<string, unknown>> = []
try {
  const page = await loginAs(context, 'QA-SHUT0405-SUPERVISOR', config)
  for (const item of queueReview.items) {
    const outcome: Record<string, unknown> = { id: item.id, kind: item.expectedKind, alias: item.alias, date: item.date,
      classification: classifications.get(item.id), resolution: 'acknowledged' }
    try {
      const opened = await t7.openDeepLinkedItem(page, { id: item.id }, { config }) as Record<string, any>
      if (opened.kind !== item.expectedKind || opened.status !== 'open'
        || !Array.isArray(opened.admissible_resolutions) || !opened.admissible_resolutions.includes('acknowledged')) {
        throw new HarnessError('DATABASE', `Queue item ${item.id} changed since the stage-3 review.`)
      }
      const evidenceKey = item.alias === 'S237' ? 'stage3-t7-s237-24h-acknowledged'
        : item.alias === 'S325' ? (item.expectedKind === 'over_24h_person_day' ? 'stage3-t7-s325-fr-att-9-acknowledged' : 'stage3-t7-s325-span-acknowledged')
          : item.expectedKind === 'roster_mismatch' && item.alias === 'S446' ? 'stage3-t7-roster-mismatch-sample-acknowledged' : undefined
      const resolved = await t7.resolveItem(page, { resolution: 'acknowledged' }, evidenceKey
        ? { config, evidence: 'shot', evidenceKey }
        : { config })
      outcome.httpStatus = resolved.status
      outcome.response = resolved.json
    } catch (error) {
      const value = error as { name?: unknown; kind?: unknown; status?: unknown; payload?: unknown }
      outcome.failure = { name: typeof value.name === 'string' ? value.name : 'UnknownError',
        kind: typeof value.kind === 'string' ? value.kind : null,
        status: typeof value.status === 'number' ? value.status : null,
        message: error instanceof Error ? error.message : String(error), payload: value.payload ?? null }
    }
    results.push(outcome)
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const q = (value: string) => "'" + value.replaceAll("'", "''") + "'"
const ids = queueReview.items.map(row => q(row.id)).join(',')
const readbackRaw = readonlyQuery(
  "SELECT json_build_object('database',current_database(),'rows',COALESCE(json_agg(json_build_object('id',q.id,'kind',q.kind,'status',q.status,"
  + "'resolutionKind',q.resolution_kind,'resolutionRef',q.resolution_ref,'resolver',u.login,'resolvedAt',q.resolved_at::text) ORDER BY q.id),'[]'::json))::text "
  + 'FROM review_queue_item q LEFT JOIN user_account u ON u.id=q.resolved_by WHERE q.id IN (' + ids + ')',
  { name: 'stage3-shut0405-t7-resolutions-readback', config },
)
const readback = JSON.parse(readbackRaw.result.trim()) as { database: string; rows: Array<Record<string, unknown>> }
const expectedIds = new Set(queueReview.items.map(row => row.id))
const actualIds = new Set(readback.rows.map(row => String(row.id)))
const mismatches = queueReview.items.flatMap(item => {
  const row = readback.rows.find(value => value.id === item.id)
  return !row || row.status !== 'resolved' || row.resolutionKind !== 'acknowledged' || row.resolver !== 'QA-SHUT0405-SUPERVISOR'
    ? [{ id: item.id, alias: item.alias, kind: item.expectedKind, status: row?.status ?? null, resolutionKind: row?.resolutionKind ?? null, resolver: row?.resolver ?? null }]
    : []
})
const report = { database: config.expectedDb, actor: 'QA-SHUT0405-SUPERVISOR', decisions: results,
  attempted: results.length, readback: readback.rows, readbackCount: readback.rows.length,
  openIdsAbsent: [...expectedIds].every(id => actualIds.has(id)) === false, mismatches, valid: readback.database === config.expectedDb && !mismatches.length,
  sqlEvidence: readbackRaw.path }
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, JSON.stringify(report, null, 2) + '\n', { mode: 0o600 })
process.stdout.write(JSON.stringify({ database: report.database, actor: report.actor, attempted: report.attempted,
  resolved: readback.rows.filter(row => row.status === 'resolved').length, mismatches }) + '\n')
if (!report.valid) throw new HarnessError('DATABASE', 'SHUT0405 stage 3 T-7 resolution readback did not match all seven reviewed items.')
