import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p12 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_shut0405_202605' || config.apiPort !== 3650 || config.appPort !== 4823) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 P-12 readiness requires the guarded database and API/app ports 3650/4823.')
}
const runDir = config.runDir
const outputPath = path.join(runDir, 'data/stage3-p12-cycle-readiness.json')
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  people: Array<{ alias: string; masterJobNumber: string }>; cycle: { id: string }
}
const cycleId = world.cycle.id.replaceAll("'", "''")
const beforeRaw = readonlyQuery(`
  SELECT json_build_object('database',current_database(),
    'runs',coalesce((SELECT json_agg(json_build_object('id',id,'sequence',sequence,'versionKind',version_kind,'status',status) ORDER BY sequence,started_at)
      FROM payroll_run WHERE pay_cycle_id='${cycleId}'),'[]'::json),
    'settlements',(SELECT count(*)::int FROM settlement WHERE pay_cycle_id='${cycleId}'))::text
`, { name: 'stage3-shut0405-p12-readiness-preflight', config })
const before = JSON.parse(beforeRaw.result.trim()) as { database: string; runs: Array<{ id: string; sequence: number; versionKind: string; status: string }>; settlements: number }
if (before.database !== config.expectedDb || before.runs.length !== 3
  || before.runs[2]?.sequence !== 3 || before.runs[2]?.versionKind !== 'audit' || before.runs[2]?.status !== 'completed'
  || before.runs.some(run => run.status !== 'completed') || before.settlements !== 0) {
  throw new HarnessError('DATABASE', `P-12 readiness read refused: expected three completed audit runs and no settlements: ${JSON.stringify(before)}.`)
}
const person = world.people.find(row => row.alias === 'S001')
if (!person) throw new HarnessError('CONFIGURATION', 'P-12 readiness probe needs the scoped S001 participant.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-SHUT0405-PAYROLL' })
let readiness: Record<string, unknown>
try {
  const page = await loginAs(context, 'QA-SHUT0405-PAYROLL', config)
  readiness = await p12.readCycleReadiness(page, { person: person.masterJobNumber, cycleId: world.cycle.id }, {
    config, evidence: 'shot', evidenceKey: 'stage3-p12-shut0405-prepayment-cycle-readiness',
  }) as unknown as Record<string, unknown>
  await page.screenshot({ path: path.join(runDir, 'screenshots/stage3-p12-shut0405-prepayment-cycle-readiness.png'), fullPage: true })
} finally {
  await closeContext(context)
  await browser.close()
}
const report = { database: config.expectedDb, actor: 'QA-SHUT0405-PAYROLL', cycleId: world.cycle.id, person: person.alias,
  before, beforeSqlEvidence: beforeRaw.path, readiness, readAt: new Date().toISOString() }
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(report)}\n`)
