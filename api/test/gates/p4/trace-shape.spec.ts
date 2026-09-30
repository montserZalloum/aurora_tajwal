import { SCOPE_LEVELS, SCOPE_NAME_BY_LEVEL, type TargetingSubject } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import type {
  DayClassificationRow,
  FirstPassResult,
  ResolvedMultipliers,
} from '@tajwal/contracts'
import { seedRuleTemplates, templateId } from '../../../db/seed/templates.js'
import { createResolver, type ExplainableResolution } from '../../../src/kernel/rules/index.js'
import {
  createClassificationTraceBuilder,
  type AuthorisationSplit,
  type ClassificationRuleEvidence,
  type ClassificationRuleEvidenceEntry,
  type ClassificationTraceInput,
  type ClassificationTraceSources,
  type MidnightPhSplitResult,
} from '../../../src/operations/classification/index.js'
import { activateSeededRuleSet, seedDraftRuleSet } from '../../fixtures/p0/index.js'
import {
  seedContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'

/**
 * `gate.md` §2, `gates/p4/trace-shape.spec.ts` (revised for P4-FIX-03/04):
 *
 *   > the classification trace has the step kinds of `spec.md` §2.10 in order; `from` strings
 *   > name the source rows (`attendance_record#…`, `pattern_day` / `transition_day_override#…`,
 *   > `overtime_authorization#…`); `GET /traces/{id}` returns it; the frontend adapter maps
 *   > every kind onto a `TraceStep.layer`.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `createClassificationTraceBuilder()` throws
 *   `owedBy('ClassificationTraceBuilder', 'P4-T07')`.
 * - **Reaches the writer.** T07's builder produces the steps; this file builds the INPUT
 *   subjects, and its seven-kind `rules` evidence is BUILT FROM the real resolver result
 *   (`createResolver().resolve(...).matched`), never an invented single-winner entry.
 * - **Golden not from the SUT.** the authored rule ids/scopes/priorities and the resolver's own
 *   `matched` order; spec §2.10's `from` vocabulary.
 * - **Negative control is reachable.** `ot_rule` has three candidates (person/site/system), so
 *   a rule step that collapsed to one candidate fails.
 * - **Pins sourced.** spec §2.10, FIX-04's seven-kind `ClassificationRuleEvidence`.
 * - **Tenancy probe: N/A.** No route.
 */

const HOUR = 3600
const ATTENDANCE_RECORD_ID = 'ATR-P4-TRACE'
const TRANSITION_ID = 'TDO-P4-TRACE'
const AUTH_ID = 'AUTH-P4-TRACE'
const DECISION_ID = 'MPD-P4-TRACE'
const DATE = '2026-05-14'

const RULE_IDS = {
  classification_source: 'RULE-CS-TRACE',
  midnight_ph: 'RULE-MP-TRACE',
  ot_authorization: 'RULE-OTA-TRACE',
  ot_rule_person: 'RULE-OT-PERSON-TRACE',
  ot_rule_site: 'RULE-OT-SITE-TRACE',
  ot_rule_system: 'RULE-OT-SYSTEM-TRACE',
  rest_day_multiplier: 'RULE-REST-TRACE',
  ph_multiplier: 'RULE-PH-TRACE',
  qualifying_day: 'RULE-QUALIFY-TRACE',
} as const

type World = {
  legalEntityId: string
  subject: TargetingSubject
  rules: ClassificationRuleEvidence
  resolvedMultipliers: ResolvedMultipliers
}

/** Maps the REAL resolver evidence (`ExplainableResolution.matched`) into §2.10 evidence. */
function evidenceOf(resolution: ExplainableResolution): ClassificationRuleEvidenceEntry {
  const winnerMatch = resolution.matched.find((candidate) => candidate.won)
  if (!winnerMatch) throw new Error('the resolver returned no winning candidate')
  return {
    winner: {
      rule_id: resolution.rule.id,
      kind: resolution.rule.kind,
      scope: SCOPE_NAME_BY_LEVEL[resolution.rule.scopeLevel],
      because: winnerMatch.because,
    },
    matched: resolution.matched.map((candidate) => ({
      rule_id: candidate.ruleId,
      scope: candidate.scope,
      priority: candidate.priority,
      because: candidate.because,
      won: candidate.won,
    })),
    ruleSetVersion: resolution.step.ruleSetVersion ?? 1,
  }
}

async function seedTraceWorld(): Promise<World> {
  const org = await seedOrgFixture()
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
  const person = await seedPersonFixture({ n: 1 })
  await seedContractFixture({
    n: 1,
    personId: person.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[0],
    gradeId: lookups.gradeIds[0],
  })

  await seedRuleTemplates()
  const legalEntityTarget = { all: [{ attr: 'legal_entity' as const, op: 'eq' as const, value: 'TAJWAL' }] }
  const { id } = await seedDraftRuleSet({
    id: 'RS-P4-TRACE',
    name: 'p4 trace rules',
    rules: [
      { id: RULE_IDS.classification_source, kind: 'classification_source', targeting: legalEntityTarget, scopeLevel: SCOPE_LEVELS.system, templateId: templateId('classification_source'), parameters: { enabled: true, source: 'roster_comparison', standard_day_hours: null } },
      { id: RULE_IDS.midnight_ph, kind: 'midnight_ph', targeting: legalEntityTarget, scopeLevel: SCOPE_LEVELS.system, templateId: templateId('midnight_ph'), parameters: { enabled: true, split: 'split_at_midnight', bucket_source: 'overtime_first' } },
      { id: RULE_IDS.ot_authorization, kind: 'ot_authorization', targeting: legalEntityTarget, scopeLevel: SCOPE_LEVELS.system, templateId: templateId('ot_authorization'), parameters: { enabled: true, mode: 'required' } },
      { id: RULE_IDS.ot_rule_system, kind: 'ot_rule', targeting: legalEntityTarget, scopeLevel: SCOPE_LEVELS.system, priority: 0, templateId: templateId('ot_rule'), parameters: { enabled: true, basic_denominator: '1.0000', premium_denominator: '1.0000', basic_hourly: '1.0000', premium_flat_hourly: '1.2500' } },
      { id: RULE_IDS.ot_rule_site, kind: 'ot_rule', targeting: { all: [{ attr: 'site', op: 'eq', value: org.siteId }] }, scopeLevel: SCOPE_LEVELS.site, priority: 10, templateId: templateId('ot_rule'), parameters: { enabled: true, basic_denominator: '1.0000', premium_denominator: '1.0000', basic_hourly: '1.5000', premium_flat_hourly: '1.7500' } },
      { id: RULE_IDS.ot_rule_person, kind: 'ot_rule', targeting: { all: [{ attr: 'person', op: 'in', value: [person.id] }] }, scopeLevel: SCOPE_LEVELS.person, priority: 20, templateId: templateId('ot_rule'), parameters: { enabled: true, basic_denominator: '1.0000', premium_denominator: '1.0000', basic_hourly: '2.0000', premium_flat_hourly: '2.0000' } },
      { id: RULE_IDS.rest_day_multiplier, kind: 'rest_day_multiplier', targeting: legalEntityTarget, scopeLevel: SCOPE_LEVELS.system, templateId: templateId('rest_day_multiplier'), parameters: { enabled: true, multiplier: '1.2500' } },
      { id: RULE_IDS.ph_multiplier, kind: 'ph_multiplier', targeting: legalEntityTarget, scopeLevel: SCOPE_LEVELS.system, templateId: templateId('ph_multiplier'), parameters: { enabled: true, multiplier: '1.5000' } },
      { id: RULE_IDS.qualifying_day, kind: 'qualifying_day', targeting: legalEntityTarget, scopeLevel: SCOPE_LEVELS.system, templateId: templateId('qualifying_day'), parameters: { enabled: true, rule: 'any_basic_hours' } },
    ],
  })
  await activateSeededRuleSet(id, { effectiveFrom: '2026-01-01' })

  const subject: TargetingSubject = {
    legal_entity: 'TAJWAL',
    site: org.siteId,
    department: org.openDepartmentId,
    person_id: person.id,
    tags: [],
    date: DATE,
  }
  const resolver = createResolver()
  const [source, midnight, otauth, ot, rest, ph, qualifying] = await Promise.all([
    resolver.resolve('classification_source', subject, DATE),
    resolver.resolve('midnight_ph', subject, DATE),
    resolver.resolve('ot_authorization', subject, DATE),
    resolver.resolve('ot_rule', subject, DATE),
    resolver.resolve('rest_day_multiplier', subject, DATE),
    resolver.resolve('ph_multiplier', subject, DATE),
    resolver.resolve('qualifying_day', subject, DATE),
  ])

  const rules: ClassificationRuleEvidence = {
    classification_source: evidenceOf(source),
    midnight_ph: evidenceOf(midnight),
    ot_authorization: evidenceOf(otauth),
    ot_rule: evidenceOf(ot),
    rest_day_multiplier: evidenceOf(rest),
    ph_multiplier: evidenceOf(ph),
    qualifying_day: evidenceOf(qualifying),
  }
  const resolvedMultipliers: ResolvedMultipliers = {
    ot: rules.ot_rule.winner,
    rest_day: rules.rest_day_multiplier.winner,
    ph: rules.ph_multiplier.winner,
  }
  return { legalEntityId: org.legalEntityId, subject, rules, resolvedMultipliers }
}

const FIRST_PASS: FirstPassResult = {
  actualSeconds: 14 * HOUR,
  buckets: { basic: 12 * HOUR, overtime: 2 * HOUR, restDay: 0, holiday: 0, phAllowance: 0 },
}

const MIDNIGHT_SPLIT: MidnightPhSplitResult = {
  firstPass: FIRST_PASS,
  overtimeFirst: { basic: 8 * HOUR, overtime: 0, restDay: 0, holiday: 6 * HOUR, phAllowance: 0 },
  basicFirst: { basic: 6 * HOUR, overtime: 2 * HOUR, restDay: 0, holiday: 6 * HOUR, phAllowance: 0 },
  weightedHoursDelta: { overtime_first: '1.5000', basic_first: '-1.5000' },
  defaultSource: 'overtime_first',
}

const AUTHORISATION: AuthorisationSplit = {
  authorisedSeconds: 1 * HOUR,
  unauthorisedSeconds: 1 * HOUR,
  policy: 'required',
  policyNote: 'ceiling_exhausted',
  authorisationId: AUTH_ID,
}

const SOURCES: ClassificationTraceSources = {
  attendanceRecordId: ATTENDANCE_RECORD_ID,
  rosterSource: { kind: 'transition_day_override', id: TRANSITION_ID },
  overtimeAuthorizationId: AUTH_ID,
}

function dayRow(world: World): DayClassificationRow {
  return {
    id: 'DC-P4-TRACE',
    legal_entity_id: world.legalEntityId,
    attendance_record_id: ATTENDANCE_RECORD_ID,
    employment_contract_id: 'EMPC-P4-TRACE',
    person_id: world.subject.person_id ?? 'PRSN-P4-TRACE',
    entry_date: DATE,
    roster_seconds: 12 * HOUR,
    roster_day_kind: 'work',
    actual_seconds: 14 * HOUR,
    basic_seconds: 6 * HOUR,
    overtime_seconds: 2 * HOUR,
    rest_day_seconds: 0,
    holiday_seconds: 6 * HOUR,
    ph_allowance_seconds: 0,
    authorised_overtime_seconds: 1 * HOUR,
    unauthorised_overtime_seconds: 1 * HOUR,
    midnight_split_applied: true,
    midnight_split_source: 'basic_first',
    rule_set_id: 'RS-P4-TRACE',
    rule_set_version: 1,
    classifier_version: 1,
    trace_id: 'TR-P4-TRACE',
    classification_source: 'roster_comparison',
    standard_day_applied: false,
    qualifies_as_worked_day: true,
    resolved_multipliers: world.resolvedMultipliers,
    midnight_decision_id: DECISION_ID,
    input_hash: 'p4-trace-hash',
    computed_at: '2026-05-14T20:00:00+03:00',
    computed_by_run_id: 'CRUN-P4-TRACE',
  }
}

function inputFor(world: World): ClassificationTraceInput {
  return {
    dayClassification: dayRow(world),
    firstPass: FIRST_PASS,
    resolvedMultipliers: world.resolvedMultipliers,
    midnightSplit: MIDNIGHT_SPLIT,
    authorisation: AUTHORISATION,
    sources: SOURCES,
    rules: world.rules,
  }
}

describe('trace-shape · the classification trace steps (spec §2.10, FIX-03/04 shapes)', () => {
  it('emits the step kinds in order and names the source rows', async () => {
    const world = await seedTraceWorld()

    // RED HERE: the factory throws `owedBy('ClassificationTraceBuilder', 'P4-T07')`.
    const steps = createClassificationTraceBuilder().build(inputFor(world))

    expect(steps[0]?.kind).toBe('input')
    expect(steps.at(-1)?.kind).toBe('output')
    expect(steps.some((step) => step.kind === 'formula')).toBe(true)
    expect(steps.some((step) => step.kind === 'split')).toBe(true)
    expect(steps.some((step) => step.kind === 'authorisation')).toBe(true)

    const inputStep = steps.find((step) => step.kind === 'input')!
    expect(inputStep.from).toContain(`attendance_record#${ATTENDANCE_RECORD_ID}`)
    expect(inputStep.from).toContain(`transition_day_override#${TRANSITION_ID}`)

    const authStep = steps.find((step) => step.kind === 'authorisation')!
    expect(authStep.from).toContain(`overtime_authorization#${AUTH_ID}`)
  })

  it('emits a rule step for ALL SEVEN kinds, with consistent matched/winner/priority', async () => {
    const world = await seedTraceWorld()
    const steps = createClassificationTraceBuilder().build(inputFor(world))
    const ruleSteps = steps.filter((step) => step.kind === 'rule')
    if (ruleSteps.some((step) => step.kind !== 'rule')) throw new Error('unreachable')

    const required = [
      RULE_IDS.classification_source,
      RULE_IDS.midnight_ph,
      RULE_IDS.ot_authorization,
      RULE_IDS.ot_rule_person,
      RULE_IDS.rest_day_multiplier,
      RULE_IDS.ph_multiplier,
      RULE_IDS.qualifying_day,
    ]
    const ruleIds = ruleSteps.map((step) => (step.kind === 'rule' ? step.ruleId : '')).toSorted()
    expect(ruleIds).toEqual(required.toSorted())

    for (const step of ruleSteps) {
      if (step.kind !== 'rule') continue
      const winners = step.matched.filter((candidate) => candidate.won)
      expect(winners, `${step.ruleId}: exactly one winner`).toHaveLength(1)
      expect(step.ruleId).toBe(winners[0]?.rule_id)
      expect(step.matched.every((candidate) => Number.isInteger(candidate.priority))).toBe(true)
      expect(step.matched.every((candidate) => candidate.because.length > 0)).toBe(true)
    }

    // ot_rule carries ALL THREE candidates (person/site/system), not an invented single winner.
    const otStep = ruleSteps.find((step) => step.kind === 'rule' && step.ruleId === RULE_IDS.ot_rule_person)
    if (!otStep || otStep.kind !== 'rule') throw new Error('the builder emitted no ot_rule step')
    expect(otStep.matched.map((candidate) => candidate.rule_id)).toEqual([
      RULE_IDS.ot_rule_person,
      RULE_IDS.ot_rule_site,
      RULE_IDS.ot_rule_system,
    ])
    expect(otStep.matched.map((candidate) => candidate.priority)).toEqual([20, 10, 0])
  })

  it('renders the split with default/chosen sources and the decision ref', async () => {
    const world = await seedTraceWorld()
    const steps = createClassificationTraceBuilder().build(inputFor(world))
    const split = steps.find((step) => step.kind === 'split')
    if (!split || split.kind !== 'split') throw new Error('the builder emitted no split step')
    expect(split.defaultSource).toBe('overtime_first')
    expect(split.chosenSource).toBe('basic_first')
    expect(split.from).toContain(`midnight_ph_decision#${DECISION_ID}`)
  })

  it('renders the output with the classified buckets in seconds and no JOD', async () => {
    const world = await seedTraceWorld()
    const steps = createClassificationTraceBuilder().build(inputFor(world))
    const output = steps.find((step) => step.kind === 'output')!
    expect(output.value).toBeDefined()
    expect(JSON.stringify(steps)).not.toMatch(/JOD|JD|دينار/)
  })

  it('accepts free-pool hours when threshold excess has no authorisation cover', async () => {
    const world = await seedTraceWorld()
    const input = inputFor(world)
    input.authorisation = {
      ...AUTHORISATION,
      policy: 'required_above_threshold',
      policyNote: 'no_authorisation',
      authorisationId: null,
    }
    input.sources = { ...SOURCES, overtimeAuthorizationId: null }

    const steps = createClassificationTraceBuilder().build(input)
    const authorisation = steps.find((step) => step.kind === 'authorisation')

    expect(authorisation).toMatchObject({
      kind: 'authorisation',
      from: 'no cover (policy=required_above_threshold, note=no_authorisation)',
      value: String(HOUR),
      unit: 's',
    })
    expect(authorisation?.expr).toContain('authorised=3600s; unauthorised=3600s')
  })
})
