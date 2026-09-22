import { describe, expect, it } from 'vitest'
import type { ClassificationSourceParameters } from '@tajwal/contracts'
import { createSignedSheetParser } from '../../../src/money/billing/index.js'
import { createClassificationSourceRegistry } from '../../../src/operations/classification/index.js'
import { AMCO_CHECKOUT_PARAMS } from '../../fixtures/p7/engine-world.js'

/**
 * `docs/phases/phase-7-billing/gate.md:27`
 *
 *   > `"6:30"` → 6.5 h, `"6.3"` is rejected as decimal notation with a named error; partial
 *   > unit 0.1 quantisation; night bands 20:00→07:00 ⇒ 2 h, →08:00 ⇒ 3 h
 *
 * OWED BY: **P7-T06** (`SignedSheetParser`, spec §2.4 / R-4; `checkout_threshold`'s
 * `night_bands`).
 *
 * WHAT THIS PINS
 *   · spec §2.4:278 — `time_parsing = hh:mm`, NOT decimal; the «6.3» vs «6:30» defect
 *     (§5.7.3). The paper writes three cells «6.3»/«4.3» that mean 6:30/4:30 and Excel
 *     carries 6.5/4.5; the parser REFUSES decimal notation by name.
 *   · spec §2.4:289 — durations are parsed as hh:mm and quantised to `partial_hour_unit`
 *     (0.1), so a parsed duration is an exact multiple of 0.1 h = 360 s.
 *   · R-4 — `partial_hour_unit`/`time_parsing` parameterise the PARSER, never the pure
 *     `firstPass`; the night bands are read by `checkout_threshold`.
 *   · R-18 (orchestrator ruling) — the night bands are the contract's CROSS-CHECK, not the
 *     quantity: the quantity is `actual − min(actual, regular_hours)`. The two night cases
 *     agree with the band; a 09:00→19:00 day does NOT (band 2, computed 1).
 *
 * RED TODAY (and why it is the RIGHT red):
 *   · the parser half is `owedBy('SignedSheetParser', 'P7-T06')`;
 *   · the night-band half is `forKey('checkout_threshold')` throwing
 *     `UnregisteredClassificationSourceError` — «… register … in phase 7» (sources/index.ts),
 *     the phase-4 registry's deliberate halt that NAMES the phase.
 *
 * SEAM-GAP: the band cross-check function belongs to T06 and is not exposed on the billing
 * barrel; the disagree case computes it locally (see `bandCrossCheckOt`).
 */

const HOUR = 3600
const PARAMS = { time_parsing: 'hh:mm' as const, partial_hour_unit: '0.1' }

describe('P7 gate · signed-sheet hh:mm parsing (gate.md:27)', () => {
  it('"6:30" parses as 6.5 h, not 6.3 (the paper’s decimal defect)', () => {
    // RED HERE: owedBy('SignedSheetParser', 'P7-T06').
    const parser = createSignedSheetParser()
    expect(parser.parseDuration('6:30', PARAMS)).toBe(6.5 * HOUR)
    expect(parser.parseDuration('4:30', PARAMS)).toBe(4.5 * HOUR)
    expect(parser.parseDuration('8:00', PARAMS)).toBe(8 * HOUR)
  })

  it('"6.3" is rejected as decimal notation with a named error', () => {
    // RED HERE: owedBy('SignedSheetParser', 'P7-T06').
    const parser = createSignedSheetParser()
    expect(() => parser.parseDuration('6.3', PARAMS)).toThrow(/decimal/i)
    expect(() => parser.parseDuration('4.3', PARAMS)).toThrow(/decimal/i)
    // a bare number is decimal notation too — never read as 6 h 18 min or as 6.3 h
    expect(() => parser.parseDuration('6', PARAMS)).toThrow(/decimal|hh:mm/i)
  })

  it('quantises to partial_hour_unit 0.1: a parsed duration is an exact multiple of 360 s', () => {
    // RED HERE: owedBy('SignedSheetParser', 'P7-T06').
    const parser = createSignedSheetParser()
    for (const text of ['6:30', '6:33', '0:06', '7:07', '11:59']) {
      const seconds = parser.parseDuration(text, PARAMS)
      expect(seconds % 360, `${text} quantised to 0.1 h`).toBe(0)
      expect(seconds).toBeGreaterThanOrEqual(0)
    }
  })

  it('night bands: 20:00→07:00 ⇒ 2 h OT, 20:00→08:00 ⇒ 3 h OT through checkout_threshold', () => {
    // RED HERE: forKey('checkout_threshold') throws UnregisteredClassificationSourceError.
    const source = createClassificationSourceRegistry().forKey('checkout_threshold')
    // R-18: the QUANTITY is `actual − min(actual, regular_hours)`, with `actualSeconds` the
    // PAYABLE seconds the sheet prints. 20:00→07:00 is a 10 h payable day → OT 2;
    // 20:00→08:00 is 11 h → OT 3. `regular_hours` is 8.
    const base = {
      roster: { kind: 'work' as const, seconds: 10 * HOUR },
      standardDaySeconds: null,
      entryDate: '2026-07-06',
      weekday: 1,
      inAt: '2026-07-06T20:00:00+03:00',
      calendarFlags: { recognisedPublicHoliday: false },
    }
    const toSeven = source.firstPass(
      { ...base, actualSeconds: 10 * HOUR, outAt: '2026-07-07T07:00:00+03:00' },
      AMCO_CHECKOUT_PARAMS,
    )
    expect(toSeven.overtime).toBe(2 * HOUR)
    const toEight = source.firstPass(
      { ...base, actualSeconds: 11 * HOUR, outAt: '2026-07-07T08:00:00+03:00' },
      AMCO_CHECKOUT_PARAMS,
    )
    expect(toEight.overtime).toBe(3 * HOUR)
  })

  it('the band cross-check AGREES with R-18 for the two night bands and DISAGREES on 09:00→19:00', () => {
    // SEAM-GAP: the cross-check function belongs to T06 and is NOT exposed on the billing
    // barrel (`api/src/money/billing/index.ts` has no band/cross-check member). The test
    // computes the contract's cross-check locally from the same parameters and compares it to
    // the source's OUTPUT — T06 should expose it and this case should call it.
    // RED HERE: forKey('checkout_threshold') throws UnregisteredClassificationSourceError.
    const source = createClassificationSourceRegistry().forKey('checkout_threshold')
    const params = AMCO_CHECKOUT_PARAMS

    const computed = (actualHours: number, inClock: string, outClock: string, day: string) =>
      source.firstPass(
        {
          actualSeconds: actualHours * HOUR,
          roster: { kind: 'work', seconds: 10 * HOUR },
          standardDaySeconds: null,
          entryDate: '2026-07-06',
          weekday: 1,
          inAt: `2026-07-06T${inClock}:00+03:00`,
          outAt: `${day}T${outClock}:00+03:00`,
          calendarFlags: { recognisedPublicHoliday: false },
        },
        params,
      ).overtime

    // 20:00→07:00 (10 h payable): band 2, computed 2 — AGREE.
    expect(computed(10, '20:00', '07:00', '2026-07-07')).toBe(bandCrossCheckOt('20:00', '07:00', params))
    // 20:00→08:00 (11 h payable): band 3, computed 3 — AGREE.
    expect(computed(11, '20:00', '08:00', '2026-07-07')).toBe(bandCrossCheckOt('20:00', '08:00', params))
    // 09:00→19:00 (9 h payable): band says 2, computed says 1 — DISAGREE (the one row R-18
    // says the band rule misses; the bands are the cross-check, not the quantity).
    const dayShift = computed(9, '09:00', '19:00', '2026-07-06')
    expect(dayShift).toBe(1 * HOUR)
    expect(bandCrossCheckOt('09:00', '19:00', params)).toBe(2 * HOUR)
    expect(dayShift).not.toBe(bandCrossCheckOt('09:00', '19:00', params))
  })
})

/** The contract's band cross-check (T06's function, computed here — see SEAM-GAP above). */
function bandCrossCheckOt(
  inClock: string,
  outClock: string,
  params: ClassificationSourceParameters,
): number {
  for (const band of params.night_bands) {
    if (inClock >= band.from && outClock <= band.to) return Number(band.ot_hours) * HOUR
  }
  let best = 0
  for (const band of params.checkout_bands) {
    if (outClock >= band.at) best = Number(band.ot_hours)
  }
  return best * HOUR
}
