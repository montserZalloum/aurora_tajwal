import { describe, expect, it } from 'vitest'
import {
  EID_2026_WITH_25TH,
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
 * `gate.md` §2.3 row `holiday-allowance-algebra.spec.ts` (gate.md:98):
 *
 *   > `MAX(R, N·C)` on 8/12/16 h
 *
 * Sources, line by line:
 *   · spec.md:489 (§2.6) — «The algebra the gate checks (PRD §5.5.3 table): at full
 *     attendance with `R` PH-inclusive roster hours and `A = Σh`, total credited =
 *     `MAX(R, N·C)` = exactly the nominal on **every** pattern length; the flat `8n` gave
 *     103.23 % on an 8 h pattern (256 of 248) and 98.4 % on a 12 h pattern».
 *   · PRD §5.5.3 table, docs/PRD.md:1682-1690:
 *     | v1.0 — المطلوب as roster, flat 8n | `8C + 8n` | **256 = 103.23 %** |
 *     | PH-inclusive roster, flat 8n | `8C + n(8 − h)` | 12 h: 244 = 98.4 % |
 *     | **v1.1 — PH-inclusive roster, `A = Σh`** | `MAX(R, N·C)` | **248 = 100 %** |
 *   · `N = nominal_day_hours` default 8 (PRD:1603); `C` = employed days; `R` = PH-inclusive
 *     roster; `Σh` = the PH days' own pattern hours.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `owedBy('PayrollRunService', 'P5-T05')` in every `it()`.
 * - **Reaches the writer.** Pattern + PH block are the SUBJECT; `basic`,
 *   `rest_entitlement.entitled_seconds` and `holiday_allowance` are the run's OUTCOME.
 * - **Golden not from the SUT.** 248 = N·C = 8 × 31 (PRD:1603); the flat-8n overpay 256 is
 *   PRD:1686.
 * - **Negative control is reachable.** The 8 h case asserts the total is NOT 256, the exact
 *   number the v1.0 reading produced.
 * - **Pins sourced.** The clock `A = Σh` (the day's own roster hours) — spec.md:483,
 *   PRD:1666-1668; `MAX(R, N·C)` — spec.md:489.
 * - **Tenancy probe: N/A.** In-process service, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-holiday-algebra',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-gate-holiday-algebra',
}

const NOMINAL_MAY = 8 * 31 // N · C: nominal 8 × 31 days = 248 h (PRD:1603).

async function creditedHours(hoursPerDay: number, restWeekdays: number[]): Promise<number | undefined> {
  await seedPayrollRuleLayer({
    parameters: { holiday_allowance: { source: 'roster_hours_of_day', requires_continuity: true } },
  })
  const month = await seedPayrollMonthFixture({
    period: P5_PERIOD_MAY,
    attendanceType: 'شهري',
    payRateKind: 'monthly',
    payRate: '600.0000',
    hoursPerDay,
    restWeekdays,
    publicHolidays: EID_2026_WITH_25TH,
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
  if (!slipId) return undefined
  const lines = await payslipLines(slipId)
  const basic = Number(lines.find((line) => line.line_type === 'basic')?.quantity_seconds ?? 0)
  const holiday = Number(
    lines.find((line) => line.line_type === 'holiday_allowance')?.quantity_seconds ?? 0,
  )
  const { rows: rest } = await ownerPool().query<{ entitled_seconds: number }>(
    `SELECT entitled_seconds FROM rest_entitlement WHERE payslip_id = $1`,
    [slipId],
  )
  return (basic + (rest[0]?.entitled_seconds ?? 0) + holiday) / HOUR
}

describe('holiday-allowance-algebra · MAX(R, N·C) credits the nominal on every pattern', () => {
  it('8 h pattern: total credited = 248 h, never the flat-8n 256 h', async () => {
    const credited = await creditedHours(8, [5])
    expect(credited, 'spec.md:489 — 248 = 100 %').toBe(NOMINAL_MAY)
    expect(credited, 'PRD:1686 — the v1.0 flat 8n reading is 256 = 103.23 %').not.toBe(256)
  })

  it('12 h pattern: total credited = 248 h, never the flat-8n 244 h (98.4 %)', async () => {
    const credited = await creditedHours(12, [7, 1, 5, 6])
    expect(credited, 'spec.md:489 — 248 on every pattern length').toBe(NOMINAL_MAY)
    expect(credited, 'PRD:1687 — the middle reading underpaid on 12 h').not.toBe(244)
  })

  it('16 h pattern: total credited = 248 h', async () => {
    const credited = await creditedHours(16, [7, 1, 5, 6])
    expect(credited, 'spec.md:489 — 248 on every pattern length').toBe(NOMINAL_MAY)
  })
})
