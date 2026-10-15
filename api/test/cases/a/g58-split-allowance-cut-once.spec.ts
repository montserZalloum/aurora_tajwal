import { describe, expect, it } from 'vitest'
import { Dec, Money, truncate } from '@tajwal/contracts'
import { createContractService } from '../../../src/kernel/identity/index.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { createSettlementService } from '../../../src/money/disbursement/index.js'
import { createAllowanceCalculator } from '../../../src/money/payroll/allowances.factories.js'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import { createTraceStore } from '../../../src/kernel/rules/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { PERMISSIONS } from '../../authz/matrix.js'
import { completeDepartmentDaysFixture } from '../../fixtures/approval/complete-sheets.js'
import type { OrgFixture } from '../../fixtures/p1/index.js'
import {
  P5_PERIOD_JULY,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'
import { freezePaymentRunForTest } from '../../support/freeze-payroll-run.js'

/**
 * G-58 — a split allowance is ONE figure, so it is cut to 4 dp ONCE (Cementra Other July 2026,
 * coverage run 01, attempt 2).
 *
 * C01 holds a 25 JOD general allowance (worked days ÷ 26 KK pattern days). A mid-month
 * amendment effective 2 Jul 2026 split the window (PD-594) into Jul 1 (1 pattern day) and
 * Jul 2–31 (25), and each part's line was cut to 4 dp on its own:
 *   25 × 1/26 = 0.961538… → 0.9615;  25 × 25/26 = 24.038461… → 24.0384;  Σ = 24.9999.
 * C01 has TWO concurrent contracts (P and S, the workbook's «1» twin row), both amended, so the
 * person's net was 486.2498 and `TRUNC(net, 2)` paid 486.24 against the workbook's
 * 182.25 + 304.00 = 486.25 (SALARY rows 28/29). Unamended, the same month stores 25.0000.
 *
 * Golden (not from the SUT): an unsplit month stores trunc(25 × 26/26, 4) = 25.0000, so the
 * split parts must sum to 25.0000 — the first part unchanged at 0.9615, the last part
 * 24.0385 carrying the first part's 0.0000384… remainder. Daily-rate contracts at 9.0000/day
 * (Cementra's 1.125 × 8 h) keep basic exact, so the net isolates the allowance.
 *
 * Negative controls: a lone (unsplit) window keeps its single 4-dp cut (25 × 2/26 = 1.9230,
 * C12's figure — no rounding up to 1.9231); two CONCURRENT contracts never pool into one
 * figure (each contract's chain sums to its own 25.0000).
 *
 * G-60: the pay-model lines had the same per-version cut. A 500 monthly salary amended on
 * 2 Jul with its rate unchanged stored 16.1290 + 483.8709 = 499.9999 against the unamended
 * twin's 500.0000. The plain `it` below is the red-first regression for the person-level
 * chain carry in `run/compute.ts`; nearby cases pin rate changes, three segments, and premiums.
 */

const CTX: WriteContext = {
  actorId: 'g58-split-allowance',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'g58-split-allowance',
}
const PERIOD = P5_PERIOD_JULY
const BOUNDARY = '2026-07-02'
const ACTOR_ID = 'G58ACTOR00000000000000000'

function actor(org: OrgFixture, asOf = BOUNDARY): ScopeContext {
  return {
    principal: {
      userAccountId: ACTOR_ID,
      realm: 'staff',
      roles: ['hr'],
      permissions: [...PERMISSIONS],
      legalEntityId: org.legalEntityId,
    },
    scopes: [
      { kind: 'legal_entity', ref: org.legalEntityId },
      { kind: 'client', ref: org.clientId },
      { kind: 'site', ref: org.siteId },
      { kind: 'department', ref: org.openDepartmentId },
      { kind: 'work_package', ref: org.workPackageId },
    ],
    asOf,
  }
}

type Contract = { id: string; personId: string }

async function seedContract(options: {
  org?: OrgFixture
  personId?: string
  jobTitleId?: string
  workedDays?: number[]
}) {
  const month = await seedPayrollMonthFixture({
    period: PERIOD,
    attendanceType: 'يوميات',
    payRateKind: 'daily',
    payRate: '9.0000',
    hoursPerDay: 8,
    contractFrom: '2026-01-01',
    ssEnrolled: false,
    primary: options.personId === undefined,
    ...(options.org ? { org: options.org } : {}),
    ...(options.personId ? { personId: options.personId } : {}),
    ...(options.workedDays ? { workedDays: options.workedDays } : {}),
    ...(options.jobTitleId ? { jobTitleId: options.jobTitleId } : {}),
  })
  await ownerPool().query(
    `INSERT INTO user_account (id, realm, login, display_name, status, created_by)
     VALUES ($1, 'staff', 'g58-actor', 'g58-actor', 'active', 'g58') ON CONFLICT DO NOTHING`,
    [ACTOR_ID],
  )
  return month
}

async function grant(contractId: string, org: OrgFixture, scope: 'general' | 'personal', amount: string) {
  await createContractService().createAllowance(
    contractId,
    { scope, amount, valid_from: '2026-01-01', valid_to: null, note: null, reason: 'G-58 witness' },
    actor(org),
  )
}

async function amend(
  contractId: string,
  org: OrgFixture,
  code: string,
  effectiveFrom = BOUNDARY,
  payRate?: string,
): Promise<string> {
  const result = await createContractService().amend(
    contractId,
    {
      effective_from: effectiveFrom,
      changes: { device_work_code: code, ...(payRate === undefined ? {} : { pay_rate: payRate }) },
      reason: 'G-58 witness (WC-API shape)',
    },
    actor(org, effectiveFrom),
  )
  return result.successor.id
}

async function allowanceLines(contract: Contract) {
  return createAllowanceCalculator().compute(
    { employmentContractId: contract.id, personId: contract.personId, periodRef: PERIOD },
    CTX,
  )
}

/** The stored (4-dp) amount of every line of `lineType` across the given contracts' slips of one run. */
async function stored(runId: string, contractIds: string[], lineType: string): Promise<string[]> {
  const { rows } = await ownerPool().query<{ amount: string }>(
    `SELECT l.amount::text AS amount
       FROM payslip_line l JOIN payslip p ON p.id = l.payslip_id
      WHERE p.payroll_run_id = $1 AND p.employment_contract_id = ANY($2::text[]) AND l.line_type = $3
      ORDER BY p.employment_contract_id`,
    [runId, contractIds, lineType],
  )
  return rows.map((row) => row.amount)
}

async function storedLines(runId: string, contractIds: string[], lineType: string) {
  const { rows } = await ownerPool().query<{
    employment_contract_id: string
    amount: string
    exact_amount: string
    unit_rate: string | null
    hour_class: string | null
    trace_id: string | null
  }>(
    `SELECT p.employment_contract_id, l.amount::text AS amount, l.exact_amount::text AS exact_amount,
            l.unit_rate::text AS unit_rate, l.hour_class, l.trace_id
       FROM payslip_line l JOIN payslip p ON p.id = l.payslip_id
      WHERE p.payroll_run_id = $1 AND p.employment_contract_id = ANY($2::text[]) AND l.line_type = $3
      ORDER BY p.employment_contract_id`,
    [runId, contractIds, lineType],
  )
  return rows
}

async function personNet(runId: string, personId: string): Promise<string> {
  const { rows } = await ownerPool().query<{ net: string }>(
    `SELECT COALESCE(SUM(net), 0)::numeric(18,4)::text AS net FROM payslip WHERE payroll_run_id = $1 AND person_id = $2`,
    [runId, personId],
  )
  return rows[0]!.net
}

/** What the line builder stores (INV-6's 4-dp cut toward zero). */
const cut4 = (exact: string) => new Dec(exact).toDecimalPlaces(4, Dec.ROUND_DOWN).toFixed(4)

const sum = (values: readonly string[]) => Money.sum(values.map((v) => Money.of(v, 4)), 4).toString()

describe('G-58 · a split allowance is cut to 4 dp once, not once per contract version', () => {
  it('calculator: the last segment carries the earlier part’s remainder (general 0.9615 + 24.0385 = 25.0000)', async () => {
    await seedPayrollRuleLayer()
    const month = await seedContract({})
    await grant(month.contract.id, month.org, 'general', '25.0000')
    const successorId = await amend(month.contract.id, month.org, 'CEMO-P')

    const before = await allowanceLines({ id: month.contract.id, personId: month.person.id })
    const after = await allowanceLines({ id: successorId, personId: month.person.id })
    expect(before.map((l) => l.lineType)).toEqual(['allowance_general'])
    expect(after.map((l) => l.lineType)).toEqual(['allowance_general'])
    // The earlier part prices exactly as before.
    expect(before[0]!.exactAmount.startsWith('0.9615384615')).toBe(true)
    expect(JSON.stringify(before[0]!.trace)).not.toContain('split_truncation_carry')
    // The last part: 25 × 25/26 + (0.961538… − 0.9615).
    expect(cut4(after[0]!.exactAmount)).toBe('24.0385')
    expect(cut4(before[0]!.exactAmount)).toBe('0.9615')
    expect(JSON.stringify(after[0]!.trace)).toContain('split_truncation_carry')
  })

  it('calculator: a flat (personal) allowance split by calendar days also sums to the figure (0.9677 + 29.0323 = 30.0000)', async () => {
    await seedPayrollRuleLayer()
    const month = await seedContract({})
    await grant(month.contract.id, month.org, 'personal', '30.0000')
    const successorId = await amend(month.contract.id, month.org, 'CEMO-P')
    const [before] = await allowanceLines({ id: month.contract.id, personId: month.person.id })
    const [after] = await allowanceLines({ id: successorId, personId: month.person.id })
    const a = cut4(before!.exactAmount)
    const b = cut4(after!.exactAmount)
    // 30 × 1/31 = 0.967741… ; 30 × 30/31 = 29.032258… → 29.0322 alone, 29.0323 with the carry.
    expect([a, b]).toEqual(['0.9677', '29.0323'])
    expect(sum([a, b])).toBe('30.0000')
  })

  it('negative control: a lone window is cut once as before — 25 × 2/26 stays 1.9230 (C12), never rounded', async () => {
    await seedPayrollRuleLayer()
    const month = await seedContract({ workedDays: [27, 28] })
    await grant(month.contract.id, month.org, 'general', '25.0000')
    const [line] = await allowanceLines({ id: month.contract.id, personId: month.person.id })
    expect(cut4(line!.exactAmount)).toBe('1.9230')
    expect(JSON.stringify(line!.trace)).not.toContain('split_truncation_carry')
  })

  it('C01 end to end: two concurrent contracts, both amended on 2 Jul → stored allowances 50.0000, net and TRUNC(net, 2) equal the unamended twin', async () => {
    await seedPayrollRuleLayer()
    // C01: P and S concurrent contracts, both carrying 25 general, both amended on 2 Jul.
    const p = await seedContract({})
    const s = await seedContract({ org: p.org, personId: p.person.id, jobTitleId: p.lookups.jobTitleIds[1]! })
    await grant(p.contract.id, p.org, 'general', '25.0000')
    await grant(s.contract.id, p.org, 'general', '25.0000')
    const pNext = await amend(p.contract.id, p.org, 'CEMO-P')
    const sNext = await amend(s.contract.id, p.org, 'CEMO-S')
    // The twin: the same two contracts, never amended.
    const tp = await seedContract({ org: p.org })
    const ts = await seedContract({ org: p.org, personId: tp.person.id, jobTitleId: p.lookups.jobTitleIds[1]! })
    await grant(tp.contract.id, p.org, 'general', '25.0000')
    await grant(ts.contract.id, p.org, 'general', '25.0000')

    const period = await seedAccountingPeriodFixture({ departmentId: p.department.id, yearMonth: PERIOD })
    await completeDepartmentDaysFixture({ departmentId: p.department.id, yearMonth: PERIOD })
    const started = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      CTX,
    )
    const runId = started.run_id

    // Each contract's chain sums to its own figure — the concurrent contracts never pool.
    const pChain = await stored(runId, [p.contract.id, pNext], 'allowance_general')
    const sChain = await stored(runId, [s.contract.id, sNext], 'allowance_general')
    expect(pChain.toSorted()).toEqual(['0.9615', '24.0385'])
    expect(sChain.toSorted()).toEqual(['0.9615', '24.0385'])
    expect(sum([...pChain, ...sChain])).toBe('50.0000')
    const twin = await stored(runId, [tp.contract.id, ts.contract.id], 'allowance_general')
    expect(twin).toEqual(['25.0000', '25.0000'])

    // The person's net is the unamended twin's to the 4th decimal (was 0.0002 short).
    const amendedNet = await personNet(runId, p.person.id)
    const twinNet = await personNet(runId, tp.person.id)
    expect(amendedNet).toBe(twinNet)

    // Settlement: TRUNC(net, 2) once, at the person boundary.
    // A real start() already captured the run's approval basis.
    await freezePaymentRunForTest(runId, CTX)
    const settlement = createSettlementService()
    const assembled = await settlement.assemble({ period: PERIOD, person_id: p.person.id }, CTX)
    expect(assembled.settlement.payslip_ids).toHaveLength(4)
    expect(assembled.settlement.net).toBe(amendedNet)
    const settled = await settlement.settle(assembled.settlement.id, CTX)
    const twinAssembled = await settlement.assemble({ period: PERIOD, person_id: tp.person.id }, CTX)
    const twinSettled = await settlement.settle(twinAssembled.settlement.id, CTX)
    expect(settled.settlement.net_payable).toBe(twinSettled.settlement.net_payable)
    expect(settled.settlement.net_payable).toBe(truncate(Money.of(amendedNet, 4), 2).toString())
  }, 120_000)

  it('monthly basic across a same-rate amendment sums to the unamended salary (500.0000)', async () => {
    await seedPayrollRuleLayer()
    const base = {
      period: PERIOD,
      attendanceType: 'شهري' as const,
      payRateKind: 'monthly' as const,
      payRate: '500.0000',
      hoursPerDay: 8,
      contractFrom: '2026-01-01',
      ssEnrolled: false,
      primary: true,
    }
    const month = await seedPayrollMonthFixture(base)
    await ownerPool().query(
      `INSERT INTO user_account (id, realm, login, display_name, status, created_by)
       VALUES ($1, 'staff', 'g58-actor', 'g58-actor', 'active', 'g58') ON CONFLICT DO NOTHING`,
      [ACTOR_ID],
    )
    const successorId = await amend(month.contract.id, month.org, 'CEMO-P')
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: PERIOD })
    await completeDepartmentDaysFixture({ departmentId: month.department.id, yearMonth: PERIOD })
    const started = await createPayrollRunService().start({ accounting_period_id: period.id, version_kind: 'payment' }, CTX)
    const parts = await storedLines(started.run_id, [month.contract.id, successorId], 'basic')
    expect(parts.map((part) => [part.employment_contract_id, part.amount]).sort()).toEqual(
      [[month.contract.id, '16.1290'], [successorId, '483.8710']].sort(),
    )
    expect(sum(parts.map((part) => part.amount))).toBe('500.0000')
    const traces = await Promise.all(parts.map((part) => createTraceStore().get(part.trace_id!)))
    const carryByContract = new Map(parts.map((part, index) => [
      part.employment_contract_id,
      traces[index]?.steps.some((step) => step.label === 'split_truncation_carry') ?? false,
    ]))
    expect(carryByContract.get(month.contract.id)).toBe(false)
    expect(carryByContract.get(successorId)).toBe(true)
  }, 120_000)

  it('same-rate basic across three contract versions is cut once (16.1290 + 161.2903 + 322.5807 = 500.0000)', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: PERIOD,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '500.0000',
      hoursPerDay: 8,
      contractFrom: '2026-01-01',
      ssEnrolled: false,
      primary: true,
    })
    await ownerPool().query(
      `INSERT INTO user_account (id, realm, login, display_name, status, created_by)
       VALUES ($1, 'staff', 'g58-actor', 'g58-actor', 'active', 'g58') ON CONFLICT DO NOTHING`,
      [ACTOR_ID],
    )
    const middleId = await amend(month.contract.id, month.org, 'CEMO-P', '2026-07-02')
    const lastId = await amend(middleId, month.org, 'CEMO-P-2', '2026-07-12')
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: PERIOD })
    await completeDepartmentDaysFixture({ departmentId: month.department.id, yearMonth: PERIOD })
    const started = await createPayrollRunService().start({ accounting_period_id: period.id, version_kind: 'payment' }, CTX)

    const parts = await stored(started.run_id, [month.contract.id, middleId, lastId], 'basic')
    expect(parts.toSorted()).toEqual(['16.1290', '161.2903', '322.5807'])
    expect(sum(parts)).toBe('500.0000')
  }, 120_000)

  it('a mid-month rate change starts a new carry group; each segment keeps its own rate (500 → 600)', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: PERIOD,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '500.0000',
      hoursPerDay: 8,
      contractFrom: '2026-01-01',
      ssEnrolled: false,
      primary: true,
    })
    await ownerPool().query(
      `INSERT INTO user_account (id, realm, login, display_name, status, created_by)
       VALUES ($1, 'staff', 'g58-actor', 'g58-actor', 'active', 'g58') ON CONFLICT DO NOTHING`,
      [ACTOR_ID],
    )
    const successorId = await amend(month.contract.id, month.org, 'CEMO-P', '2026-07-16', '600.0000')
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: PERIOD })
    await completeDepartmentDaysFixture({ departmentId: month.department.id, yearMonth: PERIOD })
    const started = await createPayrollRunService().start({ accounting_period_id: period.id, version_kind: 'payment' }, CTX)

    const parts = await storedLines(started.run_id, [month.contract.id, successorId], 'basic')
    expect(parts.map((part) => [part.employment_contract_id, part.amount]).sort()).toEqual(
      [[month.contract.id, '241.9354'], [successorId, '309.6774']].sort(),
    )
    // Carry groups are keyed by the contract chain's uninterrupted pay rate: the 500 and 600
    // segments are each cut at their own stored 4-dp line, with no remainder crossing the change.
    expect(sum(parts.map((part) => part.amount))).toBe('551.6128')
  }, 120_000)

  it('same-rate hourly OT and rest premiums carry the final 4-dp remainder across versions', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: PERIOD,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '500.0000',
      hoursPerDay: 8,
      restWeekdays: [5],
      secondsByDay: { 3: 3600, 8: 9 * 3600, 18: 9 * 3600, 24: 3600 },
      contractFrom: '2026-01-01',
      ssEnrolled: false,
      primary: true,
    })
    await ownerPool().query(
      `INSERT INTO user_account (id, realm, login, display_name, status, created_by)
       VALUES ($1, 'staff', 'g58-actor', 'g58-actor', 'active', 'g58') ON CONFLICT DO NOTHING`,
      [ACTOR_ID],
    )
    const successorId = await amend(month.contract.id, month.org, 'CEMO-P', '2026-07-16')
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: PERIOD })
    await completeDepartmentDaysFixture({ departmentId: month.department.id, yearMonth: PERIOD })
    const started = await createPayrollRunService().start({ accounting_period_id: period.id, version_kind: 'payment' }, CTX)

    const overtime = await storedLines(started.run_id, [month.contract.id, successorId], 'overtime')
    const rest = await storedLines(started.run_id, [month.contract.id, successorId], 'rest_day_work')
    expect(overtime.map((line) => line.amount).toSorted()).toEqual(['2.5201', '2.5202'])
    expect(rest.map((line) => line.amount).toSorted()).toEqual(['3.0241', '3.0242'])
    expect(sum(overtime.map((line) => line.amount))).toBe('5.0403')
    expect(sum(rest.map((line) => line.amount))).toBe('6.0483')
  }, 120_000)
})
