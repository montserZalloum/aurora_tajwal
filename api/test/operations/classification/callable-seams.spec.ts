import { describe, expect, it } from 'vitest'
import type {
  ClassificationTraceStep,
  DayClassificationRow,
  FirstPassResult,
  MatchedRule,
  ReclassifyResponse,
  ResolvedRule,
  RunClassificationResponse,
} from '@tajwal/contracts'
import type {
  AuthorisationPolicyNote,
  ClassificationRuleEvidence,
  ClassificationRuleEvidenceEntry,
  ClassificationRunnerDependencies,
  ClassificationTraceInput,
  ClassificationTraceSources,
  ClassificationTrigger,
  ClassificationTriggerDispatchResult,
  ClassificationTriggerResponse,
  MidnightPhChoicePayload,
  MidnightPhEntryCover,
  MidnightPhSplitResult,
  MultiplierResolution,
  MultiplierRuleEvidence,
  PersonDayClassificationInput,
} from '../../../src/operations/classification/index.js'
import {
  createAuthorisationSplitService,
  createClassificationRunner,
  createClassificationTraceBuilder,
  createClassificationTriggerDispatcher,
  createMidnightPhSecondPass,
  createMultiplierResolver,
  createPersonDayClassificationService,
  NeverLocked,
} from '../../../src/operations/classification/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'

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
  [
    'ClassificationRunner',
    () => createClassificationRunner({ periodLock: new NeverLocked() }),
    'P4-T09',
  ],
  ['ClassificationTriggerDispatcher', createClassificationTriggerDispatcher, 'P4-T09'],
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
 * P4-FIX-04's compile-time proof that the surfaces the red suite reported
 * unexpressible are now expressible: the complete SEVEN-kind rule evidence a strict
 * `rule` trace step is built from, the FOUR-kind evidence `MultiplierResolution`
 * exposes, the runner's injectable `PeriodLock`, and the closed trigger union with its
 * exact-owner dispatcher. As in the FIX-02 block, the api `tsconfig.json` includes
 * `test/`, so `pnpm typecheck` is the judge; the runtime below is inert.
 */
const rule = (
  ruleId: string,
  kind: string,
  scope: ResolvedRule['scope'] = 'system',
): ResolvedRule => ({
  rule_id: ruleId,
  kind,
  scope,
  because: `scope=${scope}`,
})

const entry = (winner: ResolvedRule, priority = 0): ClassificationRuleEvidenceEntry => ({
  winner,
  matched: [
    {
      rule_id: winner.rule_id,
      scope: winner.scope,
      priority,
      because: winner.because,
      won: true,
    },
  ],
  ruleSetVersion: 1,
})

const RULE_EVIDENCE: ClassificationRuleEvidence = {
  classification_source: entry(rule('RULE-P4-FIX04-CS', 'classification_source')),
  midnight_ph: entry(rule('RULE-P4-FIX04-MP', 'midnight_ph')),
  ot_authorization: entry(rule('RULE-P4-FIX04-OTA', 'ot_authorization')),
  ot_rule: entry(rule('RULE-P4-FIX04-OT', 'ot_rule')),
  rest_day_multiplier: entry(rule('RULE-P4-FIX04-REST', 'rest_day_multiplier')),
  ph_multiplier: entry(rule('RULE-P4-FIX04-PH', 'ph_multiplier')),
  qualifying_day: entry(rule('RULE-P4-FIX04-QUAL', 'qualifying_day')),
}

const MULTIPLIER_EVIDENCE: MultiplierRuleEvidence = {
  ot_rule: RULE_EVIDENCE.ot_rule,
  rest_day_multiplier: RULE_EVIDENCE.rest_day_multiplier,
  ph_multiplier: RULE_EVIDENCE.ph_multiplier,
  qualifying_day: RULE_EVIDENCE.qualifying_day,
}

const MULTIPLIER_RESOLUTION: MultiplierResolution = {
  multipliers: {},
  qualifiesAsWorkedDay: true,
  evidence: MULTIPLIER_EVIDENCE,
}

const TRACE_SOURCES: ClassificationTraceSources = {
  attendanceRecordId: 'ATR-P4-FIX04',
  rosterSource: { kind: 'transition_day_override', id: 'TDO-P4-FIX04' },
  overtimeAuthorizationId: 'AUTH-P4-FIX04',
}

const TRACE_DAY: DayClassificationRow = {
  id: 'DC-P4-FIX04',
  legal_entity_id: 'LE-P4',
  attendance_record_id: 'ATR-P4-FIX04',
  employment_contract_id: 'EMPC-P4-FIX04',
  person_id: 'PRSN-P4-FIX04',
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
  rule_set_id: 'RS-P4-FIX04',
  rule_set_version: 1,
  trace_id: 'TR-P4-FIX04',
  classification_source: 'roster_comparison',
  standard_day_applied: false,
  qualifies_as_worked_day: true,
  resolved_multipliers: MULTIPLIER_RESOLUTION.multipliers,
  midnight_decision_id: null,
  input_hash: 'p4-fix04-hash',
  computed_at: '2026-05-14T20:00:00+03:00',
  computed_by_run_id: 'CRUN-P4-FIX04',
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
  rules: RULE_EVIDENCE,
}

const RULE_STEP: ClassificationTraceStep = {
  kind: 'rule',
  label: 'l',
  from: 'scope=system',
  ruleId: 'R1',
  matched: [{ rule_id: 'R1', scope: 'system', priority: 0, because: 'b', won: true }],
}

const SPLIT_STEP: ClassificationTraceStep = {
  kind: 'split',
  label: 'l',
  from: 'midnight_ph_decision#MPD-1',
  defaultSource: 'overtime_first',
  chosenSource: 'basic_first',
}

const MATCHED: MatchedRule[] = [
  {
    rule_id: 'R-PERSON',
    scope: 'person',
    priority: 20,
    because: 'scope=person(P) > scope=site(S)',
    won: true,
  },
  { rule_id: 'R-SITE', scope: 'site', priority: 0, because: 'scope=site(S)', won: false },
]

/** The runner factory accepts the §2.9 lock through `ClassificationRunnerDependencies`. */
const RUNNER_DEPS: ClassificationRunnerDependencies = { periodLock: new NeverLocked() }

/** One runner response — the single-element case of a dispatch result. */
const RUN_RESPONSE: RunClassificationResponse = { run_id: 'CRUN-1' }
const RECLASSIFY_RESPONSE: ReclassifyResponse = {
  day_classification: TRACE_DAY,
  trace_id: null,
}
const ONE_RESPONSE: ClassificationTriggerResponse = RUN_RESPONSE

/** The dispatcher returns EVERY response: a range can open more than one run. */
const DISPATCH_RESULT: ClassificationTriggerDispatchResult = {
  runs: [RUN_RESPONSE, { run_id: 'CRUN-2' }],
  reclassified: [RECLASSIFY_RESPONSE],
}

async function dispatchOne(
  trigger: ClassificationTrigger,
  ctx: WriteContext,
): Promise<ClassificationTriggerDispatchResult> {
  return createClassificationTriggerDispatcher().dispatch(trigger, ctx)
}

/** Exhaustive over the closed union: the `never` arm fails to compile if a member is added. */
function scopeRef(trigger: ClassificationTrigger): string {
  switch (trigger.kind) {
    case 'attendance_change':
      return trigger.attendanceRecordId
    case 'roster_change':
      return `${trigger.employmentContractId}:${trigger.fromDate}..${trigger.toDate}`
    case 'holiday_change':
      return trigger.scope
    case 'authorisation_change':
      return `${trigger.authorisationId}:${trigger.scope.kind}:${trigger.fromDate}..${trigger.toDate}`
    case 'midnight_decision':
      return trigger.attendanceRecordId
    default: {
      const exhaustive: never = trigger
      return exhaustive
    }
  }
}

describe('P4-FIX-04 · the resolver/runner/trigger seams are complete and closed', () => {
  it('holds at compile time', () => {
    const extraRuleKind: MultiplierRuleEvidence = {
      ...MULTIPLIER_EVIDENCE,
      // @ts-expect-error the multiplier evidence carries the four resolved kinds only
      classification_source: RULE_EVIDENCE.classification_source,
    }

    const noRules: ClassificationTraceInput = {
      ...FULL_TRACE_INPUT,
      // @ts-expect-error rules is required on ClassificationTraceInput
      rules: undefined,
    }

    const badTrigger: ClassificationTrigger = {
      kind: 'attendance_change',
      attendanceRecordId: 'ATR-1',
      // @ts-expect-error attendance_change carries no contract range
      employmentContractId: 'c',
    }

    const unknownTrigger: ClassificationTrigger = {
      // @ts-expect-error the trigger union is closed; payroll_run is not a subscription
      kind: 'payroll_run',
      attendanceRecordId: 'ATR-1',
    }

    const badSource: ClassificationTraceSources = {
      attendanceRecordId: 'ATR-1',
      // @ts-expect-error a roster source is pattern_day or transition_day_override
      rosterSource: { kind: 'roster_hours', id: 'x' },
      overtimeAuthorizationId: null,
    }

    // @ts-expect-error a rule step requires matched
    const ruleWithoutMatched: ClassificationTraceStep = {
      kind: 'rule',
      label: 'l',
      from: 'x',
      ruleId: 'R1',
    }

    // @ts-expect-error a split step requires defaultSource and chosenSource
    const splitWithoutSources: ClassificationTraceStep = { kind: 'split', label: 'l', from: 'x' }

    // @ts-expect-error a rule step cannot carry the split source pair
    const ruleWithSplitMetadata: ClassificationTraceStep = { kind: 'rule', label: 'l', from: 'x', ruleId: 'R1', matched: [{ rule_id: 'R1', scope: 'system', priority: 0, because: 'b', won: true }], defaultSource: 'overtime_first', chosenSource: 'basic_first' }

    // @ts-expect-error a split step cannot carry matched
    const splitWithMatched: ClassificationTraceStep = { kind: 'split', label: 'l', from: 'x', defaultSource: 'overtime_first', chosenSource: 'basic_first', matched: [{ rule_id: 'R1', scope: 'system', priority: 0, because: 'b', won: true }] }

    // @ts-expect-error a matched candidate carries its declared priority
    const matchedWithoutPriority: MatchedRule = {
      rule_id: 'R1',
      scope: 'system',
      because: 'b',
      won: true,
    }

    const authTrigger: ClassificationTrigger = {
      kind: 'authorisation_change',
      authorisationId: 'AUTH-1',
      scope: { kind: 'department_period', ref: 'DEPT-1' },
      fromDate: '2026-01-15',
      toDate: '2026-03-31',
    }

    const badAuthScope: ClassificationTrigger = {
      kind: 'authorisation_change',
      authorisationId: 'AUTH-1',
      // @ts-expect-error the scope vocabulary is the real OtScopeKind
      scope: { kind: 'department', ref: 'DEPT-1' },
      fromDate: '2026-01-15',
      toDate: '2026-03-31',
    }

    const midnightTrigger: ClassificationTrigger = {
      kind: 'midnight_decision',
      attendanceRecordId: 'ATR-1',
    }

    const badMidnight: ClassificationTrigger = {
      kind: 'midnight_decision',
      attendanceRecordId: 'ATR-1',
      // @ts-expect-error a midnight decision names the attendance record, not the day row
      dayClassificationId: 'DC-1',
    }

    expect([
      MULTIPLIER_EVIDENCE,
      FULL_TRACE_INPUT,
      RULE_STEP,
      SPLIT_STEP,
      MATCHED,
      RUNNER_DEPS,
      RUN_RESPONSE,
      RECLASSIFY_RESPONSE,
      ONE_RESPONSE,
      DISPATCH_RESULT,
      dispatchOne,
      scopeRef,
      extraRuleKind,
      noRules,
      badTrigger,
      unknownTrigger,
      badSource,
      ruleWithoutMatched,
      splitWithoutSources,
      ruleWithSplitMetadata,
      splitWithMatched,
      matchedWithoutPriority,
      authTrigger,
      badAuthScope,
      midnightTrigger,
      badMidnight,
    ]).toBeDefined()
  })

  it('names the exact P4-T09 owner for the trigger dispatcher', () => {
    expect(() => createClassificationTriggerDispatcher(), 'ClassificationTriggerDispatcher').toThrow(
      'ClassificationTriggerDispatcher is not implemented yet — P4-T09 owes it',
    )
  })
})
