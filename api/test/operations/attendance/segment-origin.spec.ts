import { PAIRING_METHODS, SEGMENT_ORIGINS } from '@tajwal/contracts'
import type { PairingMethod, SourceFlag } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import { originToSourceFlag, segmentOrigin } from '../../../src/operations/attendance/segments/origin.js'

/**
 * `pairing_method` → `origin`, THE WHOLE TABLE (PD-673 R1, study §10).
 *
 * ## Why this file exists as a table and not as prose
 *
 * The mapping is the one place where the two vocabularies are related by hand rather than
 * by a column, and it will be replaced by a real `punch_pair.origin` column in WS-B. Until
 * then, a tenth `pairing_method` arriving in the 0750 CHECK would reach a `switch`
 * statement's `default` arm and every new method would be silently labelled `device` — which
 * is a claim to a client about who vouched for a man's afternoon. So:
 *
 *   · EVERY value in `PAIRING_METHODS` has a row below. The loop at the bottom asserts the
 *     two sets are the same size, so a new CHECK value fails here rather than in production.
 *   · `segmentOrigin` types its table as `Record<PairingMethod, SegmentOrigin>`, so a tenth
 *     value is a COMPILE error in `origin.ts` — this file is the second lock, not the first.
 *   · The ten reasons are not the subject here; `suggested-segments.spec.ts` owns those.
 *
 * ## What is NOT asserted, and why
 *
 * No test here writes a `punch_pair`. The function is PURE and takes the two inputs it will
 * be given at the call site (`effective-segments.ts` passes the row's own `pairing_method`
 * and its contract-day record's `source_flag`), so a database fixture would prove the query
 * wires them correctly and not that the mapping is right — the query's own spec proves that.
 */

describe('segmentOrigin — pairing_method → origin (PD-673 R1, study §10)', () => {
  // The eight methods the method alone resolves. `سعر`/flag is irrelevant to all of them,
  // which is the point: for these, `segmentOrigin` is a pure function of the method, and a
  // row below proves it by passing a CONTRARY flag and getting the same answer.
  const BY_METHOD: readonly [PairingMethod, string][] = [
    // ── device: a pairing rule produced it, no human act ──
    ['state_machine', 'device'],
    ['roster_window', 'device'],
    ['filo_row', 'device'],
    ['filo_night_repair', 'device'],
    // ── device_repaired: real device evidence a human completed or re-paired (T-6) ──
    ['manual_completion', 'device_repaired'],
    ['manual_pair', 'device_repaired'],
    // ── the accepted suggestion — no writer produces it today (D2) ──
    ['suggested', 'roster_suggestion_accepted'],
  ]

  it.each(BY_METHOD)('%s → %s', (method, origin) => {
    expect(segmentOrigin(method, null)).toBe(origin)
  })

  it.each(BY_METHOD)('%s ignores the source flag entirely', (method, origin) => {
    // The flag cannot move these eight: a «مقترح» flag on a state-machine pairing would mean
    // the record was flagged, and the flag answers the RECORD's question (PD-140), not the
    // segment's. Every flag is passed; every one returns the same origin.
    for (const flag of ['آلي', 'يدوي', 'مقترح', 'مرحّل', 'مصلح'] as const) {
      expect(segmentOrigin(method, flag)).toBe(origin)
    }
  })

  // ── the two methods the method alone cannot read ──
  it.each(['manual', 'offline'] as const satisfies readonly PairingMethod[])(
    '%s is supervisor_typed unless the record was a مقترح acceptance',
    (method) => {
      expect(segmentOrigin(method, 'يدوي')).toBe('supervisor_typed')
      expect(segmentOrigin(method, 'آلي')).toBe('supervisor_typed')
      expect(segmentOrigin(method, null)).toBe('supervisor_typed')
      // D2: an ACCEPTED suggestion keeps its own visible provenance, so a pair whose method
      // is `manual` on a `مقترح` record is an accepted suggestion, not a typed pair.
      expect(segmentOrigin(method, 'مقترح')).toBe('roster_suggestion_accepted')
    },
  )

  it('covers every pairing_method in the 0750 CHECK — the table is not a subset', () => {
    const mapped = new Set(BY_METHOD.map(([method]) => method))
    for (const method of [...TYPED_METHODS_ALIAS, ...mapped]) {
      expect(SEGMENT_ORIGINS).toContain(segmentOrigin(method, null))
    }
    expect(new Set(PAIRING_METHODS)).toEqual(
      new Set([...mapped, 'manual', 'offline']),
    )
    // And the nine are exactly the CHECK's nine, not nine of ten.
    expect(PAIRING_METHODS).toHaveLength(9)
  })

  it('never invents an origin outside the closed vocabulary', () => {
    for (const method of PAIRING_METHODS) {
      for (const flag of ['آلي', 'يدوي', 'مقترح', 'مرحّل', 'مصلح', null] as const) {
        expect(SEGMENT_ORIGINS).toContain(segmentOrigin(method, flag))
      }
    }
  })
})

const TYPED_METHODS_ALIAS: readonly PairingMethod[] = ['manual', 'offline']

describe('originToSourceFlag — the record-side rollup (study §10 precedence)', () => {
  it('follows the documented precedence: accepted → typed → repaired → machine', () => {
    // Any accepted beats everything, then any typed, then any repaired, else machine. This
    // is the same precedence the seed/migration rollup states, and it is the reason a mixed
    // day reads مقترح: a supervisor accepting one suggestion on a day of device punches has
    // made the day partly «مقترح», and hiding that behind آلي would be the D2 failure.
    expect(originToSourceFlag(['device', 'roster_suggestion_accepted'])).toBe('مقترح')
    expect(originToSourceFlag(['device', 'supervisor_typed'])).toBe('يدوي')
    expect(originToSourceFlag(['device', 'device_repaired'])).toBe('مصلح')
    expect(originToSourceFlag(['device', 'device_repaired', 'supervisor_typed'])).toBe('يدوي')
    expect(originToSourceFlag(['device'])).toBe('آلي')
    expect(originToSourceFlag([])).toBe('آلي')
  })

  it('is a rollup and not a conversion — a single origin always maps back to its own flag', () => {
    const roundTrip: readonly [SourceFlag, string][] = [
      ['آلي', 'device'],
      ['مصلح', 'device_repaired'],
      ['يدوي', 'supervisor_typed'],
      ['مقترح', 'roster_suggestion_accepted'],
    ]
    for (const [flag, origin] of roundTrip) {
      expect(originToSourceFlag([origin as never])).toBe(flag)
    }
  })
})
