import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { e9 } from '../../../../../../../tools/e2e/actions/index.js'

type MoneyCell = { value: string | null; source?: { cell?: string } }
type RefEmployee = { alias: string; salary_row: number; salary_money_columns: Record<string, MoneyCell> }
type RegisteredPerson = { alias: string; jobNumber: string; personId: string }
type AdvancePlanInput = { alias: string; balance: 'current'; jobNumber: string; sourceRef: string; voucherNo: string; principal: string; amounts: string[]; source: string }
type ScheduleRow = { sequence: number; due_period: string; amount: string; state: string }
type FinalPlan = { alias: string; balance: string; source_ref: string; voucher_no: string; principal: string; status: string; installments: ScheduleRow[] }

const config = loadConfig()
assertGuardedDatabase(config)
const runDir = config.runDir
const expectedDb = 'tajwal_qa_gas05_202605'
const batch = 'GAS05-MAY26-ADV-BL'
const asOf = '2026-05-01'
const hireDate = '2026-01-01'
const hireDateReason = 'QA placeholder — hire date is a client input (GAS May 2026 coverage)'
const sourceDocumentKey = 'GAS05-ADV-BL-CONVENTION'
const advanceAliases = ['G01', 'G04', 'G07', 'G08', 'G09', 'G15', 'G17'] as const
const hireAliases = advanceAliases
if (config.expectedDb !== expectedDb || config.apiPort !== 3620 || config.appPort !== 4793) {
  throw new Error('E-9 GAS05 advances require the guarded working database on ports 3620/4793.')
}
const registered = JSON.parse(readFileSync(path.join(runDir, 'data/registered-people.json'), 'utf8')) as RegisteredPerson[]
const people = new Map(registered.map((person) => [person.alias, person]))
const source = JSON.parse(readFileSync(path.resolve(runDir, '../../reference/employees.json'), 'utf8')) as { employees: RefEmployee[] }
const inputEmployees = new Map(source.employees.map((employee) => [employee.alias, employee]))
const amount = (value: string | null | undefined, label: string): string => {
  if (value === null || value === undefined || value.trim() === '') throw new Error(`Missing SALARY amount for ${label}.`)
  const numeric = Number(value)
  if (!Number.isFinite(numeric) || numeric <= 0) throw new Error(`Invalid positive SALARY amount for ${label}: ${value}.`)
  return numeric.toFixed(4)
}
const sourceCell = (alias: string, row: number, column: string): { value: string | null; label: string } => {
  const employee = inputEmployees.get(alias)
  const cell = employee?.salary_row === row ? employee.salary_money_columns[column] : undefined
  if (!employee || employee.salary_row !== row || !cell) throw new Error(`Missing REF SALARY!${column}${row} for ${alias}.`)
  return { value: cell.value, label: cell.source?.cell ?? `SALARY!${column}${row}` }
}
const registeredPerson = (alias: string): RegisteredPerson => {
  const person = people.get(alias)
  if (!person?.jobNumber) throw new Error(`G-29 registered job number is missing for ${alias}.`)
  return person
}

const requestedAmounts = new Map<string, { salaryRow: number; amount: string }>([
  ['G01', { salaryRow: 28, amount: '100.0000' }], ['G04', { salaryRow: 31, amount: '70.0000' }],
  ['G07', { salaryRow: 34, amount: '50.0000' }], ['G08', { salaryRow: 35, amount: '200.0000' }],
  ['G09', { salaryRow: 36, amount: '50.0000' }], ['G15', { salaryRow: 42, amount: '50.0000' }],
  ['G17', { salaryRow: 44, amount: '50.0000' }],
])
const plans: AdvancePlanInput[] = advanceAliases.map((alias) => {
  const expected = requestedAmounts.get(alias)
  if (!expected) throw new Error(`Missing GAS05 convention advance amount for ${alias}.`)
  const cell = sourceCell(alias, expected.salaryRow, 'BL')
  const principal = amount(cell.value, `${alias} ${cell.label}`)
  if (principal !== expected.amount) throw new Error(`${alias} CONVENTION ADV-BL expected ${expected.amount} from ${cell.label}, got ${principal}.`)
  return { alias, balance: 'current', jobNumber: registeredPerson(alias).jobNumber,
    sourceRef: `ADV-${alias}-CURRENT`, voucherNo: `GAS05-ADV-${alias}-CURRENT`, principal,
    amounts: [principal], source: `${cell.label}; current advance equals its single May 2026 instalment by CONVENTION ADV-BL` }
})
const totalPrincipal = plans.reduce((sum, plan) => sum + Number(plan.principal), 0).toFixed(4)
const mayRecovery = plans.reduce((sum, plan) => sum + Number(plan.amounts[0]), 0).toFixed(4)
if (plans.length !== 7 || totalPrincipal !== '570.0000' || mayRecovery !== '570.0000') {
  throw new Error(`GAS05 CONVENTION ADV-BL expected seven plans / 570 principal / 570 May recovery, got ${plans.length}/${totalPrincipal}/${mayRecovery}.`)
}

const hireReadback = JSON.parse(readFileSync(path.join(runDir, 'data/stage1-e2-hire-dates.json'), 'utf8')) as { database: string; hire_date: string; reason: string; succeeded: string[] }
if (hireReadback.database !== expectedDb || hireReadback.hire_date !== hireDate || hireReadback.reason !== hireDateReason
  || hireAliases.some((alias) => !hireReadback.succeeded.includes(alias))) {
  throw new Error(`E-9 requires the exact E-2 hire-date placeholder saved first for ${hireAliases.join(', ')}.`)
}

function guardUi(): void {
  execFileSync('bash', [path.join(runDir, 'scripts/guard-db.sh'), '--api', '--app'], { stdio: 'inherit', env: process.env })
}
const query = (sql: string, name: string) => readonlyQuery(sql, { name: `gas05-e9-${name}`, config }).result.trim()
function readOne(sql: string, name: string): string {
  const value = query(sql, name)
  if (!value) throw new Error(`E-9 GAS05 readback ${name} returned no row.`)
  return value
}
function count(sql: string, name: string): number {
  const value = Number(readOne(sql, name))
  if (!Number.isFinite(value)) throw new Error(`E-9 GAS05 readback ${name} was not numeric.`)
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
const esc = (value: string) => value.replaceAll("'", "''")

if (count("SELECT count(*) FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.year_month='2026-05'", 'before-may-run-count') !== 0) {
  throw new Error('E-9 GAS05 advance setup refuses after a May payroll run exists.')
}
const batchCount = count(`SELECT count(*) FROM opening_balance_batch WHERE label_ar='${esc(batch)}'`, 'batch-count')
if (batchCount > 1) throw new Error('E-9 GAS05 batch label is not unique; refusing to guess.')

const browser = await launchBrowser(config)
const hrLogin = 'QA-GAS05-HR'
const payrollLogin = 'QA-GAS05-PAYROLL'
const hrContext = await createContext(browser, { config, userId: hrLogin })
const payrollContext = await createContext(browser, { config, userId: payrollLogin })
try {
  const hr = await loginAs(hrContext, hrLogin, config)
  const payroll = await loginAs(payrollContext, payrollLogin, config)
  if (batchCount === 0) {
    await act('E-9 open GAS05 May advance batch', hrLogin, () => e9.openBatch(hr, { asOf, label: batch, source: 'customer' }, { config, evidence: 'shot', evidenceKey: 'stage1-e9-gas05-opening-batch' }))
  }
  if (count(`SELECT count(*) FROM opening_balance_batch WHERE label_ar='${esc(batch)}' AND as_of_date=DATE '${asOf}' AND control_source='customer'`, 'batch-open-readback') !== 1) {
    throw new Error('E-9 GAS05 opening batch readback did not match May 1 and customer source.')
  }

  for (const alias of hireAliases) {
    const person = registeredPerson(alias)
    if (readOne(`SELECT hire_date::text FROM person WHERE master_job_number='${esc(person.jobNumber)}' AND archived_at IS NULL`, `hire-date-${alias}`) !== hireDate) {
      throw new Error(`E-9 refuses because E-2 hire date for ${alias} is not ${hireDate}.`)
    }
    const sourceRef = `GAS05-HIRE-${alias}`
    const existingCount = count(`SELECT count(*) FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='${esc(batch)}' AND p.source_ref='${esc(sourceRef)}' AND p.status<>'void'`, `hire-plan-${alias}-count`)
    if (existingCount > 1) throw new Error(`E-9 has duplicate GAS05 hire-date plans for ${alias}.`)
    if (!existingCount) {
      await act(`E-9 record labelled E-2 hire-date placeholder ${alias}`, hrLogin, () => e9.createPlan(hr, {
        batch, kind: 'hire_date', person: person.jobNumber, sourceRef, hireDate,
        note: `CONVENTION EMPLOYMENT-DATES: ${hireDate} is the exact QA placeholder saved through E-2 before E-9; reason: ${hireDateReason}.`,
      }, { config }))
    }
    const plan = JSON.parse(readOne(`SELECT json_build_object('status',p.status,'hire_date',p.hire_date::text)::text
      FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='${esc(batch)}' AND p.source_ref='${esc(sourceRef)}'`, `hire-plan-${alias}-readback`)) as { status: string; hire_date: string }
    if (plan.hire_date !== hireDate) throw new Error(`E-9 hire-date plan does not match E-2 readback for ${alias}.`)
    if (plan.status === 'entered') {
      await act(`E-9 independently verify hire-date placeholder ${alias}`, payrollLogin, () => e9.verifyPlan(payroll, {
        batch, sourceRef, note: 'Verified against the saved E-2 QA placeholder; not an actual client-provided hire date.',
      }, { config }))
    } else if (plan.status !== 'verified' && plan.status !== 'posted') {
      throw new Error(`E-9 GAS05 hire-date plan for ${alias} has unexpected state ${plan.status}.`)
    }
  }

  for (const [index, plan] of plans.entries()) {
    const existingCount = count(`SELECT count(*) FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='${esc(batch)}' AND p.source_ref='${esc(plan.sourceRef)}' AND p.status<>'void'`, `advance-plan-${plan.sourceRef}-count`)
    if (existingCount > 1) throw new Error(`E-9 has duplicate GAS05 advance plans for ${plan.sourceRef}.`)
    if (!existingCount) {
      await act(`E-9 create ${plan.balance} person-level advance ${plan.alias}`, hrLogin, () => e9.createPlan(hr, {
        batch, kind: 'advance_plan', person: plan.jobNumber, sourceRef: plan.sourceRef, voucherNo: plan.voucherNo,
        amount: plan.principal, installmentsTotal: String(plan.amounts.length), installmentsPosted: '0',
        note: `CONVENTION ADV-BL: current person-level advance ${plan.principal} JOD from ${plan.source}; the single instalment is due May 2026. ${plan.voucherNo} is a QA source marker, not an external voucher.`,
      }, { config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1-e9-gas05-first-advance-plan' } : {}) }))
    }
    const scheduleSql = `SELECT coalesce(json_agg(json_build_object('amount',i.amount::text,'due_period',i.due_period,'sequence',i.sequence) ORDER BY i.sequence),'[]'::json)::text
      FROM opening_balance_installment i JOIN opening_balance_plan p ON p.id=i.plan_id JOIN opening_balance_batch b ON b.id=p.batch_id
      WHERE b.label_ar='${esc(batch)}' AND p.source_ref='${esc(plan.sourceRef)}'`
    const currentSchedule = JSON.parse(readOne(scheduleSql, `schedule-${plan.sourceRef}-before`)) as Array<{ amount: string; due_period: string; sequence: number }>
    if (currentSchedule.length !== plan.amounts.length || plan.amounts.some((value, scheduleIndex) => Number(currentSchedule[scheduleIndex]?.amount) !== Number(value))) {
      await act(`E-9 set installment schedule ${plan.sourceRef}`, hrLogin, () => e9.setPlanInstallmentAmounts(hr, {
        batch, sourceRef: plan.sourceRef, amounts: plan.amounts,
      }, { config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1-e9-gas05-installment-schedule' } : {}) }))
    }
    const checkedSchedule = JSON.parse(readOne(scheduleSql, `schedule-${plan.sourceRef}-after`)) as Array<{ amount: string; due_period: string; sequence: number }>
    const expectedPeriods = plan.amounts.map((_, scheduleIndex) => `2026-${String(5 + scheduleIndex).padStart(2, '0')}`)
    if (checkedSchedule.length !== plan.amounts.length || plan.amounts.some((value, scheduleIndex) =>
      Number(checkedSchedule[scheduleIndex]?.amount) !== Number(value) || checkedSchedule[scheduleIndex]?.sequence !== scheduleIndex + 1
      || checkedSchedule[scheduleIndex]?.due_period !== expectedPeriods[scheduleIndex])) {
      throw new Error(`E-9 GAS05 installment schedule differs for ${plan.sourceRef}: ${JSON.stringify(checkedSchedule)}.`)
    }
    const status = readOne(`SELECT p.status FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='${esc(batch)}' AND p.source_ref='${esc(plan.sourceRef)}'`, `advance-status-${plan.sourceRef}`)
    if (status === 'entered') {
      await act(`E-9 independently verify ${plan.sourceRef}`, payrollLogin, () => e9.verifyPlan(payroll, {
        batch, sourceRef: plan.sourceRef, note: `Verified against the user-authorized GAS05 CONVENTION ADV-BL and ${plan.source}; no external voucher is claimed.`,
      }, { config }))
    } else if (status !== 'verified' && status !== 'posted') throw new Error(`E-9 GAS05 advance plan ${plan.sourceRef} has unexpected state ${status}.`)
  }

  const controls = [
    { key: 'advances_total', value: totalPrincipal }, { key: 'advances_outstanding_total', value: totalPrincipal },
    { key: 'advances_withheld_total', value: '0.0000' }, { key: 'withheld_unvouchered_total', value: '0.0000' },
    { key: 'suspense_held_total', value: '0.0000' }, { key: 'ss_registered_wage_total', value: '0.0000' },
    { key: 'hire_date_verified_count', value: Number(hireAliases.length).toFixed(4) }, { key: 'persons_in_batch_count', value: Number(advanceAliases.length).toFixed(4) },
    { key: 'in_flight_transfer_count', value: '0.0000' }, { key: 'open_review_item_count', value: '0.0000' },
  ]
  const matchedBefore = count(`SELECT count(*) FROM migration_control_total m JOIN opening_balance_batch b ON b.id=m.batch_id WHERE b.label_ar='${esc(batch)}' AND m.status='match'`, 'control-match-count')
  if (matchedBefore !== controls.length) {
    await act('E-9 supply QA-derived GAS05 control totals', payrollLogin, () => e9.supplyControlTotals(payroll, {
      batch, suppliedBy: 'QA-derived from user-authorized CONVENTION ADV-BL and SALARY!BL cells; not an independent customer control total',
      sourceDocumentKey, controls,
    }, { config, evidence: 'shot', evidenceKey: 'stage1-e9-gas05-supply-controls' }))
  }
  const statusBeforeReconcile = readOne(`SELECT status FROM opening_balance_batch WHERE label_ar='${esc(batch)}'`, 'batch-status-before-reconcile')
  if (statusBeforeReconcile !== 'reconciled' && statusBeforeReconcile !== 'posted') {
    await act('E-9 reconcile GAS05 May advance batch', payrollLogin, () => e9.reconcileBatch(payroll, { batch }, { config, evidence: 'shot', evidenceKey: 'stage1-e9-gas05-reconcile' }))
  }
  const matchedAfter = count(`SELECT count(*) FROM migration_control_total m JOIN opening_balance_batch b ON b.id=m.batch_id WHERE b.label_ar='${esc(batch)}' AND m.status='match'`, 'control-match-count-final')
  if (matchedAfter !== controls.length) throw new Error(`E-9 GAS05 expected all ${controls.length} controls to match before posting.`)
  if (readOne(`SELECT status FROM opening_balance_batch WHERE label_ar='${esc(batch)}'`, 'batch-status-before-post') !== 'posted') {
    await act('E-9 post GAS05 May advance batch', payrollLogin, () => e9.postBatch(payroll, {
      batch, reason: 'Post the seven GAS05 person-level current advances under CONVENTION ADV-BL and the labelled E-2 hire-date placeholders.',
    }, { config, evidence: 'shot', evidenceKey: 'stage1-e9-gas05-post-advances' }))
  }
} finally {
  await closeContext(hrContext)
  await closeContext(payrollContext)
  await browser.close()
}

const planValues = plans.map((plan) => `('${esc(plan.alias)}','${esc(plan.balance)}','${esc(plan.sourceRef)}')`).join(',')
const hireValues = hireAliases.map((alias) => `('${esc(alias)}','${esc(`GAS05-HIRE-${alias}`)}')`).join(',')
const finalReadback = JSON.parse(readOne(`
  WITH plan_input(alias,balance,source_ref) AS (VALUES ${planValues}), hire_input(alias,source_ref) AS (VALUES ${hireValues})
  SELECT json_build_object(
    'database',current_database(),
    'batch',(SELECT json_build_object('id',b.id,'label',b.label_ar,'as_of',b.as_of_date::text,'source',b.control_source,'status',b.status) FROM opening_balance_batch b WHERE b.label_ar='${esc(batch)}'),
    'advance_plans',coalesce((SELECT json_agg(json_build_object('alias',i.alias,'balance',i.balance,'source_ref',p.source_ref,'voucher_no',p.voucher_no,
      'principal',p.amount::text,'status',p.status,'installments',(SELECT json_agg(json_build_object('sequence',oi.sequence,'due_period',oi.due_period,'amount',oi.amount::text,'state',oi.state) ORDER BY oi.sequence) FROM opening_balance_installment oi WHERE oi.plan_id=p.id)) ORDER BY i.alias,i.balance)
      FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id JOIN plan_input i ON i.source_ref=p.source_ref WHERE b.label_ar='${esc(batch)}' AND p.kind='advance_plan'),'[]'::json),
    'hire_date_plans',coalesce((SELECT json_agg(json_build_object('alias',i.alias,'source_ref',p.source_ref,'hire_date',p.hire_date::text,'status',p.status) ORDER BY i.alias)
      FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id JOIN hire_input i ON i.source_ref=p.source_ref WHERE b.label_ar='${esc(batch)}' AND p.kind='hire_date'),'[]'::json),
    'controls',coalesce((SELECT json_agg(json_build_object('key',m.key,'value',m.control_value::text,'status',m.status) ORDER BY m.key) FROM migration_control_total m JOIN opening_balance_batch b ON b.id=m.batch_id WHERE b.label_ar='${esc(batch)}'),'[]'::json)
  )::text
`, 'final-readback')) as { database: string; batch: { id: string; status: string; as_of: string } | null; advance_plans: FinalPlan[]; hire_date_plans: Array<{ alias: string; hire_date: string; status: string }>; controls: Array<{ status: string }> }
if (finalReadback.database !== expectedDb || finalReadback.batch?.status !== 'posted' || finalReadback.batch.as_of !== asOf
  || finalReadback.advance_plans.length !== 7 || finalReadback.advance_plans.some((plan) => plan.status !== 'posted')
  || finalReadback.hire_date_plans.length !== 7 || finalReadback.hire_date_plans.some((plan) => plan.status !== 'posted' || plan.hire_date !== hireDate)
  || finalReadback.controls.length !== 10 || finalReadback.controls.some((control) => control.status !== 'match')) {
  throw new Error(`E-9 GAS05 final readback mismatch: ${JSON.stringify(finalReadback)}.`)
}
const expectedPlanByRef = new Map(plans.map((plan) => [plan.sourceRef, plan]))
for (const plan of finalReadback.advance_plans) {
  const expected = expectedPlanByRef.get(plan.source_ref)
  if (!expected || Number(plan.principal) !== Number(expected.principal) || plan.installments.length !== expected.amounts.length
    || expected.amounts.some((amount, index) => Number(plan.installments[index]?.amount) !== Number(amount)
      || plan.installments[index]?.due_period !== `2026-${String(5 + index).padStart(2, '0')}`)) {
    throw new Error(`E-9 GAS05 schedule readback differs for ${plan.source_ref}: ${JSON.stringify(plan)}.`)
  }
}
const scheduleRecoveryMay = finalReadback.advance_plans.reduce((sum, plan) => sum + Number(plan.installments[0]?.amount ?? 0), 0).toFixed(4)
if (scheduleRecoveryMay !== mayRecovery) throw new Error(`Expected May advance recovery ${mayRecovery}, read ${scheduleRecoveryMay}.`)
const output = {
  ...finalReadback,
  actorFlow: { createPlans: 'QA-GAS05-HR / scoped HR', verifyAndReconcileAndPost: 'QA-GAS05-PAYROLL / scoped payroll accountant' },
  convention: {
    hireDate: `${hireDate} is the exact labelled E-2 placeholder for ${hireAliases.join(', ')}; actual client hire dates remain unconfirmed.`,
    currentBalances: 'G01 100, G04 70, G07 50, G08 200, G09 50, G15 50, G17 50; current advance principal equals its single May instalment per CONVENTION ADV-BL.',
    schedule: 'Each of the seven plans has one 2026-05 instalment equal to its current principal; total principal and May recovery are both 570 JOD.',
    totalPrincipalJod: totalPrincipal,
    expectedMayRecoveryJod: mayRecovery,
    advanceReferences: 'GAS05-ADV-* is a QA source marker, not an external voucher.',
    controls: 'QA-derived from the explicit CONVENTION ADV-BL and SALARY!BL inputs; not an independent customer control total.',
  },
  inputPlans: plans,
}
const outputPath = path.join(runDir, 'data/stage1-e9-gas05-advances.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS GAS05 E-9 ${JSON.stringify({ database: expectedDb, advancePlans: finalReadback.advance_plans.length, principal: totalPrincipal, MayRecovery: scheduleRecoveryMay, hireDatePlans: finalReadback.hire_date_plans.length, status: finalReadback.batch?.status, output: 'data/stage1-e9-gas05-advances.json' })}\n`)
