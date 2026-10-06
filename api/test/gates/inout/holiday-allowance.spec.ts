import { describe, expect, it } from 'vitest'
import {
  EID_2026_WITH_25TH,
  P5_PERIOD_MAY,
  payslipLines,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { createBillingRunService } from '../../../src/money/billing/index.js'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { ownerPool } from '../../setup.js'

/**
 * `gates/inout/holiday-allowance.spec.ts` — PD-673 §7's holiday case, and WS-F option (a).
 *
 * ## The rule under test
 * §7 lists what a public holiday is allowed to be: «`public_holiday` kind → `ph_allowance =
 * 0` if the person worked it, `= R` (full) if they did not». A worker who does not work a
 * recognised public holiday is billable for the day at the rostered hours — that is the
 * holiday allowance, and it is how an attendance-based engagement gets paid for a day nobody
 * works.
 *
 * ## Why it is red today
 * The line is produced by the classification's `roster-comparison` source, and the arm is
 * `phAllowance: actual === 0 ? roster.seconds : 0` (`roster-comparison.ts:66`). The comparison
 * source only ever runs for a day that HAS an `attendance_record` — so the arm that says «the
 * person did not work it» is only reachable when the person has a record whose seconds are
 * zero. A worker with NO record on the holiday is absent from the comparison entirely, and no
 * `holiday_unworked` billing line is written at all.
 *
 * That is the §7 rule read as «a worked-zero day is credited» instead of «a day with no
 * attendance is credited». PD-673 makes the absence explicit: the roster, not the device,
 * decides the day.
 */

const CTX: WriteContext = {
  actorId: 'wsa-wit-holiday',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'wsa-wit-holiday',
}

const PERIOD = P5_PERIOD_MAY
const PH_DATE = '2026-05-26'

type HolidayLine = {
  source_kind: string
  hour_class: string
  entry_date: string
  quantity_seconds: number | null
}

describe('PD-673 · the unworked-holiday allowance needs no attendance record (option (a))', () => {
  it('PD-673 §12.4b: an attendance-based worker with NO record on a recognised public holiday still gets the unworked-holiday line; it is computed from roster + day state, not from a zero record', async () => {
    await seedPayrollRuleLayer()

    // The client that bills holidays: Eid 2026, recognised at the site. The worker is
    // attendance-based (daily), and `2026-05-26` is left out of `workedDays` — the person was
    // not on the device that day, so there is NO `attendance_record` for it at all.
    const month = await seedPayrollMonthFixture({
      period: PERIOD,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '50.0000',
      hireDate: `${PERIOD}-01`,
      publicHolidays: EID_2026_WITH_25TH,
      // Every day of the month EXCEPT the holiday. Stated as an explicit list rather than a
      // default-minus-one, so the absence on the 26th is a decision this spec made.
      workedDays: ALL_DAYS_EXCEPT_26,
    })

    // The roster fixture writes a ZERO record for a recognised PH — which is exactly the case
    // that DOES produce the allowance today. The witness is about the OTHER case, so the
    // record is removed: the day the person was never on the device and nothing was recorded.
    // The classification rows go first: `day_classification` holds an FK to the record, and a
    // day that still classifies from a deleted record is a day the comparison source would
    // still see.
    await ownerPool().query(
      `DELETE FROM day_classification
        WHERE attendance_record_id IN (
          SELECT id FROM attendance_record
           WHERE employment_contract_id = $1 AND entry_date = $2::date)`,
      [month.contract.id, PH_DATE],
    )
    await ownerPool().query(
      `DELETE FROM attendance_record WHERE employment_contract_id = $1 AND entry_date = $2::date`,
      [month.contract.id, PH_DATE],
    )

    // The billing run's manual-line subject read (`createAdditionalLines`) reaches a
    // contract through `employment_contract → work_package → commercial_contract`, and
    // `seedPayrollMonthFixture` does not put the contract on a work package — so without
    // this the contract is not a billing subject at all and NO `holiday_unworked` line can
    // be written, whatever the allowance says. Stated here rather than in the shared p5
    // fixture: the fixture is WS-F5's, and this witness only needs the linkage.
    await ownerPool().query(
      `UPDATE employment_contract SET work_package_id = $1 WHERE id = $2`,
      [month.org.workPackageId, month.contract.id],
    )
    // …and that UPDATE re-dirties the rostering projection, which the classification-coverage
    // gate reports as `stale` until the consumer has caught up. Consume it the way the run
    // itself does, so the witness is about the holiday line and not about a refresh this
    // spec caused (the same two steps `p7/run-classification-gate.spec.ts` uses).
    await ownerPool().query(
      `INSERT INTO rostering_refresh_consumption (employment_contract_id, period, consumer, consumed_generation)
        SELECT employment_contract_id, period, 'classification', generation
         FROM rostering_projection_refresh_queue
        WHERE employment_contract_id = $1 AND period = $2
       ON CONFLICT (employment_contract_id, period, consumer) DO UPDATE
         SET consumed_generation = EXCLUDED.consumed_generation`,
      [month.contract.id, PERIOD],
    )

    // The client's per-contract recognition (FR-FRI-11) is what decides an unworked holiday
    // is billable at all, and it is a COMMERCIAL option — the site calendar marking the day a
    // PH does not bill it. The fixture marks the pattern day but writes no recognition, so
    // state the recognised case explicitly rather than leaving it to the fallback rule.
    await ownerPool().query(
      `INSERT INTO client_holiday_recognition
         (commercial_contract_id, holiday_id, recognised, billing_treatment, created_by)
       SELECT $1, h.id, true, 'as_holiday', 'wsa-wit-holiday'
         FROM holiday h
        WHERE h.date = $2::date
        ON CONFLICT (commercial_contract_id, holiday_id) DO UPDATE
           SET recognised = true, billing_treatment = 'as_holiday'`,
      [month.org.commercialContractId, PH_DATE],
    )

    // Precondition, stated rather than assumed: there is genuinely no record on the holiday.
    const { rows: records } = await ownerPool().query<{ entry_date: string }>(
      `SELECT entry_date::text AS entry_date FROM attendance_record
        WHERE employment_contract_id = $1 AND entry_date = $2::date`,
      [month.contract.id, PH_DATE],
    )
    expect(
      records,
      'the witness is about a MISSING record — if one was written, the fixture is not ' +
        'exercising the absence PD-673 is about',
    ).toHaveLength(0)

    await createBillingRunService().start(
      { scope: { commercial_contract_id: month.org.commercialContractId }, period: PERIOD },
      CTX,
    )

    // The `holiday_unworked` line is a PERIOD line: `manualLineDraft` writes
    // `entry_date: subject.entry_date`, and the recognition subject read hands it a NULL, so
    // the recognised dates are what selects which holidays were billed, not what the line
    // carries. The quantity is the sum of the billable days' own rostered seconds.
    const { rows: lines } = await ownerPool().query<HolidayLine>(
      `SELECT source_kind, hour_class, entry_date::text AS entry_date, quantity_seconds
         FROM billing_line
        WHERE commercial_contract_id = $1 AND person_id = $2
          AND hour_class = 'holiday_unworked'
          AND period_of_work = $3
          AND status <> 'void'`,
      [month.org.commercialContractId, month.person.id, PERIOD],
    )

    // §7 — «`ph_allowance = R` if they did not work it». The rostered hours of the holiday
    // are billable whether or not a device was present. The other four Eid days (25, 27, 28,
    // 30) ARE in `workedDays`, so they are worked holidays and are not the allowance's
    // business; 2026-05-26 is the one unworked day, and the line is its own rostered hours.
    expect(
      lines,
      'PD-673 §7 — a recognised public holiday with NO attendance record is still billable at ' +
        'the rostered hours. The allowance is computed from roster + day state ' +
        '(operations/holiday/unworked-allowance.ts), never from a record whose zero hours ' +
        'used to be the only way to say «the person did not work it»',
    ).toHaveLength(1)
    expect(
      lines[0]?.quantity_seconds,
      'the allowance is the rostered seconds of the unworked day — the nominal, not a device ' +
        'total, and only the one day nobody worked',
    ).toBe(ONE_DAY_SECONDS)
  })

  it('bills an hourly attendance-based worker for a recognized unworked holiday even when payroll pays no holiday allowance', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: PERIOD,
      attendanceType: 'يوميات',
      payRateKind: 'hourly',
      payRate: '5.0000',
      hireDate: `${PERIOD}-01`,
      publicHolidays: EID_2026_WITH_25TH,
      workedDays: ALL_DAYS_EXCEPT_26,
      phZeroRecords: false,
      ssEnrolled: false,
    })
    const accountingPeriod = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: PERIOD,
    })

    const { rows: holidayRecords } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM attendance_record WHERE employment_contract_id = $1 AND entry_date = $2::date`,
      [month.contract.id, PH_DATE],
    )
    expect(holidayRecords, 'the hourly witness has no attendance record on the holiday').toHaveLength(0)

    const payrollRun = await createPayrollRunService().start(
      { accounting_period_id: accountingPeriod.id, version_kind: 'payment' },
      CTX,
    )
    const { rows: slips } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM payslip WHERE payroll_run_id = $1 AND person_id = $2 AND status <> 'halted'`,
      [payrollRun.run_id, month.person.id],
    )
    expect(slips, 'the hourly attendance-based payroll slip is priced').toHaveLength(1)
    const allowanceLines = (await payslipLines(slips[0]!.id)).filter(
      (line) => line.line_type === 'holiday_allowance',
    )
    expect(
      allowanceLines.reduce((total, line) => total + Number(line.quantity_seconds ?? 0), 0),
      'the payroll holiday-allowance template pays no aggregate for an hourly worker',
    ).toBe(0)

    await ownerPool().query(
      `UPDATE employment_contract SET work_package_id = $1 WHERE id = $2`,
      [month.org.workPackageId, month.contract.id],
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
       SELECT $1, h.id, true, 'as_holiday', 'wsa-wit-holiday'
         FROM holiday h
        WHERE h.date = $2::date
       ON CONFLICT (commercial_contract_id, holiday_id) DO UPDATE
          SET recognised = true, billing_treatment = 'as_holiday'`,
      [month.org.commercialContractId, PH_DATE],
    )
    await ownerPool().query(
      `UPDATE price_list SET status = 'active' WHERE id = $1`,
      [month.lookups.priceListId],
    )
    await ownerPool().query(
      `INSERT INTO price_list_item
         (id, price_list_id, billing_title_id, grade_id, hour_class, unit_rate, uom, unconfirmed)
       VALUES ('WIT-HOURLY-PH-RATE', $1, $2, $3, 'holiday_unworked', '1.0000', 'hour', false)
       ON CONFLICT (id) DO UPDATE SET unit_rate = EXCLUDED.unit_rate`,
      [month.lookups.priceListId, month.lookups.billingTitleId, month.lookups.gradeIds[2]],
    )

    await createBillingRunService().start(
      { scope: { commercial_contract_id: month.org.commercialContractId }, period: PERIOD },
      CTX,
    )
    const { rows: lines } = await ownerPool().query<{
      quantity_seconds: number | null
      amount: string | null
      status: string
      hold_reason: string | null
    }>(
      `SELECT quantity_seconds, amount, status, hold_reason FROM billing_line
        WHERE commercial_contract_id = $1 AND person_id = $2
          AND hour_class = 'holiday_unworked' AND period_of_work = $3 AND status <> 'void'`,
      [month.org.commercialContractId, month.person.id, PERIOD],
    )
    expect(lines, 'the client-recognized unworked public holiday creates a billing line').toHaveLength(1)
    expect(lines[0]).toMatchObject({ quantity_seconds: ONE_DAY_SECONDS, status: 'draft', hold_reason: null })
    expect(Number(lines[0]?.amount), 'the exact hourly holiday rate resolves to a positive charge').toBeGreaterThan(0)
  })
})

/** 1…31 minus the 26th, so the holiday is the one day with NO attendance record. */
const ALL_DAYS_EXCEPT_26 = Array.from({ length: 31 }, (_, index) => index + 1).filter(
  (day) => day !== 26,
)

/** The fixture's own rostered day (8 h), so the assertion is a stated figure, not a guess. */
const ONE_DAY_SECONDS = 28_800
