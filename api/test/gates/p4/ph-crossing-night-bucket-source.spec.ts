import { describe, expect, it } from 'vitest'
import type { FirstPassResult, ResolvedMultipliers } from '@tajwal/contracts'
import {
  createMidnightPhSecondPass,
  type MidnightPhEntryCover,
  type MidnightPhSplitInput,
} from '../../../src/operations/classification/index.js'
import { PH_CROSSING_NIGHT } from '../../fixtures/p4/index.js'

/**
 * `gate.md` §2, `gates/p4/ph-crossing-night-bucket-source.spec.ts` — BR-5a's two
 * orientations, driven by the authored `api/test/fixtures/p4/ph-crossing-night.json`.
 *
 *   > the authored night (A = 14 h, R = 12 h, 6 h inside the PH): stored first pass basic 12
 *   > / overtime 2; `overtime_first` ⇒ 8 / 0 / 6, `basic_first` ⇒ 6 / 2 / 6 … the
 *   > entry-day-is-PH orientation carries `R = 12 h`, classifies by physical segment and
 *   > gives 8 / 0 / 0 / 6 for both candidates with a weighted-hours delta of 0 (PD-349).
 *
 * The DECISION half of the gate row — 422 without a reason, the audit event, the
 * reclassification on decide — is `midnight-decision-audit.spec.ts` and `api-decide.spec.ts`;
 * this file owns the PURE second pass and its choice payload so P4-T05's lane can turn its
 * own tests green independently (ORCHESTRATION §2.5 A).
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `createMidnightPhSecondPass()` throws
 *   `owedBy('MidnightPhSecondPass', 'P4-T05')`.
 * - **Reaches the writer.** The writer is the second pass; the inputs are the SUBJECTS
 *   (stored first pass, entry cover, physical segments, multipliers), all from the fixture.
 * - **Golden not from the SUT.** `ph-crossing-night.json`'s `expected.*` cells, authored
 *   from PRD §5.4.3's worked example and PD-349.
 * - **Negative control is reachable.** Both orientations and both `bucket_source`
 *   candidates are run; the forward pair differs by construction, so a pass that returned
 *   one distribution for both fails.
 * - **Pins sourced.** PRD §5.4.3 (forward), PD-349 (reverse), DD-17 (default
 *   `overtime_first`), spec §2.3 (the mandatory choice is queued even when it equals the
 *   default).
 * - **Tenancy probe: N/A.** Pure function; the decision writer's probes live in
 *   `api-decide.spec.ts`.
 */

const HOUR = 3600

const MULTIPLIERS: ResolvedMultipliers = {
  ot: { rule_id: 'RULE-P4-OT', kind: 'ot_rule', scope: 'system', because: 'scope=system', value: '1.25' },
  rest_day: { rule_id: 'RULE-P4-REST', kind: 'rest_day_multiplier', scope: 'system', because: 'scope=system', value: '1.5' },
  ph: { rule_id: 'RULE-P4-PH', kind: 'ph_multiplier', scope: 'system', because: 'scope=system', value: '1.5' },
}

function firstPass(actualHours: number, basicHours: number, overtimeHours: number, holidayHours: number): FirstPassResult {
  return {
    actualSeconds: actualHours * HOUR,
    buckets: {
      basic: basicHours * HOUR,
      overtime: overtimeHours * HOUR,
      restDay: 0,
      holiday: holidayHours * HOUR,
      phAllowance: 0,
    },
  }
}

const FORWARD = PH_CROSSING_NIGHT.cases.find((c) => c.key === 'next_day_is_ph')!
const REVERSE = PH_CROSSING_NIGHT.cases.find((c) => c.key === 'entry_day_is_ph')!

function splitInput(c: typeof FORWARD): MidnightPhSplitInput {
  const cover: MidnightPhEntryCover = {
    kind: c.entry_day_kind,
    seconds: (c.roster_hours ?? 0) * HOUR,
  }
  const inPh = c.ph_seconds_inside
  return {
    firstPass: firstPass(
      c.first_pass.basic_hours + c.first_pass.overtime_hours + c.first_pass.holiday_hours,
      c.first_pass.basic_hours,
      c.first_pass.overtime_hours,
      c.first_pass.holiday_hours,
    ),
    roster: cover,
    phSeconds: inPh,
    nonPhSeconds: c.actual_hours * HOUR - inPh,
    defaultSource: PH_CROSSING_NIGHT.default_bucket_source,
    multipliers: MULTIPLIERS,
  }
}

function secondsOf(dist: { basic_hours: number; overtime_hours: number; rest_day_hours: number; holiday_hours: number }) {
  return {
    basic: dist.basic_hours * HOUR,
    overtime: dist.overtime_hours * HOUR,
    restDay: dist.rest_day_hours * HOUR,
    holiday: dist.holiday_hours * HOUR,
  }
}

describe('ph-crossing-night-bucket-source · the midnight/PH second pass (BR-5a)', () => {
  it.each([
    ['crossing out', 23940, 23760],
    ['crossing in', 23460, 24240],
  ] as const)('PD-619 rest-day %s moves only physical PH seconds from rest', (_name, phSeconds, nonPhSeconds) => {
    const pass = createMidnightPhSecondPass()
    const result = pass.compute({
      firstPass: { actualSeconds: 47700, buckets: { basic: 0, overtime: 0, restDay: 47700, holiday: 0, phAllowance: 0 } },
      roster: { kind: 'rest', seconds: 0 },
      phSeconds,
      nonPhSeconds,
      defaultSource: 'overtime_first',
      multipliers: { ...MULTIPLIERS, rest_day: { ...MULTIPLIERS.rest_day!, value: '1.25' }, ph: { ...MULTIPLIERS.ph!, value: '2.00' } },
    })
    const expected = { basic: 0, overtime: 0, restDay: nonPhSeconds, holiday: phSeconds, phAllowance: 0 }
    expect(result.overtimeFirst).toEqual(expected)
    expect(result.basicFirst).toEqual(expected)
    expect(result.weightedHoursDelta).toEqual({ overtime_first: '0', basic_first: '0' })
    expect(expected.restDay + expected.holiday).toBe(47700)
  })
  it('forward (a work day crossing INTO the PH) yields 8/0/6 and 6/2/6 for the two candidates', () => {
    // RED: the factory throws `owedBy('MidnightPhSecondPass', 'P4-T05')`.
    const pass = createMidnightPhSecondPass()
    const result = pass.compute(splitInput(FORWARD))

    expect(result.overtimeFirst).toMatchObject(secondsOf(FORWARD.expected.overtime_first))
    expect(result.basicFirst).toMatchObject(secondsOf(FORWARD.expected.basic_first))
    // Continuity holds for both candidates: the four buckets sum to the day's actual.
    for (const dist of [result.overtimeFirst, result.basicFirst]) {
      expect(dist.basic + dist.overtime + dist.restDay + dist.holiday).toBe(FORWARD.actual_hours * HOUR)
    }
    expect(result.defaultSource).toBe('overtime_first')
  })

  it('reverse (entry day IS the PH) classifies by physical segment: both candidates 8/0/0/6, delta 0 (PD-349)', () => {
    const pass = createMidnightPhSecondPass()
    const result = pass.compute(splitInput(REVERSE))

    expect(result.overtimeFirst).toMatchObject(secondsOf(REVERSE.expected.overtime_first))
    expect(result.basicFirst).toMatchObject(secondsOf(REVERSE.expected.basic_first))
    expect(result.overtimeFirst).toEqual(result.basicFirst)
    expect(result.weightedHoursDelta.overtime_first).toBe('0')
    expect(result.weightedHoursDelta.basic_first).toBe('0')
  })

  it('builds a choice payload carrying BOTH distributions — the choice is queued even when it equals the default', () => {
    const pass = createMidnightPhSecondPass()
    const result = pass.compute(splitInput(REVERSE))
    const payload = pass.buildChoicePayload(result)

    expect(payload.computedOvertimeFirst).toEqual(result.overtimeFirst)
    expect(payload.computedBasicFirst).toEqual(result.basicFirst)
    expect(payload.defaultSource).toBe('overtime_first')
    expect(payload.weightedHoursDelta).toEqual(result.weightedHoursDelta)
  })
})
