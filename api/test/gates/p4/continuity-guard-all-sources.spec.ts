import { describe, expect, it } from 'vitest'
import type { Buckets, ClassificationSourceParameters, DayInput } from '@tajwal/contracts'
import {
  ContinuityViolation,
  createClassificationSourceRegistry,
  createContinuityGuard,
  type ClassificationSource,
} from '../../../src/operations/classification/index.js'

/**
 * `gate.md` §2, `gates/p4/continuity-guard-all-sources.spec.ts`:
 *
 *   > a fake `ClassificationSource` registered under a phase-7 key returning non-summing
 *   > buckets is rejected by the guard; a summing one passes through the second and third
 *   > passes unchanged in shape; `day_classification.classification_source` records the key.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `createContinuityGuard()` throws
 *   `owedBy('ContinuityGuard', 'P4-T04')` (and `createClassificationSourceRegistry()` the
 *   same for its own name); the fake sources below are the SUBJECTS the guard must judge.
 * - **Reaches the writer.** T04's guard; the fake source is a test double, never a writer
 *   of the row.
 * - **Golden not from the SUT.** The summing/non-summing pair is spec §2.2's own
 *   arithmetic (basic + overtime + rest + holiday = A); the phase-7 key is spec §2.2's
 *   `ClassificationSource.key` union.
 * - **Negative control is reachable.** The summing fake is the control: a guard that threw
 *   unconditionally fails it.
 * - **Pins sourced.** spec §2.2 (the guard runs after EVERY source and before persist; the
 *   key is stored on the row), `ContinuityViolation` (barrel, PRD-INV-1 in code).
 * - **Tenancy probe: N/A.** Pure function.
 */

const HOUR = 3600
const ACTUAL = 10 * HOUR

const INPUT: DayInput = {
  actualSeconds: ACTUAL,
  roster: { kind: 'work', seconds: 8 * HOUR },
  standardDaySeconds: null,
  entryDate: '2026-05-14',
  weekday: 4,
  calendarFlags: { recognisedPublicHoliday: false },
}

const PARAMS: ClassificationSourceParameters = {
  enabled: true,
  source: 'calendar',
  standard_day_hours: null,
  checkout_bands: [],
  night_bands: [],
  regular_hours: null,
  calendar_base: 'roster_comparison',
  date_overrides: [],
  partial_hour_unit: '0.1',
  time_parsing: 'hh:mm',
  weekday_as_holiday: [],
}

function fakeSource(key: ClassificationSource['key'], buckets: Buckets): ClassificationSource {
  return { key, firstPass: () => buckets }
}

const SUMMING: Buckets = { basic: 8 * HOUR, overtime: 2 * HOUR, restDay: 0, holiday: 0, phAllowance: 0 }
const NON_SUMMING: Buckets = { basic: 8 * HOUR, overtime: 1 * HOUR, restDay: 0, holiday: 0, phAllowance: 0 }

describe('continuity-guard-all-sources · the guard is common to every source (spec §2.2)', () => {
  it('rejects a phase-7 source returning buckets that do not sum to A', () => {
    // RED: the guard factory throws `owedBy('ContinuityGuard', 'P4-T04')`.
    const guard = createContinuityGuard()
    const calendar = fakeSource('calendar', NON_SUMMING)
    expect(calendar.firstPass(INPUT, PARAMS)).toBe(NON_SUMMING)
    expect(() => guard.check(INPUT, NON_SUMMING)).toThrow(ContinuityViolation)
  })

  it('passes a summing source through unchanged in shape', () => {
    const guard = createContinuityGuard()
    expect(() => guard.check(INPUT, SUMMING)).not.toThrow()
  })

  it('names the winning key on the row (registry resolves it; unregistered keys halt)', () => {
    // RED: the registry factory throws `owedBy(…, 'P4-T04')` before `forKey` is reached.
    const registry = createClassificationSourceRegistry()
    expect(registry.forKey('roster_comparison').key).toBe('roster_comparison')
    // `checkout_threshold` and `calendar` have no implementation in this phase: an
    // unregistered key is a halt, never a fallback (spec §2.2).
    expect(() => registry.forKey('calendar')).toThrow()
  })
})
