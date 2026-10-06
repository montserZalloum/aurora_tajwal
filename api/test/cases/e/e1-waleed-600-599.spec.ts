import { describe, expect, it } from 'vitest'
import {
  HOUR,
  MAY_2026_WEEKS_SAT_THU,
  P5_PERIOD_MAY,
  payslipLines,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  settlementOf,
} from '../../fixtures/p5/index.js'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import { createSettlementService } from '../../../src/money/disbursement/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { ownerPool } from '../../setup.js'

/**
 * Case E1 — `gate.md` §2.2 row `e1-waleed-600-599.spec.ts` (gate.md:30):
 *
 *   > monthly 600, 207.75 h + ratios → **599** (live-verified); the §4.5 golden
 *   > 576.9230 / 576.92 / 600.0000
 *
 * Sources, line by line:
 *   · requirements.md:522 (case E1) — «Waleed (monthly 600): 207.75h+ratios → 599 —
 *     live-verified at meeting 2».
 *   · **PD-367** — the «207.75 → 599» figure is a transcription of **247.75**:
 *     `600 ÷ 248 × 247.75 = 599.3951…`. The case's 207.75 h is the basic component of a
 *     247.75 h month.
 *   · PRD §4.5, docs/PRD.md:1091-1142 — May 2026 begins on a Friday, its Sat–Thu weeks
 *     are [6,6,6,6,2], 26 available days, 8 h × 26 = 208 roster hours; one absence ⇒
 *     25 ÷ 26; line `600 ÷ (8 × 31) × (200 + 40 × 25/26) = 576.9230`, net_payable
 *     `576.92`; perfect attendance `208 + 40 + 0 = 248 ⇒ 600.0000`.
 *   · spec.md:475 (§2.5) repeats the same worked example verbatim.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `createPayrollRunService()` throws
 *   `owedBy('PayrollRunService', 'P5-T05')` — no fixture writes a payslip, a line or a
 *   settlement.
 * - **Reaches the writer.** The rule layer, the person/contract/roster/attendance and
 *   the accounting period are the SUBJECT; `payslip`, `payslip_line`, `rest_entitlement`
 *   and `settlement` are the OUTCOME of `PayrollRunService.start` and are read back
 *   through `ownerPool` only after it returns.
 * - **Golden not from the SUT.** 576.9230 / 576.92 / 600.0000 are quoted from
 *   PRD:1096, :1128, :1140; inputs 200 h, 208 h, 40 h, 25/26 are PRD:1108-1120. The
 *   247.75 h → 599.3951 is PD-367.
 * - **Negative control is reachable.** The perfect-attendance case is the falsifier of a
 *   run that clamps rest to zero: it would produce 576.9230 instead of 600.0000; the
 *   247.75 case is the falsifier of a run that ignores the short day.
 * - **Pins sourced.** `weeks = [6,6,6,6,2]` — PRD:1116-1118 and `MAY_2026_WEEKS_SAT_THU`
 *   (fixtures/p5/index.ts:81). `net_payable` is the 2-dp truncation, PRD:1128 / BR-13.
 * - **Tenancy probe: N/A.** In-process service, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-e1',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-e1-waleed',
}

/** May 2026's Sat–Thu work days on a Friday-rest pattern: all 31 days less the 5 Fridays. */
const MAY_WORK_DAYS_SAT_THU = [
  2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 16, 17, 18, 19, 20, 21, 23, 24, 25, 26, 27, 28, 30, 31,
]

describe('E1 · Waleed, monthly 600 — the §4.5 golden', () => {
  it('25 of 26 available days (absence in week 1) ⇒ basic 576.9230, settlement 576.92', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      restWeekdays: [5],
      // One absence in the first 6-day week (the 5th). The weighted ratio is 25/26 either
      // way — the companion gate spec `rest-weighted-may-2026.spec.ts` proves the same
      // amount for an absence in the 2-day stub week.
      workedDays: MAY_WORK_DAYS_SAT_THU.filter((day) => day !== 5),
      // PRD §4.5's golden carries no SS line: وليد is the basic-only witness (PD-395 makes
      // the fixture's default an enrolled person, so the case says otherwise).
      ssEnrolled: false,
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: P5_PERIOD_MAY,
    })

    // RED HERE: P5-T05 owes the run lifecycle. No payslip exists until it lands.
    const run = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      CTX,
    )
    await createPayrollRunService().freeze(run.run_id, { reason: 'اعتماد النسخة النهائية قبل التسوية' }, CTX)

    const { rows: slips } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM payslip WHERE payroll_run_id = $1 AND person_id = $2`,
      [run.run_id, month.person.id],
    )
    const slipId = slips[0]?.id
    if (!slipId) throw new Error('E1: the run produced no payslip for the subject')
    const lines = await payslipLines(slipId)

    const basic = lines.find((line) => line.line_type === 'basic')
    expect(basic?.amount, 'PRD:1125-1127').toBe('576.9230')

    // The settlement is a P-9 action after the run (BR-19: «only disbursement waits»):
    // assemble the person's slips, then settle — INV-6's second and last site.
    const assembled = await createSettlementService().assemble(
      { period: P5_PERIOD_MAY, person_id: month.person.id },
      CTX,
    )
    await createSettlementService().settle(assembled.settlement.id, CTX)
    const settlement = await settlementOf(month.person.id, P5_PERIOD_MAY)
    expect(settlement?.net_payable, 'PRD:1128, BR-13 — trunc(net, 2)').toBe('576.92')
  })

  it('perfect attendance ⇒ basic 600.0000 and rest entitlement 40 h (BR-7)', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      restWeekdays: [5],
      workedDays: MAY_WORK_DAYS_SAT_THU,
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
    if (!slipId) throw new Error('E1: the run produced no payslip for the subject')
    const lines = await payslipLines(slipId)
    expect(lines.find((line) => line.line_type === 'basic')?.amount, 'PRD:1140').toBe('600.0000')

    const { rows: rest } = await ownerPool().query<{ gap_seconds: number; weeks: unknown }>(
      `SELECT gap_seconds, weeks FROM rest_entitlement WHERE payslip_id = $1`,
      [slipId],
    )
    expect(rest[0]?.gap_seconds, 'PRD:1114 — 8 × 31 − 208 = 40 h, Saturdays 2–Thu 7 etc.').toBe(
      40 * HOUR,
    )
    expect(rest[0]?.weeks, 'PRD:1116-1118 — May 2026 is [6,6,6,6,2]').toEqual(
      MAY_2026_WEEKS_SAT_THU.map((available) => ({ worked: available, available })),
    )
  })

  it('PD-367 · one 7 h 45 min day (day 4) ⇒ basic 207.75 + rest 40 = 247.75 h ⇒ 599.3951', async () => {
    await seedPayrollRuleLayer()
    // THE CONSTRUCTION, stated. 8 h Sat–Thu pattern, `restWeekdays: [5]`, no PH:
    // 26 pattern work days × 8 h = 208 roster h; gap = 248 − 208 = 40 h.
    // `secondsByDay: { 4: 27_900 }` makes day 4 a 7 h 45 min day — a WORKED day, so the
    // weighted ratio stays 26/26 = 1 (a day with basic > 0 is a qualifying day, DD-3) and
    // rest = 40 × 1 = 40 h. Basic = 25 × 8 + 7.75 = 207.75 h.
    // 207.75 + 40 = 247.75 h ⇒ 600 ÷ 248 × 247.75 = 599.39516129… ⇒ trunc 4 = 599.3951.
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      restWeekdays: [5],
      workedDays: MAY_WORK_DAYS_SAT_THU,
      secondsByDay: { 4: 27_900 },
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
    if (!slipId) throw new Error('E1 PD-367: the run produced no payslip for the subject')
    const lines = await payslipLines(slipId)
    expect(
      lines.find((line) => line.line_type === 'basic')?.amount,
      'PD-367 — 600 ÷ 248 × 247.75 = 599.39516129…',
    ).toBe('599.3951')
  })
})
