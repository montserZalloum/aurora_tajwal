import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { t2 } from '../../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_a') throw new Error('T-2 readiness timing refuses a non-main gx-qa-a database.')
const worktree = resolve(process.env.TAJWAL_E2E_WORKTREE ?? process.cwd())
const runDir = resolve(config.runDir)
const dataDir = resolve(runDir, 'data')
const outDir = resolve(worktree, 'lanes-gx/qa-a/client-approvals')
const dates = Array.from({ length: 31 }, (_, index) => `2026-07-${String(index + 1).padStart(2, '0')}`)
const rows: Array<Record<string, unknown>> = []
const output = resolve(dataDir, 'july-readiness-timed-final.json')
const laneOutput = resolve(outDir, 'gx-a-t2-readiness-timing.json')
function alias(value: unknown): string | null {
  return typeof value === 'string' ? value.match(/E\d{2}/)?.[0] ?? null : null
}
function fail(error: unknown): Record<string, unknown> {
  const outer = error instanceof Error ? error : new Error(String(error))
  return {
    class: error instanceof ProductError ? 'product' : error instanceof HarnessError || outer.name === 'TimeoutError' ? 'harness' : 'uncertain',
    kind: error instanceof ProductError || error instanceof HarnessError ? error.kind : outer.name,
  }
}
function save(): void {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  mkdirSync(outDir, { recursive: true, mode: 0o700 })
  const payload = { case: 'T-2 July readiness action timing', database: config.expectedDb, actorAlias: 'U-121', datesRead: rows.length, dates: rows }
  writeFileSync(output, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 })
  writeFileSync(laneOutput, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 })
  const smoke = rows.filter((row) => row.date === '2026-07-01' || row.date === '2026-07-02')
  writeFileSync(resolve(dataDir, 'gx-a-t2-readiness-action-smoke.json'), `${JSON.stringify({
    case: 'T-2 readiness action locked and blocked smoke', database: config.expectedDb, actorAlias: 'U-121', rows: smoke,
    expectations: {
      '2026-07-01': 'blocked sheet retains visible disabled sign control',
      '2026-07-02': 'completed locked sheet may omit sign control',
    },
  }, null, 2)}\n`, { mode: 0o600 })
}
function summary() {
  const durations = rows.flatMap((row) => typeof row.durationMs === 'number' ? [row.durationMs] : []).sort((a, b) => a - b)
  return {
    datesRead: rows.filter((row) => row.status === 'PASS').length,
    readinessPasses: rows.filter((row) => row.status === 'PASS').length,
    readyDates: rows.filter((row) => row.ready === true).length,
    blockedDates: rows.filter((row) => row.ready === false).length,
    nonPasses: rows.filter((row) => row.status !== 'PASS').length,
    durationsMs: { count: durations.length, median: durations.length ? durations.length % 2 ? durations[(durations.length - 1) / 2] : (durations[durations.length / 2 - 1]! + durations[durations.length / 2]!) / 2 : null, max: durations.length ? Math.max(...durations) : null },
  }
}

const staffPassword = process.env.SEED_DEFAULT_PASSWORD ?? ''
if (!staffPassword) throw new HarnessError('CONFIGURATION', 'Staff seed credential must be configured; value is never logged.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-121' })
try {
  const page = await loginAs(context, 'U-121', config)
  for (const date of dates) {
    const started = performance.now()
    try {
      const value = await t2.readDailySheetReadiness(page, { date, site: 'الفوسفات — الشيدية', department: 'الفوسفات' }, { config })
      const blockerKinds: Record<string, number> = {}
      const aliases = new Set<string>()
      for (const blocker of value.blockers) {
        blockerKinds[blocker.kind] = (blockerKinds[blocker.kind] ?? 0) + 1
        const found = alias(blocker.employee.display_name)
        if (found) aliases.add(found)
      }
      rows.push({ date, status: 'PASS', ready: value.ready, durationMs: Math.round(performance.now() - started), blockerCount: value.blockers.length, blockerKinds, aliases: [...aliases].sort(), signControlPresent: value.signControlPresent, signDisabled: value.signDisabled, panelBlockerCount: value.panelBlockerCount })
    } catch (error) {
      rows.push({ date, status: 'NON_PASS', durationMs: Math.round(performance.now() - started), ...fail(error) })
    }
    save()
  }
  process.stdout.write(`${JSON.stringify(summary())}\n`)
} finally {
  save()
  await closeContext(context)
  await browser.close()
  rmSync(resolve(runDir, 'auth'), { recursive: true, force: true })
}
