import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import {
  dayOf,
  hoursBetween,
  postManualSegment,
  readRecord,
  readSegments,
  seedAttendanceRuleLayer,
  seedInoutWorld,
} from '../../fixtures/inout/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `gates/inout/split-shift.spec.ts` — PD-673 §6.2 and §13, the two halves of the split-shift
 * law, and the `(person_id, contract_id, entry_date)` key it forces.
 *
 * ## The defect under test
 * A day is keyed on `(person_id, employment_contract_id, entry_date)` (PD-673 §4.2, the unique
 * index `0301:99`). So the SECOND from-to on a day cannot open a second record — the service
 * answers `409 AttendanceRecordExists` and the caller is told to ADJUST the existing record.
 * That is why today's T-2 screen has one cell per person-day and a supervisor with a real
 * split shift has to fold the two into one number by hand.
 *
 * PD-673 §6.2's rule is the opposite: **segments are first-class**, a day carries MANY
 * non-overlapping segments, and the record is the rollup. That is what lets 08:00–12:00 +
 * 14:00–18:00 be two segments and 8 h, instead of a second write that is refused.
 *
 * ## What the witnesses do
 * (1) The daytime split: type segment one, then type segment two on the SAME day. Today the
 *     second is refused with 409 — the witness asserts the split is ACCEPTED and the day totals
 *     8 h. This is the cleanest possible demonstration of the constraint.
 *
 * (2) The night split 22:00→02:00 + 03:00→06:00: the part that bites. Both halves must land on
 *     ONE `entry_date` — the 22:00 date — per §13's `day_key = in_at::date`. Today the second
 *     segment is a second POST on a day that already has a record, so the two halves cannot
 *     coexist as segments at all. (The half that crosses midnight is not separately
 *     expressible in the existing from-to shape either, which the witness states rather than
 *     invents around.)
 */

const PERIOD = '2026-07'
const FIRST_DAY = dayOf(PERIOD, 8)
const SECOND_DAY = dayOf(PERIOD, 9)

describe('PD-673 · a split shift is segments on one record, not a second record (flips in WS-C/WS-D)', () => {
  let app: TestApp
  let reasonCodeId: string

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  beforeEach(async () => {
    await seedAttendanceRuleLayer()
    reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'WSAWIT' })
  })

  it.fails('PD-673 xfail (flips in WS-C/WS-D): a daytime split 08:00–12:00 + 14:00–18:00 is two segments on ONE record totalling 8 h; today the second from-to is refused 409 on the (person, contract, entry_date) key', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })

    // Segment one.
    const morning = await postManualSegment({
      world, agent, entryDate: FIRST_DAY, inClock: '08:00', outClock: '12:00', reasonCodeId,
    })
    expect(
      morning.status,
      `the first segment must be accepted — got ${morning.status} (${morning.text})`,
    ).toBe(201)

    // Segment two, same contract-day, no adjustment in between.
    const afternoon = await postManualSegment({
      world, agent, entryDate: FIRST_DAY, inClock: '14:00', outClock: '18:00', reasonCodeId,
    })

    // PD-673 §6.2 — a second SEGMENT on a day that already has segments is legal, and the day
    // becomes their rollup. Today the unique key answers 409 and the supervisor must convert
    // the split into one adjusted number by hand.
    expect(
      afternoon.status,
      'PD-673 §6.2 — a split shift is TWO segments on one record. The ' +
        '(person_id, employment_contract_id, entry_date) key is what makes the day unique; it ' +
        'is not what makes the day SINGLE-SEGMENT. Today the second from-to collides with the ' +
        'first and is refused',
    ).toBe(201)

    const record = await readRecord(ownerPool(), world.contractId, FIRST_DAY)
    const expectedSeconds = hoursBetween('08:00', '12:00') + hoursBetween('14:00', '18:00')
    expect(
      record?.device_seconds,
      'PD-673 §6.2 — the record is the rollup of its segments, so the split day is 4 h + 4 h',
    ).toBe(expectedSeconds)
    expect(
      record?.payable_seconds,
      'PD-673 §6.2 — payable is the rollup too; the break between the segments is not deducted',
    ).toBe(expectedSeconds)

    // Two SEGMENTS, one RECORD. The record count is the whole point of the key.
    const segments = await readSegments(ownerPool(), world.personId, world.contractId, FIRST_DAY)
    expect(
      segments,
      'PD-673 §6.2 — both halves survive as their own effective segments, neither superseded ' +
        'by the other (they do not overlap, so R7 holds nothing)',
    ).toHaveLength(2)

    const { rows: records } = await ownerPool().query<{ entry_date: string }>(
      `SELECT entry_date::text AS entry_date FROM attendance_record
        WHERE employment_contract_id = $1 AND entry_date = $2::date`,
      [world.contractId, FIRST_DAY],
    )
    expect(records, 'a split shift is ONE record, not two').toHaveLength(1)
  })

  it.fails('PD-673 xfail (flips in WS-C/WS-D): the night split 22:00–02:00 + 03:00–06:00 lands on ONE entry_date — the 22:00 date; today the two halves cannot coexist on one day at all', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })

    // 22:00 → 02:00, the classic night segment. Its entry_date is the 22:00 date by §13's
    // day_key rule, and the 00:00–02:00 half belongs to the SAME day, not to the next one.
    const firstHalf = await postManualSegment({
      world, agent, entryDate: FIRST_DAY, inClock: '22:00', outClock: '02:00', reasonCodeId,
    })
    expect(
      firstHalf.status,
      `the 22:00→02:00 segment must be accepted first — got ${firstHalf.status} (${firstHalf.text})`,
    ).toBe(201)

    // 03:00 → 06:00 is the rest of the same night shift. It is a separate segment on the same
    // contract-day, and PD-673 §13 keeps it there — «the coverage day is the in_at date».
    const secondHalf = await postManualSegment({
      world, agent, entryDate: FIRST_DAY, inClock: '03:00', outClock: '06:00', reasonCodeId,
    })
    expect(
      secondHalf.status,
      'PD-673 §13 — the second half of a night shift is a second SEGMENT on the 22:00 ' +
        'entry_date, not a write against the next day and not a refused write',
    ).toBe(201)

    const record = await readRecord(ownerPool(), world.contractId, FIRST_DAY)
    const expectedSeconds = hoursBetween('22:00', '02:00', true) + hoursBetween('03:00', '06:00')
    expect(
      record?.device_seconds,
      'PD-673 §13 — 4 h across midnight plus 3 h after it: one coverage day, one total',
    ).toBe(expectedSeconds)

    // The load-bearing part of §13: nothing spills to the next calendar date.
    const nextDay = await readRecord(ownerPool(), world.contractId, SECOND_DAY)
    expect(
      nextDay,
      'PD-673 §13 — day_key is in_at::date, so the 00:00–06:00 part of a night shift does ' +
        'NOT become a record on the following date',
    ).toBeUndefined()

    const segments = await readSegments(ownerPool(), world.personId, world.contractId, FIRST_DAY)
    expect(segments, 'both halves of the night shift are effective segments of ONE day').toHaveLength(2)
    // Both carry the 22:00 date, which is what "one entry_date" means concretely.
    expect(
      segments.map((segment) => segment.entry_date),
      'every segment of a night shift carries the date it STARTED on',
    ).toEqual([FIRST_DAY, FIRST_DAY])
  })

  it('PD-673 guard: a SECOND from-to on the same day is refused 409 today — the key is real, and WS-C must relax the second SEGMENT, not the day key', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })

    const morning = await postManualSegment({
      world, agent, entryDate: FIRST_DAY, inClock: '08:00', outClock: '12:00', reasonCodeId,
    })
    expect(morning.status, `the first segment must be accepted — got ${morning.status} (${morning.text})`).toBe(201)

    const second = await postManualSegment({
      world, agent, entryDate: FIRST_DAY, inClock: '14:00', outClock: '18:00', reasonCodeId,
    })

    // The constraint PD-673 KEEPS. What WS-C relaxes is that a second SEGMENT is not a second
    // RECORD — so the 409 must become a second segment while the one-record-per-day law stays.
    // Pinning today's 409 keeps the work honest: it is not a licence to make days multi-record.
    expect(
      second.status,
      'PD-673 §4.2 — one record per (person, contract, entry_date) is UNCHANGED by PD-673. ' +
        'What changes is that a second segment folds into the existing record instead of ' +
        'colliding with it',
    ).toBe(409)
    // The conflict code rides in the top-level `code`, not under `error` — the refusal is
    // built by `sameContractDayRefusal` and serialised by the shared domain-error envelope.
    expect(
      (second.body as { code?: string }).code,
      'the refusal is the documented `attendance_record exists` conflict',
    ).toBe('AttendanceRecordExists')

    // And the first segment is untouched by the refused write — a 409 must never clobber.
    const record = await readRecord(ownerPool(), world.contractId, FIRST_DAY)
    expect(
      record?.device_seconds,
      'a refused second write leaves the first segment exactly as it was',
    ).toBe(hoursBetween('08:00', '12:00'))
  })
})
