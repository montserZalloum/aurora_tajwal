import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import {
  dayOf,
  hoursBetween,
  postManualSegment,
  postManualSegments,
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

  it('PD-673 §6.2 (WS-D): a daytime split 08:00–12:00 + 14:00–18:00 is two segments on ONE record totalling 8 h — the day key stays, the day is no longer single-segment', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })

    // ONE call, TWO segments. The daytime split is the plain case: both halves are inside the
    // same calendar day, so neither carries a day offset and the server composes both against
    // the requested `entry_date`.
    const split = await postManualSegments({
      world,
      agent,
      entryDate: FIRST_DAY,
      segments: [
        { in_at: '08:00', out_at: '12:00' },
        { in_at: '14:00', out_at: '18:00' },
      ],
      reasonCodeId,
    })

    // PD-673 §6.2 — a split shift is TWO segments on one record, written together. This is the
    // assertion that flipped when WS-D gave `POST /attendance/manual` a segment arm: before it,
    // the only way to try was a second from-to on a day that already had a record, and the
    // (person, contract, entry_date) key answered 409.
    expect(
      split.status,
      'PD-673 §6.2 — a split shift is TWO segments on ONE record, posted together. Before ' +
        `WS-D the second from-to collided with the first and was refused (${split.text})`,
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

  it('PD-673 §13 (WS-D): the night split 22:00–02:00 + 03:00–06:00 lands on ONE entry_date — the 22:00 date; `starts_next_day` is what says the second half is after midnight', async () => {
    const { agent } = await app.asStaff()
    // A NIGHT world: the roster cover is the 18:00 → 06:00 shift, so a small-hours check-in
    // is inside a window that crosses midnight. That window is what §16's rule 1 uses to put
    // the second half on the day that OPENED — rule 2 cannot do it, by design, because it
    // refuses to ratchet a roster day backwards from an exit that landed on the check-in's own
    // date. A night split is a claim about a night ROSTER, so the witness has to stand on one.
    const world = await seedInoutWorld({ period: PERIOD, shiftTypeKey: 'eveningId' })

    // ONE call, TWO segments, and the SECOND one carries `starts_next_day`. Its clocks
    // (03:00 → 06:00) read earlier than the first half's, so without the flag the server would
    // compose it as a SAME-DAY pair on the 22:00 date — eleven hours BEFORE the segment it
    // follows. The flag is the only thing that says «this half is after midnight, and it still
    // belongs to the night that opened».
    const night = await postManualSegments({
      world,
      agent,
      entryDate: FIRST_DAY,
      segments: [
        { in_at: '22:00', out_at: '02:00' },
        { in_at: '03:00', out_at: '06:00', starts_next_day: true },
      ],
      reasonCodeId,
    })

    expect(
      night.status,
      'PD-673 §13 — both halves of a night shift are segments on the 22:00 entry_date, posted ' +
        `as one call (${night.text})`,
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

  it('WS-D: a day roster holds a night segment and a morning one in EITHER order — the record keeps the day’s extent, not the dialog’s', async () => {
    const { agent } = await app.asStaff()
    // The DAY world (06:00 → 18:00). A `22:00 → 02:00` night segment and a `09:00 → 12:00`
    // morning one both group to this same contract-day, and they are posted in the order a
    // supervisor most often types them — night first.
    const world = await seedInoutWorld({ period: PERIOD })

    const split = await postManualSegments({
      world,
      agent,
      entryDate: FIRST_DAY,
      segments: [
        { in_at: '22:00', out_at: '02:00' },
        { in_at: '09:00', out_at: '12:00' },
      ],
      reasonCodeId,
    })

    // THE BUG THIS WITNESS WAS WRITTEN FOR. Writing the record's `manual_in_at` from the FIRST
    // segment and `manual_out_at` from the LAST makes this pair 22:00 → 12:00, which is an OUT
    // before its IN and trips `attendance_record_manual_pair` as a bare 500. The record must
    // carry the day's EXTENT — earliest IN, latest OUT — which is a containment of the day's
    // work rather than a transcript of the order the dialog happened to be filled in.
    expect(
      split.status,
      'WS-D — the segments of a day may be posted in any order; the record carries the ' +
        `day's extent (${split.text})`,
    ).toBe(201)

    const record = await readRecord(ownerPool(), world.contractId, FIRST_DAY)
    expect(
      record?.device_seconds,
      'the rollup is the sum of both segments whatever order they were typed in',
    ).toBe(hoursBetween('22:00', '02:00', true) + hoursBetween('09:00', '12:00'))
    expect(
      (record?.manual_in_at ?? '') < (record?.manual_out_at ?? ''),
      'the record’s manual_in_at/manual_out_at pair is a valid interval (out strictly after in)',
    ).toBe(true)

    const segments = await readSegments(ownerPool(), world.personId, world.contractId, FIRST_DAY)
    expect(segments, 'both segments stand as their own effective rows').toHaveLength(2)
  })

  it('WS-D: a segment the grouping rule places on ANOTHER contract-day is refused with the segment named — one call is one day', async () => {
    const { agent } = await app.asStaff()
    // The DAY world again (06:00 → 18:00). The second segment asks for the SAME clock pair on
    // the NEXT day. The roster cover runs the whole month, so the 07-09 window claims that
    // morning and the segment groups to 07-09 — not the requested 07-08. The call is refused
    // rather than silently splitting one shift across two records (§13's prohibition).
    //
    // The clocks are the same and the FLAG is what moves it, which is the point: `starts_next_day`
    // is not a decoration on a night shift, it is the only way to say which day a clock pair
    // belongs to.
    const world = await seedInoutWorld({ period: PERIOD })

    const split = await postManualSegments({
      world,
      agent,
      entryDate: FIRST_DAY,
      segments: [
        { in_at: '09:00', out_at: '12:00' },
        { in_at: '09:00', out_at: '12:00', starts_next_day: true },
      ],
      reasonCodeId,
    })

    expect(
      split.status,
      '§16 — a segment the grouping rule places on another contract-day must be refused, ' +
        `naming it, not written to a second record (${split.text})`,
    ).toBe(422)

    // The refusal NAMES the segment, so the operator knows which of the two to correct.
    const body = split.body as { code?: string; details?: { segment_index?: number } }
    expect(
      body.details?.segment_index,
      'the 422 names the offending segment by index — a refusal the supervisor cannot act on ' +
        `is the difference between a correctable message and a mystery (${JSON.stringify(split.body)})`,
    ).toBe(1)

    // And refused means refused: the FIRST segment must not be left behind as a half-written day.
    expect(
      await readRecord(ownerPool(), world.contractId, FIRST_DAY),
      'a refused multi-segment call must not leave a half-written record behind',
    ).toBeUndefined()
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
