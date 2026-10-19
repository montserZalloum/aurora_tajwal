// Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '@tajwal/e2e/browser'
import { loginAs } from '@tajwal/e2e/auth'
import { loadConfig } from '@tajwal/e2e/config'
import { t2 } from '@tajwal/e2e/actions'

const worktree = '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20'
const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/phosphate-coverage-runs/2026-10-09-e20-july'
const buildCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: worktree, encoding: 'utf8' }).trim()
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e20jul') throw new Error('E20 resolver inspection refuses a non-E20 QA database.')

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-121' })
try {
  const page = await loginAs(context, 'U-121', config)
  const result = await t2.probeReadinessResolutionLinks(page, {
    date: '2026-07-10', site: 'الفوسفات — الشيدية', department: 'الفوسفات',
  }, { config })
  const safe = { build_commit: buildCommit, actor_role: 'department_preparer', date: '2026-07-10', ...result }
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/data/e20-resolver-link-smoke.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(safe)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
