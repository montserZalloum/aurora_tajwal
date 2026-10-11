// Build under test: b3abd7b17180082ec1988a64c944ee012d85e735
// Exercise A-7 empty-schedule and P-5 incomplete-type guards through owning HR screens.
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/auth.js'
import { HarnessError, ProductError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/errors.js'
import * as a7 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/actions/a7.js'
import * as p5 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/actions/p5.js'

const buildCommit = 'b3abd7b17180082ec1988a64c944ee012d85e735'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_pfr_a') throw new Error('S7 UI mutations require guarded DB A.')
const cohort = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01/calc/ui-cohort.json'
const inventory = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const names = JSON.parse(execFileSync('ruby', ['-e', "require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].to_h{|x|y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};[x['alias'],y['name']]})", cohort, inventory], { encoding: 'utf8' })) as Record<string, string>
const personName = names.E40
if (!personName) throw new HarnessError('CONFIGURATION', 'E40 in-memory selector mapping missing.')
const scrub = (value: string) => value.replaceAll(personName, 'E40').replace(/[0-9a-f-]{24,}/gi, '[masked]').replace(/[0-9]{6,}/g, '[masked]')
function errorEvidence(error: unknown): Record<string, unknown> {
  if (error instanceof ProductError) {
    const payload = error.payload && typeof error.payload === 'object' ? error.payload as Record<string, unknown> : {}
    const details = payload.details && typeof payload.details === 'object' ? payload.details as Record<string, unknown> : {}
    const raw = [payload.message_ar, payload.messageAr, payload.message, error.message].find(value => typeof value === 'string') as string | undefined
    return { class: 'product', kind: error.kind, status: error.status ?? null, code: String(payload.code ?? ''), fixLink: typeof details.fix_link === 'string' ? details.fix_link : null, message: scrub(raw ?? '') }
  }
  if (error instanceof HarnessError) return { class: 'harness', kind: error.kind, safeCause: scrub(error.cause instanceof Error ? error.cause.message : '').slice(0, 1000) }
  return { class: 'uncertain', kind: error instanceof Error ? error.name : 'unknown' }
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-133' })
try {
  const page = await loginAs(context, 'U-133', config)
  const types = await a7.readTypes(page, {}, { config })
  const sick = types.types.find(row => row.code === 'SICK')
  if (!sick) throw new HarnessError('CONFIGURATION', 'A-7 SICK fixture is absent.')

  let emptyScheduleSave: Record<string, unknown>
  try {
    const response = await a7.saveTypeTiers(page, { typeCode: 'SICK', tiers: [], replaceExisting: true }, { config })
    emptyScheduleSave = { verdict: 'saved', status: response.status, tierCount: response.tierCount }
  } catch (error) {
    emptyScheduleSave = { verdict: 'refused', ...errorEvidence(error) }
  }

  let createZeroType: Record<string, unknown>
  try {
    const response = await a7.createType(page, {
      code: 'PFQA0', name: 'اختبار إجازة غير مدفوعة صفرية', annualEntitlement: '14',
      accrualRule: 'annual_grant', windowKind: 'per_request', carriesOver: false,
      expiresWithContractYear: false, balanceCap: null, requiresDocument: false,
      directGrant: false, countsTowardRest: false,
      tiers: [{ fromDay: 1, toDay: null, percentage: '0.00', conditionKind: 'none', evidenceRequired: false }],
    }, { config })
    createZeroType = { verdict: 'created', status: response.status }
  } catch (error) {
    createZeroType = { verdict: 'refused', ...errorEvidence(error) }
  }

  let incompleteApproval: Record<string, unknown>
  try {
    const request = await p5.createRequest(page, { person: personName, leaveType: sick.name, from: '2026-10-11' }, { config })
    try {
      const response = await p5.approveRequest(page, { person: personName, requestId: request.requestId, asOf: '2026-10-12' }, { config })
      incompleteApproval = { requestCreated: true, verdict: 'approved', status: response.status }
    } catch (error) {
      incompleteApproval = { requestCreated: true, verdict: 'refused', ...errorEvidence(error) }
    }
  } catch (error) {
    incompleteApproval = { requestCreated: false, verdict: 'request_creation_failed', ...errorEvidence(error) }
  }

  const evidence = { buildCommit, database: config.expectedDb, actorRole: 'HR', alias: 'E40', typeCode: 'SICK', emptyScheduleSave, createZeroType, incompleteApproval }
  writeFileSync(`${config.runDir}/data/s7-final-guards.json`, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify({ buildCommit, database: config.expectedDb, actorRole: 'HR', emptyScheduleSave: (emptyScheduleSave as any).verdict, createZeroType: (createZeroType as any).verdict, incompleteApproval: (incompleteApproval as any).verdict, fixLink: (incompleteApproval as any).fixLink ?? null })}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
