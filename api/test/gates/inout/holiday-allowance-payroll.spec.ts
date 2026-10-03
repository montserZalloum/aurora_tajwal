import { describe, expect, it } from 'vitest'
import {
  EID_2026_WITH_25TH,
  P5_PERIOD_MAY,
  payslipLines,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import { createBillingRunService } from '../../../src/money/billing/index.js'
import { readUnworkedHolidayAllowances } from '../../../src/operations/holiday/allowance.reads.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { ownerPool } from '../../setup.js'

/**
 * `gates/inout/holiday-allowance-payroll.spec.ts` — PD-673 R10 / §12.4b, the PAYROLL side,
 * and the reconciliation between the two sides.
 *
 * ## The claim under test
 * After the cut-over an unworked public holiday has NO `attendance_record` (R10: absence is a
 * day state, not a zero record), so the employee must still be paid the holiday allowance
 * (`holiday_allowance` on the payslip) and the client must still be billed for it
 * (`holiday_unworked`), from the ROSTER rather than from a record — and the two must
 * reconcile, which is what makes option (a) a shared rule rather than two coincident
 * readings.
 *
 * ## Where the money actually comes from (stated here because it is not what the
 * classification rollup looks like)
 * The payslip's `holiday_allowance` quantity is `holidayAllowanceSeconds`, produced by
 * `createHolidayAllowanceCalculator().compute({ days: contractDays(input) })`
 * (`templates/holiday-allowance.ts:131-170`). That calculator selects
 * `day.employed && day.rosterDayKind === 'public_holiday'` and NEVER tests `hasRecord`, and
 * `contractDays` is built over EVERY date of the period — unclassified dates included, filled
 * from the roster at `run/inputs.ts:1303-1313`. So the flat path is already roster-derived.
 * `rollup.phAllowanceSeconds` (the record-keyed sum) is passed to the evaluator at
 * `run/compute.ts:428` and read by NO template; it does not price this line.
 *
 * What the record-keyed sum DOES still cost is the WINDOWED path: when a period carries more
 * than one rule set, `holidayAllowanceWindowParams` is built from the rule sets seen on
 * CLASSIFIED days (`run/inputs.ts:1248-1275`) and `holidayAllowanceWindowsFor`
 * (`run/compute.ts:336`) skips any PH day whose `ruleSetId` is null — which is every
 * unworked holiday, because having no record means no classification row. This spec pins
 * the flat path; the windowed gap is recorded in the lane report.
 */

const CTX: WriteContext = {
  actorId: 'wsa-holiday-payroll',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'wsa-holiday-payroll',
}

const PERIOD = P5_PERIOD_MAY
const ONE_DAY_SECONDS = 28_800

/**
 * Arms the cut-over singleton, mid-test. NOT COMMITTED — this lane's cut-over check.
 *
 * WHY MID-TEST RATHER THAN A `beforeEach`: `test/setup.ts` `truncateAll` empties every table
 * except `legal_entity` / `rostering_refresh_consumer`, so the row 1150 inserts is gone before
 * every test and `psql` would not survive. But arming it in a `beforeEach` makes
 * `seedPayrollMonthFixture` itself fail — its records are not segment-backed, and F1's
 * trigger refuses them (`an attended day needs at least one effective segment`). Converting
 * that fixture to segments is F5's, not this lane's.
 *
 * Arming it AFTER the world is seeded is the sharper test anyway: the claim under test is that
 * payroll's READ of the allowance survives having no record, and payroll inserts no attendance
 * rows, so the deferred trigger never fires again for this world. The world is therefore
 * post-cut-over in every respect that can change the answer.
 */
async function armCutover(): Promise<void> {
  await ownerPool().query(
    `INSERT INTO attendance_segment_cutover (id, segments_required_from) VALUES (true, '2000-01-01'::date)
     ON CONFLICT (id) DO UPDATE SET segments_required_from = '2000-01-01'::date`,
  )
}

describe('PD-673 R10 · the unworked-holiday allowance survives having no record, and both sides agree', () => {
  it('pays the employee AND bills the client for a recognised public holiday with no record, and the two reconcile', async () => {
    await seedPayrollRuleLayer({
      parameters: { holiday_allowance: { source: 'roster_hours_of_day', requires_continuity: true } },
    })
    const month = await seedPayrollMonthFixture({
      period: PERIOD,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      publicHolidays: EID_2026_WITH_25TH,
      workedDays: ALL_DAYS_EXCEPT_HOLIDAYS,
      // Zero-record rows are OFF (`phZeroRecords`, default true): the post-cut-over world is
      // the one this lane must support, and leaving them on would let the old record-keyed
      // path satisfy the witness by accident. (F5 owns deleting them from the shared fixture
      // for good.)
      phZeroRecords: false,
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: PERIOD,
    })

    // The day state the witness is about: recognised public holidays with NO record.
    // The day state the witness is about: recognised public holidays with NO record. The dates
    // come from the ROSTER, not from `day_classification` — post cut-over there is no record on
    // a holiday, so no classification row, so a classification-driven date list is exactly the
    // empty answer the witness is trying to prove wrong.
    // The POOL, not a dedicated client: the reader only needs `.query`, and a client left
    // checked out here outlives the test and stalls teardown.
    const allowances = await readUnworkedHolidayAllowances(
      ownerPool(),
      month.contract.id,
      `${PERIOD}-01`,
      `${PERIOD}-31`,
    )
    const holidayDates = allowances.map((allowance) => allowance.holidayDate).toSorted()
    expect(
      holidayDates.length,
      'the shared per-date computation must find the Eid block with no record at all — this is ' +
        'the function billing already reads, and the one payroll must agree with',
    ).toBeGreaterThan(1)

    const { rows: recordRows } = await ownerPool().query<{ entry_date: string }>(
      `SELECT entry_date::text AS entry_date FROM attendance_record
        WHERE employment_contract_id = $1 AND entry_date = ANY($2::date[])`,
      [month.contract.id, holidayDates],
    )
    expect(
      recordRows,
      'THE PRECONDITION: there is genuinely no attendance record on any recognised public ' +
        'holiday. If `phZeroRecords: false` still left rows, the witness would pass through ' +
        'the old record-keyed path and prove nothing',
    ).toHaveLength(0)

    await armCutover()

    // ── PAYROLL: the employee is paid the allowance ────────────────────────────────────────
    const run = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      CTX,
    )
    const { rows: slips } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM payslip WHERE payroll_run_id = $1 AND person_id = $2 AND status <> 'halted'`,
      [run.run_id, month.person.id],
    )
    const slipId = slips[0]?.id
    expect(slipId, 'the monthly attendance-based slip must be priced, not halted').toBeTruthy()
    const lines = await payslipLines(slipId!)
    const holidayAllowance = Number(
      lines.find((line) => line.line_type === 'holiday_allowance')?.quantity_seconds ?? 0,
    )
    expect(
      holidayAllowance,
      'R10 — a monthly attendance-based employee is still PAID the holiday allowance when the ' +
        'holiday has no record. The allowance is an entitlement of the DAY (PRD §5.5.3), and ' +
        'after cut-over the day has no record to be keyed on',
    ).toBe(holidayDates.length * ONE_DAY_SECONDS)

    // ── BILLING: the client is billed, and the two sides agree ──────────────────────────────
    await ownerPool().query(
      `UPDATE employment_contract SET work_package_id = (
         SELECT id FROM work_package WHERE legal_entity_id = (
           SELECT legal_entity_id FROM employment_contract WHERE id = $1)
         ORDER BY id LIMIT 1)
       WHERE id = $1`,
      [month.contract.id],
    )
    await ownerPool().query(
      `INSERT INTO rostering_refresh_consumption (employment_contract_id, period, consumer, consumed_generation)
       SELECT employment_contract_id, period, 'classification', generation
         FROM rostering_projection_refresh_queue
        WHERE employment_contract_id = $1 AND period = $2
       ON CONFLICT (employment_contract_id, period, consumer) DO UPDATE
          SET consumed_generation = GREATEST(
                rostering_refresh_consumption.consumed_generation, EXCLUDED.consumed_generation)`,
      [month.contract.id, PERIOD],
    )
    await ownerPool().query(
      `INSERT INTO client_holiday_recognition
         (commercial_contract_id, holiday_id, recognised, billing_treatment, created_by)
       SELECT $1, h.id, true, 'as_holiday', 'wsa-holiday-payroll'
         FROM holiday h
        WHERE h.date = ANY($2::date[])
       ON CONFLICT (commercial_contract_id, holiday_id) DO UPDATE
          SET recognised = true, billing_treatment = 'as_holiday'`,
      [month.org.commercialContractId, holidayDates],
    )

    await createBillingRunService().start(
      { scope: { commercial_contract_id: month.org.commercialContractId }, period: PERIOD },
      CTX,
    )
    const { rows: holidayLines } = await ownerPool().query<{ quantity_seconds: number | null }>(
      `SELECT quantity_seconds FROM billing_line
        WHERE commercial_contract_id = $1 AND person_id = $2
          AND hour_class = 'holiday_unworked' AND period_of_work = $3 AND status <> 'void'`,
      [month.org.commercialContractId, month.person.id, PERIOD],
    )
    expect(
      holidayLines,
      'the client is billed for the same unworked holidays the employee is paid for',
    ).toHaveLength(1)
    expect(
      Number(holidayLines[0]?.quantity_seconds),
      'RECONCILIATION — the billing per-date total and payroll holiday_allowance aggregate are ' +
        'the same number because both come from the ONE shared per-date computation. This is ' +
        'what option (a) buys: agreement by construction instead of by coincidence',
    ).toBe(holidayAllowance)
  })
})

/** Every day of May except the Eid block, so no public holiday carries an attendance record. */
const EID_DAY_NUMBERS = [25, 26, 27, 28, 30]
const ALL_DAYS_EXCEPT_HOLIDAYS = Array.from({ length: 31 }, (_, index) => index + 1).filter(
  (day) => !EID_DAY_NUMBERS.includes(day),
)
