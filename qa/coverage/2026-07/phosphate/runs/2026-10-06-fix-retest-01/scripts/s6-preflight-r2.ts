// Build under test: 856c5c9a234779cbc2426bc833e1d1c2abe7642d
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/auth.js'
import * as p2 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/actions/p2.js'
import * as p11 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/actions/p11.js'
import * as p12 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/actions/p12.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-06-fix-retest-01'
const previousRun = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const cohort = path.join(previousRun, 'calc/ui-cohort.json')
const inventory = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const mappingSource = `require 'json'; require 'yaml'
c=JSON.parse(File.read(ARGV[0])); e=YAML.load_file(ARGV[1])['employees']
puts JSON.generate(c['employees'].map do |x|
  y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']}
  raise 'missing cohort employee source row' unless y
  {alias:x['alias'],name:y['name']}
end)`
const people = JSON.parse(execFileSync('ruby', ['-e', mappingSource, cohort, inventory], { encoding: 'utf8' })) as Array<{ alias: string; name: string }>
const e18 = people.find((person) => person.alias === 'E18')
if (!e18) throw new Error('E18 fixture mapping is unavailable.')

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_pfr2_b') throw new Error('S6 preflight requires the guarded DB B clone.')
const buildCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: config.worktree, encoding: 'utf8' }).trim()
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
const safeError = (error: unknown) => {
  const object = error && typeof error === 'object' ? error as Record<string, unknown> : {}
  const payload = object.payload && typeof object.payload === 'object' ? object.payload as Record<string, unknown> : {}
  return {
    kind: typeof object.kind === 'string' ? object.kind : error instanceof Error ? error.name : 'UnknownError',
    status: typeof object.status === 'number' ? object.status : null,
    code: typeof payload.code === 'string' ? payload.code : null,
  }
}

try {
  const page = await loginAs(context, 'U-104', config)
  await p2.selectPeriod(page, { month: '2026-07', scope: 'الفوسفات' }, { config })
  const runs = await p2.readRuns(page, {}, { config, evidence: 'none' })
  const safeRuns = runs.map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => !/(id|name|person|employee|actor|user|منفذ|اسم)/i.test(key))))
  const latestRun = safeRuns.map((row) => ({ row, sequence: Number(row.sequence) })).filter((entry) => Number.isSafeInteger(entry.sequence)).sort((a, b) => b.sequence - a.sequence)[0]
  if (!latestRun) throw new Error('P-2 showed no July payment run row.')

  const p11Raw = await p11.readReadiness(page, { month: '2026-07', scope: 'الفوسفات' }, { config, evidence: 'none' })
  const approvalStates = p11Raw.approvalBlockers.reduce<Record<string, number>>((counts, blocker) => {
    counts[blocker.state] = (counts[blocker.state] ?? 0) + 1
    return counts
  }, {})
  const p11Before = {
    status: p11Raw.status,
    queueBlockerCount: p11Raw.blockers.length,
    approvalBlockerCount: p11Raw.approvalBlockers.length,
    approvalStates,
    approvalDays: p11Raw.approvalBlockers.map((blocker) => ({ state: blocker.state, entryDate: blocker.entryDate, workerCount: blocker.workerCount, structuralReason: blocker.structuralReason })),
    paymentRunReadiness: p11Raw.paymentRun.replace(/\s+/g, ' ').trim(),
    workflowGate: p11Raw.workflow.replace(/\s+/g, ' ').trim(),
    proposeEnabled: p11Raw.proposeEnabled,
    approveEnabled: p11Raw.approveEnabled,
  }

  const p12Readiness = await p12.readRunReadiness(page, { person: e18.name, month: '2026-07' }, { config, evidence: 'none' })
  const p12Before = { alias: 'E18', ...p12Readiness, readinessText: p12Readiness.readinessText.replaceAll(e18.name, 'E18') }

  const result = {
    buildCommit,
    database: config.expectedDb,
    period: '2026-07',
    scopeCode: 'PHOSPHATE',
    actorRole: 'payroll_accountant',
    p2: { runCount: runs.length, latestSequence: latestRun.sequence, latestRow: latestRun.row, rows: safeRuns },
    p11BeforeFreeze: p11Before,
    p12BeforeFreeze: p12Before,
  }
  mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(runDir, 'data/s6-r2-preflight.json'), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify({ runCount: runs.length, latestSequence: latestRun.sequence, p11BeforeFreeze: { status: p11Before.status, proposeEnabled: p11Before.proposeEnabled, paymentRunReadiness: p11Before.paymentRunReadiness, workflowGate: p11Before.workflowGate }, p12BeforeFreeze: { readinessVisible: p12Before.readinessVisible, assembleEnabled: p12Before.assembleEnabled, settleEnabled: p12Before.settleEnabled } })}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
