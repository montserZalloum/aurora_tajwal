import { describe, expect, it } from 'vitest'
import type {
  ClassificationTraceStep,
  DayClassificationRow,
  FirstPassResult,
  ResolvedRule,
} from '@tajwal/contracts'
import type {
  AuthorisationPolicyNote,
  ClassificationTraceInput,
  ClassificationTraceSources,
  MidnightPhChoicePayload,
  MidnightPhEntryCover,
  MidnightPhSplitResult,
  MultiplierResolution,
  PersonDayClassificationInput,
} from '../../../src/operations/classification/index.js'
import {
  createAuthorisationSplitService,
  createClassificationTraceBuilder,
  createMidnightPhSecondPass,
  createMultiplierResolver,
  createPersonDayClassificationService,
} from '../../../src/operations/classification/index.js'

/**
 * P4-FIX-02's focused proof that every seam P4-T03's red suite reaches through the
 * classification barrel is CALLABLE, type-safe and throws `owedBy` naming its EXACT
 * owner — the red ORCHESTRATION §2.5 A asks for («an `owedBy()` throw»), never a
 * `404`, a fixture error or an uncollectable suite.
 *
 * This is deliberately NOT the P4-T03 suite: it exercises the seam contract only,
 * not the behaviour each owner will implement. It exists because a TypeScript
 * annotation cannot assert a throw message.
 */
const SEAMS: ReadonlyArray<[service: string, factory: () => unknown, task: string]> = [
  ['MidnightPhSecondPass', createMidnightPhSecondPass, 'P4-T05'],
  ['AuthorisationSplitService', createAuthorisationSplitService, 'P4-T06'],
  ['MultiplierResolver', createMultiplierResolver, 'P4-T07'],
  ['ClassificationTraceBuilder', createClassificationTraceBuilder, 'P4-T07'],
  ['PersonDayClassificationService', createPersonDayClassificationService, 'P4-T08'],
]

describe('P4-FIX-02 · classification seams throw owedBy naming their owner', () => {
  for (const [service, factory, task] of SEAMS) {
    it(`${service} names ${task}`, () => {
      expect(() => factory(), service).toThrow(
        `${service} is not implemented yet — ${task} owes it`,
      )
    })
  }
})

/**
 * P4-FIX-02 review fixes, asserted by the compiler (the api `tsconfig.json` includes
 * `test/`, so `pnpm typecheck` is the judge; the runtime below is inert): the split
 * result is self-contained enough for `buildChoicePayload` to be pure, the entry
 * cover cannot be a rest day, the person-day input cannot smuggle pre-loaded rows
 * past the service's own load, and a typo-shaped policy note is not in the sourced
 * vocabulary.
 */
const pureChoicePayload = (result: MidnightPhSplitResult): MidnightPhChoicePayload => ({
  firstPass: result.firstPass,
  computedOvertimeFirst: result.overtimeFirst,
  computedBasicFirst: result.basicFirst,
  weightedHoursDelta: result.weightedHoursDelta,
  defaultSource: result.defaultSource,
})

describe('P4-FIX-02 · the fixed seam contracts are implementable and narrowed', () => {
  it('holds at compile time', () => {
    // @ts-expect-error `rest` is not a MidnightPhEntryCover kind
    const restCover: MidnightPhEntryCover = { kind: 'rest', seconds: 0 }

    const preloadedRows: PersonDayClassificationInput = {
      personId: 'p',
      entryDate: '2026-07-01',
      statutoryDaySeconds: 28800,
      // @ts-expect-error dayClassifications is not part of the service input
      dayClassifications: [],
    }

    // @ts-expect-error not an OtCoverageReason and not the pre-gate note
    const typoNote: AuthorisationPolicyNote = 'gate_off_before_date'

    expect([pureChoicePayload, restCover, preloadedRows, typoNote]).toBeDefined()
  })
})

/**
 * P4-FIX-03's compile-time proof that the trace builder can be handed every
 * SUBJECT spec §2.10's `from` strings name: the source references and the
 * `qualifying_day` rule the landed row does not store, plus the
 * `MultiplierResolution` that now exposes that rule. As in the FIX-02 block, the api
 * `tsconfig.json` includes `test/`, so `pnpm typecheck` is the judge; the runtime
 * below is inert.
 */
const QUALIFYING_DAY: ResolvedRule = {
  rule_id: 'RULE-P4-FIX03-QUALIFYING',
  kind: 'qualifying_day',
  scope: 'system',
  because: 'scope=system',
}

const MULTIPLIER_RESOLUTION: MultiplierResolution = {
  multipliers: {},
  qualifiesAsWorkedDay: true,
  qualifyingDay: QUALIFYING_DAY,
}

const TRACE_SOURCES: ClassificationTraceSources = {
  attendanceRecordId: 'ATR-P4-FIX03',
  rosterSource: { kind: 'transition_day_override', id: 'TDO-P4-FIX03' },
  overtimeAuthorizationId: 'AUTH-P4-FIX03',
}

const TRACE_DAY: DayClassificationRow = {
  id: 'DC-P4-FIX03',
  legal_entity_id: 'LE-P4',
  attendance_record_id: 'ATR-P4-FIX03',
  employment_contract_id: 'EMPC-P4-FIX03',
  person_id: 'PRSN-P4-FIX03',
  entry_date: '2026-05-14',
  roster_seconds: 28800,
  roster_day_kind: 'work',
  actual_seconds: 36000,
  basic_seconds: 28800,
  overtime_seconds: 7200,
  rest_day_seconds: 0,
  holiday_seconds: 0,
  ph_allowance_seconds: 0,
  authorised_overtime_seconds: 7200,
  unauthorised_overtime_seconds: 0,
  midnight_split_applied: false,
  midnight_split_source: null,
  rule_set_id: 'RS-P4-FIX03',
  rule_set_version: 1,
  trace_id: 'TR-P4-FIX03',
  classification_source: 'roster_comparison',
  standard_day_applied: false,
  qualifies_as_worked_day: true,
  resolved_multipliers: MULTIPLIER_RESOLUTION.multipliers,
  midnight_decision_id: null,
  input_hash: 'p4-fix03-hash',
  computed_at: '2026-05-14T20:00:00+03:00',
  computed_by_run_id: 'CRUN-P4-FIX03',
}

const TRACE_FIRST_PASS: FirstPassResult = {
  actualSeconds: 36000,
  buckets: { basic: 28800, overtime: 7200, restDay: 0, holiday: 0, phAllowance: 0 },
}

const FULL_TRACE_INPUT: ClassificationTraceInput = {
  dayClassification: TRACE_DAY,
  firstPass: TRACE_FIRST_PASS,
  resolvedMultipliers: MULTIPLIER_RESOLUTION.multipliers,
  midnightSplit: null,
  authorisation: null,
  sources: TRACE_SOURCES,
  qualifyingDay: MULTIPLIER_RESOLUTION.qualifyingDay,
}

const RULE_STEP: ClassificationTraceStep = {
  kind: 'rule',
  label: 'l',
  from: 'scope=system',
  ruleId: 'R1',
  matched: [{ rule_id: 'R1', scope: 'system', because: 'b', won: true }],
}

const SPLIT_STEP: ClassificationTraceStep = {
  kind: 'split',
  label: 'l',
  from: 'midnight_ph_decision#MPD-1',
  defaultSource: 'overtime_first',
  chosenSource: 'basic_first',
}

describe('P4-FIX-03 · the trace input and step metadata are required by kind', () => {
  it('holds at compile time', () => {
    const badSource: ClassificationTraceSources = {
      attendanceRecordId: 'ATR-1',
      // @ts-expect-error a roster source is pattern_day or transition_day_override
      rosterSource: { kind: 'roster_hours', id: 'x' },
      overtimeAuthorizationId: null,
    }

    const badResolution: MultiplierResolution = {
      multipliers: {},
      qualifiesAsWorkedDay: false,
      // @ts-expect-error qualifyingDay is the ResolvedRule contract, not a bare id
      qualifyingDay: 'RULE-P4-FIX03-QUALIFYING',
    }

    // @ts-expect-error sources and qualifyingDay are required on ClassificationTraceInput
    const incompleteInput: ClassificationTraceInput = { ...FULL_TRACE_INPUT, sources: undefined, qualifyingDay: undefined }

    // @ts-expect-error a rule step requires matched
    const ruleWithoutMatched: ClassificationTraceStep = { kind: 'rule', label: 'l', from: 'x', ruleId: 'R1' }

    // @ts-expect-error a split step requires defaultSource and chosenSource
    const splitWithoutSources: ClassificationTraceStep = { kind: 'split', label: 'l', from: 'x' }

    // @ts-expect-error a rule step cannot carry the split source pair
    const ruleWithSplitMetadata: ClassificationTraceStep = { kind: 'rule', label: 'l', from: 'x', ruleId: 'R1', matched: [{ rule_id: 'R1', scope: 'system', because: 'b', won: true }], defaultSource: 'overtime_first', chosenSource: 'basic_first' }

    // @ts-expect-error a split step cannot carry matched
    const splitWithMatched: ClassificationTraceStep = { kind: 'split', label: 'l', from: 'x', defaultSource: 'overtime_first', chosenSource: 'basic_first', matched: [{ rule_id: 'R1', scope: 'system', because: 'b', won: true }] }

    expect([
      FULL_TRACE_INPUT,
      RULE_STEP,
      SPLIT_STEP,
      badSource,
      badResolution,
      incompleteInput,
      ruleWithoutMatched,
      splitWithoutSources,
      ruleWithSplitMetadata,
      splitWithMatched,
    ]).toBeDefined()
  })
})
