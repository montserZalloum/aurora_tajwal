import { describe, expect, it } from 'vitest'
import {
  EID_2026_WITH_25TH,
  P5_PERIOD_MAY,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { createBillingRunService } from '../../../src/money/billing/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { ownerPool } from '../../setup.js'

/**
 * `gates/inout/holiday-allowance.spec.ts` — PD-673 §7's holiday case, and WS-F.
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

describe('PD-673 · the unworked-holiday allowance needs no attendance record (flips in WS-F)', () => {
  it.fails('PD-673 xfail (flips in WS-F): an attendance-based worker with NO record on a recognised public holiday still gets the unworked-holiday line; today only a ZERO record produces it', async () => {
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

    const { rows: lines } = await ownerPool().query<HolidayLine>(
      `SELECT source_kind, hour_class, entry_date::text AS entry_date, quantity_seconds
         FROM billing_line
        WHERE commercial_contract_id = $1 AND person_id = $2
          AND hour_class = 'holiday_unworked'
          AND status <> 'void'
          AND entry_date = $3::date`,
      [month.org.commercialContractId, month.person.id, PH_DATE],
    )

    // §7 — «`ph_allowance = R` if they did not work it». The rostered hours of the holiday
    // are billable whether or not a device was present. Today the day has no record, the
    // roster-comparison source never sees it, and the allowance is simply not written.
    expect(
      lines,
      'PD-673 §7 — a recognised public holiday with NO attendance record is still billable at ' +
        'the rostered hours. Today `phAllowance: actual === 0 ? roster.seconds : 0` ' +
        '(roster-comparison.ts:66) is only reachable from a day that HAS a record, so a ' +
        'wholly unrecorded holiday produces no `holiday_unworked` line',
    ).toHaveLength(1)
    expect(
      lines[0]?.quantity_seconds,
      'the allowance is the rostered seconds of the day — the nominal, not a device total',
    ).toBeGreaterThan(0)
  })
})

/** 1…31 minus the 26th, so the holiday is the one day with NO attendance record. */
const ALL_DAYS_EXCEPT_26 = Array.from({ length: 31 }, (_, index) => index + 1).filter(
  (day) => day !== 26,
)
