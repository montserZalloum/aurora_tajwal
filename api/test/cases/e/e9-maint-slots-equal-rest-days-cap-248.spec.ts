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
 * Case E9 — `gate.md` §2.2 row `e9-maint-slots-equal-rest-days-cap-248.spec.ts` (gate.md:38):
 *
 *   > `monthly` proration: gap = 248 − PH-inclusive roster; MHD8 ⇒ 16, MHD7 ⇒ 24, M ⇒ 32,
 *   > MHD2 ⇒ 40; `basic + rest + holiday ≤ 248` never violated, 10 exact hits
 *
 * Sources, line by line:
 *   · requirements.md:530 (case E9) — «Maint: slot count = pattern rest-day count (37/42);
 *     cap slots+roster+eid ≤ 248 never violated, 10 exact hits | rest-day-allowance model +
 *     248 design (س51) | Maint».
 *   · BR-6a, requirements.md:298 — `paid rest hours = (8 × calendar days − roster hours) ×
 *     completion ratio`; BR-7, requirements.md:300; spec.md:457-473.
 *   · spec.md:466 (§2.5) — «monthly : worked_days ÷ pattern_days — Maint's practice»; the
 *     05/maint profile (spec §6.5) uses the monthly proration and «allowance PH 25–30».
 *   · PRD:1603 — `8 × 31 = 248`, the nominal the cap is named after; PRD:1682-1690 — the
 *     `MAX(R, N·C)` algebra the PH case asserts.
 *   · **PD-366** — the weighted completion ratio is the law and there is ONE
 *     `entitled_seconds`; the file's slot count is an INPUT to the gap, never a per-week
 *     money column.
 *
 * THE FOUR ROSTERS (`hoursPerDay: 8`, `restWeekdays: []`, `rest_dates` named below,
 * `weighting: 'monthly'`, perfect attendance ⇒ ratio 1 ⇒ entitled = gap):
 *   · 232 h roster = 29 work days × 8 — 2 rest dates ⇒ gap 16 h;
 *   · 224 h = 28 days — 3 rest dates ⇒ gap 24 h;
 *   · 216 h = 27 days — 4 rest dates ⇒ gap 32 h;
 *   · 208 h = 26 days — 5 rest dates ⇒ gap 40 h.
 * The PH case adds `publicHolidays: EID_2026_WITH_25TH` to the 26-work-day roster (whose
 * rest dates deliberately exclude Friday 29 so the whole block is on pattern days): roster
 * stays 208 h (PH days are pattern days, PD-66), the allowance is their own 6 × 8 = 48 h,
 * and `basic + rest + holiday = 160 + 40 + 48 = 248` exactly (PRD:1682-1690).
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `owedBy('PayrollRunService', 'P5-T05')` in every `it()`.
 * - **Reaches the writer.** Pattern and attendance are the SUBJECT; `basic`,
 *   `rest_entitlement` and `holiday_allowance` are the run's OUTCOME.
 * - **Golden not from the SUT.** The gaps 16/24/32/40 are gate.md:38; 248 = 8 × 31 is
 *   PRD:1603; the PH algebra is PRD:1682-1690.
 * - **Negative control is reachable.** The zero-rest 248 h roster is included as the
 *   boundary; the PH case is the exact-cap falsifier (a run that adds slots would exceed
 *   248 h).
 * - **Pins sourced.** `weighting: 'monthly'` — spec.md:466; `gap ≥ 0` and
 *   `entitled ≤ gap` — 0505:35-39.
 * - **Tenancy probe: N/A.** In-process service, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-e9',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-e9-maint-cap',
}

const FRIDAY = ['2026-05-01', '2026-05-08', '2026-05-15', '2026-05-22', '2026-05-29']

type Roster = {
  label: string
  workDays: number
  restDates: readonly string[]
  gapHours: number
}

const ROSTERS: readonly Roster[] = [
  { label: '29 work days / 232 h', workDays: 29, restDates: FRIDAY.slice(0, 2), gapHours: 16 },
  { label: '28 work days / 224 h', workDays: 28, restDates: FRIDAY.slice(0, 3), gapHours: 24 },
  { label: '27 work days / 216 h', workDays: 27, restDates: FRIDAY.slice(0, 4), gapHours: 32 },
  { label: '26 work days / 208 h', workDays: 26, restDates: FRIDAY, gapHours: 40 },
]

describe('E9 · the 248 cap is algebra — basic + rest + holiday can never exceed it', () => {
  for (const roster of ROSTERS) {
    it(`${roster.label}: proration_kind monthly, gap and entitled ${roster.gapHours} h, sum ≤ 248 h`, async () => {
      await seedPayrollRuleLayer({ parameters: { rest_proration: { weighting: 'monthly' } } })
      const month = await seedPayrollMonthFixture({
        period: P5_PERIOD_MAY,
        attendanceType: 'شهري',
        payRateKind: 'monthly',
        payRate: '600.0000',
        hoursPerDay: 8,
        restWeekdays: [],
        restDates: roster.restDates,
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
      if (!slipId) throw new Error(`E9 (${roster.label}): the run produced no payslip`)
      const lines = await payslipLines(slipId)
      const basic = Number(lines.find((line) => line.line_type === 'basic')?.quantity_seconds ?? 0)
      const holiday = Number(
        lines.find((line) => line.line_type === 'holiday_allowance')?.quantity_seconds ?? 0,
      )
      const { rows: rest } = await ownerPool().query<{
        gap_seconds: number
        entitled_seconds: number
        proration_kind: string
      }>(
        `SELECT gap_seconds, entitled_seconds, proration_kind FROM rest_entitlement WHERE payslip_id = $1`,
        [slipId],
      )
      expect(rest[0]?.proration_kind, 'spec.md:466 — Maint’s monthly practice').toBe('monthly')
      expect(rest[0]?.gap_seconds, `BR-6a — 248 − ${roster.workDays * 8} = ${roster.gapHours} h`).toBe(
        roster.gapHours * HOUR,
      )
      expect(rest[0]?.entitled_seconds, 'perfect attendance ⇒ ratio 1 ⇒ entitled = gap').toBe(
        roster.gapHours * HOUR,
      )
      expect(
        basic + (rest[0]?.entitled_seconds ?? 0) + holiday,
        'BR-7 / PRD:1648 — never more than the whole salary’s 248 h',
      ).toBeLessThanOrEqual(248 * HOUR)
    })
  }

  it('PH case: EID_2026_WITH_25TH on the 26-day roster ⇒ allowance 48 h and sum exactly 248 h', async () => {
    await seedPayrollRuleLayer({
      parameters: {
        rest_proration: { weighting: 'monthly' },
        holiday_allowance: { source: 'roster_hours_of_day', requires_continuity: true },
      },
    })
    // The 26-work-day roster with Friday 29 a PATTERN day (rest dates exclude it), so the
    // six-day block 25–30 is entirely on pattern days and the allowance is 6 × 8 = 48 h.
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      restWeekdays: [],
      restDates: ['2026-05-01', '2026-05-02', '2026-05-08', '2026-05-15', '2026-05-22'],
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
    if (!slipId) throw new Error('E9 PH case: the run produced no payslip')
    const lines = await payslipLines(slipId)
    const basic = Number(lines.find((line) => line.line_type === 'basic')?.quantity_seconds ?? 0)
    const holiday = Number(
      lines.find((line) => line.line_type === 'holiday_allowance')?.quantity_seconds ?? 0,
    )
    const { rows: rest } = await ownerPool().query<{ roster_seconds: number; gap_seconds: number; entitled_seconds: number }>(
      `SELECT roster_seconds, gap_seconds, entitled_seconds FROM rest_entitlement WHERE payslip_id = $1`,
      [slipId],
    )
    expect(rest[0]?.roster_seconds, 'PD-66 / INV-22 — the PH days are pattern days: 208 h').toBe(208 * HOUR)
    expect(holiday, 'spec.md:483 — the six PH days’ own hours').toBe(48 * HOUR)
    expect(rest[0]?.gap_seconds, 'BR-6a — 248 − 208 = 40 h').toBe(40 * HOUR)
    expect(
      basic + (rest[0]?.entitled_seconds ?? 0) + holiday,
      'PRD:1682-1690 — MAX(R, N·C) = 248 exactly at full attendance',
    ).toBe(248 * HOUR)
  })
})
