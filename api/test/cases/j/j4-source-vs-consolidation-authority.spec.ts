import { describe, expect, it } from 'vitest'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { createPayrollComputeJobHandler, createPayrollRunService } from '../../../src/money/payroll/index.js'
import {
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  HOUR,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

/**
 * Case **J4** — `cases/j/j4-source-vs-consolidation-authority.spec.ts`.
 *
 * `docs/phases/phase-5-payroll/gate.md:88` (§2.2, Group J):
 *
 *   > `j4-source-vs-consolidation-authority.spec.ts` | فارس الخطيب 4 vs 40: the source
 *   > day-sheets are the input; the consolidation is not read
 *
 * `docs/requirements.md:590` (case J4): «فارس الخطيب etc.: يومية typed 4 in May halves vs
 * 40 in consolidation (silent correction or overpay)». `docs/phases/phase-5-payroll/spec.md:411`
 * fixes the input authority: the run reads `attendance_record.payable_seconds`; the run
 * «never recomputes» and never reads a typed total. `spec.md:404-415` (§2.2) is the whole
 * input table.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `createPayrollRunService()` throws
 *   `owedBy('PayrollRunService', 'P5-T05')` — the run is T05's. Labelled `RED HERE`.
 * - **Reaches the writer.** The slip and its line are the run's output; the fixture writes
 *   only the four-hour `attendance_record`s (the day-sheet source) and the accounting
 *   period. No consolidation table exists to seed, which is the point of the case.
 * - **Golden not from the SUT.** 4 h is the case's own typed figure (`requirements.md:590`);
 *   the run's input column is `attendance_record.payable_seconds` (`spec.md:411`). At 4 h ×
 *   the day rate ÷ 12 the line's seconds are `4 × 3600 = 14400`.
 * - **Negative control is reachable.** The forbidden value, 40 h, would require a summary
 *   table that does not exist in the schema — so the only reachable reading is the records'
 *   4 h. The fixture states both figures in its header so the difference is visible.
 * - **Pins sourced.** case J4 (`requirements.md:590`), §2.2 input authority (`spec.md:404-415`),
 *   `BR-19(3)` (`requirements.md:325`).
 * - **Tenancy probe: N/A.** In-process run, no route.
 *
 * PD-147: the world is built inside ONE `it()`.
 */

const CTX: WriteContext = {
  actorId: 'p5-j4',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-j4-source-authority',
}

describe('J4 · the run reads the day-sheet attendance records, never a typed consolidation total', () => {
  it('فارس الخطيب’s 4 h day-sheet record decides the slip (not the 40 h consolidation)', async () => {
    await seedPayrollRuleLayer()
    // The SUBJECT: ONE day-sheet record of 4 h — `requirements.md:590`'s «typed 4 in May
    // halves». The forbidden «40 in consolidation» has no table to live in (J4).
    const month = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '40.0000',
      workedDays: [14],
      secondsPerWorkedDay: 4 * HOUR,
    })
    const { rows: records } = await ownerPool().query<{ seconds: string }>(
      `SELECT COALESCE(sum(payable_seconds), 0)::text AS seconds FROM attendance_record
        WHERE employment_contract_id = $1`,
      [month.contract.id],
    )
    expect(records[0]?.seconds, 'the source records total 4 h').toBe(String(4 * HOUR))

    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: '2026-05',
    })

    // RED HERE: `createPayrollRunService()` throws `owedBy('PayrollRunService', 'P5-T05')`.
    const started = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      CTX,
    )
    await createPayrollComputeJobHandler().handle({
      run_id: started.run_id,
      actor_id: CTX.actorId,
      actor_role: CTX.actorRole,
      realm: 'staff',
      request_id: CTX.requestId,
    })

    const { rows } = await ownerPool().query<{ seconds: string }>(
      `SELECT COALESCE(sum(pl.quantity_seconds), 0)::text AS seconds
         FROM payslip_line pl
         JOIN payslip p ON p.id = pl.payslip_id
        WHERE p.employment_contract_id = $1 AND pl.hour_class = 'basic'`,
      [month.contract.id],
    )
    expect(rows[0]?.seconds, 'the slip carries the day-sheet 4 h, never the 40 h summary').toBe(
      String(4 * HOUR),
    )
  })
})
