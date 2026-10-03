import { describe, expect, it } from 'vitest'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import {
  EID_2026,
  HOUR,
  P5_PERIOD_MAY,
  payslipLines,
  seedAccountingPeriodFixture,
  seedAdvanceFixture,
  seedLeaveTypesFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedPayslipFixture,
  seedPayrollRunFixture,
  seedSsWageBoundFixture,
  seedSettlementFixture,
  seedTaxBracketsFixture,
  settlementOf,
} from './index.js'
import { seedPersonFixture } from '../p1/index.js'
import { ownerPool } from '../../setup.js'

/**
 * The P5-T03a fixture smoke spec — the proof that the phase-5 fixtures compose with the
 * LANDED phase-4 engine and the phase-5 schema before any wave lane depends on them.
 *
 * ## §2.5 A checks
 * - **Reaches the writer.** `day_classification` is produced by `createClassificationRunner()`
 *   (the month fixture's own call), never written here; the settlement's `net_payable` is
 *   written by the fixture's SQL truncation and its guard is exercised, not bypassed.
 * - **Golden not from the SUT.** `30 × 8 h` is the month's own arithmetic; `trunc(exact, 4)`
 *   and `trunc(net, 2)` are the schema's CHECKs (PD-355, BR-13); `advance_voucher_has_key`
 *   is migration 0507's constraint name.
 * - **Negative control is reachable.** The plain `UPDATE settlement SET net_payable` without
 *   the GUC is attempted and asserted to raise `P5002`.
 *
 * ## PD-190 DEVIATION, reported in the task's structured output
 * The brief's smoke text reads «sum(basic_seconds) = 30 × 8 h» together with «ph_allowance
 * > 0 on the seeded PH days». Those two cannot both hold against the LANDED engine:
 * `roster-comparison.ts:66` classifies a WORKED public_holiday as `holiday := A` with
 * `basic := 0`, so a worked PH day contributes to `holiday_seconds`, not `basic_seconds`,
 * and only an UNWORKED PH day yields `ph_allowance`. The two assertions are therefore split
 * into two cases, each true against the landed source: case 1 has no PH and 30 basic days;
 * case 2 has the Eid block, entirely unworked.
 *
 * PD-673 R10 (3 Oct) then changed where case 2's allowance is READ. The block used to be
 * written as typed zeros so a `day_classification` row existed to price
 * `ph_allowance_seconds`; R10 retired the typed zero, so those rows are gone — and the
 * completed F4 lane (option (a), study §12.4b) moved the entitlement off the record and onto
 * the day state (`operations/holiday/unworked-allowance.ts`), where it surfaces on the
 * PAYSLIP's `holiday_allowance` line. Case 2 therefore reads the payslip, and still asserts
 * what it protected: a recognised unworked public holiday is worth a holiday allowance, worth
 * the whole block. `gates/p5/holiday-allowance-windows-per-rule-set` is the per-window
 * witness; nothing about the split is lost with it.
 */

const BASIC_30 = 30 * 8 * HOUR

const CTX: WriteContext = {
  actorId: 'p5-fixture-smoke',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-fixture-smoke',
}

describe('p5 fixtures · the month composes with the landed phase-4 runner', () => {
  it('a شهري 8 h May 2026 month with one absence: 30 records / 30 day rows / 30 × 8 h basic', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      restWeekdays: [],
      workedDays: Array.from({ length: 30 }, (_, i) => i + 1),
    })

    expect(month.dayCount).toBe(30)
    expect(month.classificationRunId, 'the real runner produced the rows').toBeTruthy()

    const { rows: records } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM attendance_record
        WHERE employment_contract_id = $1 AND to_char(entry_date, 'YYYY-MM') = $2`,
      [month.contract.id, P5_PERIOD_MAY],
    )
    expect(records[0]?.n).toBe('30')

    const { rows: days } = await ownerPool().query<{ n: string; basic: string }>(
      `SELECT count(*)::text AS n, COALESCE(sum(basic_seconds), 0)::text AS basic
         FROM day_classification WHERE person_id = $1`,
      [month.person.id],
    )
    expect(days[0]?.n).toBe('30')
    expect(days[0]?.basic).toBe(String(BASIC_30))
  })

  it('an unworked public_holiday block still yields a holiday allowance, priced on the payslip', async () => {
    await seedPayrollRuleLayer()
    const phDays = [26, 27, 28, 29, 30]
    const workedDays = [...Array.from({ length: 25 }, (_, i) => i + 1), 31]
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      restWeekdays: [],
      publicHolidays: EID_2026,
      workedDays,
      // PD-673 R10 (3 Oct): NO typed zero on an unworked public holiday. The fixture's
      // `phZeroRecords` default flipped to `false` — an unworked PH day is a DAY STATE, so the
      // roster cover and the holiday calendar are what a reader consults, and no record is
      // created to express a day that did not happen. This is the same dayCount the old
      // default produced MINUS the zero rows: 26 worked days, not 31.
    })
    expect(phDays.every((day) => !workedDays.includes(day))).toBe(true)

    // The R10 truth, asserted rather than assumed: every PH day has NO record.
    expect(month.dayCount).toBe(26)
    const { rows: phRecords } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n
         FROM attendance_record
        WHERE employment_contract_id = $1 AND entry_date = ANY($2::date[])`,
      [month.contract.id, EID_2026],
    )
    expect(Number(phRecords[0]?.n ?? '0')).toBe(0)

    // WHY THE ALLOWANCE IS NO LONGER READ OFF `day_classification`. R10 deleted the zero rows,
    // and with them the only rows a classification source could price the allowance from —
    // `sources/roster-comparison.ts:66` (`phAllowance: actual === 0 ? roster.seconds : 0`) only
    // ever ran for a day that HAD an `attendance_record`. The completed F4 lane (option (a),
    // study §12.4b) moved the entitlement onto the day state and out of the record: the rule
    // now lives in the PURE `operations/holiday/unworked-allowance.ts` and is priced per date
    // off the roster's `public_holiday` days (`templates/holiday-allowance.ts`), so the money
    // is observable where a reader actually looks for a payslip figure — the
    // `holiday_allowance` PAYSLIP line. `gates/p5/holiday-allowance-windows-per-rule-set` is
    // the windowed witness; this case keeps the plain «a recognised unworked holiday is still
    // paid» protection, and now also pins that the day rows are gone (R10's own consequence).
    const { rows: classified } = await ownerPool().query<{ ph: string; rows: string }>(
      `SELECT count(*)::text AS rows, COALESCE(sum(ph_allowance_seconds), 0)::text AS ph
         FROM day_classification
        WHERE person_id = $1 AND entry_date = ANY($2::date[])`,
      [month.person.id, EID_2026],
    )
    expect(
      classified[0]?.rows,
      'R10 — an unworked holiday produces no day_classification row to price an allowance from',
    ).toBe('0')
    expect(Number(classified[0]?.ph ?? '0')).toBe(0)

    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: P5_PERIOD_MAY,
    })
    const run = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      CTX,
    )
    const { rows: slips } = await ownerPool().query<{ id: string }>(
      'SELECT id FROM payslip WHERE payroll_run_id = $1 AND employment_contract_id = $2',
      [run.run_id, month.contract.id],
    )
    const slipId = slips[0]?.id
    if (!slipId) throw new Error('the run produced no payslip for the month fixture’s subject')
    const lines = await payslipLines(slipId)
    const holidayLines = lines.filter((row) => row['line_type'] === 'holiday_allowance')
    // The fixture's own arithmetic, not the SUT's: `restWeekdays: []` leaves every Eid day a
    // WORK day converted to `public_holiday` with its own 8 h, and the rule layer's default
    // `source` is `roster_hours_of_day` — so the block is worth `5 × 8 h`.
    const expected = phDays.length * 8 * HOUR
    expect(holidayLines, 'an unworked public holiday still yields a holiday allowance').not.toHaveLength(0)
    const total = holidayLines.reduce((sum, row) => sum + Number(row['quantity_seconds']), 0)
    expect(total).toBe(expected)
    expect(total, 'the whole block, not a slice of it').toBeGreaterThan(0)
  })
})

describe('p5 fixtures · payslip and settlement write their truncation in SQL', () => {
  it('payslip_line.amount is trunc(exact_amount, 4) and is read back', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
    })
    const run = await seedPayrollRunFixture({
      versionKind: 'payment',
      accountingPeriodId: await anAccountingPeriod(month.department.id),
    })
    const { id, lineIds } = await seedPayslipFixture({
      payrollRunId: run.id,
      personId: month.person.id,
      contractId: month.contract.id,
      periodRef: P5_PERIOD_MAY,
      gross: '600.0000',
      deductions: '0.0000',
      net: '600.0000',
      lines: [
        {
          lineType: 'basic',
          hourClass: 'basic',
          quantitySeconds: 208 * HOUR,
          exactAmount: '576.92307692307692307692',
        },
      ],
    })
    expect(lineIds).toHaveLength(1)
    const lines = await payslipLines(id)
    expect(lines[0]?.amount).toBe('576.9230')
    expect(await settlementOf(month.person.id, P5_PERIOD_MAY)).toBeUndefined()
  })

  it('a settled settlement writes net_payable = trunc(net, 2); a plain UPDATE raises P5002', async () => {
    const person = await seedPersonFixture({ n: 901, nameAr: 'شخص تسوية' })
    const { id } = await seedSettlementFixture({
      personId: person.id,
      periodRef: P5_PERIOD_MAY,
      payslipIds: ['P5-DUMMY-SLIP'],
      gross: '600.0000',
      deductions: '23.0800',
      net: '576.9230',
      settled: true,
    })

    const { rows } = await ownerPool().query<{ net_payable: string }>(
      `SELECT net_payable::text AS net_payable FROM settlement WHERE id = $1`,
      [id],
    )
    expect(rows[0]?.net_payable).toBe('576.92')

    let code: string | undefined
    try {
      await ownerPool().query(`UPDATE settlement SET net_payable = 100.00 WHERE id = $1`, [id])
    } catch (error) {
      code = (error as { code?: string }).code
    }
    expect(code, 'settlement_net_payable_guard raises P5002 (0510:105)').toBe('P5002')
  })
})

describe('p5 fixtures · the guards a fixture must own', () => {
  it('a disbursed advance without a voucher throws a fixture error naming the CHECK', async () => {
    await expect(
      seedAdvanceFixture({ personId: 'P5-DUMMY-PERSON', requestedAmount: '100.0000', status: 'disbursed' }),
    ).rejects.toThrow(/advance_voucher_has_key/)
  })

  it('the seed loaders are idempotent — two runs, the same counts', async () => {
    await seedLeaveTypesFixture()
    await seedSsWageBoundFixture()
    await seedTaxBracketsFixture()
    const first = await seedCounts()
    await seedLeaveTypesFixture()
    await seedSsWageBoundFixture()
    await seedTaxBracketsFixture()
    const second = await seedCounts()
    expect(second).toEqual(first)
    expect(first.leaveTypes).toBeGreaterThan(0)
    expect(first.ssBounds).toBe(2)
    expect(first.taxBrackets).toBe(6)
  })
})

async function seedCounts(): Promise<{
  leaveTypes: number
  leaveTiers: number
  ssBounds: number
  taxBrackets: number
  taxableBases: number
}> {
  const { rows } = await ownerPool().query<{
    leave_types: string
    leave_tiers: string
    ss_bounds: string
    tax_brackets: string
    taxable_bases: string
  }>(
    `SELECT
       (SELECT count(*) FROM leave_type)::text AS leave_types,
       (SELECT count(*) FROM leave_tier)::text AS leave_tiers,
       (SELECT count(*) FROM ss_wage_bound)::text AS ss_bounds,
       (SELECT count(*) FROM income_tax_bracket)::text AS tax_brackets,
       (SELECT count(*) FROM taxable_base_definition)::text AS taxable_bases`,
  )
  const row = rows[0]!
  return {
    leaveTypes: Number(row.leave_types),
    leaveTiers: Number(row.leave_tiers),
    ssBounds: Number(row.ss_bounds),
    taxBrackets: Number(row.tax_brackets),
    taxableBases: Number(row.taxable_bases),
  }
}

/** A real accounting period for the run's subject, reusing the period fixture. */
async function anAccountingPeriod(departmentId: string): Promise<string> {
  const { id } = await seedAccountingPeriodFixture({ departmentId, yearMonth: P5_PERIOD_MAY })
  return id
}
