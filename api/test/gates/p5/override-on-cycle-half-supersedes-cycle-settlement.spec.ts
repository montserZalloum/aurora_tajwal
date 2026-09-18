import { SCOPE_LEVELS } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import { createSettlementService } from '../../../src/money/disbursement/index.js'
import {
  createPayrollComputeJobHandler,
  createPayrollOverrideService,
  createPayrollRunService,
} from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { seedReasonCode, type RuleSpec } from '../../fixtures/p0/index.js'
import { defaultLegalEntityId } from '../../fixtures/p1/index.js'
import {
  seedAccountingPeriodFixture,
  seedPayCycleFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
  seedPayslipFixture,
} from '../../fixtures/p5/index.js'
import { payModelTemplateId } from '../../../db/seed/templates.js'
import { ownerPool } from '../../setup.js'

/**
 * `P5-FIX-24` (PD-441) — an override on a FREE-DATE CYCLE's half supersedes the ONE cycle
 * settlement that contains that half's slip, never «the person's settlement of the slip's
 * own period_ref». Mirrors `cases/j/j1-free-date-cycle-one-settlement.spec.ts`'s cycle
 * mechanics (one contract live across both halves, `flat_cycle`, a personal daily rate)
 * and `override-after-settle-reassembles.spec.ts`'s override/re-assemble shape.
 *
 * Sources, line by line:
 *   · DECISIONS.md PD-441 — `overrides/service.ts:279`'s `supersedeSettlement` matched
 *     `person_id AND period_ref = slip.period_ref`; a cycle's settlement carries the
 *     CYCLE'S END month (`2026-05` for 13 Apr–17 May), so an override on the April half's
 *     line (period_ref `2026-04`) matched nothing — the settlement stayed `settled`, its
 *     slips stayed `settled`, and `assemble` threw «no payable slips to assemble». The fix
 *     matches `payslip_ids @> ARRAY[slip.id]`, regardless of period_ref/pay_cycle_id.
 *   · PD-419 — a superseded settlement frees its slips (`payslip.status` back to
 *     `computed`, status only, PD-374) so the month/cycle re-assembles.
 *   · PD-374 — a slip's status flip is status only; the money on it is what the override
 *     moved.
 *   · 0510:68-69 — `settlement_cycle_person_period`, one settlement per (cycle, person,
 *     period_ref); 0518 — the partial UNIQUE lets a superseded row's key be reused by a
 *     fresh assemble.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** Before the fix, `supersedeSettlement`'s `WHERE person_id
 *   = $1 AND period_ref = $2` never matches the cycle settlement (its period_ref is
 *   `2026-05`, the slip's is `2026-04`): the settlement stays `settled`, the assert on its
 *   status fails first.
 * - **Reaches the writer.** The cycle, the run, the settled slips and the override are the
 *   SUBJECT; the settlement's new status, the slips' freed status and the re-assembled
 *   `net_payable` are the services' OUTCOME (`SettlementService.assemble`/`settle`,
 *   `PayrollOverrideService.apply`, the barrel factories).
 * - **Golden not from the SUT.** `flat_cycle`: `hours × personal_daily_rate ÷
 *   standard_day_hours` (spec.md:426, BR-20); a personal rate of 30.0000/day over a 12 h
 *   standard day prices the per-hour unit at EXACTLY 2.5000 (30 ÷ 12), so a 4 h reduction on
 *   one half is EXACTLY −10.0000 (2.5 × 4) — the pre-override total net minus 10.00, cut
 *   once at 2 dp (BR-13/INV-6). No number is read off a response.
 * - **Negative control is reachable.** The superseded settlement keeps its original
 *   `net_payable` rather than being rewritten in place; a service that mutated it in place
 *   would fail that assertion. A slip that was never settled has no live settlement to
 *   supersede, so the no-op case would fail if `apply()` threw or if a settlement row
 *   appeared from nowhere.
 * - **Pins sourced.** PD-441; PD-419; PD-374; 0510:68-69; 0518; `j1-…spec.ts`'s
 *   `flat_cycle` arithmetic; `override-after-settle-reassembles.spec.ts`'s override shape.
 * - **Tenancy probe: N/A.** In-process services, no route. `supersedeSettlement` runs
 *   inside the override service's own transaction and does no scoping of its own; the
 *   tenancy boundary is the earlier, scoped `loadLine` read (`WHERE id = $1 AND
 *   legal_entity_id = $2`, `overrides/service.ts`) that resolved the affected slip in the
 *   first place — by the time `supersedeSettlement` runs, the slip id already named a row
 *   in the caller's own legal entity.
 */

const CTX: WriteContext = {
  actorId: 'p5-fix24-j',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-fix24-cycle-half-supersede',
}

/** `flat_cycle` pay model: `hours × daily_rate ÷ standard_day` (`spec.md:426`, BR-20). */
const STANDARD_DAY = 12
const HOUR = 3600
const APPROVER_ID = 'p5-fix24-approver'

/** Same cohort rule `j1-…spec.ts` seeds for a `flat_cycle`-priced يوميات population. */
const FLAT_CYCLE_COHORT: RuleSpec = {
  kind: 'pay_model',
  targeting: {
    all: [
      { attr: 'legal_entity', op: 'eq', value: 'TAJWAL' },
      { attr: 'attendance_type', op: 'eq', value: 'يوميات' },
    ],
  },
  priority: 2,
  scopeLevel: SCOPE_LEVELS.system,
  templateId: payModelTemplateId('flat_cycle'),
  parameters: { standard_day_hours: STANDARD_DAY },
}

/** A month's `secondsByDay` grid from a list of days and their per-day hours. */
function grid(days: readonly number[], hours: number): Record<number, number> {
  return Object.fromEntries(days.map((day) => [day, hours * HOUR]))
}

async function ensureApprover(): Promise<void> {
  await ownerPool().query(
    `INSERT INTO user_account (id, realm, login, display_name, status, created_by)
     VALUES ($1, 'staff', $1, $1, 'active', 'spec')
     ON CONFLICT (id) DO NOTHING`,
    [APPROVER_ID],
  )
}

/** Builds the one-participant free-date cycle 13 Apr–17 May, settled once. */
async function seedSettledCycle(): Promise<{
  personId: string
  contractId: string
  cycleId: string
  aprilSlipId: string
  maySlipId: string
  firstSettlementId: string
}> {
  await seedPayrollRuleLayer({ extraRules: [FLAT_CYCLE_COHORT] })

  // ONE participant, ONE contract live 13 Apr–17 May (PD-410): 40 h in each half at a
  // personal daily rate of 30.0000 ⇒ per-hour unit rate EXACTLY 2.5000 (30 ÷ 12).
  const april = await seedPayrollMonthFixture({
    period: '2026-04',
    attendanceType: 'يوميات',
    payRateKind: 'daily',
    payRate: '30.0000',
    restWeekdays: [],
    workedDays: [],
    secondsByDay: grid([13, 14, 15, 16, 17], 8),
    contractFrom: '2026-04-13',
    contractTo: '2026-04-30',
    primary: true,
  })
  await seedPayrollMonthFixture({
    period: '2026-05',
    contractId: april.contract.id,
    personId: april.person.id,
    attendanceType: 'يوميات',
    payRateKind: 'daily',
    payRate: '30.0000',
    restWeekdays: [],
    workedDays: [],
    secondsByDay: grid([1, 2, 3, 4, 5], 8),
    org: april.org,
    contractTo: '2026-05-17',
  })

  const cycle = await seedPayCycleFixture({
    kind: 'free_date',
    periodStart: '2026-04-13',
    periodEnd: '2026-05-17',
    endMode: 'planned_editable',
    status: 'open',
    declaredStandardDayHours: STANDARD_DAY,
    participants: [
      {
        contractId: april.contract.id,
        personId: april.person.id,
        routing: 'direct',
        personalDailyRate: '30.0000',
      },
    ],
  })

  const started = await createPayrollRunService().start(
    { pay_cycle_id: cycle.id, version_kind: 'payment' },
    CTX,
  )
  await createPayrollComputeJobHandler().handle({
    run_id: started.run_id,
    actor_id: CTX.actorId,
    actor_role: CTX.actorRole,
    realm: 'staff',
    request_id: CTX.requestId,
  })

  const { rows: slipRows } = await ownerPool().query<{ id: string; period_ref: string }>(
    `SELECT id, period_ref::text AS period_ref FROM payslip
      WHERE payroll_run_id = $1 AND person_id = $2 ORDER BY period_ref`,
    [started.run_id, april.person.id],
  )
  expect(slipRows, 'two slips, one per calendar-month half').toHaveLength(2)
  const aprilSlip = slipRows.find((row) => row.period_ref === '2026-04')
  const maySlip = slipRows.find((row) => row.period_ref === '2026-05')
  if (!aprilSlip || !maySlip) throw new Error('the cycle run did not price both halves')

  const settlements = createSettlementService()
  const assembled = await settlements.assemble(
    { pay_cycle_id: cycle.id, person_id: april.person.id },
    CTX,
  )
  expect(assembled.settlement.net, '40 h × 30 ÷ 12 = 100.0000 per half ⇒ 200.0000').toBe(
    '200.0000',
  )
  const settled = await settlements.settle(assembled.settlement.id, CTX)
  expect(settled.settlement.net_payable, 'truncated once at 2 dp — BR-13/INV-6').toBe('200.00')

  return {
    personId: april.person.id,
    contractId: april.contract.id,
    cycleId: cycle.id,
    aprilSlipId: aprilSlip.id,
    maySlipId: maySlip.id,
    firstSettlementId: assembled.settlement.id,
  }
}

/** Proposes, approves (a SECOND actor, BR-16) and applies a −4 h override on a slip's basic line. */
async function overrideBasicLineHours(payslipId: string, fromHours: number, toHours: number): Promise<void> {
  const { rows: lineRows } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM payslip_line WHERE payslip_id = $1 AND line_type = 'basic'`,
    [payslipId],
  )
  const lineId = lineRows[0]?.id
  if (!lineId) throw new Error(`payslip ${payslipId} has no basic line`)

  await ensureApprover()
  const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: `P5-FIX24-${payslipId.slice(-6)}` })
  const entity = await defaultLegalEntityId()
  const proposer = { ...CTX, legalEntityId: entity }
  const approver = { ...CTX, actorId: APPROVER_ID, legalEntityId: entity }

  const overrides = createPayrollOverrideService()
  const proposed = await overrides.propose(
    {
      subject: { payslip_line: lineId },
      applied_value: `${toHours}.0000`,
      reason_code_id: reasonCodeId,
      note: `${fromHours} → ${toHours} h`,
    },
    proposer,
  )
  await overrides.approve(proposed.id, approver)
  await overrides.apply(proposed.id, approver)
}

describe('p5 gate · PD-441 — an override on a cycle half supersedes the ONE cycle settlement', () => {
  it('override on the FIRST half (April) slip supersedes the cycle settlement; re-assembly carries −10.00', async () => {
    const world = await seedSettledCycle()

    // 40 → 36 h on April's basic line: 4 h × 2.5000/h = EXACTLY −10.0000.
    await overrideBasicLineHours(world.aprilSlipId, 40, 36)

    const { rows: supersededRow } = await ownerPool().query<{
      status: string
      net_payable: string | null
    }>(`SELECT status, net_payable::text AS net_payable FROM settlement WHERE id = $1`, [
      world.firstSettlementId,
    ])
    expect(
      supersededRow[0]?.status,
      'the override on the April half supersedes the CYCLE settlement (PD-441), not nothing',
    ).toBe('superseded')
    expect(supersededRow[0]?.net_payable, 'the superseded settlement keeps its OLD net_payable').toBe(
      '200.00',
    )

    const { rows: slipStatuses } = await ownerPool().query<{ id: string; status: string }>(
      `SELECT id, status FROM payslip WHERE id = ANY($1::text[])`,
      [[world.aprilSlipId, world.maySlipId]],
    )
    for (const row of slipStatuses) {
      expect(row.status, `slip ${row.id} is freed back to computed (PD-419/PD-374)`).toBe('computed')
    }

    const settlements = createSettlementService()
    const second = await settlements.assemble(
      { pay_cycle_id: world.cycleId, person_id: world.personId },
      CTX,
    )
    expect(second.settlement.id, 'a NEW settlement, never the superseded one').not.toBe(
      world.firstSettlementId,
    )
    expect(second.settlement.net, '90.0000 (April, overridden) + 100.0000 (May) = 190.0000').toBe(
      '190.0000',
    )
    const resettled = await settlements.settle(second.settlement.id, CTX)
    expect(
      resettled.settlement.net_payable,
      'the pre-override net_payable (200.00) minus the 10.00 penalty, cut once at 2 dp = 190.00',
    ).toBe('190.00')
  })

  it('override on the SECOND half (May) slip behaves identically — no regression', async () => {
    const world = await seedSettledCycle()

    // 40 → 36 h on May's basic line: the same −10.0000.
    await overrideBasicLineHours(world.maySlipId, 40, 36)

    const { rows: supersededRow } = await ownerPool().query<{ status: string; net_payable: string | null }>(
      `SELECT status, net_payable::text AS net_payable FROM settlement WHERE id = $1`,
      [world.firstSettlementId],
    )
    expect(supersededRow[0]?.status, 'the override on the May half ALSO supersedes the cycle settlement').toBe(
      'superseded',
    )
    expect(supersededRow[0]?.net_payable, 'the superseded settlement keeps its OLD net_payable').toBe(
      '200.00',
    )

    const { rows: slipStatuses } = await ownerPool().query<{ id: string; status: string }>(
      `SELECT id, status FROM payslip WHERE id = ANY($1::text[])`,
      [[world.aprilSlipId, world.maySlipId]],
    )
    for (const row of slipStatuses) {
      expect(row.status, `slip ${row.id} is freed back to computed`).toBe('computed')
    }

    const settlements = createSettlementService()
    const second = await settlements.assemble(
      { pay_cycle_id: world.cycleId, person_id: world.personId },
      CTX,
    )
    expect(second.settlement.net, '100.0000 (April) + 90.0000 (May, overridden) = 190.0000').toBe(
      '190.0000',
    )
    const resettled = await settlements.settle(second.settlement.id, CTX)
    expect(
      resettled.settlement.net_payable,
      'identical to the first-half case: pre-override 200.00 minus 10.00 = 190.00',
    ).toBe('190.00')
  })

  it('override on a slip that was never settled supersedes nothing and throws nothing', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
      workedDays: [],
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: '2026-05',
      status: 'open',
    })
    const run = await seedPayrollRunFixture({
      versionKind: 'payment',
      accountingPeriodId: period.id,
      sequence: 1,
    })
    const slip = await seedPayslipFixture({
      payrollRunId: run.id,
      personId: month.person.id,
      contractId: month.contract.id,
      periodRef: '2026-05',
      gross: '600.0000',
      deductions: '0.0000',
      net: '600.0000',
      lines: [
        {
          lineType: 'basic',
          hourClass: 'basic',
          quantitySeconds: 208 * HOUR,
          unitRate: '2.41935483870967741935',
          exactAmount: '600.0000',
        },
      ],
    })
    // Never assembled, never settled — no settlement exists for this person at all.

    await overrideBasicLineHours(slip.id, 208, 210)

    const { rows: slipRow } = await ownerPool().query<{ status: string }>(
      `SELECT status FROM payslip WHERE id = $1`,
      [slip.id],
    )
    expect(slipRow[0]?.status, 'a never-settled slip stays computed — nothing to free').toBe('computed')

    const { rows: settlementRows } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM settlement WHERE person_id = $1`,
      [month.person.id],
    )
    expect(settlementRows, 'no settlement existed and none was conjured by the override').toHaveLength(0)
  })
})
