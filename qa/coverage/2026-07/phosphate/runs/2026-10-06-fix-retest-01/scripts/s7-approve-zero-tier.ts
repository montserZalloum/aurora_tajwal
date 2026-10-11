// Build under test: b3abd7b17180082ec1988a64c944ee012d85e735
// Reuse the already-created E40 request after the A-7 zero-tier configuration is visible.
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/auth.js'
import { HarnessError, ProductError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/errors.js'
import * as p5 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/actions/p5.js'

const buildCommit = 'b3abd7b17180082ec1988a64c944ee012d85e735'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_pfr_a') throw new Error('S7 UI mutation requires guarded DB A.')
const cohort = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01/calc/ui-cohort.json'
const inventory = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const names = JSON.parse(execFileSync('ruby', ['-e', "require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].to_h{|x|y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};[x['alias'],y['name']]})", cohort, inventory], { encoding: 'utf8' })) as Record<string, string>
const personName = names.E40
if (!personName) throw new HarnessError('CONFIGURATION', 'E40 in-memory selector mapping missing.')
function safeError(error: unknown) {
  if (error instanceof ProductError) {
    const payload = error.payload && typeof error.payload === 'object' ? error.payload as Record<string, unknown> : {}
    const details = payload.details && typeof payload.details === 'object' ? payload.details as Record<string, unknown> : {}
    const raw = [payload.message_ar, payload.messageAr, payload.message, error.message].find(value => typeof value === 'string') as string | undefined
    return { class: 'product', kind: error.kind, status: error.status ?? null, code: String(payload.code ?? ''), fixLink: typeof details.fix_link === 'string' ? details.fix_link : null, message: (raw ?? '').replaceAll(personName, 'E40').replace(/[0-9]{6,}/g, '[masked]') }
  }
  if (error instanceof HarnessError) {
    const cause = error.cause instanceof Error ? error.cause.message : ''
    const safeCause = cause.replaceAll(personName, 'E40').replace(/[0-9a-f-]{24,}/gi, '[masked]').replace(/[0-9]{6,}/g, '[masked]').slice(0, 1200)
    return { class: 'harness', kind: error.kind, safeCause }
  }
  return { class: 'uncertain', kind: error instanceof Error ? error.name : 'unknown' }
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-133' })
try {
  const page = await loginAs(context, 'U-133', config)
  const requests = await p5.readRequests(page, { person: personName, asOf: '2026-10-10' }, { config })
  const candidate = requests.find(request => request.status === 'requested' && request.leaveType.includes('إجازة سنوية'))
  if (!candidate?.requestId) throw new HarnessError('SELECTOR_NOT_FOUND', 'No pending E40 annual leave request is available for the zero-tier approval probe.')
  let approval: Record<string, unknown>
  try {
    const result = await p5.approveRequest(page, { person: personName, requestId: candidate.requestId, asOf: '2026-10-10' }, { config })
    const controls = await p5.inspectRequestActions(page, { person: personName, requestId: candidate.requestId, asOf: '2026-10-10' }, { config })
    approval = {
      verdict: 'approved',
      status: result.status,
      tierApplied: result.tierApplied.map((tier: any) => ({ percentage: tier.pay_percentage ?? tier.pct ?? null, conditionKind: tier.condition_kind ?? null })),
      requestStatus: controls.status,
      cancelControlCount: controls.cancelControlCount,
    }
  } catch (error) {
    approval = { verdict: 'refused_or_harness_error', ...safeError(error) }
  }
  const evidence = { buildCommit, database: config.expectedDb, actorRole: 'HR', alias: 'E40', leaveTypeCode: 'ANNUAL', dateRange: candidate.dateRange, statusBefore: candidate.status, approval }
  writeFileSync(`${config.runDir}/data/s7-zero-tier-approval.json`, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify({ buildCommit, database: config.expectedDb, actorRole: 'HR', alias: 'E40', statusBefore: candidate.status, approval })}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
