import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { e9 } from '../../../../../../../tools/e2e/actions/index.js'

type MoneyCell = { value: string | null; source?: { sheet: string; cell: string } }
type RefContract = { salary_row: number; salary_money_columns: Record<string, MoneyCell> }
type RefEmployee = { alias: string; contracts: RefContract[] }
type RegisteredPerson = { alias: string; jobNumber: string }
type AdvancePlanInput = {
  alias: string
  balance: 'current' | 'old'
  jobNumber: string
  sourceRef: string
  voucherNo: string
  principal: string
  amounts: string[]
  source: string
}

const config = loadConfig()
const runDir = config.runDir
const scriptDir = path.join(runDir, 'scripts')
const expectedDb = 'tajwal_qa_cemo_202607'
const batch = 'CEMO-OTHER-JUL26-ADV'
const hireDate = '2026-01-01'
const hireDateReason = 'QA placeholder — hire date is a client input (Cementra Other July 2026 coverage)'
const sourceDocumentKey = 'CEMO-OTHER-JUL26-ADV-CONVENTION'
const advanceAliasInputs = ['C01', 'C06', 'C07'] as const
const hireAliasInputs = ['C01', 'C06', 'C07'] as const

if (config.expectedDb !== expectedDb || config.apiPort !== 3590 || config.appPort !== 4763) {
  throw new Error('E-9 CEMO opening advances require the guarded working database on ports 3590/4763.')
}
const registered = JSON.parse(readFileSync(path.join(runDir, 'data/registered-people.json'), 'utf8')) as RegisteredPerson[]
const people = new Map(registered.map((person) => [person.alias, person]))
const source = JSON.parse(readFileSync(path.resolve(runDir, '../../reference/employees.json'), 'utf8')) as { employees: RefEmployee[] }
const inputEmployees = new Map(source.employees.map((employee) => [employee.alias, employee]))
const amount = (value: string | null | undefined, label: string): string => {
  if (value === null || value === undefined || value.trim() === '') throw new Error(`Missing REF amount for ${label}.`)
  const numeric = Number(value)
  if (!Number.isFinite(numeric) || numeric <= 0) throw new Error(`Invalid positive REF amount for ${label}: ${value}.`)
  return numeric.toFixed(4)
}
const sourceCell = (alias: string, row: number, column: string): { value: string | null; label: string } => {
  const employee = inputEmployees.get(alias)
  const contract = employee?.contracts.find((item) => item.salary_row === row)
  const cell = contract?.salary_money_columns[column]
  if (!employee || !contract || !cell) throw new Error(`Missing REF SALARY!${column}${row} for ${alias}.`)
  return { value: cell.value, label: cell.source?.cell ?? `SALARY!${column}${row}` }
}
const registeredPerson = (alias: string): RegisteredPerson => {
  const person = people.get(alias)
  if (!person?.jobNumber) throw new Error(`Registered job number is missing for ${alias}.`)
  return person
}

// These inputs implement the user's CONVENTION ADV. Old principal is the old
// SALARY BM recovery plus BQ; current principal equals July SALARY BL recovery.
const currentPlans: AdvancePlanInput[] = [
  (() => {
    const cell = sourceCell('C01', 28, 'BL')
    const value = amount(cell.value, `C01 ${cell.label}`)
    if (value !== '100.0000') throw new Error(`C01 current advance differs from the CEMO ruling: ${value}.`)
    return { alias: 'C01', balance: 'current', jobNumber: registeredPerson('C01').jobNumber, sourceRef: 'ADV-C01-CURRENT', voucherNo: 'CEMO-ADV-C01-CURRENT', principal: value, amounts: [value], source: `${cell.label} (current balance and July installment)` }
  })(),
  (() => {
    const cell = sourceCell('C06', 41, 'BL')
    const value = amount(cell.value, `C06 ${cell.label}`)
    if (value !== '50.0000') throw new Error(`C06 current advance differs from the CEMO ruling: ${value}.`)
    return { alias: 'C06', balance: 'current', jobNumber: registeredPerson('C06').jobNumber, sourceRef: 'ADV-C06-CURRENT', voucherNo: 'CEMO-ADV-C06-CURRENT', principal: value, amounts: [value], source: `${cell.label} (current balance and July installment)` }
  })(),
  (() => {
    const cell = sourceCell('C07', 35, 'BL')
    const value = amount(cell.value, `C07 ${cell.label}`)
    if (value !== '300.0000') throw new Error(`C07 current advance differs from the CEMO ruling: ${value}.`)
    return { alias: 'C07', balance: 'current', jobNumber: registeredPerson('C07').jobNumber, sourceRef: 'ADV-C07-CURRENT', voucherNo: 'CEMO-ADV-C07-CURRENT', principal: value, amounts: [value], source: `${cell.label} (current balance and July installment)` }
  })(),
]
const oldPlans: AdvancePlanInput[] = [
  ...(['C06', 'C07'] as const).map((alias) => {
    const row = alias === 'C06' ? 34 : 35
    const recovery = sourceCell(alias, row, 'BM')
    const oldPrincipal = sourceCell(alias, row, 'BQ')
    const installment = amount(recovery.value, `${alias} ${recovery.label}`)
    const extra = amount(oldPrincipal.value, `${alias} ${oldPrincipal.label}`)
    const principal = (Number(installment) + Number(extra)).toFixed(4)
    if (installment !== '100.0000' || extra !== '125.0000' || principal !== '225.0000') {
      throw new Error(`${alias} old advance differs from the CEMO ruling: ${installment} + ${extra} = ${principal}.`)
    }
    return {
      alias, balance: 'old', jobNumber: registeredPerson(alias).jobNumber,
      sourceRef: `ADV-${alias}-OLD`, voucherNo: `CEMO-ADV-${alias}-OLD`, principal,
      amounts: ['100.0000', '100.0000', '25.0000'],
      source: `${recovery.label} (July installment 100) + ${oldPrincipal.label} (old principal 125)`,
    }
  }),
]
const plans = [...currentPlans, ...oldPlans]
const totalPrincipal = plans.reduce((sum, plan) => sum + Number(plan.principal), 0).toFixed(4)
if (plans.length !== 5 || totalPrincipal !== '900.0000') throw new Error('CEMO CONVENTION ADV plan count or total is not five / 900 JOD.')

const hireReadback = JSON.parse(readFileSync(path.join(runDir, 'data/stage1-e2-hire-dates.json'), 'utf8')) as {
  database: string; hire_date: string; reason: string; succeeded: string[]
}
if (hireReadback.database !== expectedDb || hireReadback.hire_date !== hireDate || hireReadback.reason !== hireDateReason
  || hireAliasInputs.some((alias) => !hireReadback.succeeded.includes(alias))) {
  throw new Error('E-9 requires the exact E-2 CEMO hire-date placeholder saved first for C01, C06, and C07.')
}

function guardUi(): void {
  execFileSync('bash', [path.join(scriptDir, 'guard-db.sh'), '--api', '--app'], { stdio: 'inherit', env: process.env })
}
const query = (sql: string, name: string) => readonlyQuery(sql, { name: `cemo-e9-${name}`, config }).result.trim()
function readOne(sql: string, name: string): string {
  const value = query(sql, name)
  if (!value) throw new Error(`E-9 readback ${name} returned no row.`)
  return value
}
function count(sql: string, name: string): number {
  const value = Number(readOne(sql, name))
  if (!Number.isFinite(value)) throw new Error(`E-9 readback ${name} was not numeric.`)
  return value
}
async function act<T>(label: string, actor: string, run: () => Promise<T>): Promise<T> {
  guardUi()
  process.stdout.write(`START ${label} actor=${actor}\n`)
  const value = await run()
  const status = value && typeof value === 'object' ? (value as { status?: unknown }).status : undefined
  if (typeof status === 'number' && (status < 200 || status >= 300)) throw new Error(`${label} returned HTTP ${status}.`)
  process.stdout.write(`PASS ${label} actor=${actor}\n`)
  return value
}
function esc(value: string): string { return value.replaceAll("'", "''") }

if (count("SELECT count(*) FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.year_month='2026-07'", 'before-july-run-count') !== 0) {
  throw new Error('E-9 CEMO advance setup refuses after a July payroll run exists.')
}
const batchCount = count(`SELECT count(*) FROM opening_balance_batch WHERE label_ar='${esc(batch)}'`, 'batch-count')
if (batchCount > 1) throw new Error('E-9 CEMO batch label is not unique; refusing to guess.')

const browser = await launchBrowser(config)
const hrContext = await createContext(browser, { config, userId: 'U-133' })
const payrollContext = await createContext(browser, { config, userId: 'U-104' })
try {
  const hr = await loginAs(hrContext, 'U-133', config)
  const payroll = await loginAs(payrollContext, 'U-104', config)
  if (batchCount === 0) {
    await act('E-9 open CEMO July advance batch', 'U-133 / HR', () => e9.openBatch(hr, {
      asOf: '2026-07-01', label: batch, source: 'customer',
    }, { config, evidence: 'shot', evidenceKey: 'stage1-e9-cemo-opening-batch' }))
  }
  if (count(`SELECT count(*) FROM opening_balance_batch WHERE label_ar='${esc(batch)}' AND as_of_date=DATE '2026-07-01' AND control_source='customer'`, 'batch-open-readback') !== 1) {
    throw new Error('E-9 CEMO opening batch readback did not match its July date and customer source.')
  }

  for (const alias of hireAliasInputs) {
    const person = registeredPerson(alias)
    if (readOne(`SELECT hire_date::text FROM person WHERE master_job_number='${esc(person.jobNumber)}' AND archived_at IS NULL`, `hire-date-${alias}`) !== hireDate) {
      throw new Error(`E-9 refuses because the E-2 hire date for ${alias} is not ${hireDate}.`)
    }
    const sourceRef = `CEMO-HIRE-${alias}`
    const existing = count(`SELECT count(*) FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='${esc(batch)}' AND p.source_ref='${esc(sourceRef)}' AND p.status<>'void'`, `hire-plan-${alias}-count`)
    if (existing > 1) throw new Error(`E-9 has duplicate CEMO hire-date plans for ${alias}.`)
    if (!existing) {
      await act(`E-9 record labelled E-2 hire-date placeholder ${alias}`, 'U-133 / HR', () => e9.createPlan(hr, {
        batch, kind: 'hire_date', person: person.jobNumber, sourceRef, hireDate,
        note: `CONVENTION: ${hireDate} is the labelled QA placeholder saved through E-2 before E-9; not the client-confirmed actual hire date. Reason: ${hireDateReason}.`,
      }, { config }))
    }
    const raw = readOne(`SELECT json_build_object('status',p.status,'hire_date',p.hire_date::text)::text
      FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='${esc(batch)}' AND p.source_ref='${esc(sourceRef)}'`, `hire-plan-${alias}-readback`)
    const plan = JSON.parse(raw) as { status: string; hire_date: string }
    if (plan.hire_date !== hireDate) throw new Error(`E-9 hire-date plan does not match the E-2 readback for ${alias}.`)
    if (plan.status === 'entered') {
      await act(`E-9 independently verify labelled hire-date placeholder ${alias}`, 'U-104 / payroll accountant', () => e9.verifyPlan(payroll, {
        batch, sourceRef, note: 'Verified against the saved E-2 QA placeholder; not an actual client-provided hire date.',
      }, { config }))
    } else if (plan.status !== 'verified' && plan.status !== 'posted') {
      throw new Error(`E-9 CEMO hire-date plan for ${alias} has unexpected state ${plan.status}.`)
    }
  }

  for (const [index, plan] of plans.entries()) {
    const existing = count(`SELECT count(*) FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='${esc(batch)}' AND p.source_ref='${esc(plan.sourceRef)}' AND p.status<>'void'`, `advance-plan-${plan.sourceRef}-count`)
    if (existing > 1) throw new Error(`E-9 has duplicate CEMO advance plans for ${plan.sourceRef}.`)
    if (!existing) {
      await act(`E-9 create ${plan.balance} advance plan ${plan.alias}`, 'U-133 / HR', () => e9.createPlan(hr, {
        batch, kind: 'advance_plan', person: plan.jobNumber, sourceRef: plan.sourceRef, voucherNo: plan.voucherNo,
        amount: plan.principal, installmentsTotal: String(plan.amounts.length), installmentsPosted: '0',
        note: `CONVENTION ADV: ${plan.balance} principal ${plan.principal} JOD from ${plan.source}; installment amounts ${plan.amounts.join(' / ')} JOD starting July 2026. ${plan.voucherNo} is a QA source marker, not an external voucher.`,
      }, { config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1-e9-cemo-first-advance-plan' } : {}) }))
    }
    const scheduleSql = `SELECT COALESCE(json_agg(json_build_object('amount',i.amount::text,'due_period',i.due_period,'sequence',i.sequence) ORDER BY i.sequence),'[]'::json)::text
      FROM opening_balance_installment i JOIN opening_balance_plan p ON p.id=i.plan_id JOIN opening_balance_batch b ON b.id=p.batch_id
      WHERE b.label_ar='${esc(batch)}' AND p.source_ref='${esc(plan.sourceRef)}'`
    const currentSchedule = JSON.parse(readOne(scheduleSql, `schedule-${plan.sourceRef}-before`)) as Array<{ amount: string; due_period: string; sequence: number }>
    if (currentSchedule.length !== plan.amounts.length || plan.amounts.some((value, scheduleIndex) => Number(currentSchedule[scheduleIndex]?.amount) !== Number(value))) {
      await act(`E-9 set installment schedule ${plan.sourceRef}`, 'U-133 / HR', () => e9.setPlanInstallmentAmounts(hr, {
        batch, sourceRef: plan.sourceRef, amounts: plan.amounts,
      }, { config, ...(index === 0 ? { evidence: 'shot', evidenceKey: 'stage1-e9-cemo-installment-schedule' } : {}) }))
    }
    const checkedSchedule = JSON.parse(readOne(scheduleSql, `schedule-${plan.sourceRef}-after`)) as Array<{ amount: string; due_period: string; sequence: number }>
    const expectedPeriods = plan.amounts.map((_, scheduleIndex) => `2026-${String(7 + scheduleIndex).padStart(2, '0')}`)
    if (checkedSchedule.length !== plan.amounts.length
      || plan.amounts.some((value, scheduleIndex) => Number(checkedSchedule[scheduleIndex]?.amount) !== Number(value)
        || checkedSchedule[scheduleIndex]?.sequence !== scheduleIndex + 1
        || checkedSchedule[scheduleIndex]?.due_period !== expectedPeriods[scheduleIndex])) {
      throw new Error(`E-9 CEMO installment schedule differs for ${plan.sourceRef}: ${JSON.stringify(checkedSchedule)}`)
    }
    const status = readOne(`SELECT p.status FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='${esc(batch)}' AND p.source_ref='${esc(plan.sourceRef)}'`, `advance-status-${plan.sourceRef}`)
    if (status === 'entered') {
      await act(`E-9 independently verify ${plan.sourceRef}`, 'U-104 / payroll accountant', () => e9.verifyPlan(payroll, {
        batch, sourceRef: plan.sourceRef,
        note: `Verified against the user-authorized CEMO CONVENTION ADV and ${plan.source}; no external voucher is claimed.`,
      }, { config }))
    } else if (status !== 'verified' && status !== 'posted') {
      throw new Error(`E-9 CEMO advance plan ${plan.sourceRef} has unexpected state ${status}.`)
    }
  }

  const totals = [
    { key: 'advances_total', value: totalPrincipal }, { key: 'advances_outstanding_total', value: totalPrincipal },
    { key: 'advances_withheld_total', value: '0.0000' }, { key: 'withheld_unvouchered_total', value: '0.0000' },
    { key: 'suspense_held_total', value: '0.0000' }, { key: 'ss_registered_wage_total', value: '0.0000' },
    { key: 'hire_date_verified_count', value: '3.0000' }, { key: 'persons_in_batch_count', value: '3.0000' },
    { key: 'in_flight_transfer_count', value: '0.0000' }, { key: 'open_review_item_count', value: '0.0000' },
  ]
  const matchedControls = count(`SELECT count(*) FROM migration_control_total m JOIN opening_balance_batch b ON b.id=m.batch_id WHERE b.label_ar='${esc(batch)}' AND m.status='match'`, 'control-match-count')
  if (matchedControls !== totals.length) {
    await act('E-9 supply QA-derived CEMO control totals', 'U-104 / payroll accountant', () => e9.supplyControlTotals(payroll, {
      batch, suppliedBy: 'QA-derived from the user-authorized CEMO CONVENTION ADV and SALARY cells; not an independent customer control total', sourceDocumentKey, controls: totals,
    }, { config, evidence: 'shot', evidenceKey: 'stage1-e9-cemo-supply-controls' }))
  }
  const batchStatus = readOne(`SELECT status FROM opening_balance_batch WHERE label_ar='${esc(batch)}'`, 'batch-status-before-reconcile')
  if (batchStatus !== 'reconciled' && batchStatus !== 'posted') {
    await act('E-9 reconcile CEMO advance batch', 'U-104 / payroll accountant', () => e9.reconcileBatch(payroll, { batch }, { config, evidence: 'shot', evidenceKey: 'stage1-e9-cemo-reconcile' }))
  }
  const matchedControlsAfter = count(`SELECT count(*) FROM migration_control_total m JOIN opening_balance_batch b ON b.id=m.batch_id WHERE b.label_ar='${esc(batch)}' AND m.status='match'`, 'control-match-count-final')
  if (matchedControlsAfter !== totals.length) throw new Error(`E-9 CEMO expected all ${totals.length} controls to match before posting.`)
  const statusBeforePost = readOne(`SELECT status FROM opening_balance_batch WHERE label_ar='${esc(batch)}'`, 'batch-status-before-post')
  if (statusBeforePost !== 'posted') {
    await act('E-9 post CEMO opening advance batch', 'U-104 / payroll accountant', () => e9.postBatch(payroll, {
      batch, reason: 'Post the three-person CEMO opening advance batch under the user-authorized CONVENTION ADV and labelled E-2 hire-date placeholders.',
    }, { config, evidence: 'shot', evidenceKey: 'stage1-e9-cemo-post-advances' }))
  }
} finally {
  await closeContext(hrContext)
  await closeContext(payrollContext)
  await browser.close()
}

const planValues = plans.map((plan) => `('${esc(plan.alias)}','${esc(plan.balance)}','${esc(plan.sourceRef)}')`).join(',')
const hireValues = hireAliasInputs.map((alias) => `('${esc(alias)}','${esc(`CEMO-HIRE-${alias}`)}')`).join(',')
const finalReadback = JSON.parse(readOne(`
  WITH plan_input(alias,balance,source_ref) AS (VALUES ${planValues}),
       hire_input(alias,source_ref) AS (VALUES ${hireValues})
  SELECT json_build_object(
    'database',current_database(),
    'batch',(SELECT json_build_object('id',b.id,'label',b.label_ar,'as_of',b.as_of_date,'source',b.control_source,'status',b.status) FROM opening_balance_batch b WHERE b.label_ar='${esc(batch)}'),
    'advance_plans',COALESCE((SELECT json_agg(json_build_object(
      'alias',i.alias,'balance',i.balance,'source_ref',p.source_ref,'voucher_no',p.voucher_no,'channel',p.disbursed_channel,
      'principal',p.amount::text,'status',p.status,
      'installments',(SELECT json_agg(json_build_object('sequence',oi.sequence,'due_period',oi.due_period,'amount',oi.amount::text,'state',oi.state) ORDER BY oi.sequence) FROM opening_balance_installment oi WHERE oi.plan_id=p.id)
    ) ORDER BY i.alias,i.balance) FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id JOIN plan_input i ON i.source_ref=p.source_ref WHERE b.label_ar='${esc(batch)}' AND p.kind='advance_plan'),'[]'::json),
    'hire_date_plans',COALESCE((SELECT json_agg(json_build_object('alias',i.alias,'source_ref',p.source_ref,'hire_date',p.hire_date::text,'status',p.status) ORDER BY i.alias) FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id JOIN hire_input i ON i.source_ref=p.source_ref WHERE b.label_ar='${esc(batch)}' AND p.kind='hire_date'),'[]'::json),
    'controls',COALESCE((SELECT json_agg(json_build_object('key',m.key,'value',m.control_value::text,'status',m.status) ORDER BY m.key) FROM migration_control_total m JOIN opening_balance_batch b ON b.id=m.batch_id WHERE b.label_ar='${esc(batch)}'),'[]'::json)
  )::text
`, 'final-readback')) as {
  database: string
  batch: { status: string } | null
  advance_plans: Array<{ alias: string; balance: string; principal: string; status: string; installments: Array<{ due_period: string; amount: string; state: string }> }>
  hire_date_plans: Array<{ alias: string; hire_date: string; status: string }>
  controls: Array<{ status: string }>
}
if (finalReadback.database !== expectedDb || finalReadback.batch?.status !== 'posted' || finalReadback.advance_plans.length !== 5
  || finalReadback.advance_plans.some((plan) => plan.status !== 'posted')
  || finalReadback.hire_date_plans.length !== 3 || finalReadback.hire_date_plans.some((plan) => plan.status !== 'posted' || plan.hire_date !== hireDate)
  || finalReadback.controls.length !== 10 || finalReadback.controls.some((control) => control.status !== 'match')) {
  throw new Error(`E-9 CEMO final readback mismatch: ${JSON.stringify(finalReadback)}`)
}
const expectedScheduleByRef = new Map(plans.map((plan) => [plan.sourceRef, plan]))
for (const row of finalReadback.advance_plans) {
  const input = expectedScheduleByRef.get(row.source_ref)
  if (!input || Number(row.principal) !== Number(input.principal) || row.installments.length !== input.amounts.length
    || input.amounts.some((value, index) => Number(row.installments[index]?.amount) !== Number(value)
      || row.installments[index]?.due_period !== `2026-${String(7 + index).padStart(2, '0')}`)) {
    throw new Error(`E-9 CEMO final installment schedule mismatch for ${row.source_ref}: ${JSON.stringify(row)}`)
  }
}
const output = {
  ...finalReadback,
  actorFlow: { createPlans: 'U-133 / HR', verifyAndReconcileAndPost: 'U-104 / payroll accountant' },
  convention: {
    hireDate: `${hireDate} is the exact labelled E-2 placeholder; actual client dates remain unconfirmed.`,
    currentAndOldBalances: 'C06 current 50 and old principal 225 are separate plans; C07 current 300 and old principal 225 are separate plans.',
    installments: 'Current plans have one July installment matching their amount. Each old 225 JOD plan is scheduled as July 100, August 100, September 25.',
    advanceReferences: 'CEMO-ADV-* is a QA source marker, not an external voucher.',
    controlTotals: 'QA-derived from the explicit CONVENTION ADV and SALARY inputs; not an independent customer control total.',
  },
  inputPlans: plans,
}
const outPath = path.join(runDir, 'data/stage1-e9-cemo-advances.json')
mkdirSync(path.dirname(outPath), { recursive: true, mode: 0o700 })
writeFileSync(outPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS CEMO E-9 ${JSON.stringify({ database: expectedDb, advancePlans: finalReadback.advance_plans.length, principal: totalPrincipal, hireDatePlans: finalReadback.hire_date_plans.length, controls: finalReadback.controls.length, status: finalReadback.batch?.status, output: 'data/stage1-e9-cemo-advances.json' })}\n`)
