import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { e9 } from '../../../../../../../tools/e2e/actions/index.js'

type RegisteredPerson = { alias: string; jobNumber: string }
type OpeningPlan = { alias: string; july: string; schedule: string[] }

const config = loadConfig()
const runDir = config.runDir
const scriptDir = path.join(runDir, 'scripts')
const plans: OpeningPlan[] = [
  { alias: 'T03', july: '50.0000', schedule: ['50.0000', '50.0000', '50.0000', '50.0000', '50.0000', '50.0000'] },
  { alias: 'T07', july: '100.0000', schedule: ['100.0000', '100.0000', '100.0000', '100.0000', '100.0000', '100.0000'] },
  { alias: 'T09', july: '100.0000', schedule: ['100.0000', '100.0000', '100.0000', '150.0000', '150.0000', '150.0000'] },
  { alias: 'T36', july: '250.0000', schedule: ['250.0000', '250.0000', '250.0000', '250.0000', '250.0000', '250.0000'] },
]
const batch = 'TAD-JUL26-OPENING-R2'
const sourceDocumentKey = 'TADAMON-REF-employees.json-السلف'
const registered = JSON.parse(readFileSync(path.join(runDir, 'data/registered-people.json'), 'utf8')) as RegisteredPerson[]
const people = new Map(registered.map((person) => [person.alias, person]))
const expectedDb = 'tajwal_qa_tadamon_202607_r2'
if (config.expectedDb !== expectedDb || config.apiPort !== 3570 || config.appPort !== 4743) {
  throw new Error('E-9 Tadamon advance setup refuses a database or port mismatch.')
}
const hireDatePlaceholder = '2026-01-01'
const hireDateReadback = JSON.parse(readFileSync(path.join(runDir, 'data/stage1-r2-e2-hire-dates.json'), 'utf8')) as {
  database: string
  hire_date: string
  succeeded: string[]
}
if (hireDateReadback.database !== expectedDb || hireDateReadback.hire_date !== hireDatePlaceholder
  || plans.some((plan) => !hireDateReadback.succeeded.includes(plan.alias))) {
  throw new Error('E-9 posting gate: every included recipient must have the authorized 2026-01-01 E-2 hire-date readback.')
}
for (const plan of plans) {
  if (plan.schedule.length !== 6 || plan.schedule[0] !== plan.july) throw new Error(`Invalid July-December schedule for ${plan.alias}.`)
  if (!people.get(plan.alias)?.jobNumber) throw new Error(`Registered job number is missing for ${plan.alias}.`)
}

function guardUi(): void {
  execFileSync('bash', [path.join(scriptDir, 'guard-db.sh'), '--api', '--app'], { stdio: 'inherit', env: process.env })
}
function readOne(sql: string, name: string): string {
  const value = readonlyQuery(sql, { name, config }).result.trim()
  if (!value) throw new Error(`Readback ${name} returned no row.`)
  return value
}
function count(sql: string, name: string): number {
  const value = Number(readOne(sql, name))
  if (!Number.isFinite(value)) throw new Error(`Readback ${name} was not numeric.`)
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

if (count("SELECT count(*) FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.year_month='2026-07'", 'e9-before-july-run-count') !== 0) {
  throw new Error('E-9 advance setup refuses after a July payroll run exists.')
}
const batchAlreadyExists = count(`SELECT count(*) FROM opening_balance_batch WHERE label_ar='${batch}'`, 'e9-before-batch-count')
if (batchAlreadyExists > 1) throw new Error('E-9 batch label is not unique; refusing to continue.')

const browser = await launchBrowser(config)
const hrContext = await createContext(browser, { config, userId: 'U-133' })
const payrollContext = await createContext(browser, { config, userId: 'U-104' })
try {
  const hr = await loginAs(hrContext, 'U-133', config)
  const payroll = await loginAs(payrollContext, 'U-104', config)
  if (batchAlreadyExists === 0) {
    await act('E-9 open July opening batch', 'U-133 / HR', () => e9.openBatch(hr, {
      asOf: '2026-07-01', label: batch, source: 'customer',
    }, { config }))
  }
  if (count(`SELECT count(*) FROM opening_balance_batch WHERE label_ar='${batch}' AND as_of_date=DATE '2026-07-01' AND control_source='customer'`, 'e9-batch-open-readback') !== 1) {
    throw new Error('E-9 opening batch readback did not match its as-of date/source.')
  }

  for (const plan of plans) {
    const person = people.get(plan.alias)!
    if (readOne(`SELECT hire_date::text FROM person WHERE master_job_number='${person.jobNumber}' AND archived_at IS NULL`, `e9-e2-hire-date-${plan.alias}`) !== hireDatePlaceholder) {
      throw new Error(`E-9 refuses to proceed because E-2 hire date for ${plan.alias} does not match the authorized placeholder.`)
    }
    const sourceRef = `TAD-JUL26-${plan.alias}-ADV-OPEN`
    const amount = plan.schedule.reduce((sum, installment) => sum + Number(installment), 0).toFixed(4)
    const existingPlanCount = count(`SELECT count(*) FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='${batch}' AND p.source_ref='${sourceRef}' AND p.status<>'void'`, `e9-plan-${plan.alias}-before-count`)
    if (existingPlanCount === 0) {
      await act(`E-9 create opening advance ${plan.alias}`, 'U-133 / HR', () => e9.createPlan(hr, {
        batch, kind: 'advance_plan', person: person.jobNumber, sourceRef,
        amount, voucherNo: `QA-${sourceRef}`, channel: 'bank', installmentsTotal: '6', installmentsPosted: '0',
        note: 'CONVENTION: principal equals July recovery plus Aug-Dec scheduled recoveries from reference/employees.json. Voucher key and bank channel are QA-only placeholders because the source has no voucher/channel for older advances.',
      }, { config }))
    }
    const currentSchedule = JSON.parse(readOne(`SELECT COALESCE(json_agg(i.amount::text ORDER BY i.sequence),'[]'::json)::text
      FROM opening_balance_installment i JOIN opening_balance_plan p ON p.id=i.plan_id
      JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='${batch}' AND p.source_ref='${sourceRef}'`, `e9-schedule-${plan.alias}-before-readback`)) as string[]
    if (JSON.stringify(currentSchedule) !== JSON.stringify(plan.schedule)) {
      await act(`E-9 set July-Dec schedule ${plan.alias}`, 'U-133 / HR', () => e9.setPlanInstallmentAmounts(hr, {
        batch, sourceRef, amounts: plan.schedule,
      }, { config }))
    }
    const saved = JSON.parse(readOne(`SELECT json_build_object(
      'amount',p.amount::text,
      'installments',COALESCE(json_agg(json_build_object('sequence',i.sequence,'due_period',i.due_period,'amount',i.amount::text,'state',i.state) ORDER BY i.sequence),'[]'::json)
    )::text FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id
    LEFT JOIN opening_balance_installment i ON i.plan_id=p.id
    WHERE b.label_ar='${batch}' AND p.source_ref='${sourceRef}' GROUP BY p.id`, `e9-schedule-${plan.alias}-readback`)) as {
      amount: string; installments: Array<{ sequence: number; due_period: string; amount: string; state: string }>
    }
    if (Number(saved.amount) !== Number(amount) || JSON.stringify(saved.installments.map((item) => item.amount)) !== JSON.stringify(plan.schedule)) {
      throw new Error(`E-9 principal/schedule readback did not match ${plan.alias}.`)
    }

    const hireSourceRef = `TAD-JUL26-${plan.alias}-HIRE-DATE-CONVENTION`
    const hirePlanCount = count(`SELECT count(*) FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='${batch}' AND p.source_ref='${hireSourceRef}' AND p.status<>'void'`, `e9-hire-date-${plan.alias}-before-count`)
    if (hirePlanCount === 0) {
      await act(`E-9 create labelled hire-date placeholder ${plan.alias}`, 'U-133 / HR', () => e9.createPlan(hr, {
        batch, kind: 'hire_date', person: person.jobNumber, sourceRef: hireSourceRef, hireDate: hireDatePlaceholder,
        note: 'CONVENTION authorized for this rerun: the source has no actual hire date. 2026-01-01 is a labelled QA placeholder, also set through E-2; it is not a client-confirmed hire date.',
      }, { config }))
    }
    const hirePlanRaw = readOne(`SELECT json_build_object('status',p.status,'hire_date',p.hire_date::text)::text
      FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='${batch}' AND p.source_ref='${hireSourceRef}'`, `e9-hire-date-${plan.alias}-readback`)
    const hirePlan = JSON.parse(hirePlanRaw) as { status: string; hire_date: string }
    if (hirePlan.hire_date !== hireDatePlaceholder) throw new Error(`E-9 hire-date plan did not match the labelled placeholder for ${plan.alias}.`)
    if (hirePlan.status !== 'verified') {
      await act(`E-9 independent hire-date plan verification ${plan.alias}`, 'U-104 / payroll accountant', () => e9.verifyPlan(payroll, {
        batch, sourceRef: hireSourceRef,
        note: 'Verified against the explicit QA placeholder convention; this is not an actual client-provided hire date.',
      }, { config }))
    }
  }

  for (const plan of plans) {
    const sourceRef = `TAD-JUL26-${plan.alias}-ADV-OPEN`
    const status = readOne(`SELECT p.status FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='${batch}' AND p.source_ref='${sourceRef}'`, `e9-plan-${plan.alias}-status`)
    if (status !== 'verified') {
      await act(`E-9 independent plan verification ${plan.alias}`, 'U-104 / payroll accountant', () => e9.verifyPlan(payroll, {
        batch, sourceRef, note: 'Verified against the REF salary-family recovery and scheduled installment source rows; the principal/schedule convention is recorded in the plan note.',
      }, { config }))
    }
  }

  await act('E-9 supply QA-derived control totals', 'U-104 / payroll accountant', () => e9.supplyControlTotals(payroll, {
    batch, suppliedBy: 'QA-derived from Tadamon REF; not an independent customer control total', sourceDocumentKey,
    controls: [
      { key: 'advances_total', value: '3150.0000' }, { key: 'advances_outstanding_total', value: '3150.0000' },
      { key: 'advances_withheld_total', value: '0.0000' }, { key: 'withheld_unvouchered_total', value: '0.0000' },
      { key: 'suspense_held_total', value: '0.0000' }, { key: 'ss_registered_wage_total', value: '0.0000' },
      { key: 'hire_date_verified_count', value: '4.0000' }, { key: 'persons_in_batch_count', value: '4.0000' },
      { key: 'in_flight_transfer_count', value: '0.0000' }, { key: 'open_review_item_count', value: '0.0000' },
    ],
  }, { config }))
  await act('E-9 reconcile opening batch', 'U-104 / payroll accountant', () => e9.reconcileBatch(payroll, { batch }, { config }))
  if (count(`SELECT count(*) FROM migration_control_total m JOIN opening_balance_batch b ON b.id=m.batch_id WHERE b.label_ar='${batch}' AND m.status='match'`, 'e9-control-match-count') !== 10) {
    throw new Error('E-9 opening control totals did not all reconcile.')
  }
  await act('E-9 post opening batch', 'U-104 / payroll accountant', () => e9.postBatch(payroll, {
    batch, reason: 'Tadamon July 2026 payroll opening advances; principal and schedule follow the labelled REF convention.',
  }, { config }))
} finally {
  await closeContext(hrContext)
  await closeContext(payrollContext)
  await browser.close()
}

const raw = readOne(`SELECT json_build_object(
  'database',current_database(),
  'batch',(SELECT json_build_object('id',b.id,'label',b.label_ar,'as_of',b.as_of_date,'source',b.control_source,'status',b.status) FROM opening_balance_batch b WHERE b.label_ar='${batch}'),
  'plans',COALESCE((SELECT json_agg(json_build_object(
    'alias',CASE WHEN p.source_ref LIKE '%T03-%' THEN 'T03' WHEN p.source_ref LIKE '%T07-%' THEN 'T07' WHEN p.source_ref LIKE '%T09-%' THEN 'T09' ELSE 'T36' END,
    'person_id',p.person_id,'source_ref',p.source_ref,'voucher_no',p.voucher_no,'channel',p.disbursed_channel,'principal',p.amount::text,
    'installments_total',p.installments_total,'installments_posted',p.installments_posted,'status',p.status,
    'installments',(SELECT json_agg(json_build_object('sequence',i.sequence,'due_period',i.due_period,'amount',i.amount::text,'state',i.state) ORDER BY i.sequence) FROM opening_balance_installment i WHERE i.plan_id=p.id)
  ) ORDER BY p.source_ref) FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='${batch}' AND p.kind='advance_plan'),'[]'::json),
  'control_totals',COALESCE((SELECT json_agg(json_build_object('key',m.key,'value',m.control_value::text,'status',m.status) ORDER BY m.key) FROM migration_control_total m JOIN opening_balance_batch b ON b.id=m.batch_id WHERE b.label_ar='${batch}'),'[]'::json)
)::text`, 'e9-final-readback')
const output = JSON.parse(raw) as { database: string; batch: { status: string }; plans: Array<{ alias: string; principal: string; status: string; installments: Array<{ amount: string; due_period: string }> }>; control_totals: Array<{ status: string }> }
if (output.database !== expectedDb || output.batch?.status !== 'posted' || output.plans.length !== 4 || output.plans.some((plan) => plan.status !== 'posted') || output.control_totals.length !== 10 || output.control_totals.some((control) => control.status !== 'match')) {
  throw new Error('E-9 final readback did not verify the posted opening balance batch.')
}
const outPath = path.join(runDir, 'data/stage1-r2-e9-advances.json')
mkdirSync(path.dirname(outPath), { recursive: true, mode: 0o700 })
writeFileSync(outPath, `${JSON.stringify({ ...output, conventions: { principal: 'July recovery + Aug-Dec scheduled recoveries', installmentsPosted: 0, voucherNo: 'Synthetic QA refs; source has no voucher IDs', channel: 'bank UI default; source has no historic payout channel', hireDate: 'Explicit user-authorized 2026-01-01 QA placeholder set through E-2; not client-confirmed', controlTotals: 'QA-derived from plans, not independent customer totals' } }, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(output)}\n`)
