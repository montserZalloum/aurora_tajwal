import { describe, expect, it } from 'vitest'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { createSettlementService } from '../../../src/money/disbursement/index.js'
import {
  P5_PERIOD_MAY,
  seedPayCycleFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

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
 * - **Red for the right reason.** `createSettlementService()` throws
 *   `owedBy('SettlementService', 'P5-T13')` — the assembler is T13's. The factory call is
 *   labelled `RED HERE`.
 * - **Reaches the writer.** The `settlement` row (and its `net_payable`) is the OUTCOME of
 *   `SettlementService.assemble` (the barrel factory). The fixture seeds the cycle and its
 *   participants (the SUBJECT); no fixture writes a settlement here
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

describe('J1 · a free-date cycle 13 Apr–17 May assembles its two monthly halves into ONE settlement', () => {
  it('the three participants each get one settlement, net_payable truncated once at 2 dp', async () => {
    await seedPayrollRuleLayer()

    // The three SUBJECT participants: a person + contract each, no classification needed
    // (the cycle pays `flat_cycle`; BR-20 is J3's subject).
    const a = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '40.0000',
      classify: false,
      workedDays: [],
    })
    const b = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '40.0000',
      classify: false,
      workedDays: [],
    })
    const c = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '40.0000',
      classify: false,
      workedDays: [],
    })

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

    // RED HERE: `createSettlementService()` throws `owedBy('SettlementService', 'P5-T13')`.
    const settlements = createSettlementService()
    expect(cycle.id).toBeTruthy()

    // When T13 lands: participant A worked 100 h across both halves, B 80 h, C 60 h.
    //   A: 100 × 40 ÷ 12 = 333.333333…  ⇒ line 4 dp 333.3333; net = 333.3333 ⇒ payable 333.33
    //   B:  80 × 30 ÷ 12 = 200.0000000  ⇒ line 4 dp 200.0000; net = 200.0000 ⇒ payable 200.00
    //   C:  60 × 24 ÷ 12 = 120.0000000  ⇒ line 4 dp 120.0000; net = 120.0000 ⇒ payable 120.00
    // (BR-13: `trunc`, never round — `0504:138-139`, `0510:80-81`.)
    const expected = new Map<string, string>([
      [a.person.id, '333.33'],
      [b.person.id, '200.00'],
      [c.person.id, '120.00'],
    ])
    for (const participant of [a, b, c]) {
      const response = await settlements.assemble(
        { pay_cycle_id: cycle.id, person_id: participant.person.id },
        CTX,
      )
      expect(response.settlement).toBeTruthy()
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
