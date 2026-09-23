import { describe, expect, it } from 'vitest'
import { createBillingClassificationWriter } from '../../../src/money/billing/index.js'
import { seedDraftRuleSet } from '../../fixtures/p0/index.js'
import {
  seedAttendanceDays,
  seedDayClassificationRows,
  seedEngineSubject,
  seedRoster,
  writeCtx,
} from '../../fixtures/p7/engine-world.js'
import { billingFaceSplit, type BillingFaceSplitDay } from '../../../src/money/billing/classification/billing-face.js'

const workDay = (overrides: Partial<BillingFaceSplitDay> = {}): BillingFaceSplitDay => ({
  actual_seconds: 36_000,
  roster_seconds: 27_000,
  roster_day_kind: 'work',
  holiday_seconds: 0,
  rest_day_seconds: 0,
  basic_seconds: 27_000,
  authorised_overtime_seconds: 9_000,
  unauthorised_overtime_seconds: 0,
  classification_source: 'roster_comparison',
  ...overrides,
})

describe('billingFaceSplit (R-28)', () => {
  it('the T06 writer applies the billing roster split to a persisted work day', async () => {
    const subject = await seedEngineSubject({ n: 3 })
    await seedRoster(subject.contract.id, '2026-07', 8)
    const [record] = await seedAttendanceDays({
      contract: subject.contract,
      days: [{ date: '2026-07-06', payableSeconds: 10 * 3600 }],
    })
    if (!record) throw new Error('billing-face writer fixture produced no attendance record')
    const ruleSet = await seedDraftRuleSet({})
    await seedDayClassificationRows([
      {
        id: 'DC-P7T11-BILLING-FACE',
        attendanceRecordId: record.id,
        employmentContractId: subject.contract.id,
        personId: subject.person.id,
        entryDate: record.entryDate,
        rosterSeconds: 10 * 3600,
        rosterDayKind: 'work',
        basicSeconds: 8 * 3600,
        overtimeSeconds: 2 * 3600,
        restDaySeconds: 0,
        holidaySeconds: 0,
        authorisedOvertimeSeconds: 2 * 3600,
        unauthorisedOvertimeSeconds: 0,
        classificationSource: 'roster_comparison',
        ruleSetId: ruleSet.id,
        ruleSetVersion: 1,
      },
    ])

    const [mapped] = await createBillingClassificationWriter().writeFor([record.id], writeCtx())
    expect(mapped).toMatchObject({
      regular_seconds: 8 * 3600,
      overtime_seconds: 2 * 3600,
      overtime_holiday_seconds: 0,
      held_overtime_seconds: 0,
      face: 'billing',
    })
  })

  it('the writer keeps accept-unchanged, holidays, agreeing faces and checkout days byte-identical', async () => {
    const subject = await seedEngineSubject({ n: 4 })
    await seedRoster(subject.contract.id, '2026-07', 8)
    const records = await seedAttendanceDays({
      contract: subject.contract,
      days: [
        { date: '2026-07-06', payableSeconds: 8 * 3600 },
        { date: '2026-07-07', payableSeconds: 8 * 3600 },
        { date: '2026-07-08', payableSeconds: 8 * 3600 },
        { date: '2026-07-09', payableSeconds: 10 * 3600 },
        { date: '2026-07-10', payableSeconds: 12 * 3600 },
      ],
    })
    const ruleSet = await seedDraftRuleSet({})
    const [acceptUnchanged, holiday, facesAgree, checkout, held] = records
    if (!acceptUnchanged || !holiday || !facesAgree || !checkout || !held) {
      throw new Error('billing-face writer witness needs five attendance records')
    }
    await seedDayClassificationRows([
      {
        id: 'DC-P7T11-ACCEPT-UNCHANGED',
        attendanceRecordId: acceptUnchanged.id,
        employmentContractId: subject.contract.id,
        personId: subject.person.id,
        entryDate: acceptUnchanged.entryDate,
        rosterSeconds: 8 * 3600,
        rosterDayKind: 'work',
        basicSeconds: 8 * 3600,
        overtimeSeconds: 0,
        restDaySeconds: 0,
        holidaySeconds: 0,
        authorisedOvertimeSeconds: 0,
        unauthorisedOvertimeSeconds: 0,
        classificationSource: 'roster_comparison',
        ruleSetId: ruleSet.id,
        ruleSetVersion: 1,
      },
      {
        id: 'DC-P7T11-PUBLIC-HOLIDAY',
        attendanceRecordId: holiday.id,
        employmentContractId: subject.contract.id,
        personId: subject.person.id,
        entryDate: holiday.entryDate,
        rosterSeconds: null,
        rosterDayKind: 'public_holiday',
        basicSeconds: 0,
        overtimeSeconds: 0,
        restDaySeconds: 0,
        holidaySeconds: 8 * 3600,
        authorisedOvertimeSeconds: 0,
        unauthorisedOvertimeSeconds: 0,
        classificationSource: 'roster_comparison',
        ruleSetId: ruleSet.id,
        ruleSetVersion: 1,
      },
      {
        id: 'DC-P7T11-FACES-AGREE',
        attendanceRecordId: facesAgree.id,
        employmentContractId: subject.contract.id,
        personId: subject.person.id,
        entryDate: facesAgree.entryDate,
        rosterSeconds: 8 * 3600,
        rosterDayKind: 'work',
        basicSeconds: 8 * 3600,
        overtimeSeconds: 0,
        restDaySeconds: 0,
        holidaySeconds: 0,
        authorisedOvertimeSeconds: 0,
        unauthorisedOvertimeSeconds: 0,
        classificationSource: 'roster_comparison',
        ruleSetId: ruleSet.id,
        ruleSetVersion: 1,
      },
      {
        id: 'DC-P7T11-CHECKOUT',
        attendanceRecordId: checkout.id,
        employmentContractId: subject.contract.id,
        personId: subject.person.id,
        entryDate: checkout.entryDate,
        rosterSeconds: 10 * 3600,
        rosterDayKind: 'work',
        basicSeconds: 8 * 3600,
        overtimeSeconds: 2 * 3600,
        restDaySeconds: 0,
        holidaySeconds: 0,
        authorisedOvertimeSeconds: 2 * 3600,
        unauthorisedOvertimeSeconds: 0,
        classificationSource: 'checkout_threshold',
        ruleSetId: ruleSet.id,
        ruleSetVersion: 1,
      },
      {
        id: 'DC-P7T11-HELD',
        attendanceRecordId: held.id,
        employmentContractId: subject.contract.id,
        personId: subject.person.id,
        entryDate: held.entryDate,
        rosterSeconds: 9 * 3600,
        rosterDayKind: 'work',
        basicSeconds: 9 * 3600,
        overtimeSeconds: 3 * 3600,
        restDaySeconds: 0,
        holidaySeconds: 0,
        authorisedOvertimeSeconds: 1 * 3600,
        unauthorisedOvertimeSeconds: 2 * 3600,
        classificationSource: 'roster_comparison',
        ruleSetId: ruleSet.id,
        ruleSetVersion: 1,
      },
    ])

    const writer = createBillingClassificationWriter()
    const mapped = await writer.writeFor(records.map((record) => record.id), writeCtx())
    const byRecord = new Map(mapped.map((row) => [row.attendance_record_id, row]))
    expect(byRecord.get(acceptUnchanged.id)).toMatchObject({ regular_seconds: 8 * 3600, overtime_seconds: 0 })
    expect(byRecord.get(holiday.id)).toMatchObject({
      regular_seconds: 0,
      overtime_seconds: 0,
      overtime_holiday_seconds: 8 * 3600,
    })
    expect(byRecord.get(facesAgree.id)).toMatchObject({ regular_seconds: 8 * 3600, overtime_seconds: 0 })
    expect(byRecord.get(checkout.id)).toMatchObject({ regular_seconds: 8 * 3600, overtime_seconds: 2 * 3600 })
    expect(byRecord.get(held.id)).toMatchObject({
      regular_seconds: 8 * 3600,
      overtime_seconds: 2 * 3600,
      held_overtime_seconds: 2 * 3600,
    })

    const retry = await writer.writeFor(records.map((record) => record.id), writeCtx())
    expect(retry).toEqual(mapped)
  })

  it('re-splits a payroll-face 7.5 h + 2.5 h OT day to 10 regular billing hours', () => {
    expect(billingFaceSplit(workDay(), 36_000)).toEqual({
      actual_seconds: 36_000,
      regular_seconds: 36_000,
      overtime_seconds: 0,
      overtime_holiday_seconds: 0,
      held_overtime_seconds: 0,
      split: true,
    })
  })

  it('maps an accept-adjustment face down to 7.5 regular hours', () => {
    expect(
      billingFaceSplit(
        workDay({ roster_seconds: 36_000, basic_seconds: 36_000, authorised_overtime_seconds: 0 }),
        27_000,
      ),
    ).toEqual({
      actual_seconds: 36_000,
      regular_seconds: 27_000,
      overtime_seconds: 9_000,
      overtime_holiday_seconds: 0,
      held_overtime_seconds: 0,
      split: true,
    })
  })

  it('keeps a partial day within the billing-face roster and leaves other ineligible days unchanged', () => {
    const partial = workDay({ actual_seconds: 21_600, basic_seconds: 21_600, authorised_overtime_seconds: 0 })
    const holiday = workDay({ roster_day_kind: 'public_holiday', holiday_seconds: 36_000, roster_seconds: null })
    const agreeing = workDay()
    const checkout = workDay({ classification_source: 'checkout_threshold' })

    expect(billingFaceSplit(partial, 36_000)).toEqual({
      actual_seconds: 21_600,
      regular_seconds: 21_600,
      overtime_seconds: 0,
      overtime_holiday_seconds: 0,
      held_overtime_seconds: 0,
      split: true,
    })

    for (const [day, billingRoster] of [[holiday, 0], [agreeing, 27_000], [checkout, 36_000]] as const) {
      expect(billingFaceSplit(day, billingRoster)).toEqual({
        actual_seconds: day.actual_seconds,
        regular_seconds: day.basic_seconds,
        overtime_seconds: day.authorised_overtime_seconds,
        overtime_holiday_seconds: day.holiday_seconds + day.rest_day_seconds,
        held_overtime_seconds: day.unauthorised_overtime_seconds,
        split: false,
      })
    }
  })

  it('keeps held OT inside the billing-face OT quantity', () => {
    const day = workDay({
      actual_seconds: 43_200,
      basic_seconds: 32_400,
      authorised_overtime_seconds: 3_600,
      unauthorised_overtime_seconds: 7_200,
    })

    expect(billingFaceSplit(day, 39_600)).toEqual({
      actual_seconds: 43_200,
      regular_seconds: 39_600,
      overtime_seconds: 0,
      overtime_holiday_seconds: 0,
      held_overtime_seconds: 3_600,
      split: true,
    })
  })
})
