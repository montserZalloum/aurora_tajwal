import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import {
  HOUR,
  dayOf,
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
 * `gates/inout/twenty-four-hour.spec.ts` — PD-673 §13 (R12) and WS-D.
 *
 * ## The shape being asked for
 * A 24 h COVERAGE capture. A 06:00 → 06:00 span is not a 24 h shift and must never be typed as
 * one: the day is 06:00 → 06:00 of the NEXT day, and its seconds belong to one entry_date
 * (PD-673 §13, the «day_key: entry_date = in_at::date, which becomes the COVERAGE day» rule and
 * the `24 * 3600` case in §7's `clampAndScale`).
 *
 * ## Why this is a `from-to` refusal today, and what the title says about that
 * PD-673 §13 makes the coverage extension explicit — the API shape that can express it is
 * `ends_next_day`, which does not exist: today's `manualEntryShapeSchema` has
 * `out_at`/`out_day + 1` and a `24 h` clock rule. So the witness is written against the
 * closest EXISTING path — a plain `POST /api/attendance/manual` with `in_at 06:00`,
 * `out_at 06:00` — and asserts the POSTURE that must hold: the request is refused rather than
 * silently clamped, and nothing is written.
 *
 * ## Why «refused» is the right target, not «accepted as 86 400»
 * Taking the witness target as «accepted as 86 400 s» would make it assert a shape WS-D has to
 * invent, and the natural way to write that assertion is to expect a 201 on a request the
 * server cannot yet represent — which would fail on a 400/422 schema refusal, i.e. exactly the
 * «a 400 from a shape that does not exist» the brief rules out. So the witness proves the
 * behaviour that must NOT regress and must be REPLACED: today the equal-clock interval is
 * refused outright, and the coverage day is never written. When WS-D lands, this flips to
 * «accepted, 86 400 s, one entry_date» and the refusal disappears.
 *
 * The refusal code is `OutOfRange` (DBP-522) from the segment rules — `in_at === out_at` is a
 * 0 s interval, refused before any row is written.
 */

const PERIOD = '2026-07'
const ENTRY_DATE = dayOf(PERIOD, 8)

describe('PD-673 · 24-hour coverage capture 06:00 → 06:00 (flips in WS-D)', () => {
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

  it('PD-673 §13 (R12) / WS-D: a 24 h coverage capture 06:00→06:00 is stored as 86 400 s on ONE entry_date (the in_at date) — `ends_next_day` is the only spelling of a full day', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })

    // The clock pair that a coverage day ACTUALLY looks like. `out_at 06:00` is the same wall
    // clock as `in_at 06:00`, so this is the case the pre-WS-D shape could not represent — and
    // R1's point is that the flag is REQUIRED rather than inferred: without it the same clocks
    // are a zero-length claim, and the server refuses to guess which one was meant.
    const coverage = await postManualSegments({
      world,
      agent,
      entryDate: ENTRY_DATE,
      segments: [{ in_at: '06:00', out_at: '06:00', ends_next_day: true }],
      reasonCodeId,
    })

    // The assertion that flipped: before WS-D the equal-clock interval was refused outright
    // (a 0 s pair, DBP-522) and no row was written at all.
    expect(
      coverage.status,
      'PD-673 §13 / R12 — a 06:00→06:00 COVERAGE capture is a full day, not an empty one. ' +
        `WS-D adds ends_next_day so the span is expressible (${coverage.text})`,
    ).toBe(201)

    const record = await readRecord(ownerPool(), world.contractId, ENTRY_DATE)
    // 86 400 s = 24 h. The day_key rule puts it on the in_at date, never split across two.
    expect(
      record?.device_seconds,
      'PD-673 §13 — a coverage day is exactly 24 h of paid time on the in_at date',
    ).toBe(24 * HOUR)
    expect(
      record?.payable_seconds,
      'PD-673 §13 — the coverage day is payable as 24 h on the single entry_date',
    ).toBe(24 * HOUR)

    // ONE entry_date. The half after midnight belongs to the same coverage day, so no
    // second record may appear on the next calendar day.
    const nextDay = dayOf(PERIOD, 9)
    const leaked = await readRecord(ownerPool(), world.contractId, nextDay)
    expect(
      leaked,
      'PD-673 §13 — the day_key is the in_at date, so the 00:00→06:00 half must NOT spill ' +
        'into a second record on the next date',
    ).toBeUndefined()

    // And the segment itself is a 24 h pair on that one day, not a zero-length row.
    const segments = await readSegments(ownerPool(), world.personId, world.contractId, ENTRY_DATE)
    expect(segments, 'the 24 h capture is one effective segment').toHaveLength(1)
    expect(
      segments[0]?.duration_seconds,
      'R1 — equal clocks plus `ends_next_day` composes to 86 400 s exactly',
    ).toBe(24 * HOUR)
  })

  it('R1: equal clocks WITHOUT `ends_next_day` are still refused — the server does not guess between a zero-length claim and a full day', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })

    // The same 06:00/06:00 body with the flag withheld. This is the ambiguity the flag exists
    // to end: `out <= in` composes to the next day, so equal clocks would silently become 24 h
    // — a day of pay nobody asked for — if the server inferred it.
    const ambiguous = await postManualSegments({
      world,
      agent,
      entryDate: ENTRY_DATE,
      segments: [{ in_at: '06:00', out_at: '06:00' }],
      reasonCodeId,
    })

    expect(
      ambiguous.status,
      'R1 — a 24 h segment is equal clocks PLUS ends_next_day. Without the flag the request ' +
        'is a zero-length claim and is refused, not silently read as a full day',
    ).toBe(422)

    const record = await readRecord(ownerPool(), world.contractId, ENTRY_DATE)
    expect(
      record,
      'a refused ambiguous pair must leave no attendance_record behind',
    ).toBeUndefined()
  })

  it('PD-673 guard: the refusal today writes NOTHING — a 06:00→06:00 interval is refused before any record exists, and that refusal is not to leak a half-day', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })

    const coverage = await postManualSegment({
      world, agent, entryDate: ENTRY_DATE, inClock: '06:00', outClock: '06:00', reasonCodeId,
    })

    // Today's real behaviour, pinned as a guard so the interim state is deliberate: the
    // interval is a 0 s pair and DBP-522 refuses it.
    expect(
      coverage.status,
      'DBP-522 / the segment rules refuse `in_at === out_at` as a 0 s interval — the ' +
        'interim behaviour until WS-D adds `ends_next_day`',
    ).toBe(422)

    // Refused means REFUSED: no record on the start date, and none spilled onto the next day
    // either. A half-written coverage day is worse than no coverage day.
    const sameDay = await readRecord(ownerPool(), world.contractId, ENTRY_DATE)
    expect(
      sameDay,
      'a refused interval must leave no attendance_record on the start date',
    ).toBeUndefined()
    const nextDay = await readRecord(ownerPool(), world.contractId, dayOf(PERIOD, 9))
    expect(
      nextDay,
      'a refused interval must leave no attendance_record on the next date either',
    ).toBeUndefined()

    // And no segment survives to be counted by a later import.
    const segments = await readSegments(ownerPool(), world.personId, world.contractId, ENTRY_DATE)
    expect(segments, 'a refused interval leaves no punch_pair behind').toHaveLength(0)
  })
})
