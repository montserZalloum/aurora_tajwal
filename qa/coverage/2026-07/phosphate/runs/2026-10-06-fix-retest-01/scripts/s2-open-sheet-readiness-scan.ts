// Build under test: b3abd7b17180082ec1988a64c944ee012d85e735
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/auth.js'
import * as t2 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/actions/t2.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-06-fix-retest-01'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_pfr_a') throw new Error('S2 scan requires the guarded DB A clone.')
const buildCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: config.worktree, encoding: 'utf8' }).trim()
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-121' })
try {
  const page = await loginAs(context, 'U-121', config)
  const days: Array<Record<string, unknown>> = []
  for (const date of ['2026-07-01', '2026-07-02', '2026-07-12', '2026-07-16', '2026-07-29', '2026-07-30', '2026-07-31']) {
    const readiness = await t2.readDailySheetReadiness(page, { date, site: 'الفوسفات — الشيدية', department: 'الفوسفات' }, { config, evidence: 'none' })
    const blockerCounts = readiness.blockers.reduce<Record<string, number>>((counts, blocker) => {
      counts[blocker.kind] = (counts[blocker.kind] ?? 0) + 1
      return counts
    }, {})
    days.push({ date, ready: readiness.ready, blockerCount: readiness.blockers.length, blockerCounts, signDisabled: readiness.signDisabled })
  }
  const result = { buildCommit, database: config.expectedDb, actorRole: 'preparer', openSheetDays: days }
  mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(runDir, 'data/s2-open-sheet-readiness-scan.json'), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(days)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
