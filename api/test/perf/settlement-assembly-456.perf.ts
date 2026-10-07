import { beforeAll, describe, expect, it } from 'vitest'
import type { WriteContext } from '../../src/platform/db/repository.js'
import { createPayrollRunService } from '../../src/money/payroll/index.js'
import { createSettlementService } from '../../src/money/disbursement/index.js'
import { ownerPool } from '../setup.js'
import { seedPayrollPerfCycle, type PayrollPerfCycleCohort } from './seed-payroll.js'

/**
 * P5-T28 — `gate.md` §4's settlement-assembly budget: «Settlement assembly | the 456-row
 * cycle, two halves | < 10 s (plan budget)».
 *
 * The dataset is the shared `seed-payroll.ts` free-date cycle: 456 participants, one
 * contract each, a 15 Apr – 16 May 2026 window (PD-399's TWO calendar-month halves), with
 * attendance in both halves and the department classified for each month. The run is the
 * route's `start()` path; the measurement is the ASSEMBLY — 456 `assemble` calls, each
 * gathering one person's two half-slips into one settlement. `settle` runs afterwards
 * (timed separately) to prove the assembled entities are payable, but it is not the budget.
 *
 * CORRECTNESS BEFORE THE CLOCK. The run's slip count, the settlement count, the distinct
 * person count and the two-halves shape are asserted before the assembly time is trusted.
 *
 * MEASURED (2026-09-17, solo lane, local PostgreSQL on `localhost:5433`,
 * `TEST_DATABASE_URL=…/tajwal_test_p5t28`): **1,231 ms** for 456 `assemble` calls against
 * the 10,000 ms budget; the cycle run produced 912 slips (two halves × 456) and 1,824
 * lines, 0 halted; `settle` (not the budget) took 2,035 ms for the same 456 settlements.
 * `console.log` re-prints the figures on every run.
 */

const HEADCOUNT = 456
const ASSEMBLY_BUDGET_MS = 10_000

const CTX: WriteContext & { legalEntityId?: string } = {
  actorId: 'p5-t28-assembly-456',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-t28-assembly-456',
}

describe(`phase-5 gate §4 · settlement assembly, ${HEADCOUNT}-row cycle (< ${ASSEMBLY_BUDGET_MS / 1000} s)`, () => {
  let cohort: PayrollPerfCycleCohort

  beforeAll(async () => {
    cohort = await seedPayrollPerfCycle({ headcount: HEADCOUNT, prefix: 'P5SET' })
  }, 900_000)

  it(`assembles ${HEADCOUNT} settlements in under ${ASSEMBLY_BUDGET_MS} ms`, async () => {
    const { run_id } = await createPayrollRunService().start(
      { pay_cycle_id: cohort.cycleId, version_kind: 'payment' },
      CTX,
    )
    await createPayrollRunService().freeze(run_id, { reason: 'اعتماد النسخة النهائية قبل التسوية' }, CTX)
    const { rows: slipRows } = await ownerPool().query<{ slips: string; lines: string; halted: string }>(
      `SELECT
         (SELECT count(*) FROM payslip WHERE payroll_run_id = $1)::text AS slips,
         (SELECT count(*) FROM payslip_line l JOIN payslip p ON p.id = l.payslip_id
           WHERE p.payroll_run_id = $1)::text AS lines,
         (SELECT count(*) FROM payslip WHERE payroll_run_id = $1 AND status = 'halted')::text AS halted`,
      [run_id],
    )
    const slips = slipRows[0]!
    console.log(
      `cycle run: ${slips.slips} slips (two halves × ${HEADCOUNT}), ${slips.lines} lines, ` +
        `${slips.halted} halted`,
    )
    // One slip per contract per HALF (PD-399), so a two-half cycle is exactly 2 × 456.
    expect(Number(slips.slips), 'one slip per contract-half').toBe(HEADCOUNT * 2)
    expect(Number(slips.halted), 'no half-slip halted').toBe(0)

    const settlementService = createSettlementService()
    const settlementIds: string[] = []

    const started = performance.now()
    for (const personId of cohort.personIds) {
      const assembled = await settlementService.assemble(
        { pay_cycle_id: cohort.cycleId, person_id: personId },
        CTX,
      )
      settlementIds.push(assembled.settlement.id)
    }
    const assemblyMs = performance.now() - started

    console.log(
      `settlement assembly: ${assemblyMs.toFixed(0)} ms for ${HEADCOUNT} settlements ` +
        `(cycle ${cohort.cycleId})`,
    )

    // SHAPE FIRST: 456 settlements, one per participant, every one of them live.
    expect(settlementIds).toHaveLength(HEADCOUNT)
    expect(new Set(settlementIds).size, 'one settlement per person, no twins').toBe(HEADCOUNT)

    const { rows: settlementRows } = await ownerPool().query<{
      n: string
      two_slips: string
      cycles: string
    }>(
      `SELECT count(*)::text AS n,
              count(*) FILTER (WHERE array_length(payslip_ids, 1) = 2)::text AS two_slips,
              count(*) FILTER (WHERE pay_cycle_id = $1)::text AS cycles
         FROM settlement WHERE id = ANY($2::text[])`,
      [cohort.cycleId, settlementIds],
    )
    const settlements = settlementRows[0]!
    expect(Number(settlements.n)).toBe(HEADCOUNT)
    expect(Number(settlements.cycles), 'every settlement names the cycle').toBe(HEADCOUNT)
    expect(
      Number(settlements.two_slips),
      'each settlement gathers the person’s two calendar-month halves (PD-399)',
    ).toBe(HEADCOUNT)

    // Now settle them — this is not the budget, but an assembled settlement that cannot be
    // settled would make the assembly number a number about the wrong entity.
    const settleStarted = performance.now()
    for (const settlementId of settlementIds) {
      await settlementService.settle(settlementId, CTX)
    }
    const settleMs = performance.now() - settleStarted
    console.log(`settlement settle: ${settleMs.toFixed(0)} ms for ${HEADCOUNT} settlements`)

    const { rows: instructionRows } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM payment_instruction
        WHERE settlement_id = ANY($1::text[])`,
      [settlementIds],
    )
    expect(Number(instructionRows[0]?.n ?? '0'), 'one payment instruction per settlement').toBe(
      HEADCOUNT,
    )

    expect(assemblyMs).toBeLessThan(ASSEMBLY_BUDGET_MS)
  }, 600_000)
})
