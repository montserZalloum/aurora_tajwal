import {
  SCOPE_NAME_BY_LEVEL,
  otRuleParameters,
  phMultiplierParameters,
  qualifyingDayParameters,
  restDayMultiplierParameters,
  type MatchedRule,
  type ResolvedMultipliers,
  type ResolvedRule,
  type TargetingSubject,
} from '@tajwal/contracts'
import type {
  ExplainableResolution,
  ExplainableResolver,
  RuleMatchEvidence,
} from '../../kernel/rules/index.js'

/**
 * P4-T07 — multiplier resolution and the qualifying-day verdict (spec §2.6, BR-2,
 * BR-25, D4, D5).
 *
 * For one subject on `entryDate` this pass resolves the four rule kinds the
 * classification records — `ot_rule`, `rest_day_multiplier`, `ph_multiplier` and
 * `qualifying_day` — through the phase-0 `ExplainableResolver` it is HANDED, never a
 * resolver of its own and never a direct rule query. The four resolutions are
 * independent, so they run CONCURRENTLY; nothing here mutates shared state, so the
 * concurrency changes no resolver semantics.
 *
 * NOTHING IS PRICED. `ot.value` is the winner's `basic_hourly` RATIO STRING (the
 * landed template's bucket-side convention the D4 spec documents and the tests
 * assert), `rest_day.value` / `ph.value` are the winner's `multiplier`; the
 * dinar-denominated `ot_rule` parameters (`premium_flat_hourly`, the manuals) are
 * phase 5's and never cross this module (the dependency law).
 *
 * THE WINNER'S MERGED PARAMETERS ARE PARSED WITH THE STRICT TEMPLATE SCHEMAS. A
 * resolution whose parameters do not satisfy its own template is a defect, not a
 * value to guess at, so each merged `parameters` object is passed through
 * `otRuleParameters` / `restDayMultiplierParameters` / `phMultiplierParameters` /
 * `qualifyingDayParameters` before any field is read.
 *
 * THE EVIDENCE IS THE RESOLVER'S OWN. `resolution.matched` already carries every
 * targeting-matched candidate in the resolver's deterministic order
 * (`scope_level DESC, priority DESC, rule_id ASC`) with its integer `priority` and
 * nonempty `because`. This pass maps it field-for-field, requires EXACTLY ONE
 * winner that is `resolution.rule.id`, and carries the resolution's own
 * `step.ruleSetVersion`; an inconsistent or missing winner is a local throw, never a
 * default or an invented candidate.
 *
 * THE QUALIFYING VERDICT follows the landed `qualifying_day` contract,
 * `rule = 'any_basic_hours'`: true iff the day has basic seconds. The
 * not-yet-landed `min_hours_threshold` variant (DD-3) is DELIBERATELY NOT invented.
 *
 * IT NEVER IMPORTS THE CLASSIFICATION BARREL — runtime OR type-only. The
 * `classification/index.ts -> multipliers.ts -> classification/index.ts` graph would
 * be the structural barrel cycle P4-T04/T05/T06 kept out of their modules, so the
 * local structural shapes below mirror the barrel's public
 * `MultiplierResolution` / `MultiplierResolver`; the barrel's unchanged factory
 * return annotation is the compatibility check.
 */

/** One resolved kind's audit evidence — structurally the barrel's `ClassificationRuleEvidenceEntry`. */
export type MultiplierRuleEvidenceEntryShape = {
  winner: ResolvedRule
  matched: MatchedRule[]
  ruleSetVersion: number
}

/** The four kinds T07 resolves in one pass — structurally the barrel's `MultiplierRuleEvidence`. */
export type MultiplierRuleEvidenceShape = {
  ot_rule: MultiplierRuleEvidenceEntryShape
  rest_day_multiplier: MultiplierRuleEvidenceEntryShape
  ph_multiplier: MultiplierRuleEvidenceEntryShape
  qualifying_day: MultiplierRuleEvidenceEntryShape
}

/** Structurally the barrel's public `MultiplierResolution` (spec §2.6). */
export type MultiplierResolutionShape = {
  multipliers: ResolvedMultipliers
  qualifiesAsWorkedDay: boolean
  evidence: MultiplierRuleEvidenceShape
}

/** The resolver's shape, declared locally to avoid the barrel cycle. */
export type MultiplierResolverShape = {
  resolve(
    subject: TargetingSubject,
    entryDate: string,
    basicSeconds: number,
    resolver: ExplainableResolver,
  ): Promise<MultiplierResolutionShape>
}

/**
 * A defect in the resolution input or in the resolver's response, never data. The
 * invalid `basicSeconds`, the evidence with no winner or more than one, a winner that
 * disagrees with `resolution.rule`, and a missing rule-set version are all this
 * class; it stays module-local so no public error code is invented.
 */
export class MultiplierResolutionViolation extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'MultiplierResolutionViolation'
  }
}

export function buildMultiplierResolver(): MultiplierResolverShape {
  return {
    async resolve(
      subject: TargetingSubject,
      entryDate: string,
      basicSeconds: number,
      resolver: ExplainableResolver,
    ): Promise<MultiplierResolutionShape> {
      assertBasicSeconds(basicSeconds)

      // The four kinds are independent; resolve them in one pass. `Promise.all` runs
      // them concurrently without changing what any single resolution returns.
      const [ot, restDay, ph, qualifying] = await Promise.all([
        resolver.resolve('ot_rule', subject, entryDate),
        resolver.resolve('rest_day_multiplier', subject, entryDate),
        resolver.resolve('ph_multiplier', subject, entryDate),
        resolver.resolve('qualifying_day', subject, entryDate),
      ])

      // The injected resolver must return the kind that was asked for, checked BEFORE
      // any parameter is parsed against that kind's template.
      requireKind(ot, 'ot_rule')
      requireKind(restDay, 'rest_day_multiplier')
      requireKind(ph, 'ph_multiplier')
      requireKind(qualifying, 'qualifying_day')

      // Parse against each winner's OWN strict template schema before reading a field.
      const otParameters = otRuleParameters.parse(ot.parameters)
      const restDayParameters = restDayMultiplierParameters.parse(restDay.parameters)
      const phParameters = phMultiplierParameters.parse(ph.parameters)
      const qualifyingParameters = qualifyingDayParameters.parse(qualifying.parameters)

      // The stored winners carry the ratio, never a dinar amount: `ot_rule.basic_hourly`
      // is the landed bucket-side value (D4's documented convention), and the
      // multipliers are the ratios themselves.
      const otEntry = evidenceEntry(ot, otParameters.basic_hourly)
      const restDayEntry = evidenceEntry(restDay, restDayParameters.multiplier)
      const phEntry = evidenceEntry(ph, phParameters.multiplier)
      const qualifyingEntry = evidenceEntry(qualifying, undefined)

      const multipliers: ResolvedMultipliers = {
        ot: otEntry.winner,
        rest_day: restDayEntry.winner,
        ph: phEntry.winner,
      }

      return {
        multipliers,
        qualifiesAsWorkedDay: qualifiesAsWorkedDay(qualifyingParameters, basicSeconds),
        evidence: {
          ot_rule: otEntry,
          rest_day_multiplier: restDayEntry,
          ph_multiplier: phEntry,
          qualifying_day: qualifyingEntry,
        },
      }
    },
  }
}

/**
 * The resolver's response must carry the kind that was requested. An injected resolver
 * that returned another kind would otherwise have its `parameters` parsed against the
 * wrong template and its evidence silently mislabelled (an `ot_rule` ratio reported as
 * a `rest_day_multiplier`), so this is checked before any parse or map.
 */
function requireKind(resolution: ExplainableResolution, expectedKind: string): void {
  if (resolution.rule.kind !== expectedKind) {
    throw new MultiplierResolutionViolation(
      `multiplier resolution: the resolver returned kind ${resolution.rule.kind} for the ` +
        `requested ${expectedKind}; the response cannot be parsed or mapped.`,
    )
  }
}

/**
 * The winner evidence for one resolution: the `ResolvedRule` the row stores (with the
 * kind's ratio `value` when it has one), every candidate in resolver order, and the
 * rule-set version the resolution ran against. Throws on a missing/multiple winner, a
 * winner that disagrees with `resolution.rule.id`, or a version the resolver did not
 * supply — the three ways the evidence would be invented rather than carried.
 */
function evidenceEntry(
  resolution: ExplainableResolution,
  value: string | undefined,
): MultiplierRuleEvidenceEntryShape {
  const winner = winnerOf(resolution)

  if (resolution.step.ruleSetVersion === undefined) {
    throw new MultiplierResolutionViolation(
      `multiplier resolution: the ${resolution.rule.kind} resolution carried no ` +
        'step.ruleSetVersion; the evidence must carry the version the rules were ' +
        'resolved against (spec §2.6), never a defaulted one.',
    )
  }

  return {
    winner: {
      rule_id: resolution.rule.id,
      kind: resolution.rule.kind,
      scope: SCOPE_NAME_BY_LEVEL[resolution.rule.scopeLevel],
      because: winner.because,
      ...(value === undefined ? {} : { value }),
    },
    matched: resolution.matched.map((candidate) => ({
      rule_id: candidate.ruleId,
      scope: candidate.scope,
      priority: candidate.priority,
      because: candidate.because,
      won: candidate.won,
    })),
    ruleSetVersion: resolution.step.ruleSetVersion,
  }
}

/** Exactly one winning candidate, and it must be the resolution's own rule. */
function winnerOf(resolution: ExplainableResolution): RuleMatchEvidence {
  const winners = resolution.matched.filter((candidate) => candidate.won)
  if (winners.length !== 1) {
    throw new MultiplierResolutionViolation(
      `multiplier resolution: the ${resolution.rule.kind} resolution named ` +
        `${winners.length} winners; exactly one candidate must win (spec §2.10).`,
    )
  }
  const winner = winners[0]!
  if (winner.ruleId !== resolution.rule.id) {
    throw new MultiplierResolutionViolation(
      `multiplier resolution: the ${resolution.rule.kind} evidence's winner ` +
        `${winner.ruleId} disagrees with the resolution's rule ${resolution.rule.id}.`,
    )
  }
  return winner
}

/**
 * `qualifying_day.rule = 'any_basic_hours'` (the landed default): a day qualifies as
 * worked iff it has basic seconds. The `min_hours_threshold` variant (DD-3) is not
 * landed, so it is not implemented here.
 */
function qualifiesAsWorkedDay(
  parameters: { rule: 'any_basic_hours' },
  basicSeconds: number,
): boolean {
  switch (parameters.rule) {
    case 'any_basic_hours':
      return basicSeconds > 0
    default: {
      const exhaustive: never = parameters.rule
      throw new MultiplierResolutionViolation(
        `multiplier resolution: unsupported qualifying_day rule ${String(exhaustive)}`,
      )
    }
  }
}

/** A duration is a non-negative safe integer number of seconds (CONVENTIONS §3). */
function assertBasicSeconds(basicSeconds: number): void {
  if (!Number.isSafeInteger(basicSeconds) || basicSeconds < 0) {
    throw new MultiplierResolutionViolation(
      `multiplier resolution: basicSeconds is ${basicSeconds} — it must be a ` +
        'non-negative safe integer number of seconds (CONVENTIONS §3).',
    )
  }
}
