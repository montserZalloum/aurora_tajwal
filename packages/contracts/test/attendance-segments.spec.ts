import { describe, expect, it } from 'vitest'
import {
  SEGMENT_ORIGINS,
  SUGGESTED_SEGMENT_NULL_REASONS,
  segmentOrigin,
  suggestedSegmentNullReason,
} from '../src/attendance/enums.js'
import {
  attendanceSegmentSchema,
  suggestedSegmentSchema,
  suggestedSegmentsSchema,
} from '../src/attendance/segment.js'
import { personMonthQuerySchema } from '../src/attendance/record.js'
import { dailySheetWorkerApprovalRowSchema } from '../src/workflow/action.js'

/**
 * THE SEGMENT CONTRACT AT THE WIRE (PD-673 R1, R5; study §14).
 *
 * ## Why these are schemas and not only types
 *
 * `dailySheetWorkerApprovalRowSchema` is a `z.strictObject`, so a response field that is not
 * in its schema is REJECTED BY THE SERVER'S OWN PARSE rather than by a test that happens to
 * be looking. Every new field on that payload therefore has an entry here, and the strictness
 * is the reason: a typo in `segments` would be caught by `strict` instead of silently
 * dropping the field a supervisor is being asked to sign.
 *
 * `AttendanceSegment` narrows `origin` to the four values and nothing else. That is a
 * deliberate asymmetry with `in_at`/`out_at`, which stay plain strings: the instants mirror
 * the DDL column and the house rule is that a response type mirrors the column, while
 * `origin` is the field a screen renders and a fifth value reaching it would be a
 * derivation bug that must fail loudly rather than render as blank.
 */

describe('SEGMENT_ORIGINS — the four values PD-673 R1 names', () => {
  it('is exactly device, device_repaired, supervisor_typed, roster_suggestion_accepted', () => {
    expect(SEGMENT_ORIGINS).toEqual([
      'device',
      'device_repaired',
      'supervisor_typed',
      'roster_suggestion_accepted',
    ])
  })

  it('narrows through zod to the same four and refuses a fifth', () => {
    for (const origin of SEGMENT_ORIGINS) {
      expect(segmentOrigin.parse(origin)).toBe(origin)
    }
    expect(segmentOrigin.safeParse('manual').success).toBe(false)
    expect(segmentOrigin.safeParse('').success).toBe(false)
  })
})

describe('SUGGESTED_SEGMENT_NULL_REASONS — the closed list (R5, spike §3)', () => {
  it('is exactly the ten codes, in the order the derivation refuses them', () => {
    expect(SUGGESTED_SEGMENT_NULL_REASONS).toHaveLength(10)
    expect(SUGGESTED_SEGMENT_NULL_REASONS).toEqual([
      'rest_day',
      'public_holiday',
      'not_rostered',
      'not_employed',
      'work_day_no_shift_type',
      'double_shift_transition_day',
      'split_transition_day',
      'windows_disagree',
      'window_length_mismatch',
      'no_window_resolved',
    ])
  })

  it('narrows through zod and refuses anything outside the list', () => {
    for (const code of SUGGESTED_SEGMENT_NULL_REASONS) {
      expect(suggestedSegmentNullReason.parse(code)).toBe(code)
    }
    expect(suggestedSegmentNullReason.safeParse('whatever').success).toBe(false)
  })
})

describe('attendanceSegmentSchema — one complete segment', () => {
  const complete = {
    pair_id: 'PAIR-1',
    in_at: '2026-07-06T08:00:00.000+03:00',
    out_at: '2026-07-06T12:00:00.000+03:00',
    origin: 'device',
    crosses_midnight: false,
  }

  it('accepts a well-formed segment', () => {
    expect(attendanceSegmentSchema.parse(complete)).toEqual(complete)
  })

  it('accepts a 24 h segment, which is equal clocks plus the flag', () => {
    // R1: «the only spelling of a 24 h segment is equal clocks plus ends_next_day = true».
    // Nothing in the schema collapses the two — a client that read `in > out` would call
    // this zero hours, and the flag is the only thing that stops it.
    const twentyFour = {
      ...complete,
      in_at: '2026-07-06T06:00:00.000+03:00',
      out_at: '2026-07-07T06:00:00.000+03:00',
      crosses_midnight: true,
    }
    expect(attendanceSegmentSchema.parse(twentyFour).crosses_midnight).toBe(true)
  })

  it('is strict — an unknown key is refused rather than dropped', () => {
    // A misspelled `origin` arriving as `orgin` must fail here, not render as blank.
    expect(attendanceSegmentSchema.safeParse({ ...complete, orgin: 'device' }).success).toBe(false)
  })

  it('refuses an empty pair_id or a non-boolean flag', () => {
    expect(attendanceSegmentSchema.safeParse({ ...complete, pair_id: '' }).success).toBe(false)
    expect(
      attendanceSegmentSchema.safeParse({ ...complete, crosses_midnight: 'false' }).success,
    ).toBe(false)
  })
})

describe('suggestedSegmentSchema — no pair_id, no origin', () => {
  it('accepts the two instants and the flag, and nothing else', () => {
    const suggested = {
      in_at: '2026-07-06T08:00:00.000+03:00',
      out_at: '2026-07-06T16:00:00.000+03:00',
      crosses_midnight: false,
    }
    expect(suggestedSegmentSchema.parse(suggested)).toEqual(suggested)
    // The omission is the meaning: a suggestion is not attendance yet, so handing a client
    // a `pair_id` field that is always absent would invite writing one.
    expect(suggestedSegmentSchema.safeParse({ ...suggested, pair_id: 'PAIR-1' }).success).toBe(false)
  })
})

describe('suggestedSegmentsSchema — segments XOR reason', () => {
  it('accepts an offered suggestion (segments present, reason null)', () => {
    const offered = {
      segments: [{ in_at: 'a', out_at: 'b', crosses_midnight: false }],
      reason: null,
    }
    expect(suggestedSegmentsSchema.safeParse(offered).success).toBe(true)
  })

  it('accepts a refusal (segments null, reason a listed code)', () => {
    expect(
      suggestedSegmentsSchema.safeParse({ segments: null, reason: 'window_length_mismatch' })
        .success,
    ).toBe(true)
  })

  it('refuses the two half-truths — the pair is an invariant, not a convention', () => {
    // A reason WITH an empty segment list: «here is why there is nothing, and here is
    // nothing» — the two answers contradicting each other in one row.
    expect(
      suggestedSegmentsSchema.safeParse({ segments: [], reason: 'rest_day' }).success,
    ).toBe(false)
    expect(
      suggestedSegmentsSchema.safeParse({
        segments: [{ in_at: 'a', out_at: 'b', crosses_midnight: false }],
        reason: 'rest_day',
      }).success,
    ).toBe(false)
    // Neither: a client that would show nothing and say nothing on a work day.
    expect(suggestedSegmentsSchema.safeParse({ segments: null, reason: null }).success).toBe(false)
    // And a reason outside the closed list.
    expect(
      suggestedSegmentsSchema.safeParse({ segments: null, reason: 'because' }).success,
    ).toBe(false)
  })
})

describe('personMonthQuerySchema — include_superseded', () => {
  it('defaults to false, so evidence is off unless the caller asked', () => {
    expect(personMonthQuerySchema.parse({ person: 'P', period: '2026-07' }).include_superseded)
      .toBe(false)
  })

  it('reads the QUERY-STRING spellings, where "false" is a truthy string', () => {
    // Without the preprocess, `?include_superseded=false` would arrive as the non-empty
    // string «false» and return the evidence the caller explicitly asked not for.
    const q = { person: 'P', period: '2026-07' }
    expect(personMonthQuerySchema.parse({ ...q, include_superseded: 'true' }).include_superseded)
      .toBe(true)
    expect(personMonthQuerySchema.parse({ ...q, include_superseded: 'false' }).include_superseded)
      .toBe(false)
    expect(personMonthQuerySchema.parse({ ...q, include_superseded: '1' }).include_superseded)
      .toBe(true)
    expect(personMonthQuerySchema.parse({ ...q, include_superseded: '0' }).include_superseded)
      .toBe(false)
    // A real boolean still works — the grid's own `exceptions_only` spelling (`grid.ts:103-106`).
    expect(personMonthQuerySchema.parse({ ...q, include_superseded: true }).include_superseded)
      .toBe(true)
  })
})

describe('dailySheetWorkerApprovalRowSchema — the approval payload carries segments', () => {
  it('requires `segments`, so a sheet that silently omitted them would not parse', () => {
    const base = {
      attendance_record_id: 'R1',
      person_id: 'P1',
      person_name_ar: 'عامل',
      employment_contract_id: 'C1',
      payable_seconds: 28_800,
      manual_in_at: null,
      manual_out_at: null,
      first_in_at: '2026-07-06T08:00:00.000+03:00',
      last_out_at: '2026-07-06T18:00:00.000+03:00',
      times_unknown: false,
      out_of_roster: false,
      out_of_roster_accepted: false,
      day_kind: 'work',
      basic_seconds: null,
      overtime_seconds: null,
      rest_day_seconds: null,
      holiday_seconds: null,
      authorised_overtime_seconds: null,
      unauthorised_overtime_seconds: null,
      source_flag: 'آلي',
      version: 1,
    }
    const without = { ...base } as Record<string, unknown>
    expect(dailySheetWorkerApprovalRowSchema.safeParse(without).success).toBe(false)
    expect(
      dailySheetWorkerApprovalRowSchema.safeParse({ ...base, segments: [] }).success,
    ).toBe(true)
    // And the split-shift reason the field exists: a row whose `first_in_at`/`last_out_at`
    // describe ten hours with a four-hour break hidden between them.
    expect(
      dailySheetWorkerApprovalRowSchema.safeParse({
        ...base,
        segments: [
          {
            pair_id: 'PAIR-1',
            in_at: '2026-07-06T08:00:00.000+03:00',
            out_at: '2026-07-06T12:00:00.000+03:00',
            origin: 'device',
            crosses_midnight: false,
          },
          {
            pair_id: 'PAIR-2',
            in_at: '2026-07-06T14:00:00.000+03:00',
            out_at: '2026-07-06T18:00:00.000+03:00',
            origin: 'supervisor_typed',
            crosses_midnight: false,
          },
        ],
      }).success,
    ).toBe(true)
  })
})
