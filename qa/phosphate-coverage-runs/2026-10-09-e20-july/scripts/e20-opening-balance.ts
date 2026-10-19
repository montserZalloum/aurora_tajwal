// Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
// Record E20's source-backed annual opening balance through the E-9 UI. The source cohort
// file is read only in memory to resolve alias E20; no person name or identifier is saved.
import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20/tools/e2e/auth.js'
import { e9 } from '@tajwal/e2e/actions'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/phosphate-coverage-runs/2026-10-09-e20-july'
const commit = '5faacc3e6f0d9153f991ae3331cb99560105f2ea'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e20jul') throw new Error('E-9 opening balance refuses a non-E20 QA database.')
const cohort = JSON.parse(readFileSync('/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20/docs/self-learning/cohorts/phosphate-2026-07/reference/employees.json', 'utf8')) as { employees?: Array<{ alias: { value: string }; name?: { value: string } }> }
const subject = cohort.employees?.find((row) => row.alias.value === 'E20')?.name?.value
if (!subject) throw new Error('The alias-only cohort reference could not resolve E20 for the UI picker.')

const batch = 'E20 JUL26 OPENING'
const sourceRef = 'PHOS-JUL26-E20-ANNUAL'
const sourceDocumentKey = 'PHOS-JUL26-E20-ANNUAL'
const result: Record<string, unknown> = {
  build_commit: commit,
  database: config.expectedDb,
  batchLabel: batch,
  asOf: '2026-07-01',
  actorPath: ['U-133/hr create', 'U-104/payroll verify, reconcile and post'],
  source: { sheet: 'Annual', row: 21, openingHours: '21.9978', dayDivisorHours: '8', enteredOpeningDays: '2.75', rounding: 'two decimal places per the existing Phosphate opening-balance procedure', contractYearAnchor: '2026-01-01' },
  controls: [
    { key: 'advances_total', value: '0.0000' },
    { key: 'advances_outstanding_total', value: '0.0000' },
    { key: 'advances_withheld_total', value: '0.0000' },
    { key: 'withheld_unvouchered_total', value: '0.0000' },
    { key: 'suspense_held_total', value: '0.0000' },
    { key: 'ss_registered_wage_total', value: '0.0000' },
    { key: 'hire_date_verified_count', value: '0.0000' },
    { key: 'persons_in_batch_count', value: '1.0000' },
    { key: 'in_flight_transfer_count', value: '0.0000' },
    { key: 'open_review_item_count', value: '0.0000' },
    { key: 'leave_liability_days:ANNUAL', value: '2.7500' },
  ],
  stages: [] as Array<Record<string, unknown>>,
}

function save(): void {
  writeFileSync(`${runDir}/data/e20-opening-balance-ui.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
}
function safeError(error: unknown): Record<string, unknown> {
  if (!(error instanceof Error)) return { kind: 'UnknownError' }
  const value = error as Error & { kind?: string; status?: number; payload?: unknown }
  const payload = typeof value.payload === 'object' && value.payload !== null ? value.payload as Record<string, unknown> : {}
  return {
    kind: value.kind ?? value.name,
    ...(value.status === undefined ? {} : { httpStatus: value.status }),
    ...(typeof payload.code === 'string' ? { code: payload.code } : {}),
    ...(typeof payload.message_ar === 'string' ? { messageAr: payload.message_ar } : {}),
  }
}

const browser = await launchBrowser(config)
let hrContext: Awaited<ReturnType<typeof createContext>> | undefined
let payrollContext: Awaited<ReturnType<typeof createContext>> | undefined
const stamp = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Amman', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(new Date()).replace(' ', 'T') + '+03:00'
try {
  hrContext = await createContext(browser, { config, userId: 'U-133' })
  payrollContext = await createContext(browser, { config, userId: 'U-104' })
  const hr = await loginAs(hrContext, 'U-133', config)
  const payroll = await loginAs(payrollContext, 'U-104', config)
  const opened = await e9.openBatch(hr, { asOf: '2026-07-01', label: batch, source: 'customer' }, { config, evidence: 'none' })
  ;(result.stages as Array<Record<string, unknown>>).push({ stage: 'openBatch', actor: 'U-133/hr', status: opened.status })
  save()
  const plan = await e9.createPlan(hr, {
    batch,
    kind: 'leave_balance',
    person: subject,
    sourceRef,
    leaveType: 'إجازة سنوية',
    days: '2.75',
    contractYearAnchor: '2026-01-01',
    note: 'Annual!AJ21 source balance 21.9978 hours converted at 8 hours per leave day and rounded to 2 decimal days per the existing Phosphate opening-balance procedure; annual opening balance for July 2026.',
  }, { config, evidence: 'none' })
  ;(result.stages as Array<Record<string, unknown>>).push({ stage: 'createPlan', actor: 'U-133/hr', status: plan.status, kind: plan.kind })
  save()
  const verified = await e9.verifyPlan(payroll, { batch, sourceRef, note: 'Verified against Annual sheet row 21 opening balance; E20 only.' }, { config, evidence: 'none' })
  ;(result.stages as Array<Record<string, unknown>>).push({ stage: 'verifyPlan', actor: 'U-104/payroll', status: verified.status })
  save()
  const supplied = await e9.supplyControlTotals(payroll, {
    batch,
    controls: result.controls as Array<{ key: string; value: string }>,
    suppliedBy: 'Phosphate July 2026 source row',
    sourceDocumentKey,
  }, { config, evidence: 'none' })
  ;(result.stages as Array<Record<string, unknown>>).push({ stage: 'supplyControlTotals', actor: 'U-104/payroll', status: supplied.status, controlRows: supplied.controlRows })
  save()
  const reconciled = await e9.reconcileBatch(payroll, { batch }, { config, evidence: 'none' })
  ;(result.stages as Array<Record<string, unknown>>).push({ stage: 'reconcileBatch', actor: 'U-104/payroll', status: reconciled.status, controlRows: reconciled.controls })
  save()
  const posted = await e9.postBatch(payroll, { batch, reason: 'Post the source-backed E20 annual leave opening balance for July 2026 after independent verification and control reconciliation.' }, { config, evidence: 'none' })
  ;(result.stages as Array<Record<string, unknown>>).push({ stage: 'postBatch', actor: 'U-104/payroll', status: posted.status })
  save()
  const logPath = `${runDir}/journey-log.md`
  const rows = (result.stages as Array<Record<string, unknown>>).map((stage) => `| ${stamp} | ${stage.actor} | E-9 | ${stage.stage} | Record and post the Annual row 21 opening leave balance through the opening-balance workflow | HTTP ${stage.status}; ${stage.stage === 'reconcileBatch' ? `${stage.controlRows} control rows reconciled` : 'UI action completed'} | data/e20-opening-balance-ui.json | PASS |`)
  writeFileSync(logPath, `${readFileSync(logPath, 'utf8').trimEnd()}\n${rows.join('\n')}\n`)
  process.stdout.write(JSON.stringify({ stages: result.stages, verdict: 'PASS', output: 'data/e20-opening-balance-ui.json' }) + '\n')
} catch (error) {
  result.failure = safeError(error)
  save()
  process.stdout.write(JSON.stringify({ stages: result.stages, failure: result.failure, output: 'data/e20-opening-balance-ui.json' }) + '\n')
  process.exitCode = 1
} finally {
  if (hrContext) await closeContext(hrContext)
  if (payrollContext) await closeContext(payrollContext)
  await browser.close()
}
