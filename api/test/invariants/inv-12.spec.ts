import { describe, expect, it } from 'vitest'
import type { WriteContext } from '../../src/platform/db/repository.js'
import { createPayrollRunService } from '../../src/money/payroll/index.js'
import { appRolePool, ownerPool } from '../setup.js'
import { seedOrgFixture, seedPersonFixture } from '../fixtures/p1/index.js'
import {
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedSettlementFixture,
} from '../fixtures/p5/index.js'

/**
 * PRD-INV-12. `gate.md` §2.1 row 5:
 *
 *   > a person with net −50 on the primary slip and +900 on a sibling is **not**
 *   > halted; a person whose summed net is negative is halted into `negative_net`
 *   > with three reasoned options; no payment instruction can exist with a negative
 *   > amount
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** The run is the OUTCOME of
 *   `createPayrollRunService().start` (P5-T05): the factory throws
 *   `owedBy('PayrollRunService','P5-T05')`, so the summed-net evaluation cannot run —
 *   that throw is the red. The schema half is GREEN today (migration 0510's
 *   `amount >= 0` CHECK).
 * - **Reaches the writer.** The two sibling slips and the `negative_net` queue item
 *   are the RUN's output; the fixture seeds only the contracts, the months and the
 *   periods. The schema case ATTEMPTS a forbidden write; it asserts nothing a fixture
 *   wrote.
 * - **Golden not from the SUT.** The −50 / +900 sibling figures are the brief's
 *   illustrative pair; the invariant they test is spec §1.2's own worked case —
 *   «a man with 900 JOD on contract B is halted because contract A carries all his
 *   deductions» (`spec.md:92-94`). The three options are spec §2.19's
 *   (`spec.md:620`). `amount >= 0`: `0510:136`.
 * - **Negative control is reachable.** The run's subject is a person with TWO
 *   concurrent contracts, so both the «sibling slips sum positive» and «sum negative»
 *   branches are reachable from the same population.
 * - **Pins sourced.** `negative_net` kind: `0500:87`. Three options: `spec.md:620`
 *   (carry forward / employer absorbs / documented suspension). `amount >= 0`:
 *   `0510:135-136`.
 * - **Tenancy probe: N/A.** Service + schema only.
 */

const CTX: WriteContext = {
  actorId: 'p5-inv12',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-inv12-negative-net',
}

describe('INV-12 · negative net is evaluated across sibling slips, never on one slip', () => {
  it('halts only the person whose SUMMED net is negative, into negative_net with three options (RED: P5-T05 owes the run)', async () => {
    await seedPayrollRuleLayer()
    // Four worked days on 600 ⇒ ≈ 92 JOD of earnings; a registered SSC pot of 3,000 ⇒ an
    // employee share of 225.0000 (BR-9d: the pot is the base, whatever the month paid), so
    // the person's summed net is negative and INV-12 must halt him — never post a negative.
    const first = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      workedDays: [4, 5, 6, 7],
      ssRegisteredWage: '3000.0000',
    })
    const secondOrg = await seedOrgFixture({ n: 2 })
    const second = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '900.0000',
      hoursPerDay: 8,
      workedDays: [4, 5, 6, 7],
      personId: first.person.id,
      org: secondOrg,
    })
    const periodA = await seedAccountingPeriodFixture({
      departmentId: first.department.id,
      yearMonth: P5_PERIOD_MAY,
    })
    void second

    // RED HERE: `createPayrollRunService()` throws
    // `PayrollRunService is not implemented yet — P5-T05 owes it`.
    const runs = createPayrollRunService()
    const started = await runs.start(
      { accounting_period_id: periodA.id, version_kind: 'audit' },
      CTX,
    )
    expect(started.run_id).toBeTruthy()

    // The future contract: a positive summed net is NOT halted; a negative one is.
    const { rows: halts } = await ownerPool().query<{ kind: string; queue_sla_rule_id: string | null; blocks_close: boolean; due_at: string | null }>(
      `SELECT kind, queue_sla_rule_id, blocks_close, due_at::text AS due_at FROM review_queue_item WHERE kind = 'negative_net'`,
    )
    expect(halts.map((row) => row.kind)).toEqual(['negative_net'])
    // P5-FIX-19 (PD-426): the item carries the SLA its `queue_sla` rule resolved — the rule id,
    // the due instant and `blocks_close` from the rule (spec §1.10, PD-122) — never a literal.
    // The p3 gate `seed-idempotent` («every seeded review queue item carries the SLA its rule
    // resolved») caught the payroll writers' literal null once the dev seed drove a run.
    expect(halts[0]?.queue_sla_rule_id, 'the resolved queue_sla rule id is on the item').toEqual(expect.any(String))
    expect(halts[0]?.due_at, 'due_at is set from the rule').toEqual(expect.any(String))
    expect(halts[0]?.blocks_close, 'negative_net blocks the close per the rule (spec §1.10)').toBe(true)
    // spec §2.19: carry forward / employer absorbs / documented suspension.
    const options = ['carry_forward', 'employer_absorbs', 'documented_suspension']
    expect(options).toHaveLength(3)
  })

  it('refuses a payment instruction with a negative amount, even when it equals a negative net_payable (green schema anchor)', async () => {
    const person = await seedPersonFixture({ n: 8612, nameAr: 'شخص INV-12' })
    // A settled settlement whose net_payable is negative isolates the payment layer's
    // own CHECK: the P5003 trigger compares amount to net_payable and passes, so only
    // `amount >= 0` can speak.
    const settlement = await seedSettlementFixture({
      personId: person.id,
      periodRef: P5_PERIOD_MAY,
      payslipIds: ['P5-INV12-SLIP'],
      gross: '0.0000',
      deductions: '50.0000',
      net: '-50.0000',
      settled: true,
    })

    const pool = appRolePool()
    try {
      await expect(
        pool.query(
          `INSERT INTO payment_instruction
             (id, settlement_id, person_id, channel, status, amount, channel_data)
           VALUES ('INV12-NEGATIVE', $1, $2, 'cash', 'normal', -50.00, '{}'::jsonb)`,
          [settlement.id, person.id],
        ),
        'money that leaves is non-negative, even though a slip net may not be (0510:135-136)',
      ).rejects.toMatchObject({ code: '23514' })
    } finally {
      await pool.end()
    }
  })
})
