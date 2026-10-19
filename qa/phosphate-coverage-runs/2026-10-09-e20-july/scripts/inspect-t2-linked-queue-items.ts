// Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '@tajwal/e2e/browser'
import { loginAs } from '@tajwal/e2e/auth'
import { loadConfig } from '@tajwal/e2e/config'
import { t2, t7 } from '@tajwal/e2e/actions'

const worktree = '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20'
const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/phosphate-coverage-runs/2026-10-09-e20-july'
const buildCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: worktree, encoding: 'utf8' }).trim()
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e20jul') throw new Error('Linked queue inspection refuses a non-E20 QA database.')
const reference = JSON.parse(readFileSync(`${worktree}/docs/self-learning/cohorts/phosphate-2026-07/reference/employees.json`, 'utf8')) as {
  employees: Array<{ alias?: { value?: string }; name?: { value?: string } }>
}
const aliasByName = new Map(reference.employees.flatMap((item) => item.alias?.value && item.name?.value ? [[item.name.value, item.alias.value] as const] : []))
const scopes = ['2026-07-10', '2026-07-12', '2026-07-22', '2026-07-23']
const browser = await launchBrowser(config)
const preparerContext = await createContext(browser, { config, userId: 'U-121' })
const reviewerContext = await createContext(browser, { config, userId: 'U-140' })
try {
  const preparer = await loginAs(preparerContext, 'U-121', config)
  const reviewer = await loginAs(reviewerContext, 'U-140', config)
  const items: Array<Record<string, unknown>> = []
  for (const date of scopes) {
    const readiness = await t2.readDailySheetReadiness(preparer, { date, site: 'الفوسفات — الشيدية', department: 'الفوسفات' }, { config, evidence: 'none' })
    for (const blocker of readiness.blockers) {
      const alias = aliasByName.get(blocker.employee.display_name)
      if (!alias || !['E20', 'E04', 'E05'].includes(alias)) continue
      const rawHref = blocker.resolution?.href ?? ''
      const url = new URL(rawHref, config.appUrl)
      const itemId = url.searchParams.get('item')
      const item: Record<string, unknown> = { alias, date: blocker.day, blockerKind: blocker.kind, routePath: url.pathname }
      if (itemId) {
        try {
          const detail = await t7.openItem(reviewer, { id: itemId }, { config, evidence: 'none' })
          const evidence = detail.evidence && typeof detail.evidence === 'object' ? detail.evidence as Record<string, unknown> : {}
          item.linkedItem = {
            opens: true,
            kind: detail.kind,
            status: detail.status,
            admissibleResolutions: Array.isArray(detail.admissible_resolutions) ? detail.admissible_resolutions : [],
            resolutionControls: await t7.readResolutionControls(reviewer, {}, { config, evidence: 'none' }),
            evidence: Object.fromEntries(['duration_seconds', 'entry_date', 'unauthorised_seconds', 'policy', 'policy_note'].filter((key) => evidence[key] !== undefined).map((key) => [key, evidence[key]])),
          }
        } catch (error) {
          const candidate = error as { kind?: unknown; status?: unknown; name?: unknown }
          item.linkedItem = {
            opens: false,
            errorKind: typeof candidate.kind === 'string' ? candidate.kind : typeof candidate.name === 'string' ? candidate.name : 'UnknownError',
            ...(typeof candidate.status === 'number' ? { httpStatus: candidate.status } : {}),
          }
        }
      } else {
        item.linkedItem = { opens: null, note: 'T-2 resolver uses a screen route without a queue item key.' }
      }
      items.push(item)
    }
  }
  const result = { build_commit: buildCommit, actors: [{ alias: 'U-121', role: 'department_preparer' }, { alias: 'U-140', role: 'project_manager_reviewer' }], items }
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/data/t2-linked-queue-items.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result)}\n`)
} finally {
  await closeContext(preparerContext)
  await closeContext(reviewerContext)
  await browser.close()
}
