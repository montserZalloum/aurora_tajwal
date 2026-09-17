import { describe, expect, it } from 'vitest'
import {
  HOUR,
  P5_PERIOD_MAY,
  payslipLines,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { ownerPool } from '../../setup.js'

/**
 * `gate.md` §2.3 row `rest-employed-days-hire-20-may.spec.ts` (gate.md:98):
 *
 *   > 232.2580 for the 20 May hire
 *
 * Sources, line by line:
 *   · spec.md:155-158 (§1.3 v1.1 correction 1) — «v1.0 used the month's calendar_days with
 *     no employment bound, so a monthly employee hired on the 20th scored gap = 248 − 80 =
 *     168 with ratio ≈ 1 ⇒ 600 ÷ 248 × 248 = 600.00 … employed_days = the days the contract
 *     was actually live in the month».
 *   · spec.md:475 (§2.5) — «The mid-month hire: hired 20 May, employed_days = 12,
 *     roster_hours ≈ 80 ⇒ gap = 16 ⇒ 600 ÷ 248 × 96 = 232.2580 (not 600.00)».
 *   · PRD:1636 (§5.5.2 correction (1)) — the same figure, `600 ÷ 248 × 96 = 232.26`.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `owedBy('PayrollRunService', 'P5-T05')`.
 * - **Reaches the writer.** Contract dates + the pattern + attendance are the SUBJECT; the
 *   basic line and the `rest_entitlement` row are the run's OUTCOME.
 * - **Golden not from the SUT.** 232.2580 is spec.md:475 / PRD:1636; the roster 80 h is
 *   derived from the fixture's own pattern below and stated.
 * - **Negative control is reachable.** The same contract without the employment bound would
 *   pay 600.0000 (the v1.0 defect), so `not.toBe('600.0000')` is a real falsifier.
 * - **Pins sourced.** `employed_days` scoping — spec.md:452, PRD:1617; the 20–31 May Sat–Thu
 *   work days are enumerated below.
 * - **Tenancy probe: N/A.** In-process service, no route.
 *
 * ROSTER ARITHMETIC (from the fixture's pattern). 20–31 May 2026 on a Friday-rest 8 h
 * pattern: worked/roster days = 20 Wed, 21 Thu, 23 Sat, 24 Sun, 25 Mon, 26 Tue, 27 Wed,
 * 28 Thu, 30 Sat, 31 Sun = **10 days × 8 h = 80 h** (22 and 29 are Fridays, rest).
 * `employed_days = 12` (20–31 inclusive). `gap = MAX(0, 8 × 12 − 80) = 16 h`.
 * `600 ÷ 248 × (80 + 16) = 600 ÷ 248 × 96 = 232.2580645…` ⇒ truncated `232.2580`.
 */

const CTX: WriteContext = {
  actorId: 'p5-rest-hire',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-gate-rest-hire-20-may',
}

/** 20–31 May 2026 Sat–Thu work days on a Friday-rest pattern. */
const WORK_DAYS_FROM_20 = [20, 21, 23, 24, 25, 26, 27, 28, 30, 31]

describe('rest-employed-days-hire-20-may · the employment bound closes the v1.0 defect', () => {
  it('hired 20 May: employed_days 12, roster 80 h, gap 16 h ⇒ 232.2580, not 600.0000', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      restWeekdays: [5],
      contractFrom: '2026-05-20',
      hireDate: '2026-05-20',
      workedDays: WORK_DAYS_FROM_20,
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: P5_PERIOD_MAY,
    })

    // RED HERE: owedBy('PayrollRunService', 'P5-T05').
    const run = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      CTX,
    )
    const { rows: slips } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM payslip WHERE payroll_run_id = $1 AND person_id = $2`,
      [run.run_id, month.person.id],
    )
    const slipId = slips[0]?.id
    if (!slipId) throw new Error('rest-hire: the run produced no payslip')
    const lines = await payslipLines(slipId)
    const basic = lines.find((line) => line.line_type === 'basic')?.amount
    expect(basic, 'spec.md:475 — 600 ÷ 248 × 96 = 232.2580').toBe('232.2580')
    expect(basic, 'spec.md:155 — v1.0 paid 600.00 for ten days work').not.toBe('600.0000')

    const { rows: rest } = await ownerPool().query<{
      employed_days: number
      roster_seconds: number
      gap_seconds: number
    }>(
      `SELECT employed_days, roster_seconds, gap_seconds FROM rest_entitlement WHERE payslip_id = $1`,
      [slipId],
    )
    expect(rest[0]?.employed_days, 'spec.md:452 — 20–31 May inclusive').toBe(12)
    expect(rest[0]?.roster_seconds, 'INV-22 — 10 pattern days × 8 h').toBe(80 * HOUR)
    expect(rest[0]?.gap_seconds, 'spec.md:475 — MAX(0, 8 × 12 − 80) = 16 h').toBe(16 * HOUR)
  })
})
