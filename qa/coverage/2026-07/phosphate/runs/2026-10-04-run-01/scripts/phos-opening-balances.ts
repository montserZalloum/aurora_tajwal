import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/sql.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { e9 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('Opening-balance setup refuses a non-phosphate QA database.')
const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const cohortPath = `${runDir}/calc/ui-cohort.json`
const inventoryPath = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const ruby = `require 'json'; require 'yaml'
cohort=JSON.parse(File.read(ARGV[0]))
employees=YAML.load_file(ARGV[1])['employees']
puts JSON.generate(cohort['employees'].map do |c|
  source=employees.find { |x| x['row']==c['salary_row'] || x['dowam_sheet_row']==c['salary_row'] }
  raise "missing source row #{c['salary_row']}" unless source
  { alias:c['alias'], name_ar:source['name'], salary_row:c['salary_row'] }
end)`
type Employee = { alias: string; name_ar: string; salary_row: number }
const employees = JSON.parse(execFileSync('ruby', ['-e', ruby, cohortPath, inventoryPath], { encoding: 'utf8' })) as Employee[]
const batch = 'PHOS-JUL26-OPENING-01'
const sourceDocumentKey = 'PHOS-JUL26-OPENING'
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
const resultRows: Array<{ stage: string; alias?: string; status: string; httpStatus?: number; errorKind?: string }> = []
const browser = await launchBrowser(config)
const hrContext = await createContext(browser, { config, userId: 'U-133' })
const payrollContext = await createContext(browser, { config, userId: 'U-104' })

function statusOf(result: unknown): number | undefined {
  if (!result || typeof result !== 'object') return undefined
  const value = (result as { status?: unknown }).status
  return typeof value === 'number' ? value : undefined
}
function errorKind(error: unknown): { errorKind: string; httpStatus?: number } {
  let value: unknown = error
  for (let depth = 0; depth < 5 && value instanceof Error; depth += 1) {
    const kind = 'kind' in value && typeof (value as { kind?: unknown }).kind === 'string' ? String((value as { kind: string }).kind) : value.name
    const status = 'status' in value && typeof (value as { status?: unknown }).status === 'number' ? Number((value as { status: number }).status) : undefined
    if (kind !== 'Error') return { errorKind: kind, ...(status ? { httpStatus: status } : {}) }
    value = value.cause
  }
  return { errorKind: error instanceof Error ? error.name : 'UnknownError' }
}
async function attempt(stage: string, action: () => Promise<unknown>, alias?: string): Promise<unknown> {
  try {
    const result = await action()
    const status = statusOf(result)
    const row = { stage, ...(alias ? { alias } : {}), status: status === undefined || status < 400 ? 'done' : 'refused', ...(status !== undefined ? { httpStatus: status } : {}) }
    resultRows.push(row)
    process.stdout.write(`${row.status.toUpperCase()} ${stage}${alias ? ` ${alias}` : ''}${status !== undefined ? ` HTTP ${status}` : ''}\n`)
    return result
  } catch (error) {
    const failure = errorKind(error)
    resultRows.push({ stage, ...(alias ? { alias } : {}), status: 'blocked', ...failure })
    process.stdout.write(`BLOCKED ${stage}${alias ? ` ${alias}` : ''} ${failure.errorKind}${failure.httpStatus ? ` HTTP ${failure.httpStatus}` : ''}\n`)
    return undefined
  }
}

try {
  const hr = await loginAs(hrContext, 'U-133', config)
  const payroll = await loginAs(payrollContext, 'U-104', config)
  const existingCount = Number(readonlyQuery(
    `SELECT count(*)::text FROM opening_balance_batch WHERE label_ar='${batch}'`,
    { name: 'phos-opening-batch-existing', config },
  ).result.trim())
  if (existingCount === 0) await attempt('E-9 open batch', () => e9.openBatch(hr, { asOf: '2026-07-01', label: batch, source: 'customer' }, { config }))
  else process.stdout.write('REUSE E-9 open batch existing labelled batch\n')

  const plans = [
    { alias: 'E18', kind: 'leave_balance' as const, sourceRef: 'PHOS-JUL26-E18-ANNUAL', leaveType: 'إجازة سنوية', days: '14.00' },
    { alias: 'E18', kind: 'leave_balance' as const, sourceRef: 'PHOS-JUL26-E18-SICK', leaveType: 'إجازة مرضية', days: '8.17' },
    { alias: 'E20', kind: 'leave_balance' as const, sourceRef: 'PHOS-JUL26-E20-ANNUAL', leaveType: 'إجازة سنوية', days: '2.75' },
    { alias: 'E20', kind: 'leave_balance' as const, sourceRef: 'PHOS-JUL26-E20-SICK', leaveType: 'إجازة مرضية', days: '7.42' },
    { alias: 'E25', kind: 'leave_balance' as const, sourceRef: 'PHOS-JUL26-E25-ANNUAL', leaveType: 'إجازة سنوية', days: '2.00' },
    { alias: 'E25', kind: 'leave_balance' as const, sourceRef: 'PHOS-JUL26-E25-SICK', leaveType: 'إجازة مرضية', days: '8.17' },
    { alias: 'E39', kind: 'leave_balance' as const, sourceRef: 'PHOS-JUL26-E39-ANNUAL', leaveType: 'إجازة سنوية', days: '12.87' },
    { alias: 'E39', kind: 'leave_balance' as const, sourceRef: 'PHOS-JUL26-E39-SICK', leaveType: 'إجازة مرضية', days: '8.17' },
  ]
  const hirePlans = ['E18', 'E20', 'E25', 'E39', 'E40'].map((alias) => ({
    alias, kind: 'hire_date' as const, sourceRef: `PHOS-JUL26-${alias}-HIREDATE`, hireDate: '2026-07-01',
  }))
  const planResults: Array<{ alias: string; sourceRef: string; result?: unknown }> = []
  function existingPlanCount(sourceRef: string): number {
    return Number(readonlyQuery(
      `SELECT count(*)::text FROM opening_balance_plan WHERE batch_id=(SELECT id FROM opening_balance_batch WHERE label_ar='${batch}' ORDER BY opened_at DESC LIMIT 1) AND source_ref='${sourceRef}' AND status <> 'void'`,
      { name: 'phos-opening-plan-existing', config },
    ).result.trim())
  }
  function currentPlanStatus(sourceRef: string): string {
    return readonlyQuery(
      `SELECT status FROM opening_balance_plan WHERE batch_id=(SELECT id FROM opening_balance_batch WHERE label_ar='${batch}' ORDER BY opened_at DESC LIMIT 1) AND source_ref='${sourceRef}' ORDER BY entered_at DESC LIMIT 1`,
      { name: 'phos-opening-plan-status', config },
    ).result.trim()
  }
  for (const plan of plans) {
    const employee = employees.find((item) => item.alias === plan.alias)
    if (!employee) throw new Error(`missing cohort alias ${plan.alias}`)
    if (existingPlanCount(plan.sourceRef)) {
      resultRows.push({ stage: 'E-9 create leave opening balance', alias: plan.alias, status: 'reused' })
      planResults.push({ alias: plan.alias, sourceRef: plan.sourceRef, result: { status: 200 } })
      process.stdout.write(`REUSE E-9 plan ${plan.alias}\n`)
      continue
    }
    const result = await attempt('E-9 create leave opening balance', () => e9.createPlan(hr, {
      batch, kind: plan.kind, person: employee.name_ar, sourceRef: plan.sourceRef, days: plan.days,
      leaveType: plan.leaveType, contractYearAnchor: '2026-01-01',
      note: 'J13 hours-to-days convention: source opening balance divided by 8 hours/day; anchor set to 2026-01-01 for July 2026 coverage.',
    }, { config }), plan.alias)
    planResults.push({ alias: plan.alias, sourceRef: plan.sourceRef, ...(result ? { result } : {}) })
  }
  for (const plan of hirePlans) {
    const employee = employees.find((item) => item.alias === plan.alias)
    if (!employee) throw new Error(`missing cohort alias ${plan.alias}`)
    if (existingPlanCount(plan.sourceRef)) {
      resultRows.push({ stage: 'E-9 create hire-date opening plan', alias: plan.alias, status: 'reused' })
      planResults.push({ alias: plan.alias, sourceRef: plan.sourceRef, result: { status: 200 } })
      process.stdout.write(`REUSE E-9 hire-date plan ${plan.alias}\n`)
      continue
    }
    const result = await attempt('E-9 create hire-date opening plan', () => e9.createPlan(hr, {
      batch, kind: plan.kind, person: employee.name_ar, sourceRef: plan.sourceRef, hireDate: plan.hireDate,
      note: 'J13 setup convention: onboarding and contract effective date used as the recorded hire date for July coverage; not supplied by the source workbook.',
    }, { config }), plan.alias)
    planResults.push({ alias: plan.alias, sourceRef: plan.sourceRef, ...(result ? { result } : {}) })
  }
  const e40 = employees.find((item) => item.alias === 'E40')
  if (!e40) throw new Error('missing cohort alias E40')
  const advance = existingPlanCount('PHOS-JUL26-E40-ADV-OPEN')
    ? { status: 200 }
    : await attempt('E-9 create advance opening balance', () => e9.createPlan(hr, {
      batch, kind: 'advance_plan', person: e40.name_ar, sourceRef: 'PHOS-JUL26-E40-ADV-OPEN', amount: '3000.0000',
      voucherNo: 'PHOS-JUL26-E40-ADV-OPEN', channel: 'cash', installmentsTotal: '9', installmentsPosted: '5',
      note: 'J15 source balance; synthetic QA voucher reference because the source supplies no voucher identifier or date.',
    }, { config }), 'E40')
  if (existingPlanCount('PHOS-JUL26-E40-ADV-OPEN')) process.stdout.write('REUSE E-9 plan E40\n')
  planResults.push({ alias: 'E40', sourceRef: 'PHOS-JUL26-E40-ADV-OPEN', ...(advance ? { result: advance } : {}) })

  const schedule = ['300.0000','300.0000','400.0000','400.0000','200.0000','400.0000','400.0000','400.0000','200.0000']
  if (advance) await attempt('E-9 edit advance installment schedule', () => e9.setPlanInstallmentAmounts(hr, { batch, sourceRef: 'PHOS-JUL26-E40-ADV-OPEN', amounts: schedule }, { config }), 'E40')

  const allPlans = [
    ...plans.map(({ alias, sourceRef }) => ({ alias, sourceRef })),
    ...hirePlans.map(({ alias, sourceRef }) => ({ alias, sourceRef })),
    { alias: 'E40', sourceRef: 'PHOS-JUL26-E40-ADV-OPEN' },
  ]
  for (const plan of allPlans) {
    const status = currentPlanStatus(plan.sourceRef)
    if (status === 'verified') {
      resultRows.push({ stage: 'E-9 independent plan verification', alias: plan.alias, status: 'reused' })
      continue
    }
    await attempt('E-9 independent plan verification', () => e9.verifyPlan(payroll, {
      batch, sourceRef: plan.sourceRef, note: 'Reviewed against the July 2026 coverage source row and recorded opening balance.',
    }, { config }), plan.alias)
  }

  const controlsResult = await attempt('E-9 supply control totals', () => e9.supplyControlTotals(payroll, {
    batch, controls, suppliedBy: 'July coverage control source', sourceDocumentKey,
  }, { config }))

  const recon = await attempt('E-9 reconciliation', () => e9.reconcileBatch(payroll, { batch }, { config }))
  if (recon && controlsResult) await attempt('E-9 post opening batch', () => e9.postBatch(payroll, {
    batch, reason: 'July 2026 Phosphate coverage opening balances; all source amounts reconciled.',
  }, { config }))

  const readback = readonlyQuery(
    `SELECT COALESCE(json_agg(json_build_object('key',key,'supplied',control_value,'computed',system_value,'difference',difference,'status',status) ORDER BY key),'[]'::json)::text FROM migration_control_total WHERE batch_id=(SELECT id FROM opening_balance_batch WHERE label_ar='${batch}' ORDER BY opened_at DESC LIMIT 1)`,
    { name: 'phos-opening-controls-readback', config },
  ).result.trim()
  let controlRows: unknown = []
  try { controlRows = JSON.parse(readback) } catch { controlRows = [] }
  const safe = {
    database: config.expectedDb,
    batch,
    asOf: '2026-07-01',
    sourceDocumentKey,
    controls: controlRows,
    plans: planResults.map(({ alias, sourceRef, result }) => ({ alias, sourceRef, status: result ? 'entered' : 'blocked' })),
    stages: resultRows,
    conventions: ['annual leave hours/8 to days, rounded to two decimals; year anchor 2026-01-01', 'synthetic QA advance voucher reference; source voucher/date absent'],
  }
  mkdirSync(`${runDir}/data`, { recursive: true })
  writeFileSync(`${runDir}/data/opening-balance-setup.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`OPENING BALANCE SETUP ${JSON.stringify({ plans: planResults.length, controls: Array.isArray(controlRows) ? controlRows.length : 0, stages: resultRows.length })}\n`)
} finally {
  await closeContext(hrContext)
  await closeContext(payrollContext)
  await browser.close()
}
