import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t7 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_shut0405_202605' || config.apiPort !== 3650 || config.appPort !== 4823) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 stage 3 T-7 inspection requires the guarded DB and ports 3650/4823.')
}
const runDir = config.runDir
const outputPath = path.join(runDir, 'data/stage3-t7-item-action-review.json')
const queue = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-shut0405-queue-read.json'), 'utf8')) as {
  database: string; items: Array<{ id: string; kind: string; entryDate: string; alias: string | null; evidence?: Record<string, unknown> }>
}
const readiness = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-shut0405-daily-sheet-readiness.json'), 'utf8')) as {
  outcomes: Array<{ date: string; result: string; readiness?: { blockers?: Array<{ alias?: string; kind?: string; resolution?: { href?: string } }> } }>
}
if (queue.database !== config.expectedDb || readiness.outcomes.length !== 35) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 stage 3 T-7 review requires verified stage-2 queue and readiness evidence.')
}
const selected = queue.items.filter(row => row.kind === 'roster_mismatch' || row.kind === 'over_20h_span')
const over24Href = readiness.outcomes.flatMap(row => row.readiness?.blockers ?? [])
  .find(row => row.kind === 'over_24h_person_day' && row.alias === 'S325')?.resolution?.href
const over24Id = over24Href?.match(/[?&]item=([^&]+)/)?.[1]
if (!over24Id) throw new HarnessError('CONFIGURATION', 'S325 FR-ATT-9 review item was not present in the saved readiness details.')
selected.push({ id: over24Id, kind: 'over_24h_person_day', entryDate: '2026-05-10', alias: 'S325', evidence: {} })
const unique = [...new Map(selected.map(row => [row.id, row])).values()]
if (unique.length !== 7 || selected.filter(row => row.kind === 'roster_mismatch').length !== 4) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 stage 3 expected four roster mismatch rows, two >20-hour spans and the S325 >24-hour review item.')
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-SHUT0405-SUPERVISOR' })
const results: Array<Record<string, unknown>> = []
try {
  const page = await loginAs(context, 'QA-SHUT0405-SUPERVISOR', config)
  for (const [index, row] of unique.entries()) {
    const item = await t7.openDeepLinkedItem(page, { id: row.id }, index < 3
      ? { config, evidence: 'shot', evidenceKey: index === 0 ? 'stage3-t7-s237-24h-alert' : index === 1 ? 'stage3-t7-s325-fr-att-9-hold' : 'stage3-t7-roster-mismatch-sample' }
      : { config }) as Record<string, any>
    const controls = await t7.readResolutionControls(page, {}, { config })
    results.push({ id: row.id, expectedKind: row.kind, alias: row.alias, date: row.entryDate,
      returnedKind: item.kind ?? null, status: item.status ?? null,
      admissibleResolutions: Array.isArray(item.admissible_resolutions) ? item.admissible_resolutions : [],
      resolutionRefFields: item.resolution_ref_field ?? {}, resolutionControls: controls,
      evidence: item.evidence ?? row.evidence ?? {} })
  }
} finally {
  await closeContext(context)
  await browser.close()
}
const report = { database: config.expectedDb, actor: 'QA-SHUT0405-SUPERVISOR', readOnly: true,
  reviewedCount: results.length, items: results }
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, JSON.stringify(report, null, 2) + '\n', { mode: 0o600 })
process.stdout.write(JSON.stringify({ database: report.database, actor: report.actor, reviewedCount: report.reviewedCount,
  items: results.map(row => ({ id: row.id, expectedKind: row.expectedKind, alias: row.alias, date: row.date,
    returnedKind: row.returnedKind, admissibleResolutions: row.admissibleResolutions,
    resolutionControls: row.resolutionControls })) }) + '\n')
if (results.length !== 7 || results.some(row => row.expectedKind !== row.returnedKind)) {
  throw new HarnessError('DATABASE', 'SHUT0405 stage 3 T-7 item detail readback was incomplete or mismatched.')
}
