import { Money, truncate } from '@tajwal/contracts'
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
 * Case E2 — `gate.md` §2.2 row `e2-hussam-48-plus-14x1-5.spec.ts` (gate.md:31):
 *
 *   > 48 h allowance at ×1 inside basic **plus** 14 PH hours at ×1.5; weekly ratios 37.333
 *
 * Sources, line by line:
 *   · requirements.md:523 (case E2) — «Hussam Al-Zoghby: 48h Eid lump + 14 Eid hours
 *     ×1.5 + weekly ratios 37.333».
 *   · docs/second-meeting/وثيقة المتطلبات — نسخة العميل v3.md:261 — «حسام (صيانة MHD)
 *     — شهري 1000، نمط 160: عمل 155 ساعة منها 14 في العيد؛ أساسي 138، وإضافي 3 × 1.25،
 *     وأجر عيد 14 × 1.5، ونسبة جمعة وبدل عيد معاً 85.333 (نِسب أسابيعه 37.333 + بدل عيد
 *     48)». The 48 h is the FILE's lump; 37.333 h the file's own weekly component.
 *   · spec.md:483-486 (§2.6) — the allowance is the **pattern hours of the PH days**, and
 *     «actual PH work stacks on top at `ph_multiplier`»; spec.md:440 — `holiday_work :=
 *     holiday_hours × basic_hourly × ph_multiplier`.
 *   · spec §6.5 — 05/maint: «allowance PH 25–30 in all patterns»; the M pattern is
 *     21 work days / 168 h (PH-inclusive roster).
 *   · **PD-366** — the weighted completion ratio is the law and there is ONE
 *     `entitled_seconds`; the file's per-slot weekly sum vs the weighted total is a
 *     bucket-(c) profile difference.
 *
 * THE ENGINE'S ALLOWANCE IS 48 — THE FILE'S LUMP IS THE RULE. By PD-66 a rest day inside the
 * PH block stays rest, and by PRD §5.5.3 (owner ruling, 27 Sep 2026) the allowance is
 * `Σ pattern_day(date).hours` over EVERY recognised PH day, INCLUDING a day that was worked.
 * This Maint pattern has the six-day block entirely on pattern days, so the allowance is all
 * six days' own hours, 6 × 8 = **48 h**, and the 14 h worked on 26–27 are *additionally*
 * priced on the `holiday_work` line at ×1.5 (Hussam is paid twice by design). The BR-6a gap
 * stays PH-inclusive (248 − 168 = 80 h), so the PH hours are counted once. The file's 37.333 h
 * weekly component is still its own treatment (PD-366 bucket (c)).
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `owedBy('PayrollRunService', 'P5-T05')`.
 * - **Reaches the writer.** Pattern, PH block and per-day attendance are the SUBJECT; the
 *   allowance, holiday-work and rest rows are the run's OUTCOME.
 * - **Golden not from the SUT.** 48 h = the six PH pattern days × 8 h (PRD §5.5.3,
 *   requirements.md:523); 14 h = 8 + 6 from the case (v3:261); ×1.5 is `ph_multiplier` default.
 * - **Negative control is reachable.** E3 is the companion: no attendance after the block
 *   ⇒ the allowance is 0, so a run that pays here must not pay there.
 * - **Pins sourced.** ×1.5 — ph_multiplier.ts:7 / FR-FRI-7 (requirements.md:200);
 *   `holiday_work` formula — spec.md:440.
 * - **Tenancy probe: N/A.** In-process service, no route.
 */

const SALARY = '1000.0000'
/** PRD's monthly denominator: nominal 8 h × the month's 31 days (PRD:1603). */
const BASIC_DENOMINATOR = '248'

const CTX: WriteContext = {
  actorId: 'p5-e2',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-e2-hussam',
}

const HOURLY = Money.of(SALARY).div(BASIC_DENOMINATOR)

/**
 * The Maint «M» pattern as a buildable shape: 21 pattern work days (168 h PH-inclusive),
 * the six-day Eid block among them. Ten rest dates, none inside 25–30 so the block is
 * entirely on pattern days (spec §6.5 «allowance PH 25–30 in all patterns»):
 * 1, 2, 3, 8, 9, 10, 15, 16, 17 and 22 May.
 */
const MAINT_REST_DATES = [
  '2026-05-01',
  '2026-05-02',
  '2026-05-03',
  '2026-05-08',
  '2026-05-09',
  '2026-05-10',
  '2026-05-15',
  '2026-05-16',
  '2026-05-17',
  '2026-05-22',
]

describe('E2 · Hussam — the Eid allowance at ×1 plus 14 PH hours at ×1.5', () => {
  it('every PH day ⇒ holiday_allowance 48 h; 14 PH hours ⇒ holiday_work at ×1.5; gap 80 h', async () => {
    await seedPayrollRuleLayer({
      parameters: {
        ph_multiplier: { multiplier: '1.5000' },
        holiday_allowance: { source: 'roster_hours_of_day', denial_cutoff: 0, requires_continuity: true },
      },
    })
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: SALARY,
      hoursPerDay: 8,
      restWeekdays: [],
      restDates: MAINT_REST_DATES,
      publicHolidays: EID_2026_WITH_25TH,
      // Attended before the block (the fixture's default `workedDays` are the 15 non-PH
      // work days, 4–24 and 31) and after it (31 May). 26 and 27 are worked as well, at
      // 8 h and 6 h — the case's 14 PH hours (v3:261).
      secondsByDay: { 26: 8 * HOUR, 27: 6 * HOUR },
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: P5_PERIOD_MAY,
    })

    // RED HERE: P5-T05 owes the run lifecycle.
    const run = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      CTX,
    )

    const { rows: slips } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM payslip WHERE payroll_run_id = $1 AND person_id = $2`,
      [run.run_id, month.person.id],
    )
    const slipId = slips[0]?.id
    if (!slipId) throw new Error('E2: the run produced no payslip for the subject')
    const lines = await payslipLines(slipId)

    // All six PH pattern days (25–30; none is a rest day here) × 8 h = 48 h — the worked
    // days 26–27 included (PRD §5.5.3, owner ruling 27 Sep 2026).
    const allowance = lines.find((line) => line.line_type === 'holiday_allowance')
    expect(allowance?.quantity_seconds, 'PRD §5.5.3 — 6 × 8 h, worked days included').toBe(48 * HOUR)

    // 14 PH hours worked, stacked at ×1.5 (spec.md:440).
    const holidayWork = lines.find((line) => line.line_type === 'holiday_work')
    expect(holidayWork?.quantity_seconds, 'v3:261 — 8 + 6 h inside the block').toBe(14 * HOUR)
    expect(holidayWork?.amount, '14 × 1000 ÷ 248 × 1.5, trunc 4').toBe(
      truncate(HOURLY.mul('14').mul('1.5'), 4).toString(),
    )

    const { rows: rest } = await ownerPool().query<{ gap_seconds: number; entitled_seconds: number }>(
      `SELECT gap_seconds, entitled_seconds FROM rest_entitlement WHERE payslip_id = $1`,
      [slipId],
    )
    // 21 pattern days × 8 h = 168 roster h; gap = 248 − 168 = 80 h (BR-6a, spec.md:457).
    expect(rest[0]?.gap_seconds, 'BR-6a — 248 − 168 = 80 h').toBe(80 * HOUR)
    expect(rest[0]?.entitled_seconds, 'PD-366 — one entitled_seconds, never above the gap').toBeLessThanOrEqual(
      rest[0]?.gap_seconds ?? -1,
    )
  })
})
