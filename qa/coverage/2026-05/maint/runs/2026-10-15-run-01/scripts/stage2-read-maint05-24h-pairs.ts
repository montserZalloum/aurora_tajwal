import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t6 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_maint05_202605' || config.apiPort !== 3640 || config.appPort !== 4813) {
  throw new HarnessError('CONFIGURATION', 'MAINT05 named T-6 read path requires the guarded working DB and API/app ports 3640/4813.')
}
const runDir = config.runDir
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world2.json'), 'utf8')) as {
  persons: Array<{ id: string; alias: string; jobNumber: string }>
}
const readiness = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-maint05-daily-sheet-readiness-final.json'), 'utf8')) as {
  outcomes: Array<{ date: string; readiness?: { blockers?: Array<{ kind: string; employee?: { employee_number?: string }; resolution?: { href?: string } }> } }>
}
const blocked = readiness.outcomes.flatMap(outcome => (outcome.readiness?.blockers ?? []).map(blocker => ({ date: outcome.date, ...blocker })))
const expected = [{ alias: 'N37', date: '2026-05-01', jobNumber: '90036' }, { alias: 'N13', date: '2026-05-02', jobNumber: '90012' }]
const byAlias = new Map(world.persons.map(row => [row.alias, row]))
if (blocked.length !== 2 || blocked.some(row => row.kind !== 'over_20h_span') || expected.some(row => {
  const person = byAlias.get(row.alias)
  return !person || person.jobNumber !== row.jobNumber || !blocked.some(item => item.date === row.date && item.employee?.employee_number === row.jobNumber
    && item.resolution?.href?.startsWith(`/attendance/punch-inspector?date=${row.date}&person=`))
})) throw new HarnessError('CONFIGURATION', `T-2 blockers do not match the two expected 24-hour synthetic pairs: ${JSON.stringify(blocked)}.`)

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
const reads: Array<Record<string, unknown>> = []
try {
  const page = await loginAs(context, 'U-140', config)
  for (const [index, row] of expected.entries()) {
    const value = await t6.readPunchesForPersonDay(page, { alias: row.jobNumber, date: row.date }, index === 0
      ? { config, evidence: 'shot', evidenceKey: 'stage2-t6-maint05-n37-24h-pair' }
      : { config, evidence: 'shot', evidenceKey: 'stage2-t6-maint05-n13-24h-pair' })
    reads.push({ alias: row.alias, searchKey: row.jobNumber, jobNumber: row.jobNumber, date: row.date, suggestedRoute: `/attendance/punch-inspector?date=${row.date}&person=${byAlias.get(row.alias)!.id}`,
      rows: value.rows, pairs: value.pairs, totals: value.totals, repairModes: value.repairModes, pairRowButtons: value.pairRowButtons,
      availableInCount: value.availableIn.length, availableOutCount: value.availableOut.length })
  }
} finally { await closeContext(context); await browser.close() }
const report = { database: config.expectedDb, actor: 'U-140 / entity-scoped project manager', routeSource: 'T-2 readiness resolution links',
  classification: 'our_input; the REF synthetic fixture intentionally includes 24-hour spans. T-6 inspection only; no pair was changed.', reads }
const outputPath = path.join(runDir, 'data/stage2-maint05-24h-pair-inspection.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, actor: report.actor, reads: reads.map(row => ({ alias: row.alias, date: row.date, pairs: (row.pairs as unknown[]).length })), outputPath })}\n`)
