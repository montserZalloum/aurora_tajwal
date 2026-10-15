import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'
import { e9 } from '../../../../../../../tools/e2e/actions/index.js'

type RegisteredPerson = { alias: string; jobNumber: string }
type PlanInput = { alias: string; jobNumber: string; sourceRef: string; voucherNo: string; principal: string; installment: string; sourceCell: string; kind: 'current_BL' | 'old_BM' }

const config = loadConfig()
assertGuardedDatabase(config)
const runDir = config.runDir
const scriptDir = path.join(runDir, 'scripts')
const expectedDb = 'tajwal_qa_maint05_202605'
const batch = 'MAINT05-MAY26-OPENING-ADV'
const hireDate = '2026-01-01'
const hireDateReason = 'QA placeholder — hire date is a client input (Maint May 2026 coverage)'
const sourceDocumentKey = 'MAINT05-REF-setup-inputs-ADV-BL-ADV-OLD'
const hrLogin = 'QA-MAINT05-HR'
const payrollLogin = 'QA-MAINT05-PAYROLL'

if (config.expectedDb !== expectedDb || config.apiPort !== 3640 || config.appPort !== 4813) {
  throw new HarnessError('CONFIGURATION', 'MAINT05 E-9 advances require the guarded working database on ports 3640/4813.')
}
const registered = JSON.parse(readFileSync(path.join(runDir, 'data/registered-people.json'), 'utf8')) as RegisteredPerson[]
const people = new Map(registered.map((person) => [person.alias, person]))
type Setup = {
  database: string
  people: Array<{ alias: string; hireDate: string; hireDateReason: string; money: { BL: number; BM: number }; moneyCells: { BL: string; BM: string } }>
  advancesCurrent: Array<{ alias: string; amount: number; sourceCell: string }>
  advancesCurrentZero: Array<{ alias: string; amount: number; sourceCell: string; reason: string }>
  advancesOld: Array<{ alias: string; amount: number; sourceCell: string }>
  advanceTotals: { currentBL: number; oldBM: number }
}
const setup = JSON.parse(readFileSync(path.join(runDir, 'data/maint05-setup-map.json'), 'utf8')) as Setup
const hireReadback = JSON.parse(readFileSync(path.join(runDir, 'data/stage1-e2-ss-hire-readback.json'), 'utf8')) as {
  database: string; hireDate: string; hireDateReason: string; people: Array<{ alias: string; saved: string; status: string }>
}
const expectedByAlias = new Map(setup.people.map((person) => [person.alias, person]))
const toMoney = (value: number, label: string): string => {
  if (!Number.isFinite(value) || value <= 0) throw new HarnessError('CONFIGURATION', `${label} must be positive to enter in E-9.`)
  return value.toFixed(4)
}
const buildPlans = (rows: Array<{ alias: string; amount: number; sourceCell: string }>, kind: PlanInput['kind']): PlanInput[] => rows.map((row) => {
  const registeredPerson = people.get(row.alias)
  const person = expectedByAlias.get(row.alias)
  if (!registeredPerson?.jobNumber || !person) throw new HarnessError('CONFIGURATION', `E-9 is missing the Maint source/registered person ${row.alias}.`)
  const amount = toMoney(row.amount, `${row.alias} ${kind} installment`)
  return { alias: row.alias, jobNumber: registeredPerson.jobNumber, sourceRef: `MNT05-ADV-${row.alias}-${kind === 'current_BL' ? 'BL' : 'BM'}`,
    voucherNo: `MNT05-ADV-${row.alias}-${kind === 'current_BL' ? 'BL' : 'BM'}`, principal: amount, installment: amount, sourceCell: row.sourceCell, kind }
})
const currentPlans = buildPlans(setup.advancesCurrent, 'current_BL')
const oldPlans = buildPlans(setup.advancesOld, 'old_BM')
const plans: PlanInput[] = [...currentPlans, ...oldPlans]
const recipientAliases = Array.from(new Set([...currentPlans, ...oldPlans, ...setup.advancesCurrentZero].map((plan) => plan.alias))).sort()
const totalPrincipal = plans.reduce((sum, plan) => sum + Number(plan.principal), 0).toFixed(4)
if (setup.database !== expectedDb || currentPlans.length !== 35 || oldPlans.length !== 6 || setup.advancesCurrentZero.length !== 1
  || setup.advancesCurrentZero[0]?.alias !== 'N15' || Number(totalPrincipal) !== 4950
  || setup.advanceTotals.currentBL !== 4050 || setup.advanceTotals.oldBM !== 900 || recipientAliases.length !== 36
  || hireReadback.database !== expectedDb || hireReadback.hireDate !== hireDate || hireReadback.hireDateReason !== hireDateReason
  || recipientAliases.some((alias) => !hireReadback.people.some((person) => person.alias === alias && person.saved === expectedByAlias.get(alias)?.hireDate))) {
  throw new HarnessError('CONFIGURATION', `E-9 Maint advance inputs or E-2 recipient dates differ from the user ruling: ${JSON.stringify({ current: currentPlans.length, old: oldPlans.length, recipients: recipientAliases.length, totalPrincipal, totals: setup.advanceTotals })}.`)
}

function guardUi(): void {
  execFileSync('bash', [path.join(scriptDir, 'guard-db.sh'), '--api', '--app'], { stdio: 'inherit', env: process.env })
}
const query = (sql: string, name: string) => readonlyQuery(sql, { name: `maint05-e9-${name}`, config }).result.trim()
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

if (count("SELECT count(*) FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.year_month='2026-05'", 'before-may-run-count') !== 0) {
  throw new Error('E-9 advance setup refuses after a May payroll run exists.')
}
const batchCount = count(`SELECT count(*) FROM opening_balance_batch WHERE label_ar='${esc(batch)}'`, 'batch-count')
if (batchCount > 1) throw new Error('E-9 batch label is not unique; refusing to guess.')

const browser = await launchBrowser(config)
const hrContext = await createContext(browser, { config, userId: hrLogin })
const payrollContext = await createContext(browser, { config, userId: payrollLogin })
let zeroAttempt: Record<string, unknown> = {}
try {
  const hr = await loginAs(hrContext, hrLogin, config)
  const payroll = await loginAs(payrollContext, payrollLogin, config)
  if (batchCount === 0) {
    await act('E-9 open Maint May opening batch', `${hrLogin} / scoped HR`, () => e9.openBatch(hr, {
      asOf: '2026-05-01', label: batch, source: 'customer',
    }, { config, evidence: 'shot', evidenceKey: 'stage1-e9-opening-batch' }))
  }
  if (count(`SELECT count(*) FROM opening_balance_batch WHERE label_ar='${esc(batch)}' AND as_of_date=DATE '2026-05-01' AND control_source='customer'`, 'batch-open-readback') !== 1) {
    throw new Error('E-9 opening batch readback did not match its May date and customer source.')
  }

  for (const alias of recipientAliases) {
    const registeredPerson = people.get(alias)!
    const setupPerson = expectedByAlias.get(alias)!
    if (readOne(`SELECT hire_date::text FROM person WHERE master_job_number='${esc(registeredPerson.jobNumber)}' AND archived_at IS NULL`, `e2-hire-date-${alias}`) !== setupPerson.hireDate) {
      throw new Error(`E-9 refuses because E-2 hire date for ${alias} differs from ${setupPerson.hireDate}.`)
    }
    const hireRef = `MNT05-HIRE-${alias}`
    const existingHire = count(`SELECT count(*) FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='${esc(batch)}' AND p.source_ref='${esc(hireRef)}' AND p.status<>'void'`, `hire-plan-${alias}-count`)
    if (existingHire > 1) throw new Error(`E-9 has duplicate hire-date plans for ${alias}.`)
    if (existingHire === 0) {
      await act(`E-9 record labelled E-2 hire-date input ${alias}`, `${hrLogin} / scoped HR`, () => e9.createPlan(hr, {
        batch, kind: 'hire_date', person: registeredPerson.jobNumber, sourceRef: hireRef, hireDate: setupPerson.hireDate,
        note: `CONVENTION: ${setupPerson.hireDate} is the E-2 hire date saved for this person; it remains a QA placeholder and is not client-confirmed. Reason: ${setupPerson.hireDateReason ?? hireDateReason}.`,
      }, { config }))
    }
    const hirePlanRaw = readOne(`SELECT json_build_object('status',p.status,'hire_date',p.hire_date::text)::text
      FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='${esc(batch)}' AND p.source_ref='${esc(hireRef)}'`, `hire-plan-${alias}-readback`)
    const hirePlan = JSON.parse(hirePlanRaw) as { status: string; hire_date: string }
    if (hirePlan.hire_date !== setupPerson.hireDate) throw new Error(`E-9 hire-date plan did not match for ${alias}.`)
    if (hirePlan.status === 'entered') {
      await act(`E-9 independently verify labelled hire-date plan ${alias}`, `${payrollLogin} / scoped payroll`, () => e9.verifyPlan(payroll, {
        batch, sourceRef: hireRef, note: 'Verified only against the labelled E-2 QA placeholder; not an actual client-provided hire date.',
      }, { config }))
    } else if (hirePlan.status !== 'verified' && hirePlan.status !== 'posted') {
      throw new Error(`E-9 hire-date plan for ${alias} has unexpected state ${hirePlan.status}.`)
    }
  }

  const zeroAttemptPath = path.join(runDir, 'data/stage1-advances-zero-current-attempt.json')
  const zero = setup.advancesCurrentZero[0]!
  const zeroSourceRef = `MNT05-ADV-${zero.alias}-BL`
  const zeroExisting = count(`SELECT count(*) FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='${esc(batch)}' AND p.source_ref='${esc(zeroSourceRef)}' AND p.status<>'void'`, 'zero-current-existing-count')
  if (zeroExisting > 1) throw new Error('E-9 has duplicate plans for the zero current BL input.')
  if (zeroExisting === 0 && !existsSync(zeroAttemptPath)) {
    const zeroPerson = people.get(zero.alias)!
    guardUi()
    let zeroResult: { status?: number; planId?: string } = {}
    let zeroError: string | null = null
    try {
      zeroResult = await e9.createPlan(hr, {
        batch, kind: 'advance_plan', person: zeroPerson.jobNumber, sourceRef: zeroSourceRef, voucherNo: zeroSourceRef,
        amount: '0.0000', installmentsTotal: '1', installmentsPosted: '0',
        note: `CONVENTION ADV-BL: SALARY!${zero.sourceCell} is zero; this one UI attempt checks whether E-9 accepts a zero-current advance.`,
      }, { config }) as { status?: number; planId?: string }
    } catch (error) {
      zeroError = error instanceof Error ? error.message : String(error)
    }
    await hr.getByText('تعذّر حفظ الخطة').waitFor({ state: 'visible', timeout: 3000 }).catch(() => undefined)
    const visibleFeedback = await hr.locator('main').innerText().catch(() => '')
    const rows = count(`SELECT count(*) FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='${esc(batch)}' AND p.source_ref='${esc(zeroSourceRef)}' AND p.status<>'void'`, 'zero-current-after-attempt-count')
    const refusalText = rows === 0 ? visibleFeedback.match(/تعذّر حفظ الخطة[\s\S]*?(?=إلغاء|$)/)?.[0]?.trim() ?? visibleFeedback : null
    zeroAttempt = { alias: zero.alias, sourceCell: zero.sourceCell, requestedAmount: '0.0000', ...zeroResult,
      outcome: rows === 0 ? 'refused' : 'accepted', planCountAfterAttempt: rows, refusalText, error: zeroError,
      expectedScope: 'zero-current BL not represented unless E-9 accepts it' }
    mkdirSync(path.dirname(zeroAttemptPath), { recursive: true, mode: 0o700 })
    writeFileSync(zeroAttemptPath, `${JSON.stringify(zeroAttempt, null, 2)}\n`, { mode: 0o600 })
  } else if (existsSync(zeroAttemptPath)) {
    zeroAttempt = JSON.parse(readFileSync(zeroAttemptPath, 'utf8')) as Record<string, unknown>
  }

  for (const [index, plan] of plans.entries()) {
    const oldCount = count(`SELECT count(*) FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='${esc(batch)}' AND p.source_ref='${esc(plan.sourceRef)}' AND p.status<>'void'`, `advance-plan-${plan.alias}-count`)
    if (oldCount > 1) throw new Error(`E-9 has duplicate advance plans for ${plan.alias}/${plan.kind}.`)
    if (oldCount === 0) {
      await act(`E-9 create advance opening plan ${plan.alias} ${plan.kind}`, `${hrLogin} / scoped HR`, () => e9.createPlan(hr, {
        batch, kind: 'advance_plan', person: plan.jobNumber, sourceRef: plan.sourceRef, voucherNo: plan.voucherNo,
        amount: plan.principal, installmentsTotal: '1', installmentsPosted: '0',
        note: `CONVENTION ADV-BL/ADV-OLD: principal ${plan.principal} JOD equals the single May installment from SALARY!${plan.sourceCell}; ${plan.sourceRef} is a client-input marker for this QA run, not an external voucher number. Outstanding balances are unknown.`,
      }, { config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1-e9-first-advance-plan' } : {}) }))
    }
    const scheduleRaw = readOne(`SELECT COALESCE(json_agg(json_build_object('amount',i.amount::text,'due_period',i.due_period,'sequence',i.sequence) ORDER BY i.sequence),'[]'::json)::text
      FROM opening_balance_installment i JOIN opening_balance_plan p ON p.id=i.plan_id JOIN opening_balance_batch b ON b.id=p.batch_id
      WHERE b.label_ar='${esc(batch)}' AND p.source_ref='${esc(plan.sourceRef)}'`, `advance-plan-${plan.alias}-schedule-before`)
    const schedule = JSON.parse(scheduleRaw) as Array<{ amount: string; due_period: string; sequence: number }>
    if (schedule.length !== 1 || Number(schedule[0]?.amount) !== Number(plan.installment) || schedule[0]?.due_period !== '2026-05') {
      await act(`E-9 set May installment only ${plan.alias} ${plan.kind}`, `${hrLogin} / scoped HR`, () => e9.setPlanInstallmentAmounts(hr, {
        batch, sourceRef: plan.sourceRef, amounts: [plan.installment],
      }, { config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1-e9-first-may-installment' } : {}) }))
    }
    const checkedSchedule = JSON.parse(readOne(`SELECT COALESCE(json_agg(json_build_object('amount',i.amount::text,'due_period',i.due_period,'sequence',i.sequence) ORDER BY i.sequence),'[]'::json)::text
      FROM opening_balance_installment i JOIN opening_balance_plan p ON p.id=i.plan_id JOIN opening_balance_batch b ON b.id=p.batch_id
      WHERE b.label_ar='${esc(batch)}' AND p.source_ref='${esc(plan.sourceRef)}'`, `advance-plan-${plan.alias}-schedule-after`)) as Array<{ amount: string; due_period: string; sequence: number }>
    if (checkedSchedule.length !== 1 || Number(checkedSchedule[0]?.amount) !== Number(plan.installment) || checkedSchedule[0]?.due_period !== '2026-05') {
      throw new Error(`E-9 May installment readback differs for ${plan.alias}/${plan.kind}: ${JSON.stringify(checkedSchedule)}`)
    }
    const planStatus = readOne(`SELECT p.status FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='${esc(batch)}' AND p.source_ref='${esc(plan.sourceRef)}'`, `advance-plan-${plan.alias}-status`)
    if (planStatus === 'entered') {
      await act(`E-9 independently verify ADV-${plan.alias}`, `${payrollLogin} / scoped payroll`, () => e9.verifyPlan(payroll, {
        batch, sourceRef: plan.sourceRef,
        note: `Verified against REF ${plan.sourceCell} and the user-authorized ADV-BL/ADV-OLD convention; outstanding balance is unknown and ${plan.sourceRef} is a client-input marker, not an external voucher.`,
      }, { config }))
    } else if (planStatus !== 'verified' && planStatus !== 'posted') {
      throw new Error(`E-9 advance plan ADV-${plan.alias} has unexpected state ${planStatus}.`)
    }
  }

  const totals = [
    { key: 'advances_total', value: totalPrincipal }, { key: 'advances_outstanding_total', value: totalPrincipal },
    { key: 'advances_withheld_total', value: '0.0000' }, { key: 'withheld_unvouchered_total', value: '0.0000' },
    { key: 'suspense_held_total', value: '0.0000' }, { key: 'ss_registered_wage_total', value: '0.0000' },
    { key: 'hire_date_verified_count', value: `${recipientAliases.length}.0000` }, { key: 'persons_in_batch_count', value: `${recipientAliases.length}.0000` },
    { key: 'in_flight_transfer_count', value: '0.0000' }, { key: 'open_review_item_count', value: '0.0000' },
  ]
  const matchedControls = count(`SELECT count(*) FROM migration_control_total m JOIN opening_balance_batch b ON b.id=m.batch_id WHERE b.label_ar='${esc(batch)}' AND m.status='match'`, 'control-match-count')
  if (matchedControls !== totals.length) {
    await act('E-9 supply QA-derived control totals', `${payrollLogin} / scoped payroll`, () => e9.supplyControlTotals(payroll, {
      batch, suppliedBy: 'QA-derived from Maint REF ADV-BL/ADV-OLD inputs; not an independent customer control total', sourceDocumentKey, controls: totals,
    }, { config, evidence: 'shot', evidenceKey: 'stage1-e9-supply-controls' }))
  }
  const batchStatus = readOne(`SELECT status FROM opening_balance_batch WHERE label_ar='${esc(batch)}'`, 'batch-status-before-reconcile')
  if (batchStatus !== 'reconciled' && batchStatus !== 'posted') {
    await act('E-9 reconcile opening batch', `${payrollLogin} / scoped payroll`, () => e9.reconcileBatch(payroll, { batch }, { config, evidence: 'shot', evidenceKey: 'stage1-e9-reconcile' }))
  }
  if (count(`SELECT count(*) FROM migration_control_total m JOIN opening_balance_batch b ON b.id=m.batch_id WHERE b.label_ar='${esc(batch)}' AND m.status='match'`, 'control-match-count-final') !== 10) {
    throw new Error('E-9 expected all ten QA-derived controls to match before posting.')
  }
  const statusBeforePost = readOne(`SELECT status FROM opening_balance_batch WHERE label_ar='${esc(batch)}'`, 'batch-status-before-post')
  if (statusBeforePost !== 'posted') {
    await act('E-9 post opening batch', `${payrollLogin} / scoped payroll`, () => e9.postBatch(payroll, {
      batch, reason: 'Post the Maint May opening advances using the user-authorized ADV-BL / ADV-OLD inputs and labelled E-2 hire-date conventions.',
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
if (finalReadback.database !== expectedDb || finalReadback.batch?.status !== 'posted' || finalReadback.advance_plans.length !== 41
  || finalReadback.advance_plans.some((plan) => plan.status !== 'posted' || plan.installments.length !== 1 || plan.installments[0]?.due_period !== '2026-05')
  || finalReadback.hire_date_plans.length !== recipientAliases.length || finalReadback.hire_date_plans.some((plan) => plan.status !== 'posted' || plan.hire_date !== hireDate)
  || finalReadback.controls.length !== 10 || finalReadback.controls.some((control) => control.status !== 'match')) {
  throw new Error(`E-9 final readback mismatch: ${JSON.stringify(finalReadback)}`)
}
const output = {
  ...finalReadback, convention: {
    principal: 'Use the matching Maint setup-inputs advance amount; principal equals the requested May installment because outstanding balances are unknown.',
    installment: 'One May 2026 installment equal to the SALARY BL/BM amount; no later installment schedule was supplied.',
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
process.stdout.write(`PASS MAINT05 E-9 ${JSON.stringify({ database: expectedDb, plans: finalReadback.advance_plans.length, principal: totalPrincipal, controls: finalReadback.controls.length, status: finalReadback.batch?.status, zeroAttempt: zeroAttempt.outcome, output: 'data/stage1-e9-advances.json' })}\n`)
