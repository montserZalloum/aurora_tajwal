import { describe, expect, it } from 'vitest'
import type { ClassificationSourceParameters, DayInput } from '@tajwal/contracts'
import { createClassificationSourceRegistry } from '../../../src/operations/classification/index.js'
import { createBillingClassificationWriter } from '../../../src/money/billing/index.js'
import { seedDraftRuleSet } from '../../fixtures/p0/index.js'
import {
  AMCO_CHECKOUT_PARAMS,
  CALENDAR_PARAMS,
  billingMappingOfDay,
  mulberry32,
  rngInt,
  rngPick,
  seedAttendanceDays,
  seedDayClassificationRows,
  seedEngineSubject,
  sourceContinuityHolds,
  writeCtx,
} from '../../fixtures/p7/engine-world.js'
import { ownerPool } from '../../setup.js'

/**
 * `docs/phases/phase-7-billing/gate.md:26`
 *
 *   > 1,000 random `(in, out, weekday, bands)` inputs through `checkout_threshold` and
 *   > `calendar`: `regular + overtime + overtime_holiday + held = actual` always; OT never
 *   > exceeds actual; Friday puts all hours in `overtime_holiday`
 *
 * OWED BY: **P7-T06** (`checkout_threshold` and `calendar` register in
 * `operations/classification/sources/index.ts`; `createBillingClassificationWriter`).
 *
 * WHAT THIS PINS
 *   · spec §2.4 — the two source parameter blocks (`packages/contracts/src/rules/templates/
 *     classification_source.ts`, v3 per R-4). The `Buckets` are phase 4's vocabulary
 *     {basic, overtime, restDay, holiday, phAllowance}; the BR-1 identity is
 *     `basic + overtime + restDay + holiday = actualSeconds` (buckets.ts:firstPassResultSchema).
 *   · R-1 — the billing writer MAPS the persisted `day_classification` row, never re-running
 *     `firstPass`; `overtime_holiday := holiday + restDay`, `held := unauthorised OT`.
 *   · gate.md:26 — the property holds at BOTH levels: the pure source (1,000 inputs from a
 *     SEEDED PRNG) and the billing mapping (a smaller sample).
 *   · R-18 (orchestrator ruling) — on a non-`weekday_as_holiday` day
 *     `basic := min(actual, regular_hours)` and `overtime := actual − basic`; on a
 *     `weekday_as_holiday` day ALL actual seconds go to the holiday bucket. The bands are the
 *     contract's cross-check, NOT the quantity. `regular_hours` is generated per input.
 *
 * RED TODAY (and why it is the RIGHT red): `forKey('checkout_threshold')` / `forKey('calendar')`
 * throw `UnregisteredClassificationSourceError` — «… register … in phase 7» — the phase-4
 * registry's deliberate halt (sources/index.ts), which NAMES the phase. The billing half is red
 * on `createBillingClassificationWriter()` → `owedBy('BillingClassificationWriter', 'P7-T06')`.
 */

const SEED = 0x7a4e

/** A `(in, out, weekday, bands)` input from the seeded PRNG — never `Math.random`. */
function randomDayInput(rng: () => number, bands: 'day' | 'night' | 'none'): DayInput {
  const weekday = rngInt(rng, 1, 7)
  const actualHours = rngInt(rng, 0, 12)
  const actualSeconds = actualHours * 3600
  const inHour = rngInt(rng, 0, 22)
  const spanHours = bands === 'night' ? rngInt(rng, 8, 12) : rngInt(rng, 0, 6)
  const outHour = (inHour + spanHours) % 24
  const cover = rngPick(rng, [
    { kind: 'work' as const, seconds: 10 * 3600 },
    { kind: 'work' as const, seconds: 8 * 3600 },
    { kind: 'rest' as const, seconds: 0 },
    null,
  ])
  return {
    actualSeconds,
    roster: cover,
    standardDaySeconds: null,
    entryDate: '2026-07-06',
    weekday,
    inAt: `2026-07-06T${String(inHour).padStart(2, '0')}:00:00+03:00`,
    outAt: `2026-07-06T${String(outHour).padStart(2, '0')}:00:00+03:00`,
    calendarFlags: { recognisedPublicHoliday: false },
  }
}

function assertSourceProperty(
  input: DayInput,
  params: ClassificationSourceParameters,
  buckets: { basic: number; overtime: number; restDay: number; holiday: number },
  exactRegularHours: boolean,
): void {
  expect(
    sourceContinuityHolds(input.actualSeconds, { ...buckets, phAllowance: 0 }),
    `continuity for actual=${input.actualSeconds} weekday=${input.weekday}`,
  ).toBe(true)
  expect(buckets.overtime, 'OT never exceeds actual').toBeLessThanOrEqual(input.actualSeconds)
  if (params.weekday_as_holiday.includes(input.weekday)) {
    expect(buckets.holiday, 'a declared holiday weekday carries ALL hours').toBe(input.actualSeconds)
    expect(buckets.basic).toBe(0)
    expect(buckets.overtime).toBe(0)
    expect(buckets.restDay).toBe(0)
    return
  }
  if (exactRegularHours) {
    // R-18: basic := min(actual, regular_hours); overtime := actual − basic.
    const regularSeconds = Math.round(Number(params.regular_hours) * 3600)
    const basic = Math.min(input.actualSeconds, regularSeconds)
    expect(buckets.basic, 'R-18 basic = min(actual, regular_hours)').toBe(basic)
    expect(buckets.overtime, 'R-18 OT = actual − basic').toBe(input.actualSeconds - basic)
  }
}

describe('P7 gate · source continuity property (gate.md:26)', () => {
  it('checkout_threshold: 1,000 seeded inputs keep continuity, OT ≤ actual, Friday all-holiday, R-18 formula', () => {
    // RED HERE: forKey('checkout_threshold') throws UnregisteredClassificationSourceError.
    const source = createClassificationSourceRegistry().forKey('checkout_threshold')
    const rng = mulberry32(SEED)
    const regularHoursChoices = ['6', '7.5', '8', '10', '12'] as const
    for (let index = 0; index < 1000; index += 1) {
      const regularHours = rngPick(rng, regularHoursChoices)
      const params: ClassificationSourceParameters = {
        ...AMCO_CHECKOUT_PARAMS,
        regular_hours: regularHours,
      }
      const input = randomDayInput(rng, rngPick(rng, ['day', 'night', 'none'] as const))
      const buckets = source.firstPass(input, params)
      assertSourceProperty(input, params, buckets, true)
    }
  })

  it('calendar: 1,000 seeded inputs keep continuity, OT ≤ actual, declared weekday all-holiday', () => {
    // RED HERE: forKey('calendar') throws UnregisteredClassificationSourceError.
    const source = createClassificationSourceRegistry().forKey('calendar')
    const rng = mulberry32(SEED ^ 0x5a5a)
    for (let index = 0; index < 1000; index += 1) {
      const input = randomDayInput(rng, 'day')
      const buckets = source.firstPass(input, CALENDAR_PARAMS)
      assertSourceProperty(input, CALENDAR_PARAMS, buckets, false)
    }
  })

  it('billing mapping: the writer maps the persisted day_classification per R-1 and continuity holds', async () => {
    // RED HERE: owedBy('BillingClassificationWriter', 'P7-T06').
    const writer = createBillingClassificationWriter()
    const subject = await seedEngineSubject({ n: 3 })
    const rules = await seedDraftRuleSet({})
    const [record] = await seedAttendanceDays({
      contract: subject.contract,
      days: [{ date: '2026-07-06', payableSeconds: 11 * 3600 }],
    })
    if (!record) throw new Error('no attendance record seeded')

    await seedDayClassificationRows([
      {
        id: 'DC-P7T04A-1',
        attendanceRecordId: record.id,
        employmentContractId: subject.contract.id,
        personId: subject.person.id,
        entryDate: '2026-07-06',
        rosterSeconds: 10 * 3600,
        rosterDayKind: 'work',
        basicSeconds: 8 * 3600,
        overtimeSeconds: 2 * 3600,
        restDaySeconds: 0,
        holidaySeconds: 1 * 3600,
        authorisedOvertimeSeconds: 1 * 3600,
        unauthorisedOvertimeSeconds: 1 * 3600,
        classificationSource: 'checkout_threshold',
        ruleSetId: rules.id,
        ruleSetVersion: 1,
      },
    ])

    const [mapped] = await writer.writeFor([record.id], writeCtx())
    if (!mapped) throw new Error('the writer returned no billing_classification row')

    const expected = billingMappingOfDay({
      basic_seconds: 8 * 3600,
      authorised_overtime_seconds: 1 * 3600,
      unauthorised_overtime_seconds: 1 * 3600,
      rest_day_seconds: 0,
      holiday_seconds: 1 * 3600,
    })
    expect(mapped.regular_seconds).toBe(expected.regular_seconds)
    expect(mapped.overtime_seconds).toBe(expected.overtime_seconds)
    expect(mapped.overtime_holiday_seconds).toBe(expected.overtime_holiday_seconds)
    expect(mapped.held_overtime_seconds).toBe(expected.held_overtime_seconds)
    expect(
      mapped.regular_seconds +
        mapped.overtime_seconds +
        mapped.overtime_holiday_seconds +
        mapped.held_overtime_seconds,
      'R-1 restates PRD-INV-1 on the billing side',
    ).toBe(mapped.actual_seconds)
    expect(mapped.source_code).toBe('checkout_threshold')

    const { rows } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM billing_classification
        WHERE attendance_record_id = $1 AND superseded_at IS NULL`,
      [record.id],
    )
    expect(rows[0]?.n, 'exactly one LIVE row per record (R-13)').toBe('1')
  })
})
