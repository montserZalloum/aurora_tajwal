import {
  AmbiguousRuleResolution,
  NoRuleResolves,
  SCOPE_LEVELS,
  type TargetingSubject,
} from '@tajwal/contracts'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  createResolver,
  type ExplainableResolver,
  type Resolution,
  type Resolver,
} from '../../../src/kernel/rules/index.js'
import {
  activateSeededRuleSet,
  fixtureId,
  seedDraftRuleSet,
  seedTemplates,
  target,
} from '../../fixtures/p0/index.js'

/**
 * P4-FIX-04 · the ADDITIVE explainable resolver surface, proved against the real
 * resolver (not a stub). Spec §2.10's `rule` step needs every candidate the resolver
 * considered (`matched`, `won`, `because`), but the base `Resolution` carried only the
 * winner — so classification had no honest way to name the rules it did NOT win, and
 * the red suite reported `classification_source`/`midnight_ph`/`ot_authorization` as
 * unexpressible. This file is the focused control for the new `matched` evidence.
 *
 * It also pins the BOUNDARY P4-FIX-04 must not move: the same seeding resolves the same
 * winner and merged parameters and emits the same legacy `step`; a deliberate tie still
 * halts and a kind with no rule still refuses. Those are the behaviours the CRITICAL
 * `Resolver` blast radius (122 dependents) makes expensive to lose.
 *
 * The fixture is raw SQL through the shared builders on purpose: this spec must fail
 * because the EVIDENCE is missing, never because some other task has not run.
 */

const SITE_JPMC = 'SITE-JPMC'
const DEPARTMENT = 'DEPT-MAINT-CENTRAL'
const PERSON_SPECIAL = 'PERSON-0001'
const PERSON_COLLEAGUE = 'PERSON-0002'
const DATE = '2026-05-15'

const RULE_PH_SYSTEM = fixtureId('RULEEVPHSYSTEM', 1)
const RULE_PH_SITE = fixtureId('RULEEVPHSITE', 2)
const RULE_PH_PERSON = fixtureId('RULEEVPHPERSON', 3)
const RULE_REST_TIE_A = fixtureId('RULEEVRESTTIE', 4)
const RULE_REST_TIE_B = fixtureId('RULEEVRESTTIE', 5)
const RULE_MID_SITE_HIGH = fixtureId('RULEEVMIDHIGH', 6)
const RULE_MID_SITE_LOW = fixtureId('RULEEVMIDLOW', 7)
const RULE_MID_SYSTEM = fixtureId('RULEEVMIDSYSTEM', 8)

type Seeded = {
  system: string
  site: string
  person: string
  restTieA: string
  restTieB: string
  midSiteHigh: string
  midSiteLow: string
  midSystem: string
}

async function seedExplainableScopes(): Promise<Seeded> {
  const templates = await seedTemplates()
  const ph = templates.get('ph_multiplier')!
  const rest = templates.get('rest_day_multiplier')!
  const midnight = templates.get('midnight_ph')!

  const ids = {
    system: RULE_PH_SYSTEM,
    site: RULE_PH_SITE,
    person: RULE_PH_PERSON,
    restTieA: RULE_REST_TIE_A,
    restTieB: RULE_REST_TIE_B,
    midSiteHigh: RULE_MID_SITE_HIGH,
    midSiteLow: RULE_MID_SITE_LOW,
    midSystem: RULE_MID_SYSTEM,
  }

  const { id } = await seedDraftRuleSet({
    id: fixtureId('SETEVIDENCE', 1),
    name: 'p4-fix-04 resolver evidence',
    rules: [
      {
        id: ids.system,
        kind: 'ph_multiplier',
        targeting: target('legal_entity', 'eq', 'TAJWAL'),
        scopeLevel: SCOPE_LEVELS.system,
        templateId: ph.id,
        parameters: { enabled: true, multiplier: '1.5000' },
      },
      {
        id: ids.site,
        kind: 'ph_multiplier',
        targeting: target('site', 'eq', SITE_JPMC),
        scopeLevel: SCOPE_LEVELS.site,
        templateId: ph.id,
        parameters: { enabled: true, multiplier: '2.0000' },
      },
      {
        id: ids.person,
        kind: 'ph_multiplier',
        targeting: target('person', 'in', [PERSON_SPECIAL]),
        scopeLevel: SCOPE_LEVELS.person,
        templateId: ph.id,
        parameters: { enabled: true, multiplier: '3.0000' },
      },
      // A second KIND, deliberately tied: two site-scope rest rules, same priority,
      // both matching every JPMC subject. It must still halt (no rule_id tiebreak).
      {
        id: ids.restTieA,
        kind: 'rest_day_multiplier',
        targeting: target('site', 'eq', SITE_JPMC),
        scopeLevel: SCOPE_LEVELS.site,
        templateId: rest.id,
        parameters: { enabled: true, multiplier: '1.2500' },
      },
      {
        id: ids.restTieB,
        kind: 'rest_day_multiplier',
        targeting: target('site', 'eq', SITE_JPMC),
        scopeLevel: SCOPE_LEVELS.site,
        templateId: rest.id,
        parameters: { enabled: true, multiplier: '1.5000' },
      },
      // Two SAME-scope, DIFFERENT-priority `midnight_ph` rules above a system one: the
      // priority sort key decides them without a tie (prd §4.2), so the evidence must
      // expose the priority that chose the winner, not only the scope.
      {
        id: ids.midSiteHigh,
        kind: 'midnight_ph',
        targeting: target('site', 'eq', SITE_JPMC),
        scopeLevel: SCOPE_LEVELS.site,
        priority: 15,
        templateId: midnight.id,
        parameters: { enabled: true },
      },
      {
        id: ids.midSiteLow,
        kind: 'midnight_ph',
        targeting: target('site', 'eq', SITE_JPMC),
        scopeLevel: SCOPE_LEVELS.site,
        priority: 5,
        templateId: midnight.id,
        parameters: { enabled: true },
      },
      {
        id: ids.midSystem,
        kind: 'midnight_ph',
        targeting: target('legal_entity', 'eq', 'TAJWAL'),
        scopeLevel: SCOPE_LEVELS.system,
        priority: 0,
        templateId: midnight.id,
        parameters: { enabled: true },
      },
    ],
  })

  await activateSeededRuleSet(id, { effectiveFrom: '2026-01-01' })
  return ids
}

function subject(overrides: Partial<TargetingSubject> = {}): TargetingSubject {
  return {
    legal_entity: 'TAJWAL',
    site: SITE_JPMC,
    department: DEPARTMENT,
    tags: [],
    date: DATE,
    ...overrides,
  }
}

describe('P4-FIX-04 · the resolver exposes matched-candidate evidence (spec §2.10)', () => {
  let seeded: Seeded

  beforeEach(async () => {
    seeded = await seedExplainableScopes()
  })

  it('lists every targeting-matched candidate in deterministic order with exactly one winner', async () => {
    const resolution = await createResolver().resolve(
      'ph_multiplier',
      subject({ person_id: PERSON_SPECIAL }),
      DATE,
    )

    expect(resolution.matched.map((candidate) => candidate.ruleId)).toEqual([
      seeded.person,
      seeded.site,
      seeded.system,
    ])
    // Deterministic order is (scope_level DESC, priority DESC, rule_id ASC), so the
    // scope names come back most specific first.
    expect(resolution.matched.map((candidate) => candidate.scope)).toEqual([
      'person',
      'site',
      'system',
    ])
    expect(
      resolution.matched.map((candidate) => candidate.priority),
      'priority is the declared priority, not the scope level',
    ).toEqual([0, 0, 0])

    const winners = resolution.matched.filter((candidate) => candidate.won)
    expect(winners, 'matched names exactly one winner').toHaveLength(1)
    expect(winners[0]?.ruleId).toBe(seeded.person)
    expect(resolution.rule.id).toBe(winners[0]?.ruleId)

    for (const candidate of resolution.matched) {
      expect(candidate.because.length, `because for ${candidate.ruleId}`).toBeGreaterThan(0)
    }
    // The winner's `because` is the scope comparison that decided it (spec §2.6); the
    // runner-up's names the scope it was found at.
    expect(winners[0]?.because).toContain('scope=person')
    expect(winners[0]?.because).toContain('scope=site')
    expect(resolution.matched[1]?.because).toContain('scope=site')
  })

  it('orders same-scope candidates by descending priority and wins on the higher priority', async () => {
    const resolution = await createResolver().resolve(
      'midnight_ph',
      subject({ person_id: PERSON_COLLEAGUE }),
      DATE,
    )

    // Two site rules (priority 15, 5) and a system rule (priority 0): scope wins first,
    // then priority decides the same-scope pair, and the evidence carries the value.
    expect(resolution.matched.map((candidate) => candidate.ruleId)).toEqual([
      seeded.midSiteHigh,
      seeded.midSiteLow,
      seeded.midSystem,
    ])
    expect(resolution.matched.map((candidate) => candidate.scope)).toEqual([
      'site',
      'site',
      'system',
    ])
    expect(
      resolution.matched.map((candidate) => candidate.priority),
      'the exact priorities, in resolver order',
    ).toEqual([15, 5, 0])

    const winners = resolution.matched.filter((candidate) => candidate.won)
    expect(winners, 'same-scope different priority is not a tie').toHaveLength(1)
    expect(winners[0]?.ruleId).toBe(seeded.midSiteHigh)
    expect(resolution.rule.id).toBe(seeded.midSiteHigh)
  })

  it('keeps the winner, merged parameters and legacy trace step unchanged', async () => {
    const resolution = await createResolver().resolve(
      'ph_multiplier',
      subject({ person_id: PERSON_SPECIAL }),
      DATE,
    )

    // The base view is the same value — `ExplainableResolution` is a subtype, so the
    // pre-existing contract did not move (P4-FIX-04 is additive).
    const base: Resolution = resolution
    expect(base.rule.id).toBe(seeded.person)
    expect(base.rule.scopeLevel).toBe(SCOPE_LEVELS.person)
    expect(base.parameters.multiplier, 'merged over the template defaults').toBe('3.0000')
    expect(base.step.kind, 'a non-pay_model kind still resolves as a parameter step').toBe(
      'parameter',
    )
    expect(base.step.ruleId).toBe(seeded.person)
    expect(base.step.from).toContain('scope=person')
    expect(base.step.from).toContain(SITE_JPMC)
    expect(base.step.ruleSetVersion).toBe(1)
  })

  it('stays assignable wherever the base Resolver is accepted', async () => {
    const explainable: ExplainableResolver = createResolver()
    const asBase: Resolver = explainable
    const resolution = await asBase.resolve(
      'ph_multiplier',
      subject({ person_id: PERSON_COLLEAGUE }),
      DATE,
    )

    expect(resolution.rule.id).toBe(seeded.site)
    expect(resolution.parameters.multiplier).toBe('2.0000')
  })

  it('still halts on a tie instead of exposing a chosen winner', async () => {
    await expect(
      createResolver().resolve('rest_day_multiplier', subject(), DATE),
    ).rejects.toBeInstanceOf(AmbiguousRuleResolution)
  })

  it('still refuses when no rule matches the kind', async () => {
    await expect(
      createResolver().resolve('ot_rule', subject({ person_id: PERSON_SPECIAL }), DATE),
    ).rejects.toBeInstanceOf(NoRuleResolves)
  })
})
