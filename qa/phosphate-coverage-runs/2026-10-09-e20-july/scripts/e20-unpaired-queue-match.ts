// Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '@tajwal/e2e/browser'
import { loginAs } from '@tajwal/e2e/auth'
import { loadConfig } from '@tajwal/e2e/config'
import { t6, t7 } from '@tajwal/e2e/actions'

const worktree = '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20'
const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/phosphate-coverage-runs/2026-10-09-e20-july'
const buildCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: worktree, encoding: 'utf8' }).trim()
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e20jul') throw new Error('E20 unpaired queue match refuses a non-E20 QA database.')
const reference = JSON.parse(readFileSync(`${worktree}/docs/self-learning/cohorts/phosphate-2026-07/reference/employees.json`, 'utf8')) as {
  employees: Array<{ alias?: { value?: string }; name?: { value?: string } }>
}
const displayName = reference.employees.find((item) => item.alias?.value === 'E20')?.name?.value
if (!displayName) throw new Error('E20 source reference unavailable for in-memory T-6 selector.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })

try {
  const page = await loginAs(context, 'U-140', config)
  const eventPersonIds = new Set<string>()
  for (const date of ['2026-07-10', '2026-07-12', '2026-07-23']) {
    const punches = await t6.readPunchesForPersonDay(page, { alias: displayName, date }, { config })
    for (const row of punches.rows as Array<Record<string, unknown>>) {
      if (typeof row.person_id === 'string') eventPersonIds.add(row.person_id)
    }
  }
  const queue = await t7.listQueueByKind(page, { kind: 'unpaired_punch', siteCode: 'PH-001', siteName: 'الفوسفات — الشيدية' }, { config })
  const matches = queue.rows.filter((row) => {
    const serialized = JSON.stringify(row)
    return serialized.includes(displayName) || [...eventPersonIds].some((id) => serialized.includes(id))
  })
  const result = {
    build_commit: buildCommit,
    actor_role: 'project_manager_reviewer',
    kind: 'unpaired_punch',
    siteItemCount: queue.rows.length,
    e20MatchedItemCount: matches.length,
    matchedItems: matches.map((row) => {
      const subject = row.subject_ref && typeof row.subject_ref === 'object' ? row.subject_ref as Record<string, unknown> : {}
      return {
        alias: 'E20', status: row.status,
        subjectFieldNames: Object.keys(subject).sort(),
        julyDateValues: Object.fromEntries(Object.entries(subject).filter(([, value]) => typeof value === 'string' && /^2026-07-/.test(value))),
      }
    }),
  }
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/data/e20-unpaired-queue-match.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
