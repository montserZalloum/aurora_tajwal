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
 * Case E5 — `gate.md` §2.2 row `e5-cementra-stepped-scale.spec.ts` (gate.md:34):
 *
 *   > 6 ⇒ 8, 5 ⇒ 6.66, 4 ⇒ 5.33, 3 ⇒ 4, else 0 under `min_qualifying_days = 3`; weeks
 *   > Sat–Thu; a Friday from April's week is not counted in May
 *
 * Sources, line by line:
 *   · requirements.md:526 (case E5) — «Cementra stepped formula: 6⇒8, 5⇒6.66, 4⇒5.33,
 *     3⇒4, else 0; windows Sat–Thu; F2 (Friday 1 May) manual from April's week».
 *   · spec.md:459-464 (§2.5) — the weekly completion ratio; «a week with worked_days <
 *     min_qualifying_days contributes worked = 0 (Cementra profile: min_qualifying_days = 3
 *     — E5's 6⇒8, 5⇒6.66, 4⇒5.33, 3⇒4, else 0)».
 *   · PRD:1644 — «min_qualifying_days … ships at 0 everywhere and at 3 in the Cementra
 *     profile, which is what reproduces the file».
 *   · spec §2.5's week rule: «week = Sat–Thu (IR-2); available_days = the EMPLOYEE'S OWN
 *     pattern work days in that week»; FR-FRI-2, requirements.md:195.
 *   · **PD-366** — the weighted completion ratio is the law; `rest_entitlement.weeks`
 *     stays `[{worked, available}]` and there is ONE `entitled_seconds`. The Cementra
 *     file's per-slot scale (8 × worked ÷ 6 per slot) is its own treatment: the file's
 *     per-slot sum versus the engine's weighted total is a **bucket-(c) profile
 *     difference**, never a per-week money column to assert.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `owedBy('PayrollRunService', 'P5-T05')`.
 * - **Reaches the writer.** Pattern/attendance are the SUBJECT; `rest_entitlement.weeks`
 *   and `entitled_seconds` are the run's OUTCOME.
 * - **Golden not from the SUT.** The step figures are requirements.md:526; the week
 *   lengths [6,6,6,6,2] are PRD:1092 / `MAY_2026_WEEKS_SAT_THU`.
 * - **Negative control is reachable.** Week 5 is a real 2-day stub whose worked count
 *   falls below `min_qualifying_days`, so the floor is exercised, not merely declared.
 * - **Pins sourced.** `min_qualifying_days = 3` — spec.md:464, PRD:1644
 *   (`rest_proration.min_qualifying_days`). `partial_week_handling = weighted` is the
 *   shipped default (rest_proration.ts:28).
 * - **Tenancy probe: N/A.** In-process service, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-e5',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-e5-cementra',
}

/** May 2026's six-day Sat–Thu weeks less Friday 1 May, which belongs to April's week. */
const WEEK_1 = [2, 3, 4, 5, 6, 7]
const WEEK_2 = [9, 10, 11, 12, 13, 14]
const WEEK_3 = [16, 17, 18, 19, 20, 21]
const WEEK_4 = [23, 24, 25, 26, 27, 28]
const WEEK_5 = [30, 31]

const workedDays = [
  ...WEEK_1,
  ...WEEK_2.slice(0, 5),
  ...WEEK_3.slice(0, 4),
  ...WEEK_4.slice(0, 3),
  ...WEEK_5,
]

describe('E5 · Cementra stepped weekly scale under min_qualifying_days = 3', () => {
  it('weeks are [{6,6},{5,6},{4,6},{3,6},{0,2}]; 6⇒8, 5⇒6.66, 4⇒5.33, 3⇒4, 2⇒0', async () => {
    await seedPayrollRuleLayer({
      parameters: { rest_proration: { weighting: 'weekly', min_qualifying_days: 3 } },
    })
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      restWeekdays: [5],
      workedDays,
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
    if (!slipId) throw new Error('E5: the run produced no payslip for the subject')
    const lines = await payslipLines(slipId)
    // PD-364: ONE basic line whose quantity is the worked basic seconds — 6+5+4+3+2 = 20
    // days × 8 h. (Σworked DAYS = 18 is the weighting's numerator below, not an hour count.)
    expect(lines.find((line) => line.line_type === 'basic')?.quantity_seconds).toBe(20 * 8 * HOUR)

    const { rows: rest } = await ownerPool().query<{ weeks: unknown; entitled_seconds: number }>(
      `SELECT weeks, entitled_seconds FROM rest_entitlement WHERE payslip_id = $1`,
      [slipId],
    )
    // May 2026's Sat–Thu weeks are [6,6,6,6,2] (PRD:1092). Worked: 6,5,4,3 and the stub's
    // 2 — the last is zeroed because 2 < min_qualifying_days (spec.md:459-464).
    expect(rest[0]?.weeks, 'requirements.md:526 — the Cementra stepped scale').toEqual([
      { worked: 6, available: 6 },
      { worked: 5, available: 6 },
      { worked: 4, available: 6 },
      { worked: 3, available: 6 },
      { worked: 0, available: 2 },
    ])
    // The per-week figures of the file are 8 × worked ÷ available: 8, 6.66, 5.33, 4, 0
    // (requirements.md:526). Under BR-6a the stored quantity is the monthly entitled_seconds
    // only — `weeks` carries no per-week money column (rest_entitlement, 0505:31-39) — so
    // those figures are asserted here as the rule's own worked/available inputs and the
    // CONTRADICTION below records the missing per-week column.
    // PD-366 + PD-380: gap = 31 × 8 h − 26 × 8 h = 40 h = 144 000 s; entitled = gap × Σworked
    // ÷ Σavailable = 144 000 × 18 ÷ 26 = 99 692.307… s, whole seconds toward zero.
    expect(rest[0]?.entitled_seconds).toBe(99_692)
  })
})

/**
 * PD-366 (resolved, no longer a contradiction). `rest_entitlement.weeks` is
 * `[{worked, available}]` and the table holds a single `entitled_seconds`
 * (0505_rest_entitlement.sql:31-39) — there is deliberately no per-week money column. The
 * file's per-week figures (8 × worked ÷ 6 per slot: 8, 6.66, 5.33, 4, 0) are the Cementra
 * scale, and the file's per-slot sum versus the engine's weighted total is a bucket-(c)
 * profile difference. This spec asserts the `min_qualifying_days = 3` step on the weeks
 * JSON (the stub week's 2 worked days contribute worked = 0) and never a per-week money
 * figure.
 *
 * The April-week Friday (F2, Friday 1 May) is not a pattern day here: with `restWeekdays:
 * [5]` it is rest, and the Sat–Thu week it closes (Sat 25 Apr – Thu 30 Apr) is April's, so
 * it enters neither week count in May (FR-FRI-2, requirements.md:195; spec.md:461).
 */
