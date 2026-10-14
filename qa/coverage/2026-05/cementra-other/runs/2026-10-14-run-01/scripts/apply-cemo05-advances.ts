import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { e9 } from '../../../../../../../tools/e2e/actions/index.js'

type MoneyCell = { value: string | null; source?: { cell?: string } }
type RefRow = { salary_row: number; salary_money_columns: Record<string, MoneyCell> }
type RefEmployee = { alias: string; source_rows: RefRow[] }
type RegisteredPerson = { alias: string; jobNumber: string; personId: string }
type AdvancePlanInput = { alias: string; balance: 'current' | 'old'; jobNumber: string; sourceRef: string; voucherNo: string; principal: string; amounts: string[]; source: string }
type ScheduleRow = { sequence: number; due_period: string; amount: string; state: string }
type FinalPlan = { alias: string; balance: string; source_ref: string; voucher_no: string; principal: string; status: string; installments: ScheduleRow[] }

const config = loadConfig()
assertGuardedDatabase(config)
const runDir = config.runDir
const expectedDb = 'tajwal_qa_cemo05_202605'
const batch = 'CEMO05-OTHER-MAY26-ADV'
const asOf = '2026-05-01'
const hireDate = '2026-01-01'
const hireDateReason = 'QA placeholder — hire date is a client input (Cementra Other May 2026 coverage)'
const sourceDocumentKey = 'CEMO05-OTHER-MAY26-ADV-CONVENTION'
const advanceAliases = ['O02', 'O04', 'O06'] as const
const hireAliases = advanceAliases
if (config.expectedDb !== expectedDb || config.apiPort !== 3610 || config.appPort !== 4783) {
  throw new Error('E-9 CEMO05 advances require the guarded working database on ports 3610/4783.')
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
  const contract = employee?.source_rows.find((item) => item.salary_row === row)
  const cell = contract?.salary_money_columns[column]
  if (!employee || !contract || !cell) throw new Error(`Missing REF SALARY!${column}${row} for ${alias}.`)
  return { value: cell.value, label: cell.source?.cell ?? `SALARY!${column}${row}` }
}
const registeredPerson = (alias: string): RegisteredPerson => {
  const person = people.get(alias)
  if (!person?.jobNumber) throw new Error(`G-29 registered job number is missing for ${alias}.`)
  return person
}

const currentPlans: AdvancePlanInput[] = [
  (() => {
    const p = sourceCell('O02', 29, 'BL')
    const s = sourceCell('O02', 30, 'BL')
    const pAmount = amount(p.value, `O02 ${p.label}`)
    const sAmount = amount(s.value, `O02 ${s.label}`)
    const principal = (Number(pAmount) + Number(sAmount)).toFixed(4)
    if (pAmount !== '50.0000' || sAmount !== '50.0000' || principal !== '100.0000') throw new Error(`O02 current advance must be P 50 + S 50 = 100; got ${pAmount}+${sAmount}.`)
    return { alias: 'O02', balance: 'current', jobNumber: registeredPerson('O02').jobNumber, sourceRef: 'ADV-O02-CURRENT', voucherNo: 'CEMO05-ADV-O02-CURRENT', principal, amounts: [principal], source: `${p.label} 50 + ${s.label} 50; person-level CONVENTION ADV` }
  })(),
  (() => {
    const cell = sourceCell('O04', 32, 'BL')
    const principal = amount(cell.value, `O04 ${cell.label}`)
    if (principal !== '100.0000') throw new Error(`O04 current advance must be 100; got ${principal}.`)
    return { alias: 'O04', balance: 'current', jobNumber: registeredPerson('O04').jobNumber, sourceRef: 'ADV-O04-CURRENT', voucherNo: 'CEMO05-ADV-O04-CURRENT', principal, amounts: [principal], source: `${cell.label}; person-level current recovery` }
  })(),
  (() => {
    const cell = sourceCell('O06', 35, 'BL')
    const principal = amount(cell.value, `O06 ${cell.label}`)
    if (principal !== '100.0000') throw new Error(`O06 current advance must be 100; got ${principal}.`)
    return { alias: 'O06', balance: 'current', jobNumber: registeredPerson('O06').jobNumber, sourceRef: 'ADV-O06-CURRENT', voucherNo: 'CEMO05-ADV-O06-CURRENT', principal, amounts: [principal], source: `${cell.label}; person-level current recovery` }
  })(),
]
const oldPlans: AdvancePlanInput[] = (['O02', 'O04'] as const).map((alias) => {
  const row = alias === 'O02' ? 29 : 32
  const recovery = sourceCell(alias, row, 'BM')
  const remaining = sourceCell(alias, row, 'BQ')
  const firstInstallment = amount(recovery.value, `${alias} ${recovery.label}`)
  const outstanding = amount(remaining.value, `${alias} ${remaining.label}`)
  const principal = (Number(firstInstallment) + Number(outstanding)).toFixed(4)
  if (firstInstallment !== '100.0000' || outstanding !== '325.0000' || principal !== '425.0000') {
    throw new Error(`${alias} old advance must be BM 100 + BQ 325 = 425; got ${firstInstallment}+${outstanding}=${principal}.`)
  }
  return { alias, balance: 'old', jobNumber: registeredPerson(alias).jobNumber, sourceRef: `ADV-${alias}-OLD`, voucherNo: `CEMO05-ADV-${alias}-OLD`, principal,
    amounts: ['100.0000', '100.0000', '100.0000', '100.0000', '25.0000'], source: `${recovery.label} May installment 100 + ${remaining.label} old principal remainder 325` }
})
const plans = [...currentPlans, ...oldPlans]
const totalPrincipal = plans.reduce((sum, plan) => sum + Number(plan.principal), 0).toFixed(4)
const mayRecovery = plans.reduce((sum, plan) => sum + Number(plan.amounts[0]), 0).toFixed(4)
if (plans.length !== 5 || totalPrincipal !== '1150.0000' || mayRecovery !== '500.0000') {
  throw new Error(`CEMO05 CONVENTION ADV expected five plans / 1,150 principal / 500 May recovery, got ${plans.length}/${totalPrincipal}/${mayRecovery}.`)
}

const hireReadback = JSON.parse(readFileSync(path.join(runDir, 'data/stage1-e2-hire-dates.json'), 'utf8')) as { database: string; hire_date: string; reason: string; succeeded: string[] }
if (hireReadback.database !== expectedDb || hireReadback.hire_date !== hireDate || hireReadback.reason !== hireDateReason
  || hireAliases.some((alias) => !hireReadback.succeeded.includes(alias))) {
  throw new Error('E-9 requires the exact E-2 hire-date placeholder saved first for O02, O04 and O06.')
}

function guardUi(): void {
  execFileSync('bash', [path.join(runDir, 'scripts/guard-db-d1.sh'), '--api', '--app'], { stdio: 'inherit', env: process.env })
}
const query = (sql: string, name: string) => readonlyQuery(sql, { name: `cemo05-e9-${name}`, config }).result.trim()
function readOne(sql: string, name: string): string {
  const value = query(sql, name)
  if (!value) throw new Error(`E-9 CEMO05 readback ${name} returned no row.`)
  return value
}
function count(sql: string, name: string): number {
  const value = Number(readOne(sql, name))
  if (!Number.isFinite(value)) throw new Error(`E-9 CEMO05 readback ${name} was not numeric.`)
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
  throw new Error('E-9 CEMO05 advance setup refuses after a May payroll run exists.')
}
const batchCount = count(`SELECT count(*) FROM opening_balance_batch WHERE label_ar='${esc(batch)}'`, 'batch-count')
if (batchCount > 1) throw new Error('E-9 CEMO05 batch label is not unique; refusing to guess.')

const browser = await launchBrowser(config)
const hrLogin = 'QA-CEMO05-HR'
const payrollLogin = 'QA-CEMO05-PAYROLL'
const hrContext = await createContext(browser, { config, userId: hrLogin })
const payrollContext = await createContext(browser, { config, userId: payrollLogin })
try {
  const hr = await loginAs(hrContext, hrLogin, config)
  const payroll = await loginAs(payrollContext, payrollLogin, config)
  if (batchCount === 0) {
    await act('E-9 open CEMO05 May advance batch', hrLogin, () => e9.openBatch(hr, { asOf, label: batch, source: 'customer' }, { config, evidence: 'shot', evidenceKey: 'stage1-e9-cemo05-opening-batch' }))
  }
  if (count(`SELECT count(*) FROM opening_balance_batch WHERE label_ar='${esc(batch)}' AND as_of_date=DATE '${asOf}' AND control_source='customer'`, 'batch-open-readback') !== 1) {
    throw new Error('E-9 CEMO05 opening batch readback did not match May 1 and customer source.')
  }

  for (const alias of hireAliases) {
    const person = registeredPerson(alias)
    if (readOne(`SELECT hire_date::text FROM person WHERE master_job_number='${esc(person.jobNumber)}' AND archived_at IS NULL`, `hire-date-${alias}`) !== hireDate) {
      throw new Error(`E-9 refuses because E-2 hire date for ${alias} is not ${hireDate}.`)
    }
    const sourceRef = `CEMO05-HIRE-${alias}`
    const existingCount = count(`SELECT count(*) FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='${esc(batch)}' AND p.source_ref='${esc(sourceRef)}' AND p.status<>'void'`, `hire-plan-${alias}-count`)
    if (existingCount > 1) throw new Error(`E-9 has duplicate CEMO05 hire-date plans for ${alias}.`)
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
      throw new Error(`E-9 CEMO05 hire-date plan for ${alias} has unexpected state ${plan.status}.`)
    }
  }

  for (const [index, plan] of plans.entries()) {
    const existingCount = count(`SELECT count(*) FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='${esc(batch)}' AND p.source_ref='${esc(plan.sourceRef)}' AND p.status<>'void'`, `advance-plan-${plan.sourceRef}-count`)
    if (existingCount > 1) throw new Error(`E-9 has duplicate CEMO05 advance plans for ${plan.sourceRef}.`)
    if (!existingCount) {
      await act(`E-9 create ${plan.balance} person-level advance ${plan.alias}`, hrLogin, () => e9.createPlan(hr, {
        batch, kind: 'advance_plan', person: plan.jobNumber, sourceRef: plan.sourceRef, voucherNo: plan.voucherNo,
        amount: plan.principal, installmentsTotal: String(plan.amounts.length), installmentsPosted: '0',
        note: `CONVENTION ADV: ${plan.balance} person-level principal ${plan.principal} JOD from ${plan.source}; schedule ${plan.amounts.join(' / ')} JOD from May 2026. ${plan.voucherNo} is a QA source marker, not an external voucher.`,
      }, { config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1-e9-cemo05-first-advance-plan' } : {}) }))
    }
    const scheduleSql = `SELECT coalesce(json_agg(json_build_object('amount',i.amount::text,'due_period',i.due_period,'sequence',i.sequence) ORDER BY i.sequence),'[]'::json)::text
      FROM opening_balance_installment i JOIN opening_balance_plan p ON p.id=i.plan_id JOIN opening_balance_batch b ON b.id=p.batch_id
      WHERE b.label_ar='${esc(batch)}' AND p.source_ref='${esc(plan.sourceRef)}'`
    const currentSchedule = JSON.parse(readOne(scheduleSql, `schedule-${plan.sourceRef}-before`)) as Array<{ amount: string; due_period: string; sequence: number }>
    if (currentSchedule.length !== plan.amounts.length || plan.amounts.some((value, scheduleIndex) => Number(currentSchedule[scheduleIndex]?.amount) !== Number(value))) {
      await act(`E-9 set installment schedule ${plan.sourceRef}`, hrLogin, () => e9.setPlanInstallmentAmounts(hr, {
        batch, sourceRef: plan.sourceRef, amounts: plan.amounts,
      }, { config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1-e9-cemo05-installment-schedule' } : {}) }))
    }
    const checkedSchedule = JSON.parse(readOne(scheduleSql, `schedule-${plan.sourceRef}-after`)) as Array<{ amount: string; due_period: string; sequence: number }>
    const expectedPeriods = plan.amounts.map((_, scheduleIndex) => `2026-${String(5 + scheduleIndex).padStart(2, '0')}`)
    if (checkedSchedule.length !== plan.amounts.length || plan.amounts.some((value, scheduleIndex) =>
      Number(checkedSchedule[scheduleIndex]?.amount) !== Number(value) || checkedSchedule[scheduleIndex]?.sequence !== scheduleIndex + 1
      || checkedSchedule[scheduleIndex]?.due_period !== expectedPeriods[scheduleIndex])) {
      throw new Error(`E-9 CEMO05 installment schedule differs for ${plan.sourceRef}: ${JSON.stringify(checkedSchedule)}.`)
    }
    const status = readOne(`SELECT p.status FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='${esc(batch)}' AND p.source_ref='${esc(plan.sourceRef)}'`, `advance-status-${plan.sourceRef}`)
    if (status === 'entered') {
      await act(`E-9 independently verify ${plan.sourceRef}`, payrollLogin, () => e9.verifyPlan(payroll, {
        batch, sourceRef: plan.sourceRef, note: `Verified against the user-authorized CEMO05 CONVENTION ADV and ${plan.source}; no external voucher is claimed.`,
      }, { config }))
    } else if (status !== 'verified' && status !== 'posted') throw new Error(`E-9 CEMO05 advance plan ${plan.sourceRef} has unexpected state ${status}.`)
  }

  const controls = [
    { key: 'advances_total', value: totalPrincipal }, { key: 'advances_outstanding_total', value: totalPrincipal },
    { key: 'advances_withheld_total', value: '0.0000' }, { key: 'withheld_unvouchered_total', value: '0.0000' },
    { key: 'suspense_held_total', value: '0.0000' }, { key: 'ss_registered_wage_total', value: '0.0000' },
    { key: 'hire_date_verified_count', value: '3.0000' }, { key: 'persons_in_batch_count', value: '3.0000' },
    { key: 'in_flight_transfer_count', value: '0.0000' }, { key: 'open_review_item_count', value: '0.0000' },
  ]
  const matchedBefore = count(`SELECT count(*) FROM migration_control_total m JOIN opening_balance_batch b ON b.id=m.batch_id WHERE b.label_ar='${esc(batch)}' AND m.status='match'`, 'control-match-count')
  if (matchedBefore !== controls.length) {
    await act('E-9 supply QA-derived CEMO05 control totals', payrollLogin, () => e9.supplyControlTotals(payroll, {
      batch, suppliedBy: 'QA-derived from user-authorized CONVENTION ADV and SALARY cells; not an independent customer control total',
      sourceDocumentKey, controls,
    }, { config, evidence: 'shot', evidenceKey: 'stage1-e9-cemo05-supply-controls' }))
  }
  const statusBeforeReconcile = readOne(`SELECT status FROM opening_balance_batch WHERE label_ar='${esc(batch)}'`, 'batch-status-before-reconcile')
  if (statusBeforeReconcile !== 'reconciled' && statusBeforeReconcile !== 'posted') {
    await act('E-9 reconcile CEMO05 May advance batch', payrollLogin, () => e9.reconcileBatch(payroll, { batch }, { config, evidence: 'shot', evidenceKey: 'stage1-e9-cemo05-reconcile' }))
  }
  const matchedAfter = count(`SELECT count(*) FROM migration_control_total m JOIN opening_balance_batch b ON b.id=m.batch_id WHERE b.label_ar='${esc(batch)}' AND m.status='match'`, 'control-match-count-final')
  if (matchedAfter !== controls.length) throw new Error(`E-9 CEMO05 expected all ${controls.length} controls to match before posting.`)
  if (readOne(`SELECT status FROM opening_balance_batch WHERE label_ar='${esc(batch)}'`, 'batch-status-before-post') !== 'posted') {
    await act('E-9 post CEMO05 May advance batch', payrollLogin, () => e9.postBatch(payroll, {
      batch, reason: 'Post the CEMO05 person-level advance plans under CONVENTION ADV and the labelled E-2 hire-date placeholders.',
    }, { config, evidence: 'shot', evidenceKey: 'stage1-e9-cemo05-post-advances' }))
  }
} finally {
  await closeContext(hrContext)
  await closeContext(payrollContext)
  await browser.close()
}

const planValues = plans.map((plan) => `('${esc(plan.alias)}','${esc(plan.balance)}','${esc(plan.sourceRef)}')`).join(',')
const hireValues = hireAliases.map((alias) => `('${esc(alias)}','${esc(`CEMO05-HIRE-${alias}`)}')`).join(',')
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
  || finalReadback.advance_plans.length !== 5 || finalReadback.advance_plans.some((plan) => plan.status !== 'posted')
  || finalReadback.hire_date_plans.length !== 3 || finalReadback.hire_date_plans.some((plan) => plan.status !== 'posted' || plan.hire_date !== hireDate)
  || finalReadback.controls.length !== 10 || finalReadback.controls.some((control) => control.status !== 'match')) {
  throw new Error(`E-9 CEMO05 final readback mismatch: ${JSON.stringify(finalReadback)}.`)
}
const expectedPlanByRef = new Map(plans.map((plan) => [plan.sourceRef, plan]))
for (const plan of finalReadback.advance_plans) {
  const expected = expectedPlanByRef.get(plan.source_ref)
  if (!expected || Number(plan.principal) !== Number(expected.principal) || plan.installments.length !== expected.amounts.length
    || expected.amounts.some((amount, index) => Number(plan.installments[index]?.amount) !== Number(amount)
      || plan.installments[index]?.due_period !== `2026-${String(5 + index).padStart(2, '0')}`)) {
    throw new Error(`E-9 CEMO05 schedule readback differs for ${plan.source_ref}: ${JSON.stringify(plan)}.`)
  }
}
const scheduleRecoveryMay = finalReadback.advance_plans.reduce((sum, plan) => sum + Number(plan.installments[0]?.amount ?? 0), 0).toFixed(4)
if (scheduleRecoveryMay !== mayRecovery) throw new Error(`Expected May advance recovery ${mayRecovery}, read ${scheduleRecoveryMay}.`)
const output = {
  ...finalReadback,
  actorFlow: { createPlans: 'QA-CEMO05-HR / scoped HR', verifyAndReconcileAndPost: 'QA-CEMO05-PAYROLL / scoped payroll accountant' },
  convention: {
    hireDate: `${hireDate} is the exact labelled E-2 placeholder for O02/O04/O06; actual client hire dates remain unconfirmed.`,
    currentBalances: 'O02 current 100 = P 50 + S 50; O04 current 100; O06 current 100.',
    oldBalances: 'O02 and O04 each have old principal 425 = BM 100 + BQ 325.',
    schedule: 'Current plans recover 100 each in May. Each old 425 JOD plan recovers May–August 100 and September 25.',
    totalPrincipalJod: totalPrincipal,
    expectedMayRecoveryJod: mayRecovery,
    advanceReferences: 'CEMO05-ADV-* is a QA source marker, not an external voucher.',
    controls: 'QA-derived from the explicit CONVENTION ADV and SALARY inputs; not an independent customer control total.',
  },
  inputPlans: plans,
}
const outputPath = path.join(runDir, 'data/stage1-e9-cemo05-advances.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS CEMO05 E-9 ${JSON.stringify({ database: expectedDb, advancePlans: finalReadback.advance_plans.length, principal: totalPrincipal, MayRecovery: scheduleRecoveryMay, hireDatePlans: finalReadback.hire_date_plans.length, status: finalReadback.batch?.status, output: 'data/stage1-e9-cemo05-advances.json' })}\n`)
