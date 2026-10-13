import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { e9 } from '../../../../../../../tools/e2e/actions/index.js'

type MoneyCell = { value?: string | null; source?: { sheet?: string; cell?: string } }
type Employee = { alias: string; salary_row: number; salary_money_columns: Record<string, MoneyCell> }
type RegisteredPerson = { alias: string; jobNumber: string }
type Plan = {
  alias: string; balance: 'current' | 'old'; jobNumber: string; sourceRef: string; voucherNo: string
  principal: string; amounts: string[]; source: string
}

const config = loadConfig()
const runDir = config.runDir
const scriptDir = path.join(runDir, 'scripts')
const db = 'tajwal_qa_cem05_202605'
const batch = 'CEM05-MAY26-ADV'
const asOf = '2026-05-01'
const sourceDocumentKey = 'CEM05-MAY26-ADV-CONVENTION'
if (config.expectedDb !== db || config.apiPort !== 3600 || config.appPort !== 4773) throw new Error('E-9 CEM05 requires the guarded May DB on API 3600 / app 4773.')

const ref = JSON.parse(readFileSync(path.resolve(runDir, '../../reference/employees.json'), 'utf8')) as { employees: Employee[] }
const registered = JSON.parse(readFileSync(path.join(runDir, 'data/registered-people.json'), 'utf8')) as RegisteredPerson[]
const hire = JSON.parse(readFileSync(path.join(runDir, 'data/stage1-cem05-e2-hire-dates.json'), 'utf8')) as { database: string; hire_date: string; reason: string; succeeded: string[] }
const expectedHireAliases = ['M02','M03','M04','M07','M08','M09','M12','M14','M16','M18','M24','M27','M29','M31','M32','M33','M35','M37','M40','M45','M48','M49','M50','M53','M55','M56','M59','M60']
const expectedReason = 'QA placeholder — hire date is a client input (Cementra May 2026 coverage)'
if (registered.length !== 60 || new Set(registered.map((row) => row.alias)).size !== 60 || registered.some((row) => row.alias === 'M61')) throw new Error('E-9 CEM05 requires exactly registered aliases M01–M60 and excludes M61.')
if (hire.database !== db || hire.hire_date !== '2026-01-01' || hire.reason !== expectedReason || expectedHireAliases.some((alias) => !hire.succeeded.includes(alias))) throw new Error('E-9 requires all 28 CEM05 E-2 hire-date updates to have succeeded before advances.')

const peopleByAlias = new Map(registered.map((person) => [person.alias, person]))
const employeesByAlias = new Map(ref.employees.filter((employee) => /^M(?:0[1-9]|[1-5][0-9]|60)$/.test(employee.alias)).map((employee) => [employee.alias, employee]))
if (employeesByAlias.size !== 60 || employeesByAlias.has('M61')) throw new Error('E-9 source must be M01–M60 only (M61 is excluded by OR-01).')
const money = (alias: string, column: string) => {
  const employee = employeesByAlias.get(alias)
  const cell = employee?.salary_money_columns[column]
  if (!employee || !cell) throw new Error(`Missing source SALARY!${column} for ${alias}.`)
  const value = cell.value?.trim() ?? ''
  const numeric = value === '' ? 0 : Number(value)
  if (!Number.isFinite(numeric)) throw new Error(`Invalid SALARY!${column} amount for ${alias}: ${value}.`)
  return { numeric, text: numeric.toFixed(4), cell: cell.source?.cell ?? `${column}${employee.salary_row}` }
}
const registeredPerson = (alias: string): RegisteredPerson => {
  const person = peopleByAlias.get(alias)
  if (!person?.jobNumber) throw new Error(`Missing registered job number for ${alias}.`)
  return person
}
const amountsToClear = (principal: number, instalment: number): string[] => {
  const result: string[] = []
  let remaining = principal
  while (remaining > 0.00001) {
    const next = Math.min(instalment, remaining)
    result.push(next.toFixed(4))
    remaining = Number((remaining - next).toFixed(4))
  }
  return result
}
const plans: Plan[] = []
for (const employee of [...employeesByAlias.values()].sort((a, b) => a.alias.localeCompare(b.alias, undefined, { numeric: true }))) {
  const alias = employee.alias
  const person = registeredPerson(alias)
  const current = money(alias, 'BL')
  if (current.numeric > 0) plans.push({
    alias, balance: 'current', jobNumber: person.jobNumber, sourceRef: `CEM05-ADV-${alias}-CURRENT`, voucherNo: `CEM05-ADV-${alias}-CURRENT`,
    principal: current.text, amounts: [current.text], source: `SALARY!${current.cell}: current advance principal and one-off May installment`,
  })
  const recovery = money(alias, 'BM')
  if (recovery.numeric > 0) {
    const oldOther = money(alias, 'BQ')
    const principal = Number((recovery.numeric + oldOther.numeric).toFixed(4))
    plans.push({
      alias, balance: 'old', jobNumber: person.jobNumber, sourceRef: `CEM05-ADV-${alias}-OLD`, voucherNo: `CEM05-ADV-${alias}-OLD`,
      principal: principal.toFixed(4), amounts: amountsToClear(principal, recovery.numeric),
      source: `SALARY!${recovery.cell} instalment ${recovery.text} + SALARY!${oldOther.cell} old advance balance ${oldOther.text}`,
    })
  }
}
if (!plans.length || plans.some((plan) => plan.alias === 'M61')) throw new Error('E-9 found no eligible SALARY advance plans, or included excluded M61.')
const planPeople = new Set(plans.map((plan) => plan.alias))
const totalPrincipal = plans.reduce((sum, plan) => sum + Number(plan.principal), 0).toFixed(4)
const hirePlans = [...planPeople].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map((alias) => ({
  alias, person: registeredPerson(alias), sourceRef: `CEM05-HIRE-${alias}`, hireDate: hire.hire_date,
}))

function guardUi(): void { execFileSync('bash', [path.join(scriptDir, 'guard-db.sh'), '--api', '--app'], { stdio: 'inherit', env: process.env }) }
const query = (sql: string, name: string) => readonlyQuery(sql, { name: `cem05-e9-${name}`, config }).result.trim()
const readOne = (sql: string, name: string): string => { const value = query(sql, name); if (!value) throw new Error(`E-9 CEM05 readback ${name} returned no row.`); return value }
const count = (sql: string, name: string) => { const value = Number(readOne(sql, name)); if (!Number.isFinite(value)) throw new Error(`E-9 CEM05 readback ${name} was not numeric.`); return value }
const esc = (value: string) => value.replaceAll("'", "''")
async function act(label: string, actor: string, fn: () => Promise<unknown>) {
  guardUi(); process.stdout.write(`START ${label} actor=${actor}\n`)
  const result = await fn() as { status?: number }
  if (typeof result.status === 'number' && (result.status < 200 || result.status >= 300)) throw new Error(`${label} returned HTTP ${result.status}.`)
  process.stdout.write(`PASS ${label} actor=${actor}\n`)
  return result
}

if (count("SELECT count(*) FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.year_month='2026-05'", 'before-may-run') !== 0) throw new Error('E-9 CEM05 refuses after a May payroll run exists.')
const batchCount = count(`SELECT count(*) FROM opening_balance_batch WHERE label_ar='${esc(batch)}'`, 'batch-count')
if (batchCount > 1) throw new Error('E-9 CEM05 batch label is not unique; refusing to guess.')

const browser = await launchBrowser(config)
const hrContext = await createContext(browser, { config, userId: 'U-133' })
const payrollContext = await createContext(browser, { config, userId: 'U-104' })
try {
  const hr = await loginAs(hrContext, 'U-133', config)
  const payroll = await loginAs(payrollContext, 'U-104', config)
  if (batchCount === 0) await act('E-9 open CEM05 May advance batch', 'U-133 / HR', () => e9.openBatch(hr, { asOf, label: batch, source: 'customer' }, { config, evidence: 'shot', evidenceKey: 'stage1-e9-cem05-opening-batch' }))
  if (count(`SELECT count(*) FROM opening_balance_batch WHERE label_ar='${esc(batch)}' AND as_of_date=DATE '${asOf}' AND control_source='customer'`, 'batch-readback') !== 1) throw new Error('E-9 CEM05 batch did not save the May customer source/date.')

  for (const plan of hirePlans) {
    const existing = count(`SELECT count(*) FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='${esc(batch)}' AND p.source_ref='${esc(plan.sourceRef)}' AND p.kind='hire_date' AND p.status<>'void'`, `hire-plan-count-${plan.alias}`)
    if (existing > 1) throw new Error(`Duplicate E-9 hire-date plan ${plan.sourceRef}.`)
    if (!existing) await act(`E-9 record E-2 hire-date placeholder ${plan.alias}`, 'U-133 / HR', () => e9.createPlan(hr, {
      batch, kind: 'hire_date', person: plan.person.jobNumber, sourceRef: plan.sourceRef, hireDate: plan.hireDate,
      note: `CONVENTION EMPLOYMENT-DATES: exact ${hire.hire_date} QA placeholder already saved for this advance-bearer through E-2; client input, not client-confirmed. Reason: ${expectedReason}.`,
    }, { config }))
    const raw = readOne(`SELECT json_build_object('status',p.status,'hire_date',p.hire_date::text)::text FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='${esc(batch)}' AND p.source_ref='${esc(plan.sourceRef)}'`, `hire-plan-readback-${plan.alias}`)
    const saved = JSON.parse(raw) as { status: string; hire_date: string }
    if (saved.hire_date !== plan.hireDate) throw new Error(`E-9 hire-date plan for ${plan.alias} differs from E-2 ${plan.hireDate}.`)
    if (saved.status === 'entered') await act(`E-9 independently verify hire-date placeholder ${plan.alias}`, 'U-104 / payroll accountant', () => e9.verifyPlan(payroll, { batch, sourceRef: plan.sourceRef, note: 'Verified against the exact prior E-2 placeholder; not an actual client-confirmed hire date.' }, { config }))
    else if (saved.status !== 'verified' && saved.status !== 'posted') throw new Error(`E-9 hire-date plan for ${plan.alias} has unexpected status ${saved.status}.`)
  }

  for (const [index, plan] of plans.entries()) {
    const existing = count(`SELECT count(*) FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='${esc(batch)}' AND p.source_ref='${esc(plan.sourceRef)}' AND p.status<>'void'`, `plan-count-${plan.sourceRef}`)
    if (existing > 1) throw new Error(`Duplicate E-9 CEM05 plan ${plan.sourceRef}.`)
    if (existing === 0) await act(`E-9 create ${plan.balance} advance ${plan.alias}`, 'U-133 / HR', () => e9.createPlan(hr, {
      batch, kind: 'advance_plan', person: plan.jobNumber, sourceRef: plan.sourceRef, voucherNo: plan.voucherNo,
      amount: plan.principal, installmentsTotal: String(plan.amounts.length), installmentsPosted: '0',
      note: `CONVENTION ADV: ${plan.balance} principal ${plan.principal} JOD from ${plan.source}; installment schedule ${plan.amounts.join(' / ')} JOD starting May 2026. ${plan.voucherNo} is a QA source marker, not an external voucher.`,
    }, { config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1-e9-cem05-first-advance-plan' } : {}) }))
    const scheduleSql = `SELECT COALESCE(json_agg(json_build_object('amount',i.amount::text,'due_period',i.due_period,'sequence',i.sequence) ORDER BY i.sequence),'[]'::json)::text FROM opening_balance_installment i JOIN opening_balance_plan p ON p.id=i.plan_id JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='${esc(batch)}' AND p.source_ref='${esc(plan.sourceRef)}'`
    const before = JSON.parse(readOne(scheduleSql, `schedule-before-${plan.sourceRef}`)) as Array<{ amount: string; due_period: string; sequence: number }>
    if (before.length !== plan.amounts.length || plan.amounts.some((amount, i) => Number(before[i]?.amount) !== Number(amount))) await act(`E-9 set installment schedule ${plan.alias}/${plan.balance}`, 'U-133 / HR', () => e9.setPlanInstallmentAmounts(hr, { batch, sourceRef: plan.sourceRef, amounts: plan.amounts }, { config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1-e9-cem05-first-installment-schedule' } : {}) }))
    const schedule = JSON.parse(readOne(scheduleSql, `schedule-after-${plan.sourceRef}`)) as Array<{ amount: string; due_period: string; sequence: number }>
    const expectedPeriods = plan.amounts.map((_, i) => `2026-${String(5 + i).padStart(2, '0')}`)
    if (schedule.length !== plan.amounts.length || plan.amounts.some((amount, i) => Number(schedule[i]?.amount) !== Number(amount) || schedule[i]?.sequence !== i + 1 || schedule[i]?.due_period !== expectedPeriods[i])) throw new Error(`E-9 CEM05 schedule mismatch ${plan.sourceRef}: ${JSON.stringify(schedule)}`)
    const status = readOne(`SELECT p.status FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='${esc(batch)}' AND p.source_ref='${esc(plan.sourceRef)}'`, `status-${plan.sourceRef}`)
    if (status === 'entered') await act(`E-9 independently verify ${plan.alias}/${plan.balance}`, 'U-104 / payroll accountant', () => e9.verifyPlan(payroll, { batch, sourceRef: plan.sourceRef, note: `Verified against the user-authorized Cementra May CONVENTION ADV and ${plan.source}; no external voucher is claimed.` }, { config }))
    else if (status !== 'verified' && status !== 'posted') throw new Error(`E-9 plan ${plan.sourceRef} has unexpected status ${status}.`)
  }

  const controls = [
    { key: 'advances_total', value: totalPrincipal }, { key: 'advances_outstanding_total', value: totalPrincipal },
    { key: 'advances_withheld_total', value: '0.0000' }, { key: 'withheld_unvouchered_total', value: '0.0000' },
    { key: 'suspense_held_total', value: '0.0000' }, { key: 'ss_registered_wage_total', value: '0.0000' },
    { key: 'hire_date_verified_count', value: `${planPeople.size}.0000` }, { key: 'persons_in_batch_count', value: `${planPeople.size}.0000` },
    { key: 'in_flight_transfer_count', value: '0.0000' }, { key: 'open_review_item_count', value: '0.0000' },
  ]
  const matched = count(`SELECT count(*) FROM migration_control_total m JOIN opening_balance_batch b ON b.id=m.batch_id WHERE b.label_ar='${esc(batch)}' AND m.status='match'`, 'controls-match-before')
  if (matched !== controls.length) await act('E-9 supply QA-derived CEM05 controls', 'U-104 / payroll accountant', () => e9.supplyControlTotals(payroll, {
    batch, suppliedBy: 'QA-derived from the user-authorized CEM05 SALARY advances and convention; not an independent customer control total', sourceDocumentKey, controls,
  }, { config, evidence: 'shot', evidenceKey: 'stage1-e9-cem05-supply-controls' }))
  const beforeReconcile = readOne(`SELECT status FROM opening_balance_batch WHERE label_ar='${esc(batch)}'`, 'batch-status-before-reconcile')
  if (beforeReconcile !== 'reconciled' && beforeReconcile !== 'posted') await act('E-9 reconcile CEM05 advances', 'U-104 / payroll accountant', () => e9.reconcileBatch(payroll, { batch }, { config, evidence: 'shot', evidenceKey: 'stage1-e9-cem05-reconcile' }))
  if (count(`SELECT count(*) FROM migration_control_total m JOIN opening_balance_batch b ON b.id=m.batch_id WHERE b.label_ar='${esc(batch)}' AND m.status='match'`, 'controls-match-after') !== controls.length) throw new Error('E-9 CEM05 controls did not all reconcile.')
  if (readOne(`SELECT status FROM opening_balance_batch WHERE label_ar='${esc(batch)}'`, 'batch-status-post') !== 'posted') await act('E-9 post CEM05 advances', 'U-104 / payroll accountant', () => e9.postBatch(payroll, { batch, reason: 'Post the CEM05 May advance plans under the user-authorized CONVENTION ADV and SALARY cells.' }, { config, evidence: 'shot', evidenceKey: 'stage1-e9-cem05-post-advances' }))
} finally {
  await closeContext(hrContext); await closeContext(payrollContext); await browser.close()
}

const values = plans.map((plan) => `('${esc(plan.alias)}','${esc(plan.balance)}','${esc(plan.sourceRef)}')`).join(',')
const hireValues = hirePlans.map((plan) => `('${esc(plan.alias)}','${esc(plan.sourceRef)}')`).join(',')
const finalReadback = JSON.parse(readOne(`
  WITH plan_input(alias,balance,source_ref) AS (VALUES ${values}), hire_input(alias,source_ref) AS (VALUES ${hireValues})
  SELECT json_build_object('database',current_database(),
    'batch',(SELECT json_build_object('id',b.id,'label',b.label_ar,'as_of',b.as_of_date::text,'source',b.control_source,'status',b.status) FROM opening_balance_batch b WHERE b.label_ar='${esc(batch)}'),
    'advance_plans',COALESCE((SELECT json_agg(json_build_object('alias',i.alias,'balance',i.balance,'source_ref',p.source_ref,'voucher_no',p.voucher_no,'principal',p.amount::text,'status',p.status,
      'installments',(SELECT json_agg(json_build_object('sequence',oi.sequence,'due_period',oi.due_period,'amount',oi.amount::text,'state',oi.state) ORDER BY oi.sequence) FROM opening_balance_installment oi WHERE oi.plan_id=p.id)) ORDER BY i.alias,i.balance)
      FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id JOIN plan_input i ON i.source_ref=p.source_ref WHERE b.label_ar='${esc(batch)}' AND p.kind='advance_plan'),'[]'::json),
    'hire_date_plans',COALESCE((SELECT json_agg(json_build_object('alias',i.alias,'source_ref',p.source_ref,'hire_date',p.hire_date::text,'status',p.status) ORDER BY i.alias) FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id JOIN hire_input i ON i.source_ref=p.source_ref WHERE b.label_ar='${esc(batch)}' AND p.kind='hire_date'),'[]'::json),
    'controls',COALESCE((SELECT json_agg(json_build_object('key',m.key,'value',m.control_value::text,'status',m.status) ORDER BY m.key) FROM migration_control_total m JOIN opening_balance_batch b ON b.id=m.batch_id WHERE b.label_ar='${esc(batch)}'),'[]'::json))::text
`, 'final-readback')) as { database: string; batch: { status: string; as_of: string } | null; advance_plans: Array<{ alias: string; balance: string; source_ref: string; principal: string; status: string; installments: Array<{ sequence: number; due_period: string; amount: string; state: string }> }>; hire_date_plans: Array<{ alias: string; hire_date: string; status: string }>; controls: Array<{ status: string }> }
if (finalReadback.database !== db || finalReadback.batch?.status !== 'posted' || finalReadback.batch.as_of !== asOf || finalReadback.advance_plans.length !== plans.length || finalReadback.advance_plans.some((plan) => plan.status !== 'posted') || finalReadback.hire_date_plans.length !== hirePlans.length || finalReadback.hire_date_plans.some((plan) => plan.status !== 'posted' || plan.hire_date !== hire.hire_date) || finalReadback.controls.length !== 10 || finalReadback.controls.some((row) => row.status !== 'match')) throw new Error(`E-9 CEM05 final readback mismatch: ${JSON.stringify(finalReadback)}`)
const planBySource = new Map(plans.map((plan) => [plan.sourceRef, plan]))
for (const row of finalReadback.advance_plans) {
  const input = planBySource.get(row.source_ref)
  if (!input || Number(row.principal) !== Number(input.principal) || row.installments.length !== input.amounts.length || input.amounts.some((amount, i) => Number(row.installments[i]?.amount) !== Number(amount) || row.installments[i]?.sequence !== i + 1 || row.installments[i]?.due_period !== `2026-${String(5 + i).padStart(2, '0')}`)) throw new Error(`E-9 CEM05 final schedule mismatch for ${row.source_ref}.`)
}
const output = {
  ...finalReadback, actorFlow: { createPlans: 'U-133 / HR', verifyReconcilePost: 'U-104 / payroll accountant' },
  convention: 'CONVENTION ADV: current principal and single May installment = SALARY BL; old principal = BM+BQ for each BM>0, scheduled in BM installments with only the last one reduced. SALARY BL takes precedence over ledger VLOOKUP. QA source markers are not external vouchers.',
  inputPlans: plans,
  hireDatePrerequisite: { hireDate: hire.hire_date, aliases: [...planPeople], E2Saved: true, E9VerifiedPlans: finalReadback.hire_date_plans.length, note: 'The exact E-2 client-input placeholder is represented and independently verified in E-9 for every person in the advance batch; no refused hire dates.' },
}
const out = path.join(runDir, 'data/stage1-e9-cem05-advances.json')
mkdirSync(path.dirname(out), { recursive: true, mode: 0o700 }); writeFileSync(out, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS CEM05 E-9 ${JSON.stringify({ database: db, advancePlans: plans.length, persons: planPeople.size, principal: totalPrincipal, batch: finalReadback.batch, controls: finalReadback.controls.length, output: 'data/stage1-e9-cem05-advances.json' })}\n`)
