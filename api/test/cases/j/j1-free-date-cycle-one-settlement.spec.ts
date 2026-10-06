import { SCOPE_LEVELS } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import {
  createPayrollComputeJobHandler,
  createPayrollRunService,
} from '../../../src/money/payroll/index.js'
import { createSettlementService } from '../../../src/money/disbursement/index.js'
import { seedPayCycleFixture, seedPayrollMonthFixture, seedPayrollRuleLayer } from '../../fixtures/p5/index.js'
import type { RuleSpec } from '../../fixtures/p0/index.js'
import { payModelTemplateId } from '../../../db/seed/templates.js'
import { ownerPool } from '../../setup.js'
import { completeDepartmentDaysFixture } from '../../fixtures/approval/complete-sheets.js'

/**
 * Case **J1** — `cases/j/j1-free-date-cycle-one-settlement.spec.ts`.
 *
 * `docs/phases/phase-5-payroll/gate.md:85` (§2.2, Group J):
 *
 *   > `j1-free-date-cycle-one-settlement.spec.ts` | 13 Apr–17 May ⇒ April half + May half
 *   > ⇒ one settlement; **74,850.5 h**, net **165,604.21** on the fixture; `TRUNC` once
 *
 * `docs/requirements.md:587` (case J1) — «One cycle 13 Apr–17 May: 32 source statements ×
 * per-month halves → SUMIF-by-name consolidation → 456 rows, one settlement (74,850.5h; net
 * 165,604.21)» — those two figures are the CORPUS fixture's and are asserted only in the
 * §8.2 corpus gate (T27). This file is the free-date-cycle mechanics on a small,
 * hand-stated fixture.
 *
 * `docs/PRD.md:1820-1834` (§5.5.8, `FR-PAY-16`/`BR-19`) and `docs/requirements.md:322-326`
 * (BR-19): a free-date cycle closes as per-calendar-month halves (accounting is monthly),
 * producing two payslips, and the settlement assembles them into ONE payment entity so
 * `TRUNC(net, 2)` is applied ONCE and not once per half. `docs/phases/phase-5-payroll/gate.md:104`
 * names the same object: «`settlement-halves-and-siblings.spec.ts` | one settlement, one
 * instruction».
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** The run path is the writer: `start({pay_cycle_id,
 *   version_kind:'payment'})` prices ONE slip per contract per calendar-month half (PD-399)
 *   and `assemble`/`settle` turn them into the ONE settlement. A green assertion here fails
 *   if the run stops producing both halves or the settlement stops truncating once.
 * - **Reaches the writer.** The `settlement` row (and its `net_payable`) is the OUTCOME of
 *   `SettlementService.assemble` + `settle` (the barrel factory), and the slips it aggregates
 *   are the run's. The fixture seeds only the inputs — the person, ONE contract, the two
 *   months' classified grids and the cycle — never a slip and never a settlement
 *   (`seedSettlementFixture` is for instruction/hold specs only — fixtures/p5/index.ts:909-911).
 * - **Golden not from the SUT.** The 4 dp / 2 dp arithmetic below is stated from hand
 *   inputs (hours and the personal daily rate) against the `flat_cycle` formula
 *   `hours × rate ÷ standard_day` (`spec.md:426`) with the two INV-6 truncation sites
 *   (`0504:138-139`, `0510:80-81`). No number is read off a response.
 * - **Negative control is reachable.** Each participant has a DIFFERENT personal rate, so a
 *   settlement that used one rate for all three, or applied `TRUNC` per half, fails the
 *   second participant's expected net — the fixture does not pre-bless the answer.
 * - **Pins sourced.** One settlement per (cycle, person, period): 0510:68-69. `net_payable`
 *   is 2 dp: 0510:80-81. 200 for the assembly is a service call (no route here).
 * - **Tenancy probe: N/A.** In-process service, no route, no entity-scoped read by id.
 *
 * PD-410: ONE contract per participant is live across BOTH halves (13 Apr–17 May). The month
 * fixture is called once per calendar month with `contractId` reuse, so the second month's
 * grid hangs off the SAME contract the first month's did; the run prices it once per half
 * (PD-399).
 *
 * PD-147: the harness truncates per TEST, so the whole world is built inside ONE `it()`.
 */

const CTX: WriteContext = {
  actorId: 'p5-j1',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-j1-free-date-cycle',
}

/** `flat_cycle` pay model: `hours × daily_rate ÷ standard_day` (`spec.md:426`, BR-20). */
const STANDARD_DAY = 12
const HOUR = 3600

/**
 * PD-410: the cycle's population prices `flat_cycle`, so the cohort rule is seeded into the
 * v2 system set exactly as `api/test/corpus/profiles.ts` does for the shutdown unit — a
 * priority-2 `pay_model` rule targeted at `legal_entity = TAJWAL AND attendance_type = يوميات`.
 */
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

describe('J1 · a free-date cycle 13 Apr–17 May assembles its two monthly halves into ONE settlement', () => {
  it('the three participants each get one settlement, net_payable truncated once at 2 dp', async () => {
    await seedPayrollRuleLayer({ extraRules: [FLAT_CYCLE_COHORT] })

    // The three SUBJECT participants: ONE contract each, live 13 Apr–17 May (PD-410), with
    // the attendance seeded per calendar month as `secondsByDay` (no classification needed
    // beyond phase 4's rollup, which `classify` runs). The chosen split keeps every per-day
    // record within the 8 h pattern day, so `basic = min(actual, roster)` is the worked time.
    //   A (40.0000): Apr 13–22 × 8 h = 80 h; May 1–2 × 8 h + May 3 × 4 h = 20 h ⇒ 100 h
    //   B (30.0000): Apr 13–17 × 8 h = 40 h; May 1–5 × 8 h              = 40 h ⇒  80 h
    //   C (24.0000): Apr 13–15 × 8 h = 24 h; May 1–4 × 8 h + May 5 × 4 h = 36 h ⇒  60 h
    const a = await seedPayrollMonthFixture({
      period: '2026-04',
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '40.0000',
      restWeekdays: [],
      workedDays: [],
      secondsByDay: grid([13, 14, 15, 16, 17, 18, 19, 20, 21, 22], 8),
      contractFrom: '2026-04-13',
      contractTo: '2026-04-30',
      primary: true,
      approvalState: 'unsigned',
    })
    await seedPayrollMonthFixture({
      period: '2026-05',
      contractId: a.contract.id,
      personId: a.person.id,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '40.0000',
      restWeekdays: [],
      workedDays: [],
      secondsByDay: { ...grid([1, 2], 8), 3: 4 * HOUR },
      org: a.org,
      contractTo: '2026-05-17',
      approvalState: 'unsigned',
    })

    const b = await seedPayrollMonthFixture({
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
      approvalState: 'unsigned',
    })
    await seedPayrollMonthFixture({
      period: '2026-05',
      contractId: b.contract.id,
      personId: b.person.id,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '30.0000',
      restWeekdays: [],
      workedDays: [],
      secondsByDay: grid([1, 2, 3, 4, 5], 8),
      org: b.org,
      contractTo: '2026-05-17',
      approvalState: 'unsigned',
    })

    const c = await seedPayrollMonthFixture({
      period: '2026-04',
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '24.0000',
      restWeekdays: [],
      workedDays: [],
      secondsByDay: grid([13, 14, 15], 8),
      contractFrom: '2026-04-13',
      contractTo: '2026-04-30',
      primary: true,
      approvalState: 'unsigned',
    })
    await seedPayrollMonthFixture({
      period: '2026-05',
      contractId: c.contract.id,
      personId: c.person.id,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '24.0000',
      restWeekdays: [],
      workedDays: [],
      secondsByDay: { ...grid([1, 2, 3, 4], 8), 5: 4 * HOUR },
      org: c.org,
      contractTo: '2026-05-17',
      approvalState: 'unsigned',
    })

    for (const participant of [a, b, c]) {
      await completeDepartmentDaysFixture({ departmentId: participant.department.id, yearMonth: '2026-04' })
      await completeDepartmentDaysFixture({ departmentId: participant.department.id, yearMonth: '2026-05' })
    }

    // ONE free-date cycle 13 Apr–17 May with its own population and personal daily rates
    // (`0501:28-67`; `spec.md:581`). `personal_daily_rate` is the shutdown's personal rate.
    const cycle = await seedPayCycleFixture({
      kind: 'free_date',
      periodStart: '2026-04-13',
      periodEnd: '2026-05-17',
      endMode: 'planned_editable',
      status: 'open',
      declaredStandardDayHours: STANDARD_DAY,
      participants: [
        { contractId: a.contract.id, personId: a.person.id, routing: 'direct', personalDailyRate: '40.0000' },
        { contractId: b.contract.id, personId: b.person.id, routing: 'direct', personalDailyRate: '30.0000' },
        { contractId: c.contract.id, personId: c.person.id, routing: 'direct', personalDailyRate: '24.0000' },
      ],
    })

    expect(cycle.id).toBeTruthy()

    // THE RUN + JOB are the writers (PD-399: one cycle run prices every calendar-month half,
    // one slip per (run, contract, period_ref)).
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
    await createPayrollRunService().freeze(started.run_id, { reason: 'اعتماد النسخة النهائية قبل التسوية' }, CTX)

    // The runs's two slips per participant: 100 h / 80 h / 60 h across the halves.
    //   A: 80 h × 40 ÷ 12 = 266.666666… ⇒ line 266.6666; 20 h × 40 ÷ 12 = 66.666666… ⇒
    //      66.6666; net = 333.3332 ⇒ payable 333.33
    //   B: 40 h × 30 ÷ 12 = 100.0000 each half; net = 200.0000 ⇒ payable 200.00
    //   C: 24 h × 24 ÷ 12 = 48.0000; 36 h × 24 ÷ 12 = 72.0000; net = 120.0000 ⇒ payable 120.00
    // (BR-13: `trunc`, never round — `0504:138-139`, `0510:80-81`.)
    const expected = new Map<string, string>([
      [a.person.id, '333.33'],
      [b.person.id, '200.00'],
      [c.person.id, '120.00'],
    ])
    const settlements = createSettlementService()
    for (const participant of [a, b, c]) {
      const response = await settlements.assemble(
        { pay_cycle_id: cycle.id, person_id: participant.person.id },
        CTX,
      )
      expect(response.settlement).toBeTruthy()
      await settlements.settle(response.settlement.id, CTX)
    }

    const { rows } = await ownerPool().query<{
      person_id: string
      net: string
      net_payable: string
      n: string
    }>(
      `SELECT person_id, net::text AS net, net_payable::text AS net_payable,
              count(*) OVER (PARTITION BY person_id)::text AS n
         FROM settlement WHERE pay_cycle_id = $1`,
      [cycle.id],
    )
    expect(rows, 'one settlement per participant, two halves inside it — 0510:68-69').toHaveLength(3)
    for (const row of rows) {
      expect(row.n, 'ONE settlement per person for the cycle').toBe('1')
      expect(row.net_payable, 'net truncated once at 2 dp — BR-13/INV-6').toBe(
        expected.get(row.person_id),
      )
    }
  })
})
