import { beforeEach, describe, expect, it } from 'vitest'
import {
  buildDayInput,
  type AttendanceDayRow,
} from '../../../src/operations/classification/day-input.js'
import { rosterDay } from '../../../src/operations/rostering/index.js'
import { seedContractFixture } from '../../fixtures/p1/index.js'
import {
  seedAssignmentFixture,
  seedFlipEventFixture,
  seedPatternFixture,
  seedShiftTypesFixture,
  seedTransitionDayOverrideFixture,
  type DaySpec,
} from '../../fixtures/p2/index.js'

/**
 * P4-T04 — the phase-2/3 row-to-`DayInput` builder (`operations/classification/day-input.ts`).
 *
 * The five P4-T03 P4-T04 files call `ClassificationSource.firstPass` with a hand-built
 * `DayInput`; nothing there exercises the seam that BUILDS one from the phase-2/3 rows. This
 * file is that seam's focused proof, through the REAL `rosterDay()` read:
 *
 *   - the four roster mappings: work (positive seconds), rest (zero), public holiday (the
 *     carried work hours — PD-349), and a date no pattern day covers (`null`, unassigned);
 *   - `transition_day_override` FIRST (§5.2.3): the override beats the covering segment's
 *     rest day, asserted against the raw day-grain read so the precedence is a witness, not
 *     an inference;
 *   - entry date / ISO weekday, `payable_seconds` → `actualSeconds`, and the optional
 *     manual/punch instants (spec §2.1).
 *
 * The world is authored from `pattern_day` rows and one override, never from a month-level
 * projection, which is the semantics the builder must preserve.
 */

const HOUR = 3600
const PAYABLE = 10 * HOUR

/** 2026-05-04 is a Monday, so its ISO weekday pins at 1. */
const WORK_DAY = '2026-05-04'
/** 2026-05-08 is a Friday — the pattern's rest day. */
const REST_DAY = '2026-05-08'
/** 2026-05-13 is a Wednesday, so the PH is a converted WORK day, not a rest one (PD-66). */
const PH_DAY = '2026-05-13'
/** 2026-05-15 is another Friday rest day, converted to work by the flip's override. */
const OVERRIDE_DAY = '2026-05-15'
/** Inside the open-ended assignment, but no `pattern_day` row — the unassigned answer. */
const UNASSIGNED_DAY = '2026-05-20'

let contractId: string

beforeEach(async () => {
  const contract = await seedContractFixture()
  const shifts = await seedShiftTypesFixture()

  const days: DaySpec[] = [
    { date: WORK_DAY, day_kind: 'work', seconds: 8 * HOUR, shift_type_id: shifts.officeId },
    { date: REST_DAY, day_kind: 'rest', seconds: 0, shift_type_id: null },
    { date: PH_DAY, day_kind: 'public_holiday', seconds: 8 * HOUR, shift_type_id: shifts.officeId },
    { date: OVERRIDE_DAY, day_kind: 'rest', seconds: 0, shift_type_id: null },
  ]
  const pattern = await seedPatternFixture({
    siteId: contract.siteId,
    departmentId: contract.departmentId,
    code: 'P4DAY',
    days,
  })
  await seedAssignmentFixture({ employmentContractId: contract.id, rosterPatternId: pattern.id })

  // The override's incoming pattern: assigned to nobody and read for nothing but the FK.
  const incoming = await seedPatternFixture({
    n: 2,
    siteId: contract.siteId,
    departmentId: contract.departmentId,
    code: 'P4DAY2',
  })
  const flip = await seedFlipEventFixture({
    n: 1,
    effectiveFrom: OVERRIDE_DAY,
    scopeRef: contract.id,
    newPatternId: incoming.id,
  })
  await seedTransitionDayOverrideFixture({
    n: 1,
    employmentContractId: contract.id,
    date: OVERRIDE_DAY,
    seconds: 12 * HOUR,
    dayKind: 'work',
    outgoingPatternId: pattern.id,
    incomingPatternId: incoming.id,
    outgoingSeconds: 6 * HOUR,
    incomingSeconds: 6 * HOUR,
    flipEventId: flip.id,
  })

  contractId = contract.id
})

function facts(entryDate: string, overrides: Partial<AttendanceDayRow> = {}): AttendanceDayRow {
  return { employmentContractId: contractId, entryDate, payableSeconds: PAYABLE, ...overrides }
}

describe('P4-T04 · day-input builds DayInput from the phase-2/3 rows', () => {
  it('takes actualSeconds from the row and maps a WORK cover with its positive seconds', async () => {
    const day = await buildDayInput(facts(WORK_DAY), { standardDaySeconds: null })

    expect(day.actualSeconds).toBe(PAYABLE)
    expect(day.roster).toEqual({ kind: 'work', seconds: 8 * HOUR })
    expect(day.entryDate).toBe(WORK_DAY)
    expect(day.weekday, '2026-05-04 is a Monday (ISO weekday 1)').toBe(1)
    expect(day.calendarFlags).toEqual({ recognisedPublicHoliday: false })
  })

  it('maps a REST cover to zero seconds — a real cover, never null', async () => {
    const day = await buildDayInput(facts(REST_DAY), { standardDaySeconds: null })
    expect(day.roster).toEqual({ kind: 'rest', seconds: 0 })
  })

  it('maps a PUBLIC_HOLIDAY cover with the carried work hours (PRD-INV-22, PD-349)', async () => {
    const day = await buildDayInput(facts(PH_DAY), { standardDaySeconds: null })
    expect(day.roster).toEqual({ kind: 'public_holiday', seconds: 8 * HOUR })
    expect(
      day.calendarFlags,
      'a PH cover is already contract-specific recognised-PH evidence — the default follows it',
    ).toEqual({ recognisedPublicHoliday: true })
  })

  it('does NOT let an explicit false demote an already-recognised PH cover', async () => {
    const stillHoliday = await buildDayInput(facts(PH_DAY), {
      standardDaySeconds: null,
      recognisedPublicHoliday: false,
    })
    expect(stillHoliday.roster).toEqual({ kind: 'public_holiday', seconds: 8 * HOUR })
    expect(
      stillHoliday.calendarFlags,
      'the roster converts the day (spec §2.1/§2.2) — an option cannot make it self-contradictory',
    ).toEqual({ recognisedPublicHoliday: true })
  })

  it('maps a date no pattern day covers to roster null, passing the standard day through', async () => {
    const day = await buildDayInput(facts(UNASSIGNED_DAY), {
      standardDaySeconds: 12 * HOUR,
      recognisedPublicHoliday: true,
    })
    expect(day.roster).toBeNull()
    expect(day.standardDaySeconds, 'BR-20 is the caller-resolved parameter').toBe(12 * HOUR)
    expect(day.calendarFlags).toEqual({ recognisedPublicHoliday: true })
  })

  it('reads transition_day_override FIRST — it beats the covering segment’s rest cover', async () => {
    const raw = await rosterDay(contractId, OVERRIDE_DAY)
    expect(
      raw,
      'the day-grain seam itself reports the override, so the mapping below is not the witness',
    ).toMatchObject({ source: 'override', day_kind: 'work', roster_seconds: 12 * HOUR })

    const day = await buildDayInput(facts(OVERRIDE_DAY), { standardDaySeconds: null })
    expect(day.roster).toEqual({ kind: 'work', seconds: 12 * HOUR })
  })

  it('carries punch/manual instants as ISO strings and omits the absent ones', async () => {
    const withTimes = await buildDayInput(
      facts(WORK_DAY, {
        inAt: new Date('2026-05-03T21:00:00.000Z'),
        outAt: new Date('2026-05-04T05:00:00.000Z'),
      }),
      { standardDaySeconds: null },
    )
    expect(withTimes.inAt).toBe('2026-05-03T21:00:00.000Z')
    expect(withTimes.outAt).toBe('2026-05-04T05:00:00.000Z')

    const totalsOnly = await buildDayInput(facts(REST_DAY), { standardDaySeconds: null })
    expect('inAt' in totalsOnly, 'a totals-only day has no instant, not a null one').toBe(false)
    expect('outAt' in totalsOnly).toBe(false)
  })

  it('refuses a value the landed DayInput contract rejects — a fractional standard day', async () => {
    await expect(
      buildDayInput(facts(WORK_DAY), { standardDaySeconds: 1.5 }),
    ).rejects.toThrow()
  })

  it('refuses an instant the landed DayInput contract rejects — no ISO offset', async () => {
    await expect(
      buildDayInput(facts(WORK_DAY, { inAt: '2026-05-04 06:00' }), { standardDaySeconds: null }),
    ).rejects.toThrow()
  })
})
