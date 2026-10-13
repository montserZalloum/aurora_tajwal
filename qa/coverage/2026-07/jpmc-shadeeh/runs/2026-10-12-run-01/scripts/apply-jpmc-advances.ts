import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { e9 } from '../../../../../../../tools/e2e/actions/index.js'

type MoneyCell = { value: string | null; source?: { sheet: string; cell: string } }
type RefEmployee = {
  alias: string
  employee_number: { value: string }
  salary_money_columns: Record<string, MoneyCell>
  advance_records: Array<{ row: number; employee_number: { value: string }; amount: MoneyCell; remaining_balance: MoneyCell }>
}
type OwnerAdvance = { id: string; aliases: string[]; workbook: { current: string; old: string; ledger_rows: number[] } }
type RegisteredPerson = { alias: string; jobNumber: string }
type PlanInput = {
  alias: string; jobNumber: string; sourceRef: string; voucherNo: string
  principal: string; july: string; salaryCell: string; principalSource: string
}

const config = loadConfig()
const runDir = config.runDir
const scriptDir = path.join(runDir, 'scripts')
const expectedDb = 'tajwal_qa_jpmc_202607'
const batch = 'JPMC-JUL26-OPENING-ADV'
const hireDate = '2026-01-01'
const hireDateReason = 'QA placeholder — hire date is a client input (JPMC July 2026 coverage)'
const sourceDocumentKey = 'JPMC-SHADEEH-REF-expected.json-ADV'
const recipientInputs = [
  { alias: 'J02', column: 'BL' }, { alias: 'J03', column: 'BL' },
  { alias: 'J05', column: 'BL' }, { alias: 'J06', column: 'BL' },
  { alias: 'J09', column: 'BM' }, { alias: 'J11', column: 'BL' },
  { alias: 'J14', column: 'BL' }, { alias: 'J15', column: 'BL' },
  { alias: 'J17', column: 'BM' }, { alias: 'J26', column: 'BL' },
] as const

if (config.expectedDb !== expectedDb || config.apiPort !== 3580 || config.appPort !== 4753) {
  throw new Error('E-9 JPMC opening advances require the guarded working database on ports 3580/4753.')
}
const registered = JSON.parse(readFileSync(path.join(runDir, 'data/registered-people.json'), 'utf8')) as RegisteredPerson[]
const people = new Map(registered.map((person) => [person.alias, person]))
const source = JSON.parse(readFileSync(path.resolve(runDir, '../../reference/employees.json'), 'utf8')) as { employees: RefEmployee[] }
const expected = JSON.parse(readFileSync(path.join(runDir, 'calc/expected.json'), 'utf8')) as { owner_ruling_needed: OwnerAdvance[] }
const inputEmployees = new Map(source.employees.map((employee) => [employee.alias, employee]))
const ownerInputs = new Map(expected.owner_ruling_needed.filter((item) => item.id.startsWith('ADV-')).map((item) => [item.id, item]))
const amount = (value: string | null | undefined, label: string): string => {
  if (value === null || value === undefined || value.trim() === '') throw new Error(`Missing REF amount for ${label}.`)
  const numeric = Number(value)
  if (!Number.isFinite(numeric) || numeric <= 0) throw new Error(`Invalid positive REF amount for ${label}: ${value}.`)
  return numeric.toFixed(4)
}
const plans: PlanInput[] = recipientInputs.map(({ alias, column }) => {
  const employee = inputEmployees.get(alias)
  const registeredPerson = people.get(alias)
  const ownerInput = ownerInputs.get(`ADV-${alias}`)
  if (!employee || !registeredPerson?.jobNumber || !ownerInput || !ownerInput.aliases.includes(alias)) {
    throw new Error(`REF/registration is missing the ADV-${alias} input.`)
  }
  const cell = employee.salary_money_columns[column]
  const installment = amount(cell?.value, `${alias} SALARY ${column}`)
  const expectedAmount = column === 'BM' ? ownerInput.workbook.old : ownerInput.workbook.current
  if (amount(expectedAmount, `${alias} ADV workbook control`) !== installment) {
    throw new Error(`ADV-${alias} does not match the selected SALARY ${column} amount.`)
  }
  let principal = installment
  let principalSource = `${cell.source?.sheet ?? 'SALARY'}!${cell.source?.cell ?? `${column}${employee.alias}`}`
  if (alias === 'J11' || alias === 'J14') {
    const rows = employee.advance_records.filter((record) => record.employee_number.value === employee.employee_number.value)
    if (rows.length !== 1 || !ownerInput.workbook.ledger_rows.includes(rows[0]!.row)) {
      throw new Error(`ADV-${alias} did not resolve one employee-number-matched سلف row.`)
    }
    principal = amount(rows[0]!.amount.value, `${alias} matched سلف!C${rows[0]!.row}`)
    if (principal !== installment) throw new Error(`ADV-${alias} matched ledger amount does not equal its July installment.`)
    principalSource = `سلف!C${rows[0]!.row}; employee-number match; D${rows[0]!.row} remaining_balance is blank`
  } else if (employee.advance_records.length !== 0 || ownerInput.workbook.ledger_rows.length !== 0) {
    throw new Error(`ADV-${alias} unexpectedly has a matched سلف ledger record.`)
  }
  return {
    alias, jobNumber: registeredPerson.jobNumber, sourceRef: `ADV-${alias}`, voucherNo: `ADV-${alias}`,
    principal, july: installment, salaryCell: cell.source?.cell ?? `${column}?`, principalSource,
  }
})
const totalPrincipal = plans.reduce((sum, plan) => sum + Number(plan.principal), 0).toFixed(4)

const hireReadback = JSON.parse(readFileSync(path.join(runDir, 'data/stage1-e2-hire-dates.json'), 'utf8')) as {
  database: string; hire_date: string; reason: string; succeeded: string[]
}
if (hireReadback.database !== expectedDb || hireReadback.hire_date !== hireDate || hireReadback.reason !== hireDateReason
  || plans.some((plan) => !hireReadback.succeeded.includes(plan.alias))) {
  throw new Error('E-9 requires each recipient to have the exact E-2 hire-date placeholder and reason saved first.')
}

function guardUi(): void {
  execFileSync('bash', [path.join(scriptDir, 'guard-db.sh'), '--api', '--app'], { stdio: 'inherit', env: process.env })
}
const query = (sql: string, name: string) => readonlyQuery(sql, { name: `jpmc-e9-${name}`, config }).result.trim()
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
  throw new Error('E-9 advance setup refuses after a July payroll run exists.')
}
const batchCount = count(`SELECT count(*) FROM opening_balance_batch WHERE label_ar='${esc(batch)}'`, 'batch-count')
if (batchCount > 1) throw new Error('E-9 batch label is not unique; refusing to guess.')

const browser = await launchBrowser(config)
const hrContext = await createContext(browser, { config, userId: 'U-133' })
const payrollContext = await createContext(browser, { config, userId: 'U-104' })
try {
  const hr = await loginAs(hrContext, 'U-133', config)
  const payroll = await loginAs(payrollContext, 'U-104', config)
  if (batchCount === 0) {
    await act('E-9 open JPMC July opening batch', 'U-133 / HR', () => e9.openBatch(hr, {
      asOf: '2026-07-01', label: batch, source: 'customer',
    }, { config, evidence: 'shot', evidenceKey: 'stage1-e9-opening-batch' }))
  }
  if (count(`SELECT count(*) FROM opening_balance_batch WHERE label_ar='${esc(batch)}' AND as_of_date=DATE '2026-07-01' AND control_source='customer'`, 'batch-open-readback') !== 1) {
    throw new Error('E-9 opening batch readback did not match its July date and customer source.')
  }

  for (const plan of plans) {
    if (readOne(`SELECT hire_date::text FROM person WHERE master_job_number='${esc(plan.jobNumber)}' AND archived_at IS NULL`, `e2-hire-date-${plan.alias}`) !== hireDate) {
      throw new Error(`E-9 refuses because E-2 hire date for ${plan.alias} is not ${hireDate}.`)
    }
    const hireRef = `JPMC-HIRE-${plan.alias}`
    const existingHire = count(`SELECT count(*) FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='${esc(batch)}' AND p.source_ref='${esc(hireRef)}' AND p.status<>'void'`, `hire-plan-${plan.alias}-count`)
    if (existingHire > 1) throw new Error(`E-9 has duplicate hire-date plans for ${plan.alias}.`)
    if (existingHire === 0) {
      await act(`E-9 record labelled E-2 hire-date placeholder ${plan.alias}`, 'U-133 / HR', () => e9.createPlan(hr, {
        batch, kind: 'hire_date', person: plan.jobNumber, sourceRef: hireRef, hireDate,
        note: `CONVENTION: ${hireDate} is the explicitly labelled QA placeholder saved through E-2 before E-9; it is not the client-confirmed actual hire date. Reason: ${hireDateReason}.`,
      }, { config }))
    }
    const hirePlanRaw = readOne(`SELECT json_build_object('status',p.status,'hire_date',p.hire_date::text)::text
      FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='${esc(batch)}' AND p.source_ref='${esc(hireRef)}'`, `hire-plan-${plan.alias}-readback`)
    const hirePlan = JSON.parse(hirePlanRaw) as { status: string; hire_date: string }
    if (hirePlan.hire_date !== hireDate) throw new Error(`E-9 hire-date plan did not match for ${plan.alias}.`)
    if (hirePlan.status === 'entered') {
      await act(`E-9 independently verify labelled hire-date plan ${plan.alias}`, 'U-104 / payroll accountant', () => e9.verifyPlan(payroll, {
        batch, sourceRef: hireRef, note: 'Verified only against the labelled E-2 QA placeholder; not an actual client-provided hire date.',
      }, { config }))
    } else if (hirePlan.status !== 'verified' && hirePlan.status !== 'posted') {
      throw new Error(`E-9 hire-date plan for ${plan.alias} has unexpected state ${hirePlan.status}.`)
    }
  }

  for (const [index, plan] of plans.entries()) {
    const oldCount = count(`SELECT count(*) FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='${esc(batch)}' AND p.source_ref='${esc(plan.sourceRef)}' AND p.status<>'void'`, `advance-plan-${plan.alias}-count`)
    if (oldCount > 1) throw new Error(`E-9 has duplicate advance plans for ${plan.alias}.`)
    if (oldCount === 0) {
      await act(`E-9 create advance opening plan ${plan.alias}`, 'U-133 / HR', () => e9.createPlan(hr, {
        batch, kind: 'advance_plan', person: plan.jobNumber, sourceRef: plan.sourceRef, voucherNo: plan.voucherNo,
        amount: plan.principal, installmentsTotal: '1', installmentsPosted: '0',
        note: `CONVENTION: principal ${plan.principal} JOD from ${plan.principalSource}; July installment ${plan.july} JOD from SALARY!${plan.salaryCell}. ${plan.sourceRef} is the client-input marker supplied for this QA run, not an external voucher number. One July installment is entered; no later schedule was supplied.`,
      }, { config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1-e9-first-advance-plan' } : {}) }))
    }
    const scheduleRaw = readOne(`SELECT COALESCE(json_agg(json_build_object('amount',i.amount::text,'due_period',i.due_period,'sequence',i.sequence) ORDER BY i.sequence),'[]'::json)::text
      FROM opening_balance_installment i JOIN opening_balance_plan p ON p.id=i.plan_id JOIN opening_balance_batch b ON b.id=p.batch_id
      WHERE b.label_ar='${esc(batch)}' AND p.source_ref='${esc(plan.sourceRef)}'`, `advance-plan-${plan.alias}-schedule-before`)
    const schedule = JSON.parse(scheduleRaw) as Array<{ amount: string; due_period: string; sequence: number }>
    if (schedule.length !== 1 || Number(schedule[0]?.amount) !== Number(plan.july) || schedule[0]?.due_period !== '2026-07') {
      await act(`E-9 set July installment only ${plan.alias}`, 'U-133 / HR', () => e9.setPlanInstallmentAmounts(hr, {
        batch, sourceRef: plan.sourceRef, amounts: [plan.july],
      }, { config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1-e9-first-july-installment' } : {}) }))
    }
    const checkedSchedule = JSON.parse(readOne(`SELECT COALESCE(json_agg(json_build_object('amount',i.amount::text,'due_period',i.due_period,'sequence',i.sequence) ORDER BY i.sequence),'[]'::json)::text
      FROM opening_balance_installment i JOIN opening_balance_plan p ON p.id=i.plan_id JOIN opening_balance_batch b ON b.id=p.batch_id
      WHERE b.label_ar='${esc(batch)}' AND p.source_ref='${esc(plan.sourceRef)}'`, `advance-plan-${plan.alias}-schedule-after`)) as Array<{ amount: string; due_period: string; sequence: number }>
    if (checkedSchedule.length !== 1 || Number(checkedSchedule[0]?.amount) !== Number(plan.july) || checkedSchedule[0]?.due_period !== '2026-07') {
      throw new Error(`E-9 July installment readback differs for ${plan.alias}: ${JSON.stringify(checkedSchedule)}`)
    }
    const planStatus = readOne(`SELECT p.status FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='${esc(batch)}' AND p.source_ref='${esc(plan.sourceRef)}'`, `advance-plan-${plan.alias}-status`)
    if (planStatus === 'entered') {
      await act(`E-9 independently verify ADV-${plan.alias}`, 'U-104 / payroll accountant', () => e9.verifyPlan(payroll, {
        batch, sourceRef: plan.sourceRef,
        note: `Verified against REF ${plan.salaryCell} and the user-authorized principal convention; ${plan.sourceRef} is retained as the client-input marker, not an external voucher.`,
      }, { config }))
    } else if (planStatus !== 'verified' && planStatus !== 'posted') {
      throw new Error(`E-9 advance plan ADV-${plan.alias} has unexpected state ${planStatus}.`)
    }
  }

  const totals = [
    { key: 'advances_total', value: totalPrincipal }, { key: 'advances_outstanding_total', value: totalPrincipal },
    { key: 'advances_withheld_total', value: '0.0000' }, { key: 'withheld_unvouchered_total', value: '0.0000' },
    { key: 'suspense_held_total', value: '0.0000' }, { key: 'ss_registered_wage_total', value: '0.0000' },
    { key: 'hire_date_verified_count', value: '10.0000' }, { key: 'persons_in_batch_count', value: '10.0000' },
    { key: 'in_flight_transfer_count', value: '0.0000' }, { key: 'open_review_item_count', value: '0.0000' },
  ]
  const matchedControls = count(`SELECT count(*) FROM migration_control_total m JOIN opening_balance_batch b ON b.id=m.batch_id WHERE b.label_ar='${esc(batch)}' AND m.status='match'`, 'control-match-count')
  if (matchedControls !== totals.length) {
    await act('E-9 supply QA-derived control totals', 'U-104 / payroll accountant', () => e9.supplyControlTotals(payroll, {
      batch, suppliedBy: 'QA-derived from JPMC REF ADV inputs; not an independent customer control total', sourceDocumentKey, controls: totals,
    }, { config, evidence: 'shot', evidenceKey: 'stage1-e9-supply-controls' }))
  }
  const batchStatus = readOne(`SELECT status FROM opening_balance_batch WHERE label_ar='${esc(batch)}'`, 'batch-status-before-reconcile')
  if (batchStatus !== 'reconciled' && batchStatus !== 'posted') {
    await act('E-9 reconcile opening batch', 'U-104 / payroll accountant', () => e9.reconcileBatch(payroll, { batch }, { config, evidence: 'shot', evidenceKey: 'stage1-e9-reconcile' }))
  }
  if (count(`SELECT count(*) FROM migration_control_total m JOIN opening_balance_batch b ON b.id=m.batch_id WHERE b.label_ar='${esc(batch)}' AND m.status='match'`, 'control-match-count-final') !== 10) {
    throw new Error('E-9 expected all ten QA-derived controls to match before posting.')
  }
  const statusBeforePost = readOne(`SELECT status FROM opening_balance_batch WHERE label_ar='${esc(batch)}'`, 'batch-status-before-post')
  if (statusBeforePost !== 'posted') {
    await act('E-9 post opening batch', 'U-104 / payroll accountant', () => e9.postBatch(payroll, {
      batch, reason: 'Post the ten July 2026 opening advances using the user-authorized ADV-* inputs and labelled hire-date convention.',
    }, { config, evidence: 'shot', evidenceKey: 'stage1-e9-post-opening-advances' }))
  }
} finally {
  await closeContext(hrContext)
  await closeContext(payrollContext)
  await browser.close()
}

const values = plans.map((plan) => `('${esc(plan.alias)}','${esc(plan.jobNumber)}','${esc(plan.sourceRef)}')`).join(',')
const finalReadback = JSON.parse(readOne(`
  WITH plan_alias(alias,job_number,source_ref) AS (VALUES ${values})
  SELECT json_build_object(
    'database',current_database(),
    'batch',(SELECT json_build_object('id',b.id,'label',b.label_ar,'as_of',b.as_of_date,'source',b.control_source,'status',b.status) FROM opening_balance_batch b WHERE b.label_ar='${esc(batch)}'),
    'advance_plans',COALESCE((SELECT json_agg(json_build_object(
      'alias',a.alias,'source_ref',p.source_ref,'voucher_no',p.voucher_no,'channel',p.disbursed_channel,'principal',p.amount::text,'status',p.status,
      'installments',(SELECT json_agg(json_build_object('sequence',i.sequence,'due_period',i.due_period,'amount',i.amount::text,'state',i.state) ORDER BY i.sequence) FROM opening_balance_installment i WHERE i.plan_id=p.id)
    ) ORDER BY a.alias) FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id JOIN plan_alias a ON a.source_ref=p.source_ref WHERE b.label_ar='${esc(batch)}' AND p.kind='advance_plan'),'[]'::json),
    'hire_date_plans',COALESCE((SELECT json_agg(json_build_object('source_ref',p.source_ref,'hire_date',p.hire_date::text,'status',p.status) ORDER BY p.source_ref) FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='${esc(batch)}' AND p.kind='hire_date'),'[]'::json),
    'controls',COALESCE((SELECT json_agg(json_build_object('key',m.key,'value',m.control_value::text,'status',m.status) ORDER BY m.key) FROM migration_control_total m JOIN opening_balance_batch b ON b.id=m.batch_id WHERE b.label_ar='${esc(batch)}'),'[]'::json)
  )::text
`, 'final-readback')) as {
  database: string; batch: { status: string } | null
  advance_plans: Array<{ alias: string; principal: string; status: string; installments: Array<{ due_period: string; amount: string; state: string }> }>
  hire_date_plans: Array<{ hire_date: string; status: string }>; controls: Array<{ status: string }>
}
if (finalReadback.database !== expectedDb || finalReadback.batch?.status !== 'posted' || finalReadback.advance_plans.length !== 10
  || finalReadback.advance_plans.some((plan) => plan.status !== 'posted' || plan.installments.length !== 1 || plan.installments[0]?.due_period !== '2026-07')
  || finalReadback.hire_date_plans.length !== 10 || finalReadback.hire_date_plans.some((plan) => plan.status !== 'posted' || plan.hire_date !== hireDate)
  || finalReadback.controls.length !== 10 || finalReadback.controls.some((control) => control.status !== 'match')) {
  throw new Error(`E-9 final readback mismatch: ${JSON.stringify(finalReadback)}`)
}
const output = {
  ...finalReadback, convention: {
    principal: 'Use the matching سلف!C amount for J11/J14; use July SALARY BL or BM for the other recipients.',
    installment: 'One July 2026 installment equal to the SALARY BL/BM amount; no later installment schedule was supplied.',
    advanceEvidence: 'ADV-* is the client-input marker specified for this QA run; it is not represented as an external voucher document.',
    channel: 'Read back from E-9 UI default; not supplied by the workbook.',
    hireDate: `${hireDate} is the exact E-2 placeholder; verified in E-9 as a labelled convention, not actual client input.`,
    controls: 'QA-derived from the REF plans and not independent customer control totals.',
  },
  inputPlans: plans,
}
const outPath = path.join(runDir, 'data/stage1-e9-advances.json')
mkdirSync(path.dirname(outPath), { recursive: true, mode: 0o700 })
writeFileSync(outPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS JPMC E-9 ${JSON.stringify({ database: expectedDb, plans: finalReadback.advance_plans.length, principal: totalPrincipal, controls: finalReadback.controls.length, status: finalReadback.batch?.status, output: 'data/stage1-e9-advances.json' })}\n`)
