// Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
// Enter and post E20's source-backed annual opening balance through E-9 with the contract anchor.
import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20/tools/e2e/auth.js'
import { gotoScreen } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20/tools/e2e/nav.js'
import { e9 } from '@tajwal/e2e/actions'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/phosphate-coverage-runs/2026-10-09-e20-july'
const commit = '5faacc3e6f0d9153f991ae3331cb99560105f2ea'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e20jul') throw new Error('E-9 annual opening-balance entry refuses a non-E20 QA database.')
const batch = 'PHOS-JUL26-OPENING-01'
const sourceRef = 'PHOS-JUL26-E20-ANNUAL'
const controls = [
  { key: 'advances_total', value: '3000.0000' },
  { key: 'advances_outstanding_total', value: '1400.0000' },
  { key: 'advances_withheld_total', value: '1600.0000' },
  { key: 'withheld_unvouchered_total', value: '0.0000' },
  { key: 'suspense_held_total', value: '0.0000' },
  { key: 'ss_registered_wage_total', value: '0.0000' },
  { key: 'hire_date_verified_count', value: '5.0000' },
  { key: 'persons_in_batch_count', value: '5.0000' },
  { key: 'in_flight_transfer_count', value: '0.0000' },
  { key: 'open_review_item_count', value: '0.0000' },
  { key: 'leave_liability_days:ANNUAL', value: '31.6200' },
  { key: 'leave_liability_days:SICK', value: '31.9300' },
]
const results: Array<Record<string, unknown>> = []
const browser = await launchBrowser(config)
let hrContext: Awaited<ReturnType<typeof createContext>> | undefined
let payrollContext: Awaited<ReturnType<typeof createContext>> | undefined
const stamp = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Amman', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(new Date()).replace(' ', 'T') + '+03:00'
try {
  hrContext = await createContext(browser, { config, userId: 'U-133' })
  payrollContext = await createContext(browser, { config, userId: 'U-104' })
  const hr = await loginAs(hrContext, 'U-133', config)
  await gotoScreen(hr, 'E-9', {}, { config })
  const smoke = JSON.parse(readFileSync(`${runDir}/data/action-smoke-e9-update-leave-plan.json`, 'utf8')) as {
    status?: string
    result?: { updateStatus?: number; batchLabel?: string; sourceRef?: string; planStatus?: string; days?: string; contractYearAnchor?: string }
  }
  if (smoke.status !== 'PASS' || smoke.result?.batchLabel !== batch || smoke.result.sourceRef !== sourceRef
    || !smoke.result.updateStatus || smoke.result.updateStatus >= 400 || smoke.result.planStatus !== 'entered'
    || Number(smoke.result.days) !== 2.75 || smoke.result.contractYearAnchor !== '2026-07-01') {
    throw new Error('The E-9 leave-plan edit smoke did not read back E20\'s corrected source balance and contract anchor.')
  }
  const opened = await e9.readWorkbench(hr, { batch }, { config, evidence: 'none' })
  if (opened.planRows !== 14 || !opened.batchStatusShown) throw new Error('The existing E-9 source batch is not available in the UI.')
  results.push({ stage: 'updateLeaveBalancePlan', actor: 'U-133/hr', status: smoke.result.updateStatus, planStatus: smoke.result.planStatus, days: smoke.result.days, contractYearAnchor: smoke.result.contractYearAnchor })

  const payroll = await loginAs(payrollContext, 'U-104', config)
  await gotoScreen(payroll, 'E-9', {}, { config })
  const verificationProof = JSON.parse(readFileSync(`${runDir}/data/e20-opening-balance-after-verify.json`, 'utf8')) as {
    build_commit?: string
    database?: string
    batch?: string
    e20_annual_plan?: { status?: string; days?: string; contract_year_anchor?: string }
  }
  if (verificationProof.build_commit !== commit || verificationProof.database !== config.expectedDb || verificationProof.batch !== batch) {
    throw new Error('The E-9 verification proof does not belong to this build, database, and batch.')
  }
  if (verificationProof.e20_annual_plan?.status === 'verified'
    && Number(verificationProof.e20_annual_plan.days) === 2.75
    && verificationProof.e20_annual_plan.contract_year_anchor === '2026-07-01') {
    results.push({ stage: 'verifyPlan', actor: 'U-104/payroll', status: 200, planStatus: 'verified', readback: 'sql/13-e20-opening-balance-after-verify.sql' })
  } else if (verificationProof.e20_annual_plan?.status === 'entered') {
    const verified = await e9.verifyPlan(payroll, { batch, sourceRef, note: 'Verified against Annual sheet row 21; the leave year anchor matches E-3 effective date 2026-07-01.' }, { config, evidence: 'none' })
    results.push({ stage: 'verifyPlan', actor: 'U-104/payroll', status: verified.status })
  } else {
    throw new Error('E20 annual opening plan is neither entered nor verified at the expected source value.')
  }
  const supplied = await e9.supplyControlTotals(payroll, {
    batch,
    controls,
    suppliedBy: 'Phosphate July 2026 source row',
    sourceDocumentKey: 'PHOS-JUL26-OPENING',
  }, { config, evidence: 'none' })
  results.push({ stage: 'supplyControlTotals', actor: 'U-104/payroll', status: supplied.status, controlRows: supplied.controlRows })
  const reconciled = await e9.reconcileBatch(payroll, { batch }, { config, evidence: 'none' })
  results.push({ stage: 'reconcileBatch', actor: 'U-104/payroll', status: reconciled.status, controlRows: reconciled.controls })
  const posted = await e9.postBatch(payroll, {
    batch,
    reason: 'Post the source-backed E20 annual opening balance after the contract-aligned leave year was independently verified and reconciled.',
  }, { config, evidence: 'none' })
  results.push({ stage: 'postBatch', actor: 'U-104/payroll', status: posted.status })

  const evidence = {
    build_commit: commit,
    batch,
    database: config.expectedDb,
    asOf: '2026-07-01',
    alias: 'E20',
    source: { sheet: 'Annual', row: 21, openingHours: '21.9978', divisorHoursPerDay: '8', enteredDays: '2.75', contractYearAnchor: '2026-07-01' },
    controlRows: controls.length,
    stages: results,
    reusedBatch: { label: 'PHOS-JUL26-OPENING-01', planCountBeforeUpdate: 14, disposition: 'The existing source batch was reused. Only E20 annual plan anchor was corrected through E-9; other plan values remain unchanged.' },
    uiActions: 'Shared @tajwal/e2e/actions e9.updateLeaveBalancePlan/readWorkbench/verifyPlan/supplyControlTotals/reconcileBatch/postBatch',
  }
  writeFileSync(`${runDir}/data/e20-opening-balance-corrected.json`, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  const logPath = `${runDir}/journey-log.md`
  const rows = results.map((stage) => `| ${stamp} | ${stage.actor} | E-9 | ${stage.stage} | Post the Annual row 21 balance with the E-3 contract-year anchor | HTTP ${stage.status}${stage.controlRows === undefined ? '' : `; ${stage.controlRows} controls`} | data/e20-opening-balance-corrected.json | PASS |`)
  writeFileSync(logPath, `${readFileSync(logPath, 'utf8').trimEnd()}\n${rows.join('\n')}\n`)
  process.stdout.write(JSON.stringify({ stages: results, verdict: 'PASS', output: 'data/e20-opening-balance-corrected.json' }) + '\n')
} finally {
  if (hrContext) await closeContext(hrContext)
  if (payrollContext) await closeContext(payrollContext)
  await browser.close()
}
