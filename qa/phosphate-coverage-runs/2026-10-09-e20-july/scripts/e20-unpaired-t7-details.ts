// Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
// Reproduce E20's T-2 → direct T-7 queue link and inspect the real item as U-140.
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
if (config.expectedDb !== 'tajwal_qa_e20jul') throw new Error('E20 queue read refuses a non-E20 QA clone.')
const reference = JSON.parse(readFileSync(`${worktree}/docs/self-learning/cohorts/phosphate-2026-07/reference/employees.json`, 'utf8')) as {
  employees: Array<{ alias?: { value?: string }; name?: { value?: string } }>
}
const e20Name = reference.employees.find((employee) => employee.alias?.value === 'E20')?.name?.value
if (!e20Name) throw new Error('E20 in-memory T-2 match key is unavailable.')
const site = 'الفوسفات — الشيدية'
const department = 'الفوسفات'
const browser = await launchBrowser(config)
const preparerContext = await createContext(browser, { config, userId: 'U-121' })
const reviewerContext = await createContext(browser, { config, userId: 'U-140' })
try {
  const preparer = await loginAs(preparerContext, 'U-121', config)
  const reviewer = await loginAs(reviewerContext, 'U-140', config)
  const items: Array<Record<string, unknown>> = []
  for (const date of ['2026-07-10', '2026-07-12', '2026-07-23']) {
    const readiness = await t2.readDailySheetReadiness(preparer, { date, site, department }, { config, evidence: 'none' })
    const blocker = readiness.blockers.find((item) => item.employee.display_name === e20Name && item.kind === 'unpaired_punch')
    if (!blocker?.resolution?.href) throw new Error(`T-2 did not show E20's linked unpaired punch for ${date}.`)
    const url = new URL(blocker.resolution.href, config.appUrl)
    const itemId = url.searchParams.get('item')
    if (!itemId) throw new Error(`T-2 unpaired-punch link for ${date} did not identify a T-7 item.`)
    const detail = await t7.openDeepLinkedItem(reviewer, { id: itemId }, { config, evidence: 'none' })
    const controls = await t7.readResolutionControls(reviewer, {}, { config, evidence: 'none' })
    const subject = detail.subject_ref && typeof detail.subject_ref === 'object' ? detail.subject_ref as Record<string, unknown> : {}
    const evidence = detail.evidence && typeof detail.evidence === 'object' ? detail.evidence as Record<string, unknown> : {}
    items.push({
      queue_alias: `E20-UNPAIRED-${date.slice(-2)}`,
      alias: 'E20', date,
      kind: detail.kind,
      status: detail.status,
      admissible_resolutions: Array.isArray(detail.admissible_resolutions) ? detail.admissible_resolutions : [],
      visible_controls: controls,
      subject_ref_fields: Object.keys(subject).sort(),
      evidence_fields: Object.keys(evidence).sort(),
      resolution: null,
      decision_reason: 'Imported BioTime IN has no OUT counterpart on this date. Pairing would invent a missing event; discarding the retained source punch is unsupported. Item left open and no E20 event was changed.',
    })
  }
  const output = { build_commit: buildCommit, database: config.expectedDb, actors: ['U-121', 'U-140'], route: 'T-2 readiness direct link → T-7 item deep link', items }
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/data/e20-unpaired-t7-details.json`, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(output)}\n`)
} finally {
  await closeContext(preparerContext)
  await closeContext(reviewerContext)
  await browser.close()
}
