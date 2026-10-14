import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { t2 } from '../../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_a') throw new HarnessError('CONFIGURATION', 'gx-a3 readiness refuses a non-main gx-qa-a database.')
const runDir = resolve(config.runDir)
const outDir = resolve('/Users/montaser/projects/corex-customers/tajwal-qa-work/lanes-gx/qa-a3')
const outPath = resolve(runDir, 'data/gx-a3-readiness-after-dispositions.json')
const lanePath = resolve(outDir, 'gx-a3-readiness-after-dispositions.json')
const dates = ['2026-07-01', '2026-07-10', '2026-07-12', '2026-07-15', '2026-07-22', '2026-07-23', '2026-07-27', '2026-07-28', '2026-07-31']
const aliasOf = (value: unknown) => typeof value === 'string' ? value.match(/E\d{2}/)?.[0] ?? null : null
const results: Array<Record<string, unknown>> = []

function save(): void {
  const summary = {
    case: 'Delta 3: U-121 readiness after authorized T-7 fixture dispositions',
    database: config.expectedDb,
    actorAlias: 'U-121',
    datesRead: results.filter((row) => row.status === 'PASS').length,
    readyDates: results.filter((row) => row.status === 'PASS' && row.ready === true).length,
    blockedDates: results.filter((row) => row.status === 'PASS' && row.ready === false).length,
    nonPasses: results.filter((row) => row.status !== 'PASS').length,
    results,
  }
  mkdirSync(resolve(runDir, 'data'), { recursive: true, mode: 0o700 })
  mkdirSync(outDir, { recursive: true, mode: 0o700 })
  const body = `${JSON.stringify(summary, null, 2)}\n`
  writeFileSync(outPath, body, { mode: 0o600 })
  writeFileSync(lanePath, body, { mode: 0o600 })
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-121' })
try {
  const page = await loginAs(context, 'U-121', config)
  for (const date of dates) {
    const started = performance.now()
    try {
      const readiness = await t2.readDailySheetReadiness(page, { date, site: 'الفوسفات — الشيدية', department: 'الفوسفات' }, { config })
      const counts = Object.fromEntries([...new Set(readiness.blockers.map((row) => row.kind))].sort().map((kind) => [kind, readiness.blockers.filter((row) => row.kind === kind).length]))
      results.push({
        date,
        status: 'PASS',
        ready: readiness.ready,
        signControlPresent: readiness.signControlPresent,
        signDisabled: readiness.signDisabled,
        blockerCount: readiness.blockers.length,
        blockerKinds: counts,
        blockers: readiness.blockers.map((blocker) => ({ kind: blocker.kind, alias: aliasOf(blocker.employee.display_name), day: blocker.day })),
        durationMs: Math.round(performance.now() - started),
        ...(date === '2026-07-15' ? { e25NoClockPolicyCheck: readiness.blockers.some((row) => row.kind === 'manual_attendance_missing' && aliasOf(row.employee.display_name) === 'E25') ? 'still-blocked' : 'no-manual-attendance-blocker' } : {}),
      })
    } catch (error) {
      results.push({
        date,
        status: 'NON_PASS',
        class: error instanceof ProductError ? 'product' : error instanceof HarnessError ? 'harness' : 'uncertain',
        kind: error instanceof ProductError || error instanceof HarnessError ? error.kind : error instanceof Error ? error.name : 'UnknownError',
        httpStatus: error instanceof ProductError ? error.status ?? null : null,
        durationMs: Math.round(performance.now() - started),
      })
    }
    save()
  }
} finally {
  save()
  await closeContext(context)
  await browser.close()
}
const summary = { datesRead: results.filter((row) => row.status === 'PASS').length, ready: results.filter((row) => row.status === 'PASS' && row.ready === true).length, blocked: results.filter((row) => row.status === 'PASS' && row.ready === false).length, nonPasses: results.filter((row) => row.status !== 'PASS').length }
process.stdout.write(`${JSON.stringify(summary)}\n`)
if (summary.nonPasses > 0) process.exitCode = 1
