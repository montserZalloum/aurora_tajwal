import {
  Hours,
  classificationTraceStepSchema,
  type BucketDistribution,
  type ClassificationTraceStep,
  type DayClassificationRow,
  type FirstPassResult,
  type MatchedRule,
  type MidnightSplitSource,
  type OtCoverageReason,
  type OtPolicyMode,
  type ResolvedMultipliers,
  type ResolvedRule,
  type WeightedHoursDelta,
} from '@tajwal/contracts'

/**
 * P4-T07 — the classification trace assembly (spec §2.10, PRD §4.5).
 *
 * PURE. No database, no resolver call, no clock, no Money and no JOD: classification
 * shares phase 0's `resolution_trace` table and `GET /traces/{id}` endpoint, and this
 * builder only turns the already-landed rows and pass results into the ordered
 * `ClassificationTraceStep[]` contract.
 *
 * THE ORDER IS PART OF THE CONTRACT (spec §2.10): `input`; the seven `rule` steps in
 * the declared evidence order (`classification_source`, `midnight_ph`,
 * `ot_authorization`, `ot_rule`, `rest_day_multiplier`, `ph_multiplier`,
 * `qualifying_day`); `formula`; the optional `split` (only when a midnight split was
 * computed); the optional `authorisation` (only when a split was resolved); and
 * `output` LAST.
 *
 * EVERY STEP IS BUILT FROM WHAT WAS HANDED IN. A `rule` step copies the provided
 * candidates in order and carries the one winner and the provided rule-set version; a
 * `from` string names the source row the value was read from, following PRD §4.5's
 * `attendance_record#…` / `pattern_day#…` / `transition_day_override#…` /
 * `overtime_authorization#…` / `midnight_ph_decision#…` vocabulary — and an unassigned
 * roster is SAID, never given an invented id. The `output` step carries the five
 * bucket seconds with their `Hours.toDecimalHours().toString()` strings beside them.
 *
 * IT VALIDATES WHAT IT WAS HANDED. The first pass must sum to its own actual seconds
 * (excluding the PH allowance, exactly as the bucket contract defines continuity); the
 * final row's bucket seconds must be non-negative safe integers that sum to the row's
 * actual seconds (again excluding the PH allowance); the separately-passed source ids
 * must agree with the row / authorisation ids when both exist. A contradiction is a
 * defect and THROWS — the builder never silently papers over it.
 *
 * IT NEVER IMPORTS THE CLASSIFICATION BARREL — runtime OR type-only. The
 * `classification/index.ts -> trace-builder.ts -> classification/index.ts` graph would
 * be the structural barrel cycle P4-T04/T05/T06 kept out of their modules, so the
 * input's structural shape is declared locally; the barrel's unchanged
 * `ClassificationTraceBuilder` return annotation is the compatibility check.
 */

/** The two phase-2 rows that can carry a day's roster cover (spec §2.1, §5.2.3). */
type LocalRosterSourceRef = {
  kind: 'pattern_day' | 'transition_day_override'
  id: string
}

/** Structurally the barrel's `ClassificationTraceSources` (spec §2.10). */
type LocalTraceSources = {
  attendanceRecordId: string
  rosterSource: LocalRosterSourceRef | null
  overtimeAuthorizationId: string | null
}

/** Structurally the barrel's `ClassificationRuleEvidenceEntry`. */
type LocalRuleEvidenceEntry = {
  winner: ResolvedRule
  matched: MatchedRule[]
  ruleSetVersion: number
}

/** Structurally the barrel's seven-kind `ClassificationRuleEvidence`. */
type LocalRuleEvidence = {
  classification_source: LocalRuleEvidenceEntry
  midnight_ph: LocalRuleEvidenceEntry
  ot_authorization: LocalRuleEvidenceEntry
  ot_rule: LocalRuleEvidenceEntry
  rest_day_multiplier: LocalRuleEvidenceEntry
  ph_multiplier: LocalRuleEvidenceEntry
  qualifying_day: LocalRuleEvidenceEntry
}

/** Structurally the barrel's `AuthorisationSplit` (spec §2.4). */
type LocalAuthorisationSplit = {
  authorisedSeconds: number
  unauthorisedSeconds: number
  policy: OtPolicyMode
  policyNote: OtCoverageReason | 'gate_off_before_effective_date' | null
  authorisationId: string | null
}

/** Structurally the barrel's `MidnightPhSplitResult` (spec §2.3). */
type LocalMidnightPhSplitResult = {
  firstPass: FirstPassResult
  overtimeFirst: BucketDistribution
  basicFirst: BucketDistribution
  weightedHoursDelta: WeightedHoursDelta
  defaultSource: MidnightSplitSource
}

/** Structurally the barrel's `ClassificationTraceInput` (spec §2.10, FIX-03/04). */
export type ClassificationTraceInputShape = {
  dayClassification: DayClassificationRow
  firstPass: FirstPassResult
  resolvedMultipliers: ResolvedMultipliers
  midnightSplit: LocalMidnightPhSplitResult | null
  authorisation: LocalAuthorisationSplit | null
  sources: LocalTraceSources
  rules: LocalRuleEvidence
}

/** The builder's shape, declared locally to avoid the barrel cycle. */
export type ClassificationTraceBuilderShape = {
  build(input: ClassificationTraceInputShape): ClassificationTraceStep[]
}

/**
 * A contradiction between the passes a trace is assembled from — a defect, never
 * data (spec §2.10, PRD-INV-1). It stays module-local so no public error code is
 * invented for what is always a programming fault upstream.
 */
export class ClassificationTraceBuildViolation extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ClassificationTraceBuildViolation'
  }
}

/** The §2.10 rule-step order: the declared evidence order, followed verbatim. */
const RULE_EVIDENCE_ORDER = [
  'classification_source',
  'midnight_ph',
  'ot_authorization',
  'ot_rule',
  'rest_day_multiplier',
  'ph_multiplier',
  'qualifying_day',
] as const
type RuleEvidenceKind = (typeof RULE_EVIDENCE_ORDER)[number]

export function buildClassificationTraceBuilder(): ClassificationTraceBuilderShape {
  return {
    build(input: ClassificationTraceInputShape): ClassificationTraceStep[] {
      assertConsistentInput(input)

      const steps: ClassificationTraceStep[] = [inputStep(input)]
      for (const kind of RULE_EVIDENCE_ORDER) {
        steps.push(ruleStep(kind, input.rules[kind]))
      }
      steps.push(formulaStep(input))
      if (input.midnightSplit !== null) steps.push(splitStep(input, input.midnightSplit))
      if (input.authorisation !== null) steps.push(authorisationStep(input.authorisation))
      steps.push(outputStep(input))

      // The strict contract is the last word: every step this builder emits must be
      // accepted by `classificationTraceStepSchema`, not merely by the type.
      return steps.map((step) => classificationTraceStepSchema.parse(step))
    },
  }
}

/** `input` — where the day's actual seconds and roster cover were read from. */
function inputStep(input: ClassificationTraceInputShape): ClassificationTraceStep {
  const row = input.dayClassification
  const roster = input.sources.rosterSource
  const rosterFrom =
    roster === null ? 'roster=unassigned' : `${roster.kind}#${roster.id}`

  return {
    kind: 'input',
    label: 'input',
    from: `attendance_record#${input.sources.attendanceRecordId} ${rosterFrom}`,
    value: String(input.firstPass.actualSeconds),
    unit: 's',
    expr: rosterExpr(row),
  }
}

/** The roster half of the input step: the cover kind/seconds, said explicitly. */
function rosterExpr(row: DayClassificationRow): string {
  const parts = [`roster_day_kind=${row.roster_day_kind}`]
  if (row.roster_seconds !== null) parts.push(`roster_seconds=${row.roster_seconds}`)
  if (row.standard_day_applied) parts.push('standard_day_applied')
  return parts.join(' ')
}

/** One `rule` step: the provided candidates in order, the one winner, the version. */
function ruleStep(
  kind: RuleEvidenceKind,
  entry: LocalRuleEvidenceEntry,
): ClassificationTraceStep {
  requireRuleEntryCoherence(kind, entry)
  requireConsistentWinner(kind, entry)

  return {
    kind: 'rule',
    label: kind,
    from: entry.winner.because,
    ruleId: entry.winner.rule_id,
    matched: entry.matched.map((candidate) => ({
      rule_id: candidate.rule_id,
      scope: candidate.scope,
      priority: candidate.priority,
      because: candidate.because,
      won: candidate.won,
    })),
    ruleSetVersion: entry.ruleSetVersion,
    ...(entry.winner.value === undefined
      ? {}
      : { value: entry.winner.value, unit: 'ratio' }),
  }
}

/**
 * The evidence entry under an evidence key must BE that kind: a `classification_source`
 * entry carrying an `ot_rule` winner must never render under the wrong label. The
 * entry's rule-set version must also be a positive safe integer — a version of zero,
 * a fraction or `undefined` is not a version any activation produced.
 */
function requireRuleEntryCoherence(kind: RuleEvidenceKind, entry: LocalRuleEvidenceEntry): void {
  if (entry.winner.kind !== kind) {
    throw new ClassificationTraceBuildViolation(
      `classification trace: the ${kind} evidence entry carries a winner of kind ` +
        `${entry.winner.kind}; a rule step must be built from a ${kind} winner.`,
    )
  }
  if (!Number.isSafeInteger(entry.ruleSetVersion) || entry.ruleSetVersion <= 0) {
    throw new ClassificationTraceBuildViolation(
      `classification trace: the ${kind} evidence entry's ruleSetVersion is ` +
        `${entry.ruleSetVersion} — it must be a positive safe integer (spec §2.10).`,
    )
  }
}

/** Exactly one winner, and the step's winner names it (spec §2.10's superRefine). */
function requireConsistentWinner(kind: RuleEvidenceKind, entry: LocalRuleEvidenceEntry): void {
  const winners = entry.matched.filter((candidate) => candidate.won)
  if (winners.length !== 1) {
    throw new ClassificationTraceBuildViolation(
      `classification trace: the ${kind} rule step has ${winners.length} winning ` +
        'candidates; exactly one must win (spec §2.10).',
    )
  }
  if (winners[0]!.rule_id !== entry.winner.rule_id) {
    throw new ClassificationTraceBuildViolation(
      `classification trace: the ${kind} rule step's winner ` +
        `${winners[0]!.rule_id} disagrees with its ruleId ${entry.winner.rule_id}.`,
    )
  }
}

/** `formula` — the identity branch the first pass actually applied, in integer seconds. */
// T-1 reads the input, formula, split and authorisation strings below into Arabic hours
// by exact pattern (`app/src/api/classification-trace-text.ts`); a changed wording falls
// back to raw text there, so change both together.
function formulaStep(input: ClassificationTraceInputShape): ClassificationTraceStep {
  const row = input.dayClassification
  const { basic, overtime, restDay, holiday, phAllowance } = input.firstPass.buckets
  const actual = input.firstPass.actualSeconds

  switch (row.roster_day_kind) {
    case 'work':
      return formula(
        `basic = MIN(A=${actual}, R=${row.roster_seconds}) = ${basic}; ` +
          `overtime = MAX(A − R, 0) = ${overtime}`,
      )
    case 'rest':
      return formula(`rest_day = A = ${restDay}`)
    case 'public_holiday':
      return formula(
        `holiday = A = ${holiday}` +
          (phAllowance > 0 ? `; ph_allowance = R = ${phAllowance}` : ''),
      )
    case 'unassigned':
      if (row.standard_day_applied) {
        return formula(
          `basic = MIN(A=${actual}, standard_day) = ${basic}; ` +
            `overtime = MAX(A − standard_day, 0) = ${overtime}`,
        )
      }
      return formula(
        `rest_day = A = ${restDay} (no roster cover and no standard day — BR-20 not applied)`,
      )
  }
}

function formula(expr: string): ClassificationTraceStep {
  return { kind: 'formula', label: 'formula', from: 'spec §2.2', expr }
}

/** `split` — the default and chosen bucket sources, and the decision that chose. */
function splitStep(
  input: ClassificationTraceInputShape,
  split: LocalMidnightPhSplitResult,
): ClassificationTraceStep {
  const row = input.dayClassification
  const chosenSource = row.midnight_split_source
  if (chosenSource === null) {
    throw new ClassificationTraceBuildViolation(
      'classification trace: a midnight split was computed but the row carries no ' +
        'midnight_split_source; the chosen source cannot be named (spec §2.3).',
    )
  }

  const from =
    row.midnight_decision_id !== null
      ? `midnight_ph_decision#${row.midnight_decision_id}`
      : `midnight_ph_rule#${input.rules.midnight_ph.winner.rule_id} (default ${split.defaultSource})`

  const chosen = chosenSource === 'overtime_first' ? split.overtimeFirst : split.basicFirst

  return {
    kind: 'split',
    label: 'split',
    from,
    defaultSource: split.defaultSource,
    chosenSource,
    ruleId: input.rules.midnight_ph.winner.rule_id,
    expr:
      `first_pass ${distribution(split.firstPass.buckets)} → ` +
      `${chosenSource} ${distribution(chosen)}`,
  }
}

/** `authorisation` — the cover (or the exemption), the policy, the integer-second split. */
function authorisationStep(authorisation: LocalAuthorisationSplit): ClassificationTraceStep {
  const from =
    authorisation.authorisationId !== null
      ? `overtime_authorization#${authorisation.authorisationId}`
      : authorisation.policyNote === 'gate_off_before_effective_date'
        ? `exemption: ${authorisation.policyNote}`
        : `no cover (policy=${authorisation.policy}${
            authorisation.policyNote === null ? '' : `, note=${authorisation.policyNote}`
          })`

  return {
    kind: 'authorisation',
    label: 'authorisation',
    from,
    value: String(authorisation.authorisedSeconds),
    unit: 's',
    expr:
      `policy=${authorisation.policy}; note=${authorisation.policyNote ?? 'none'}; ` +
      `authorised=${authorisation.authorisedSeconds}s; ` +
      `unauthorised=${authorisation.unauthorisedSeconds}s`,
  }
}

/**
 * `output` — the final row's five buckets in seconds with their decimal-hour strings,
 * plus the qualifying / standard-day / source / split facts. No JOD, no rate: the
 * classification has never priced anything.
 */
function outputStep(input: ClassificationTraceInputShape): ClassificationTraceStep {
  const row = input.dayClassification
  const payload = {
    actual: amount(row.actual_seconds),
    basic: amount(row.basic_seconds),
    overtime: amount(row.overtime_seconds),
    rest_day: amount(row.rest_day_seconds),
    holiday: amount(row.holiday_seconds),
    ph_allowance: amount(row.ph_allowance_seconds),
    qualifies_as_worked_day: row.qualifies_as_worked_day,
    standard_day_applied: row.standard_day_applied,
    classification_source: row.classification_source,
    midnight_split_applied: row.midnight_split_applied,
  }

  return {
    kind: 'output',
    label: 'output',
    from: `day_classification#${row.id}`,
    value: JSON.stringify(payload),
  }
}

/** A bucket as `{seconds, hours}` — hours via `Hours.toDecimalHours().toString()`. */
function amount(seconds: number): { seconds: number; hours: string } {
  return { seconds, hours: Hours.fromSeconds(seconds).toDecimalHours().toString() }
}

/** A bucket distribution, said in integer seconds (never a JOD value). */
function distribution(buckets: BucketDistribution): string {
  return (
    `{basic:${buckets.basic}, overtime:${buckets.overtime}, restDay:${buckets.restDay}, ` +
    `holiday:${buckets.holiday}, phAllowance:${buckets.phAllowance}}`
  )
}

/**
 * The continuity and source-consistency guard (PRD-INV-1, spec §2.10). Every
 * quantity is a non-negative safe integer of seconds; the first pass sums to its own
 * actual seconds and so does the final row (each EXCLUDING the PH allowance, exactly
 * as the bucket contract defines continuity); the two passes agree on the day's
 * actual seconds; and the separately-passed source ids agree with the row / the
 * authorisation when both exist. Anything else is a local descriptive throw.
 */
function assertConsistentInput(input: ClassificationTraceInputShape): void {
  const row = input.dayClassification
  const firstPass = input.firstPass

  assertSeconds('firstPass.actualSeconds', firstPass.actualSeconds)
  assertSeconds('firstPass.buckets.basic', firstPass.buckets.basic)
  assertSeconds('firstPass.buckets.overtime', firstPass.buckets.overtime)
  assertSeconds('firstPass.buckets.restDay', firstPass.buckets.restDay)
  assertSeconds('firstPass.buckets.holiday', firstPass.buckets.holiday)
  assertSeconds('firstPass.buckets.phAllowance', firstPass.buckets.phAllowance)

  const firstPassSum =
    firstPass.buckets.basic +
    firstPass.buckets.overtime +
    firstPass.buckets.restDay +
    firstPass.buckets.holiday
  if (firstPassSum !== firstPass.actualSeconds) {
    throw new ClassificationTraceBuildViolation(
      `classification trace: the first pass's basic + overtime + restDay + holiday = ` +
        `${firstPassSum} but its actualSeconds = ${firstPass.actualSeconds} ` +
        '(BR-1 continuity excludes the PH allowance; PRD-INV-1).',
    )
  }

  assertSeconds('day_classification.actual_seconds', row.actual_seconds)
  assertSeconds('day_classification.basic_seconds', row.basic_seconds)
  assertSeconds('day_classification.overtime_seconds', row.overtime_seconds)
  assertSeconds('day_classification.rest_day_seconds', row.rest_day_seconds)
  assertSeconds('day_classification.holiday_seconds', row.holiday_seconds)
  assertSeconds('day_classification.ph_allowance_seconds', row.ph_allowance_seconds)
  assertSeconds('day_classification.authorised_overtime_seconds', row.authorised_overtime_seconds)
  assertSeconds(
    'day_classification.unauthorised_overtime_seconds',
    row.unauthorised_overtime_seconds,
  )

  const rowSum =
    row.basic_seconds + row.overtime_seconds + row.rest_day_seconds + row.holiday_seconds
  if (rowSum !== row.actual_seconds) {
    throw new ClassificationTraceBuildViolation(
      `classification trace: the row's basic + overtime + rest_day + holiday = ` +
        `${rowSum} but its actual_seconds = ${row.actual_seconds} ` +
        '(the persisted continuity excludes the PH allowance; PRD-INV-1).',
    )
  }

  if (row.actual_seconds !== firstPass.actualSeconds) {
    throw new ClassificationTraceBuildViolation(
      `classification trace: the row's actual_seconds ${row.actual_seconds} disagrees ` +
        `with the first pass's actualSeconds ${firstPass.actualSeconds}; the passes ` +
        'redistribute seconds, never change the day total.',
    )
  }

  assertRosterSemantics(row)
  assertSourceIds(input)
  assertResolvedMultipliersConsistency(input)
  assertMidnightSplitConsistency(input)
  assertAuthorisationConsistency(input)
}

/** The trace's `from` subjects must be the rows the values were actually read from. */
function assertSourceIds(input: ClassificationTraceInputShape): void {
  const row = input.dayClassification
  if (input.sources.attendanceRecordId !== row.attendance_record_id) {
    throw new ClassificationTraceBuildViolation(
      `classification trace: sources.attendanceRecordId ${input.sources.attendanceRecordId} ` +
        `disagrees with the row's attendance_record_id ${row.attendance_record_id}.`,
    )
  }
}

/**
 * The row's stored multipliers ARE the separately-supplied resolution: the same
 * structural object, the three rule ids the evidence winners name, and the row's
 * `rule_set_version` on every one of the seven evidence entries. A mismatch would let
 * the trace say one rule won while the row stored another.
 */
function assertResolvedMultipliersConsistency(input: ClassificationTraceInputShape): void {
  const row = input.dayClassification
  if (!deepEqual(input.resolvedMultipliers, row.resolved_multipliers)) {
    throw new ClassificationTraceBuildViolation(
      'classification trace: the supplied resolvedMultipliers do not match the row\'s ' +
        'resolved_multipliers; the stored winners and the traced winners must be one set.',
    )
  }

  const stored = input.resolvedMultipliers
  const winners = {
    ot_rule: input.rules.ot_rule.winner.rule_id,
    rest_day_multiplier: input.rules.rest_day_multiplier.winner.rule_id,
    ph_multiplier: input.rules.ph_multiplier.winner.rule_id,
  } as const
  const pairs = [
    ['ot_rule', stored.ot],
    ['rest_day_multiplier', stored.rest_day],
    ['ph_multiplier', stored.ph],
  ] as const
  for (const [kind, resolved] of pairs) {
    if (resolved === undefined || resolved.rule_id !== winners[kind]) {
      throw new ClassificationTraceBuildViolation(
        `classification trace: resolved_multipliers.${kind} names ` +
          `${resolved?.rule_id ?? 'nothing'} but the ${kind} evidence winner is ` +
          `${winners[kind]} (spec §2.6).`,
      )
    }
  }

  for (const kind of RULE_EVIDENCE_ORDER) {
    const version = input.rules[kind].ruleSetVersion
    if (version !== row.rule_set_version) {
      throw new ClassificationTraceBuildViolation(
        `classification trace: the ${kind} evidence ran against rule-set version ` +
          `${version} but the row is version ${row.rule_set_version} (spec §2.10).`,
      )
    }
  }
}

/**
 * The optional midnight split must be the row's stored one: applied exactly when the
 * split was computed, its chosen source present, and the row's five buckets EXACTLY
 * the selected candidate distribution. With no split, the row must say so — not
 * applied, no source and no decision. `split.firstPass` is the day's own first pass.
 */
function assertMidnightSplitConsistency(input: ClassificationTraceInputShape): void {
  const row = input.dayClassification
  const split = input.midnightSplit

  if (split === null) {
    if (row.midnight_split_applied !== false) {
      throw new ClassificationTraceBuildViolation(
        'classification trace: no midnight split was supplied but the row is marked ' +
          'midnight_split_applied; the split step would be silently dropped.',
      )
    }
    if (row.midnight_split_source !== null) {
      throw new ClassificationTraceBuildViolation(
        `classification trace: no midnight split was supplied but the row carries ` +
          `midnight_split_source=${row.midnight_split_source} (spec §2.3).`,
      )
    }
    if (row.midnight_decision_id !== null) {
      throw new ClassificationTraceBuildViolation(
        `classification trace: no midnight split was supplied but the row names decision ` +
          `${row.midnight_decision_id}; a decision implies a split (spec §2.3).`,
      )
    }
    return
  }

  if (row.midnight_split_applied !== true) {
    throw new ClassificationTraceBuildViolation(
      'classification trace: a midnight split was computed but the row is not marked ' +
        'midnight_split_applied; the split step would render for a split that did not happen.',
    )
  }

  const chosenSource = row.midnight_split_source
  if (chosenSource === null) {
    throw new ClassificationTraceBuildViolation(
      'classification trace: a midnight split was computed but the row carries no ' +
        'midnight_split_source; the chosen source cannot be named (spec §2.3).',
    )
  }

  const selected = chosenSource === 'overtime_first' ? split.overtimeFirst : split.basicFirst
  const rowBuckets: BucketDistribution = {
    basic: row.basic_seconds,
    overtime: row.overtime_seconds,
    restDay: row.rest_day_seconds,
    holiday: row.holiday_seconds,
    phAllowance: row.ph_allowance_seconds,
  }
  if (!deepEqual(selected, rowBuckets)) {
    throw new ClassificationTraceBuildViolation(
      `classification trace: the row's buckets ${distribution(rowBuckets)} do not equal ` +
        `the chosen ${chosenSource} candidate ${distribution(selected)}; the stored row ` +
        'and the split that supposedly produced it disagree (spec §2.3).',
    )
  }

  if (!deepEqual(split.firstPass, input.firstPass)) {
    throw new ClassificationTraceBuildViolation(
      'classification trace: the supplied midnight split carries its own firstPass that ' +
        'differs from the separately supplied firstPass; the split must redistribute THAT ' +
        'day (spec §2.3).',
    )
  }
}

/**
 * The optional authorisation must partition the row's overtime: the two halves sum to
 * `overtime_seconds` and match the row's authorised/unauthorised columns exactly, and
 * the source id is the cover's id (including the both-null no-cover case). With no
 * authorisation the row must be wholly unauthorised-by-absence: both columns zero and
 * no source id.
 */
function assertAuthorisationConsistency(input: ClassificationTraceInputShape): void {
  const row = input.dayClassification
  const authorisation = input.authorisation

  if (authorisation === null) {
    if (row.authorised_overtime_seconds !== 0 || row.unauthorised_overtime_seconds !== 0) {
      throw new ClassificationTraceBuildViolation(
        `classification trace: no authorisation was supplied but the row carries ` +
          `authorised=${row.authorised_overtime_seconds}s / ` +
          `unauthorised=${row.unauthorised_overtime_seconds}s; the split would be ` +
          'silently dropped (spec §2.4).',
      )
    }
    if (input.sources.overtimeAuthorizationId !== null) {
      throw new ClassificationTraceBuildViolation(
        `classification trace: no authorisation was supplied but ` +
          `sources.overtimeAuthorizationId=${input.sources.overtimeAuthorizationId}; the ` +
          'row and its sources must agree that no cover applied (spec §2.4).',
      )
    }
    return
  }

  assertSeconds('authorisation.authorisedSeconds', authorisation.authorisedSeconds)
  assertSeconds('authorisation.unauthorisedSeconds', authorisation.unauthorisedSeconds)

  const sum = authorisation.authorisedSeconds + authorisation.unauthorisedSeconds
  if (sum !== row.overtime_seconds) {
    throw new ClassificationTraceBuildViolation(
      `classification trace: the authorisation's authorised ${authorisation.authorisedSeconds}s ` +
        `+ unauthorised ${authorisation.unauthorisedSeconds}s = ${sum} but the row's ` +
        `overtime_seconds = ${row.overtime_seconds}; the split must partition the overtime ` +
        '(spec §2.4).',
    )
  }
  if (authorisation.authorisedSeconds !== row.authorised_overtime_seconds) {
    throw new ClassificationTraceBuildViolation(
      `classification trace: the authorisation's authorised ${authorisation.authorisedSeconds}s ` +
        `disagrees with the row's authorised_overtime_seconds ${row.authorised_overtime_seconds}.`,
    )
  }
  if (authorisation.unauthorisedSeconds !== row.unauthorised_overtime_seconds) {
    throw new ClassificationTraceBuildViolation(
      `classification trace: the authorisation's unauthorised ` +
        `${authorisation.unauthorisedSeconds}s disagrees with the row's ` +
        `unauthorised_overtime_seconds ${row.unauthorised_overtime_seconds}.`,
    )
  }
  if (input.sources.overtimeAuthorizationId !== authorisation.authorisationId) {
    throw new ClassificationTraceBuildViolation(
      `classification trace: sources.overtimeAuthorizationId ` +
        `${input.sources.overtimeAuthorizationId ?? 'null'} disagrees with the ` +
        `authorisation's id ${authorisation.authorisationId ?? 'null'} (spec §2.10).`,
    )
  }

  assertAuthorisationNoteCoherence(authorisation)
}

/**
 * The note, the cover id and the authorised/unauthorised outcome must tell one story,
 * one the landed T06 service actually tells (spec §2.4). A cover that leaves overtime
 * unauthorised can only be a ceiling exhausted; a live cover that authorises all of it
 * carries no note; and exemption notes carry neither a cover id nor unauthorised seconds.
 * Under `required_above_threshold`, the contract-month free allowance remains authorised
 * even when no cover exists for the excess, so `no_authorisation` may coexist with
 * authorised seconds only for that policy.
 */
function assertAuthorisationNoteCoherence(authorisation: LocalAuthorisationSplit): void {
  const { authorisationId: id, policyNote: note, authorisedSeconds: authorised } = authorisation
  const unauthorised = authorisation.unauthorisedSeconds

  if (id !== null && unauthorised > 0 && note !== 'ceiling_exhausted') {
    throw new ClassificationTraceBuildViolation(
      `classification trace: cover ${id} leaves ${unauthorised}s unauthorised but the ` +
        `policy note is ${note ?? 'null'}; a partially authorising cover can only be ` +
        'ceiling_exhausted (spec §2.4).',
    )
  }

  if (id !== null && unauthorised === 0 && note !== null) {
    throw new ClassificationTraceBuildViolation(
      `classification trace: cover ${id} authorises all the overtime but carries policy ` +
        `note ${note}; a fully authorising cover has no note (spec §2.4).`,
    )
  }

  if (id !== null && (note === 'no_authorisation' || note === 'contract_not_eligible')) {
    throw new ClassificationTraceBuildViolation(
      `classification trace: policy note ${note} reports that no cover applied but names ` +
        `cover ${id} (spec §2.4).`,
    )
  }

  if (note === 'contract_not_eligible' && authorised !== 0) {
    throw new ClassificationTraceBuildViolation(
      `classification trace: a contract_not_eligible outcome cannot authorise ` +
        `${authorised}s (spec §2.4).`,
    )
  }

  if (
    note === 'no_authorisation' &&
    (authorisation.policy === 'required' || unauthorised === 0) &&
    authorised !== 0
  ) {
    throw new ClassificationTraceBuildViolation(
      `classification trace: policy ${authorisation.policy} with note no_authorisation ` +
        `cannot authorise ${authorised}s in this outcome (spec §2.4).`,
    )
  }

  if (
    (note === 'gate_off_before_effective_date' ||
      note === 'department_not_required' ||
      note === 'below_threshold') &&
    (unauthorised !== 0 || id !== null)
  ) {
    throw new ClassificationTraceBuildViolation(
      `classification trace: policy note ${note} must leave nothing unauthorised and name ` +
        `no cover, but carried unauthorised=${unauthorised}s / id=${id ?? 'null'} (spec §2.4).`,
    )
  }
}

/** The row's roster kind and seconds must agree with the phase-2 cover split. */
function assertRosterSemantics(row: DayClassificationRow): void {
  const seconds = row.roster_seconds
  if (seconds !== null) assertSeconds('day_classification.roster_seconds', seconds)

  const valid =
    (row.roster_day_kind === 'work' && seconds !== null && seconds > 0) ||
    (row.roster_day_kind === 'public_holiday' && seconds !== null && seconds > 0) ||
    (row.roster_day_kind === 'rest' && seconds === 0) ||
    (row.roster_day_kind === 'unassigned' && seconds === null)
  if (!valid) {
    throw new ClassificationTraceBuildViolation(
      `classification trace: roster_day_kind=${row.roster_day_kind} with ` +
        `roster_seconds=${String(seconds)} contradicts the phase-2 cover split — work ` +
        'and public_holiday covers are positive, a rest cover is zero and an ' +
        'unassigned date is null (PD-349, PRD-INV-22).',
    )
  }
}

/** Every duration is a non-negative safe integer number of seconds (CONVENTIONS §3). */
function assertSeconds(name: string, value: number): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new ClassificationTraceBuildViolation(
      `classification trace: ${name} is ${value} — every duration must be a ` +
        'non-negative safe integer number of seconds (CONVENTIONS §3).',
    )
  }
}

/**
 * A structural deep equality for the JSON-shaped values the trace compares — plain
 * objects, arrays and primitives. Deliberately NOT `JSON.stringify` equality: key
 * order is not part of any of these values, and a helper that depended on it would
 * report two equal records as different for having been built in another order.
 */
function deepEqual(left: unknown, right: unknown): boolean {
  if (left === right) return true

  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
      return false
    }
    return left.every((value, index) => deepEqual(value, right[index]))
  }

  if (left !== null && right !== null && typeof left === 'object' && typeof right === 'object') {
    const leftRecord = left as Record<string, unknown>
    const rightRecord = right as Record<string, unknown>
    const leftKeys = Object.keys(leftRecord)
    const rightKeys = Object.keys(rightRecord)
    if (leftKeys.length !== rightKeys.length) return false
    return leftKeys.every(
      (key) =>
        Object.prototype.hasOwnProperty.call(rightRecord, key) &&
        deepEqual(leftRecord[key], rightRecord[key]),
    )
  }

  return false
}
