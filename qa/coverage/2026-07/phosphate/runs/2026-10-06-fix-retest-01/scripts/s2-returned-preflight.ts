// Build under test: b3abd7b17180082ec1988a64c944ee012d85e735
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/auth.js'
import * as t16 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/actions/t16.js'
import * as t2 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/actions/t2.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-06-fix-retest-01'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_pfr_a') throw new Error('S2 preflight requires the guarded DB A clone.')
const buildCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: config.worktree, encoding: 'utf8' }).trim()
const browser = await launchBrowser(config)
const managerContext = await createContext(browser, { config, userId: 'U-140' })
const preparerContext = await createContext(browser, { config, userId: 'U-121' })
try {
  const manager = await loginAs(managerContext, 'U-140', config)
  const inbox = await t16.readInbox(manager, { from: '2026-07-01', to: '2026-07-31' }, { config, evidence: 'none' })
  const preparer = await loginAs(preparerContext, 'U-121', config)
  const readiness = await t2.readDailySheetReadiness(preparer, { date: '2026-07-16', site: 'الفوسفات — الشيدية', department: 'الفوسفات' }, { config, evidence: 'none' })
  const blockerCounts = readiness.blockers.reduce<Record<string, number>>((counts, blocker) => {
    counts[blocker.kind] = (counts[blocker.kind] ?? 0) + 1
    return counts
  }, {})
  const result = {
    buildCommit,
    database: config.expectedDb,
    period: '2026-07',
    actors: { station: 'project_manager', preparer: 'preparer' },
    internalInbox: { returned: { rowCount: inbox.returnedCount, fieldNames: inbox.returned.length ? Object.keys(inbox.returned[0]!) : [] }, waiting: { rowCount: inbox.pendingCount, fieldNames: inbox.pending.length ? Object.keys(inbox.pending[0]!) : [] } },
    candidateDate: { date: '2026-07-16', ready: readiness.ready, blockerCount: readiness.blockers.length, blockerCounts, signDisabled: readiness.signDisabled },
  }
  mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(runDir, 'data/s2-returned-preflight.json'), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify({ returnedCount: inbox.returnedCount, pendingCount: inbox.pendingCount, candidateDate: result.candidateDate })}\n`)
} finally {
  await closeContext(managerContext)
  await closeContext(preparerContext)
  await browser.close()
}
