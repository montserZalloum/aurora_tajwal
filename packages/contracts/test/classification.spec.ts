import { describe, expect, it } from 'vitest'
import { classificationSourceParameters } from '../src/rules/templates/classification_source.js'
import { QUEUE_KINDS } from '../src/attendance/enums.js'
import * as classification from '../src/classification/index.js'

/**
 * Phase 4, P4-T02 — the classification contracts.
 *
 * The golden shapes are the PRD's own, not the implementer's: §5.4.3's worked
 * night (A = 14 h, R = 12 h, 6 h inside the PH) is the corpus the first-pass and
 * distribution assertions come from, and the schema constraints asserted here
 * are the ones migrations 0200 (`pattern_day`) and 0400–0402 enforce on persist —
 * so a contract that accepted what the database refuses would be caught before
 * any service exists.
 */

const H = 3600

describe('classification · buckets (BR-1, spec §2.2)', () => {
  it('accepts the §5.4.3 first pass: 14 h actual over a 12 h roster', () => {
    // PRD §5.4.3's own numbers: basic 12 h, overtime 2 h, the rest zero.
    const parsed = classification.bucketsSchema.safeParse({
      basic: 12 * H,
      overtime: 2 * H,
      restDay: 0,
      holiday: 0,
      phAllowance: 0,
    })
    expect(parsed.success).toBe(true)
  })

  it('rejects non-integer and negative seconds — durations are integer seconds (INV-5)', () => {
    const base = { basic: 0, overtime: 0, restDay: 0, holiday: 0, phAllowance: 0 }
    expect(
      classification.bucketsSchema.safeParse({ ...base, basic: 1.5 }).success,
      'a float second is the float hazard arriving through the hours door',
    ).toBe(false)
    expect(
      classification.bucketsSchema.safeParse({ ...base, overtime: -1 }).success,
      'a negative bucket is a redistribution bug, not data',
    ).toBe(false)
    expect(
      classification.bucketsSchema.safeParse({ ...base, extra: 0 }).success,
      'strict: a sixth bucket does not exist',
    ).toBe(false)
  })

  it('keeps zero a real value: an absence is an all-zero row (INV-7)', () => {
    const absence = {
      actualSeconds: 0,
      buckets: { basic: 0, overtime: 0, restDay: 0, holiday: 0, phAllowance: 0 },
    }
    expect(
      classification.firstPassResultSchema.safeParse(absence).success,
      'A = 0 on a work day is a recorded zero-hour day, not a missing one',
    ).toBe(true)
  })

  it('asserts continuity at the edge — the same sum 0400 CHECKs on persist (PRD-INV-1)', () => {
    const violates = {
      actualSeconds: 14 * H,
      buckets: { basic: 12 * H, overtime: H, restDay: 0, holiday: 0, phAllowance: 0 },
    }
    const result = classification.firstPassResultSchema.safeParse(violates)
    expect(result.success, '12 h + 1 h ≠ 14 h must not parse').toBe(false)
    if (!result.success) {
      expect(result.error.issues[0]?.message).toContain('BR-1 continuity')
    }
  })

  it('accepts both §5.4.3 split distributions over the stored first pass', () => {
    // The gate's golden pair: 6 h inside the PH moved out of overtime first
    // (8/0/6) and out of basic first (6/2/6) — both sum to 14 h.
    const firstPass = {
      actualSeconds: 14 * H,
      buckets: { basic: 12 * H, overtime: 2 * H, restDay: 0, holiday: 0, phAllowance: 0 },
    }
    for (const [basic, overtime] of [
      [8, 0],
      [6, 2],
    ] as const) {
      const distribution = {
        basic: basic * H,
        overtime: overtime * H,
        restDay: 0,
        holiday: 6 * H,
        phAllowance: 0,
      }
      expect(
        classification.bucketDistributionSchema.safeParse(distribution).success,
        `the ${basic}/${overtime}/6 distribution is a valid bucket set`,
      ).toBe(true)
    }
    expect(classification.firstPassResultSchema.safeParse(firstPass).success).toBe(true)
  })
})

describe('classification · day input (spec §2.2)', () => {
  const workDay = {
    actualSeconds: 8 * H,
    roster: { kind: 'work', seconds: 8 * H },
    standardDaySeconds: null,
    entryDate: '2026-05-14',
    weekday: 4,
  }

  it('parses a plain work day and defaults the calendar flags', () => {
    const parsed = classification.dayInputSchema.parse(workDay)
    expect(parsed.calendarFlags).toEqual({ recognisedPublicHoliday: false })
    expect(parsed.inAt, 'absent on totals-only sites — optional, not null').toBeUndefined()
  })

  it('pins the roster-cover split: work/PH positive, rest zero, unassigned null', () => {
    // The phase-2 `pattern_day` constraint (`pattern_day_rest_is_empty`, 0200; the same
    // pair in `transition_day_override_rest_is_empty`) fixes the split the contract
    // mirrors: a rest cover is ZERO seconds, a work or PH cover is POSITIVE seconds, and a
    // date no pattern day covers is `roster: null`. The old «rest / PH / unassigned: NULL»
    // reading let a PH day — a work day converted to PH carrying its scheduled seconds
    // (PD-66, PRD-INV-22, PD-349) — be modelled as no cover at all.
    const unassigned = classification.dayInputSchema.parse({ ...workDay, roster: null })
    expect(unassigned.roster, 'no pattern day covers the date — unassigned is the null').toBeNull()

    for (const kind of ['work', 'public_holiday'] as const) {
      const cover = classification.dayInputSchema.parse({
        ...workDay,
        roster: { kind, seconds: 8 * H },
      })
      expect(cover.roster?.kind, `${kind} is a roster cover`).toBe(kind)
      expect(cover.roster?.seconds, `${kind} carries positive scheduled seconds`).toBe(8 * H)
      expect(
        classification.dayInputSchema.safeParse({ ...workDay, roster: { kind, seconds: 0 } })
          .success,
        `a ${kind} cover must be positive; no cover is roster:null, and 0200 refuses zero`,
      ).toBe(false)
    }

    const rest = classification.dayInputSchema.parse({
      ...workDay,
      roster: { kind: 'rest', seconds: 0 },
    })
    expect(rest.roster?.kind, 'rest is a real cover').toBe('rest')
    expect(rest.roster?.seconds, 'a rest cover carries zero seconds').toBe(0)
    expect(
      classification.dayInputSchema.safeParse({ ...workDay, roster: { kind: 'rest', seconds: 1 } })
        .success,
      'a rest cover with hours is the defect pattern_day_rest_is_empty closes',
    ).toBe(false)

    // `unassigned` is the null, not a fourth cover kind: a cover named unassigned would let
    // a builder record «no pattern» as a positive-hours day (or worse, a zero one).
    expect(
      classification.dayInputSchema.safeParse({
        ...workDay,
        roster: { kind: 'unassigned', seconds: 0 },
      }).success,
      'unassigned is roster: null, never a cover',
    ).toBe(false)
  })

  it('keeps standardDaySeconds null when BR-20\'s parameter is unset', () => {
    const parsed = classification.dayInputSchema.parse(workDay)
    expect(parsed.standardDaySeconds).toBeNull()
    const shutdown = classification.dayInputSchema.parse({
      ...workDay,
      roster: null,
      standardDaySeconds: 12 * H,
    })
    expect(shutdown.standardDaySeconds, 'the Shutdown profile sets 12 (spec §2.5)').toBe(12 * H)
  })

  it('bounds the weekday to the ISO convention (1 = Monday … 7 = Sunday)', () => {
    expect(classification.dayInputSchema.safeParse({ ...workDay, weekday: 0 }).success).toBe(false)
    expect(classification.dayInputSchema.safeParse({ ...workDay, weekday: 8 }).success).toBe(false)
  })
})

describe('classification · vocabularies (the 0400–0402 CHECK lists)', () => {
  it('recognises exactly the three sources, roster_comparison first (PD-11)', () => {
    expect(classification.CLASSIFICATION_SOURCES).toEqual([
      'roster_comparison',
      'checkout_threshold',
      'calendar',
    ])
    expect(classification.classificationSourceKey.safeParse('calendar').success).toBe(true)
    expect(classification.classificationSourceKey.safeParse('fingerprint').success).toBe(false)
  })

  it('records the midnight bucket source and nothing else (BR-5a, DD-17)', () => {
    expect(classification.midnightSplitSource.safeParse('overtime_first').success).toBe(true)
    expect(classification.midnightSplitSource.safeParse('basic_first').success).toBe(true)
    expect(classification.midnightSplitSource.safeParse('holiday_first').success).toBe(false)
  })

  it('opens only the two queue kinds phase 4 owns, both real attendance kinds', () => {
    for (const kind of classification.CLASSIFICATION_QUEUE_KINDS) {
      expect(QUEUE_KINDS, `${kind} must exist in attendance's QUEUE_KINDS`).toContain(kind)
    }
  })

  it('maps every trace step kind onto a display layer (spec §2.10)', () => {
    for (const kind of classification.CLASSIFICATION_TRACE_STEP_KINDS) {
      expect(
        classification.CLASSIFICATION_TRACE_LAYER_BY_KIND[kind],
        `${kind} has no TraceStep.layer`,
      ).toBeTruthy()
    }
    expect(classification.CLASSIFICATION_TRACE_LAYER_BY_KIND.input).toBe('مدخل')
    expect(classification.CLASSIFICATION_TRACE_LAYER_BY_KIND.output).toBe('ناتج')
  })
})

describe('classification · the API surface (spec §4)', () => {
  it('refuses a midnight decision without a reason — the 422 contract', () => {
    const without = classification.decideMidnightPhInputSchema.safeParse({
      chosen_source: 'basic_first',
    })
    expect(without.success, 'PRD §5.4.3: recorded WITH a reason').toBe(false)
    const withReason = classification.decideMidnightPhInputSchema.parse({
      chosen_source: 'basic_first',
      reason_code_id: 'RC-01',
    })
    expect(withReason.note, 'the note is optional and states its null').toBeNull()
  })

  it('demands exactly one scope on the summary, and a period (INV-9)', () => {
    expect(
      classification.classificationSummaryQuerySchema.safeParse({ period: '2026-05' }).success,
      'a scope-less summary is a full-table scan by accident',
    ).toBe(false)
    expect(
      classification.classificationSummaryQuerySchema.safeParse({
        department: 'DEP-01',
        site: 'STE-01',
        period: '2026-05',
      }).success,
      'two scopes is an ambiguous contract',
    ).toBe(false)
    expect(
      classification.classificationSummaryQuerySchema.safeParse({
        department: 'DEP-01',
        period: '2026-05',
      }).success,
    ).toBe(true)
  })

  it('refuses a negative bucket amount, while the weighted delta may be signed', () => {
    // A bucket is a sum of non-negative seconds (spec §2.2, INV-7): zero is a real
    // value and a negative one is a redistribution bug, so neither the seconds nor
    // the hours half may be negative.
    expect(
      classification.bucketAmountSchema.safeParse({ seconds: -1, hours: '0' }).success,
      'a negative bucket second is a redistribution bug crossing the wire',
    ).toBe(false)
    expect(
      classification.bucketAmountSchema.safeParse({ seconds: 1, hours: '-0.5' }).success,
      'the hours twin of a bucket must be non-negative too',
    ).toBe(false)
    // The midnight choice's delta is (ph − ot) × moved hours (spec §2.3) and is
    // negative whenever the PH multiplier is the smaller — a DIFFERENT schema.
    expect(
      classification.weightedHoursDeltaSchema.safeParse({
        overtime_first: '-3.5',
        basic_first: '3.5',
      }).success,
      'the weighted-hours delta is legitimately signed',
    ).toBe(true)
  })

  it('states rows, totals and total_row_count on every aggregate response', () => {
    const amount = { seconds: 14 * H, hours: '14' }
    const buckets = {
      actual: amount,
      basic: amount,
      overtime_authorised: amount,
      overtime_unauthorised: amount,
      rest_day: amount,
      holiday: amount,
      ph_allowance: amount,
      qualifying_days: 31,
    }
    const row = { ...buckets, employment_contract_id: 'CON-01', person_id: 'PER-01' }
    const parsed = classification.classificationSummaryResponseSchema.safeParse({
      rows: [row],
      totals: buckets,
      total_row_count: 1,
      coverage: {
        status: 'complete',
        records: 1,
        classified: 1,
        missing: 0,
        stale: 0,
        halted: 0,
        in_flight: null,
        in_flight_error: null,
        last_run_at: null,
      },
    })
    expect(parsed.success, 'INV-9: the summary is server-side and says its row count').toBe(true)
  })

  it('takes exactly one of date or period on the person-day read', () => {
    expect(
      classification.personDayQuerySchema.safeParse({ person: 'PER-01' }).success,
    ).toBe(false)
    expect(
      classification.personDayQuerySchema.safeParse({
        person: 'PER-01',
        date: '2026-05-14',
        period: '2026-05',
      }).success,
    ).toBe(false)
    expect(
      classification.personDayQuerySchema.safeParse({ person: 'PER-01', date: '2026-05-14' })
        .success,
    ).toBe(true)
  })

  it('preserves null-vs-zero on the rows exactly as 0400–0402 store them', () => {
    const day = {
      id: 'DC-01',
      legal_entity_id: 'LE-01',
      attendance_record_id: 'AR-01',
      employment_contract_id: 'CON-01',
      person_id: 'PER-01',
      entry_date: '2026-05-14',
      roster_seconds: 12 * H, // a PH cover is a converted work day: POSITIVE, never null (PD-349)
      roster_day_kind: 'public_holiday',
      actual_seconds: 0,
      basic_seconds: 0,
      overtime_seconds: 0,
      rest_day_seconds: 0,
      holiday_seconds: 0,
      ph_allowance_seconds: 12 * H, // an UNWORKED PH carries its pattern seconds
      authorised_overtime_seconds: 0,
      unauthorised_overtime_seconds: 0,
      midnight_split_applied: false,
      midnight_split_source: null, // no split was applied
      rule_set_id: 'RS-01',
      rule_set_version: 3,
      classifier_version: null, // pre-versioning rows remain valid as frozen historical data
      trace_id: 'TR-01',
      classification_source: 'roster_comparison',
      standard_day_applied: false,
      qualifies_as_worked_day: false,
      resolved_multipliers: {},
      midnight_decision_id: null,
      input_hash: 'sha256:…',
      computed_at: '2026-05-15T00:00:00Z',
      computed_by_run_id: 'RUN-01',
    }
    expect(classification.dayClassificationRowSchema.safeParse(day).success).toBe(true)
    // Null is reserved for an unassigned date — no pattern day at all. A PH row is never
    // the null and a rest row is never the null: respectively positive and zero (PD-349).
    expect(
      classification.dayClassificationRowSchema.safeParse({
        ...day,
        roster_seconds: null,
        roster_day_kind: 'unassigned',
        ph_allowance_seconds: 0,
      }).success,
      'roster_seconds is null only when no pattern day covers the date',
    ).toBe(true)
    expect(
      classification.dayClassificationRowSchema.safeParse({
        ...day,
        midnight_split_applied: true,
      }).success,
      'the row schema mirrors the columns; the applied⇒source CHECK is 0400\'s to enforce',
    ).toBe(true)
  })
})

describe('classification · the classification_source rule template (spec §3)', () => {
  it('defaults to roster_comparison with no standard day and empty phase-7 reserves', () => {
    const parsed = classificationSourceParameters.parse({})
    expect(parsed.source).toBe('roster_comparison')
    expect(parsed.standard_day_hours, 'BR-20: unset means rest-day work').toBeNull()
    expect(parsed.checkout_bands).toEqual([])
    expect(parsed.weekday_as_holiday).toEqual([])
  })

  it('takes the standard day as a decimal-hours string, never a JS number (INV-5)', () => {
    expect(
      classificationSourceParameters.safeParse({ standard_day_hours: '12.0000' }).success,
      'the Shutdown profile sets 12 (spec §2.5)',
    ).toBe(true)
    expect(
      classificationSourceParameters.safeParse({ standard_day_hours: 12 }).success,
      'a float parameter cannot be validated back into exactness',
    ).toBe(false)
  })

  it('bounds weekday_as_holiday to ISO weekdays', () => {
    expect(
      classificationSourceParameters.safeParse({ weekday_as_holiday: [5, 7] }).success,
    ).toBe(true)
    expect(
      classificationSourceParameters.safeParse({ weekday_as_holiday: [0] }).success,
    ).toBe(false)
  })
})

describe('classification · supersession lifecycles (PD-347, PD-348)', () => {
  it('distinguishes a current person-day row from superseded evidence', () => {
    const current = {
      id: 'PDC-01',
      legal_entity_id: 'LE-01',
      person_id: 'PER-01',
      entry_date: '2026-05-14',
      total_actual_seconds: 28800,
      summed_contract_seconds: 28800,
      interval_union_seconds: null,
      overlap_seconds: null,
      cross_contract_overlap_open: false,
      statutory_basic_seconds: 28800,
      statutory_overtime_seconds: 0,
      contract_count: 1,
      contributing_contract_ids: ['CON-01'],
      trace_id: null,
      concurrency_check_kind: 'time_overlap',
      over_16h: false,
      over_24h: false,
      statutory_day_seconds: 28800,
      computed_at: '2026-05-15T00:00:00Z',
      superseded_at: null,
      superseded_by: null,
    }
    expect(classification.personDayClassificationRowSchema.safeParse(current).success).toBe(true)
    expect(
      classification.personDayClassificationRowSchema.safeParse({
        ...current,
        superseded_at: '2026-06-01T00:00:00Z',
        superseded_by: 'PDC-02',
      }).success,
      'a superseded row is still a valid historical row',
    ).toBe(true)
    expect(
      classification.personDayClassificationRowSchema.safeParse({
        ...current,
        superseded_at: '2026-06-01T00:00:00Z',
      }).success,
      'a supersession instant must name its replacement (PD-347)',
    ).toBe(false)
  })

  it('takes include_superseded on the person-day read, coercing URL strings (PD-294)', () => {
    // A URL carries only strings, so the contract coerces "true"/"1"/"false"/"0" — the
    // established query preprocessor — defaults false, and rejects a malformed string.
    const parsed = classification.personDayQuerySchema.parse({
      person: 'PER-01',
      period: '2026-05',
    })
    expect(parsed.include_superseded, 'default is current rows only').toBe(false)
    for (const raw of ['true', '1'] as const) {
      expect(
        classification.personDayQuerySchema.parse({
          person: 'PER-01',
          period: '2026-05',
          include_superseded: raw,
        }).include_superseded,
        `"${raw}" is true over HTTP`,
      ).toBe(true)
    }
    for (const raw of ['false', '0'] as const) {
      expect(
        classification.personDayQuerySchema.parse({
          person: 'PER-01',
          period: '2026-05',
          include_superseded: raw,
        }).include_superseded,
        `"${raw}" is false over HTTP`,
      ).toBe(false)
    }
    expect(
      classification.personDayQuerySchema.safeParse({
        person: 'PER-01',
        period: '2026-05',
        include_superseded: 'yes',
      }).success,
      'a malformed boolean string is a 422, not a silent false',
    ).toBe(false)
  })

  it('requires a midnight decision to name its replacement when superseded', () => {
    const firstPass = {
      actualSeconds: 14 * H,
      buckets: { basic: 12 * H, overtime: 2 * H, restDay: 0, holiday: 0, phAllowance: 0 },
    }
    const distribution = { basic: 8 * H, overtime: 0, restDay: 0, holiday: 6 * H, phAllowance: 0 }
    const decision = {
      id: 'MPD-01',
      legal_entity_id: 'LE-01',
      day_classification_id: 'DC-01',
      review_item_id: 'RQ-01',
      first_pass: firstPass,
      computed_overtime_first: distribution,
      computed_basic_first: distribution,
      weighted_hours_delta: { overtime_first: '3.5', basic_first: '-3.5' },
      priced_delta: null,
      default_source: 'overtime_first',
      chosen_source: 'basic_first',
      decided_by: 'actor',
      decided_at: '2026-05-15T00:00:00Z',
      reason_code_id: 'RC-01',
      note: null,
      superseded_at: null,
      superseded_by: null,
    }
    expect(classification.midnightPhDecisionRowSchema.safeParse(decision).success).toBe(true)
    expect(
      classification.midnightPhDecisionRowSchema.safeParse({
        ...decision,
        superseded_at: '2026-06-01T00:00:00Z',
        superseded_by: 'MPD-02',
      }).success,
      'a superseded decision is valid historical evidence',
    ).toBe(true)
    expect(
      classification.midnightPhDecisionRowSchema.safeParse({
        ...decision,
        superseded_by: 'MPD-02',
      }).success,
      'a replacement with no supersession instant is an incomplete lifecycle (PD-348)',
    ).toBe(false)
  })
})

describe('classification · no Money in this module (the dependency law)', () => {
  it('exports no Money type, value or money primitive', () => {
    // The runtime half of `api/test/gates/p4/dependency-law.spec.ts`'s source
    // scan: an export present here would be importable from the module barrel
    // before any scan ran.
    const names = Object.keys(classification)
    for (const forbidden of ['Money', 'moneyString', 'positiveMoneyString', 'MoneyScale']) {
      expect(names, `classification must not export ${forbidden}`).not.toContain(forbidden)
    }
  })
})
