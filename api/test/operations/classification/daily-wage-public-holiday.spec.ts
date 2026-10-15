import { describe, expect, it } from 'vitest'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { createClassificationRunner } from '../../../src/operations/classification/index.js'
import { createAllowanceCalculator } from '../../../src/money/payroll/index.js'
import {
  P5_PERIOD_MAY,
  seedContractAllowanceFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

const HOUR = 3600
const PH_DATE = '2026-05-25'

const CTX: WriteContext = {
  actorId: 'g64-daily-wage-ph',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'g64-daily-wage-ph',
}

async function classifiedDay(contractId: string) {
  const { rows } = await ownerPool().query<{
    roster_day_kind: string
    basic_seconds: number
    overtime_seconds: number
    holiday_seconds: number
  }>(
    `SELECT roster_day_kind, basic_seconds, overtime_seconds, holiday_seconds
       FROM day_classification
      WHERE employment_contract_id = $1 AND entry_date = $2::date`,
    [contractId, PH_DATE],
  )
  expect(rows, `classification for ${contractId} on ${PH_DATE}`).toHaveLength(1)
  return rows[0]!
}

async function dailyWageMonth(org?: Awaited<ReturnType<typeof seedPayrollMonthFixture>>['org']) {
  return seedPayrollMonthFixture({
    period: P5_PERIOD_MAY,
    attendanceType: 'يوميات',
    payRateKind: 'daily',
    payRate: '9.0000',
    hoursPerDay: 8,
    restWeekdays: [],
    workedDays: [25],
    secondsByDay: { 25: 10 * HOUR },
    publicHolidays: [PH_DATE],
    classify: false,
    ...(org ? { org } : {}),
  })
}

describe('G-64 · daily-wage contract days ignore public-holiday overlays', () => {
  it('classifies K PH work as ordinary work and counts all 31 pattern days for A-10', async () => {
    await seedPayrollRuleLayer()
    const month = await dailyWageMonth()

    await createClassificationRunner().run(
      { scope: 'person', ref: month.person.id, period: P5_PERIOD_MAY },
      CTX,
    )

    expect.soft(await classifiedDay(month.contract.id)).toEqual({
      roster_day_kind: 'work',
      basic_seconds: 8 * HOUR,
      overtime_seconds: 2 * HOUR,
      holiday_seconds: 0,
    })

    await seedContractAllowanceFixture({
      contractId: month.contract.id,
      allowanceTypeId: month.lookups.allowanceTypeIds[0] ?? 'G64-ALLOWANCE-TYPE',
      scope: 'general',
      amount: '150.0000',
    })
    const lines = await createAllowanceCalculator().compute(
      {
        employmentContractId: month.contract.id,
        personId: month.person.id,
        periodRef: P5_PERIOD_MAY,
        dailyWage: true,
      },
      CTX,
    )
    const general = lines.find((line) => line.lineType === 'allowance_general')
    expect(general, 'the general allowance line is priced').toBeDefined()
    expect(general?.trace?.find((step) => step.label === 'pattern_days')?.value).toBe('31')
  })

  it('keeps a shared pattern PH for shifts while the K contract-day treats it as work', async () => {
    await seedPayrollRuleLayer()
    const kMonth = await dailyWageMonth()
    const shiftMonth = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شفتات',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      restWeekdays: [],
      workedDays: [25],
      secondsByDay: { 25: 8 * HOUR },
      classify: false,
      org: kMonth.org,
    })

    await ownerPool().query(
      `UPDATE pattern_assignment k
          SET roster_pattern_id = shift.roster_pattern_id
         FROM pattern_assignment shift
        WHERE k.employment_contract_id = $1
          AND shift.employment_contract_id = $2
          AND k.valid_from <= $3::date
          AND (k.valid_to IS NULL OR k.valid_to > $3::date)
          AND shift.valid_from <= $3::date
          AND (shift.valid_to IS NULL OR shift.valid_to > $3::date)`,
      [kMonth.contract.id, shiftMonth.contract.id, PH_DATE],
    )
    await ownerPool().query(
      `UPDATE pattern_day pd
          SET day_kind = 'public_holiday'
         FROM pattern_assignment pa
        WHERE pa.employment_contract_id = $1
          AND pa.roster_pattern_id = pd.roster_pattern_id
          AND pd.date = $2::date
          AND pd.day_kind = 'work'`,
      [shiftMonth.contract.id, PH_DATE],
    )

    const runner = createClassificationRunner()
    await runner.run({ scope: 'person', ref: kMonth.person.id, period: P5_PERIOD_MAY }, CTX)
    await runner.run({ scope: 'person', ref: shiftMonth.person.id, period: P5_PERIOD_MAY }, CTX)

    expect.soft(await classifiedDay(kMonth.contract.id)).toMatchObject({
      roster_day_kind: 'work',
      basic_seconds: 8 * HOUR,
      overtime_seconds: 2 * HOUR,
      holiday_seconds: 0,
    })
    expect.soft(await classifiedDay(shiftMonth.contract.id)).toMatchObject({
      roster_day_kind: 'public_holiday',
      holiday_seconds: 8 * HOUR,
      basic_seconds: 0,
      overtime_seconds: 0,
    })
  })
})
