// Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '@tajwal/e2e/browser'
import { loginAs } from '@tajwal/e2e/auth'
import { loadConfig } from '@tajwal/e2e/config'
import { t7 } from '@tajwal/e2e/actions'

const worktree = '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20'
const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/phosphate-coverage-runs/2026-10-09-e20-july'
const buildCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: worktree, encoding: 'utf8' }).trim()
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e20jul') throw new Error('T-7 kind read refuses a non-E20 QA database.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
try {
  const page = await loginAs(context, 'U-140', config)
  const queue = await t7.listQueueByKind(page, { kind: 'unpaired_punch', siteCode: 'PH-001', siteName: 'الفوسفات — الشيدية' }, { config, evidence: 'none' })
  const availableKinds = (queue.kinds as unknown[]).map((value) => {
    if (typeof value === 'string') return { code: value }
    if (!value || typeof value !== 'object') return { type: typeof value }
    const row = value as Record<string, unknown>
    const strings = Object.fromEntries(Object.entries(row).filter(([key, item]) => /kind|code|key/i.test(key) && typeof item === 'string'))
    const counts = Object.fromEntries(Object.entries(row).filter(([key, item]) => /count|total|open/i.test(key) && typeof item === 'number'))
    return { fields: Object.keys(row).sort(), ...strings, ...counts }
  })
  const output = { build_commit: buildCommit, actor_role: 'project_manager_reviewer', source: 'T-7 listQueueByKind(unpaired_punch).kinds', unpaired_queue_row_count: queue.rows.length, available_kinds: availableKinds }
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/data/e20-t7-kind-catalog.json`, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(output)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
