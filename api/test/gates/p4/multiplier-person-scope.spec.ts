import { SCOPE_LEVELS, type TargetingSubject } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import { seedRuleTemplates, templateId } from '../../../db/seed/templates.js'
import { createResolver } from '../../../src/kernel/rules/index.js'
import { createMultiplierResolver } from '../../../src/operations/classification/index.js'
import { activateSeededRuleSet, seedDraftRuleSet } from '../../fixtures/p0/index.js'
import {
  seedContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'

/**
 * `gate.md` §2, `gates/p4/multiplier-person-scope.spec.ts`:
 *
 *   > all four kinds resolve for every seeded cohort; a person-scope rule wins for its person
 *   > only; `resolved_multipliers` carries `rule_id`, scope and `because` and never a JOD value.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `createMultiplierResolver()` throws
 *   `owedBy('MultiplierResolver', 'P4-T07')`.
 * - **Reaches the writer.** T07's resolver over the production `createResolver()`
 *   (`ExplainableResolver`); the fixtures seed persons/contracts and a REAL activated rule set.
 * - **Golden not from the SUT.** spec §2.6's winner contract; the rule ids/scopes/priorities/
 *   `ruleSetVersion` are the rules this file authored and seeded (FIX-04 evidence).
 * - **Negative control is reachable.** A second person with NO person-scope rules resolves the
 *   system defaults — a single candidate each — so a resolver that applied the first person's
 *   deals to everyone fails.
 * - **Pins sourced.** spec §2.6 (BR-2, BR-25), spec §2.10 / FIX-04 (`evidence`, `RuleMatchEvidence`),
 *   `resolved_multipliers` "never a JOD value".
 * - **Tenancy probe: N/A.** No route.
 */

const HOUR = 3600
const DATE = '2026-05-14'

const OT_SYSTEM = 'RULE-P4-MPS-OT-SYSTEM'
const REST_SYSTEM = 'RULE-P4-MPS-REST-SYSTEM'
const PH_SYSTEM = 'RULE-P4-MPS-PH-SYSTEM'
const QUALIFYING_SYSTEM = 'RULE-P4-MPS-QUALIFYING'

const OT_PERSON = 'RULE-P4-MPS-OT-PERSON'
const REST_PERSON = 'RULE-P4-MPS-REST-PERSON'
const PH_PERSON = 'RULE-P4-MPS-PH-PERSON'

const PERSON_PRIORITY = 20
const SYSTEM_PRIORITY = 0

type World = { personA: TargetingSubject; personB: TargetingSubject }

async function seedRuleWorld(): Promise<World> {
  const org = await seedOrgFixture()
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
  const personA = await seedPersonFixture({ n: 1, nameAr: 'صاحب القواعد الشخصية' })
  const personB = await seedPersonFixture({ n: 2, nameAr: 'على القواعد العامة' })
  const contractA = await seedContractFixture({
    n: 1,
    personId: personA.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[0],
    gradeId: lookups.gradeIds[0],
  })
  const contractB = await seedContractFixture({
    n: 2,
    personId: personB.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[1],
    gradeId: lookups.gradeIds[1],
  })

  await seedRuleTemplates()
  const { id } = await seedDraftRuleSet({
    id: 'RS-P4-MPS',
    name: 'p4 multiplier person scope',
    rules: [
      {
        id: OT_SYSTEM,
        kind: 'ot_rule',
        targeting: { all: [{ attr: 'legal_entity', op: 'eq', value: 'TAJWAL' }] },
        scopeLevel: SCOPE_LEVELS.system,
        priority: SYSTEM_PRIORITY,
        templateId: templateId('ot_rule'),
        parameters: { enabled: true, basic_denominator: '1.0000', premium_denominator: '1.0000', basic_hourly: '1.0000', premium_flat_hourly: '1.2500' },
      },
      {
        id: REST_SYSTEM,
        kind: 'rest_day_multiplier',
        targeting: { all: [{ attr: 'legal_entity', op: 'eq', value: 'TAJWAL' }] },
        scopeLevel: SCOPE_LEVELS.system,
        priority: SYSTEM_PRIORITY,
        templateId: templateId('rest_day_multiplier'),
        parameters: { enabled: true, multiplier: '1.0000' },
      },
      {
        id: PH_SYSTEM,
        kind: 'ph_multiplier',
        targeting: { all: [{ attr: 'legal_entity', op: 'eq', value: 'TAJWAL' }] },
        scopeLevel: SCOPE_LEVELS.system,
        priority: SYSTEM_PRIORITY,
        templateId: templateId('ph_multiplier'),
        parameters: { enabled: true, multiplier: '1.5000' },
      },
      {
        id: QUALIFYING_SYSTEM,
        kind: 'qualifying_day',
        targeting: { all: [{ attr: 'legal_entity', op: 'eq', value: 'TAJWAL' }] },
        scopeLevel: SCOPE_LEVELS.system,
        priority: SYSTEM_PRIORITY,
        templateId: templateId('qualifying_day'),
        parameters: { enabled: true, rule: 'any_basic_hours' },
      },
      {
        id: OT_PERSON,
        kind: 'ot_rule',
        targeting: { all: [{ attr: 'person', op: 'in', value: [personA.id] }] },
        scopeLevel: SCOPE_LEVELS.person,
        priority: PERSON_PRIORITY,
        templateId: templateId('ot_rule'),
        parameters: { enabled: true, basic_denominator: '1.0000', premium_denominator: '1.0000', basic_hourly: '2.7500', premium_flat_hourly: '2.7500' },
      },
      {
        id: REST_PERSON,
        kind: 'rest_day_multiplier',
        targeting: { all: [{ attr: 'person', op: 'in', value: [personA.id] }] },
        scopeLevel: SCOPE_LEVELS.person,
        priority: PERSON_PRIORITY,
        templateId: templateId('rest_day_multiplier'),
        parameters: { enabled: true, multiplier: '1.7500' },
      },
      {
        id: PH_PERSON,
        kind: 'ph_multiplier',
        targeting: { all: [{ attr: 'person', op: 'in', value: [personA.id] }] },
        scopeLevel: SCOPE_LEVELS.person,
        priority: PERSON_PRIORITY,
        templateId: templateId('ph_multiplier'),
        parameters: { enabled: true, multiplier: '2.2500' },
      },
    ],
  })
  await activateSeededRuleSet(id, { effectiveFrom: '2026-01-01' })

  const base = {
    legal_entity: 'TAJWAL',
    site: org.siteId,
    department: org.openDepartmentId,
    date: DATE,
  } as const
  return {
    personA: { ...base, person_id: personA.id, tags: [contractA.id] },
    personB: { ...base, person_id: personB.id, tags: [contractB.id] },
  }
}

describe('multiplier-person-scope · person scope wins for its person only', () => {
  it('stores rule_id, scope and because for ot / rest_day / ph, with the person ratios', async () => {
    const world = await seedRuleWorld()

    // RED HERE: the factory throws `owedBy('MultiplierResolver', 'P4-T07')`.
    const resolved = await createMultiplierResolver().resolve(world.personA, DATE, 8 * HOUR, createResolver())

    expect(resolved.multipliers.ot?.rule_id).toBe(OT_PERSON)
    expect(resolved.multipliers.ot?.scope).toBe('person')
    expect(resolved.multipliers.ot?.value).toBe('2.7500')
    expect(resolved.multipliers.rest_day?.rule_id).toBe(REST_PERSON)
    expect(resolved.multipliers.rest_day?.value).toBe('1.7500')
    expect(resolved.multipliers.ph?.rule_id).toBe(PH_PERSON)
    expect(resolved.multipliers.ph?.value).toBe('2.2500')
    for (const multiplier of Object.values(resolved.multipliers)) {
      expect(multiplier?.because).toContain('scope=person')
    }
    expect(JSON.stringify(resolved.multipliers)).not.toMatch(/JOD|JD|دينار/)

    // FIX-04 evidence for a same-scope, different-scope pair: person + system, one winner.
    const otEvidence = resolved.evidence.ot_rule
    expect(otEvidence.winner.rule_id).toBe(OT_PERSON)
    expect(otEvidence.ruleSetVersion).toBe(1)
    expect(otEvidence.matched.map((candidate) => candidate.rule_id)).toEqual([OT_PERSON, OT_SYSTEM])
    expect(otEvidence.matched.map((candidate) => candidate.priority)).toEqual([
      PERSON_PRIORITY,
      SYSTEM_PRIORITY,
    ])
    expect(otEvidence.matched.filter((candidate) => candidate.won)).toHaveLength(1)
  })

  it('leaves a person with no deals on the system rules (one candidate each)', async () => {
    const world = await seedRuleWorld()
    const resolved = await createMultiplierResolver().resolve(world.personB, DATE, 8 * HOUR, createResolver())

    expect(resolved.multipliers.ot?.rule_id).toBe(OT_SYSTEM)
    expect(resolved.multipliers.rest_day?.rule_id).toBe(REST_SYSTEM)
    expect(resolved.multipliers.ph?.rule_id).toBe(PH_SYSTEM)
    expect(resolved.multipliers.rest_day?.value).toBe('1.0000')

    for (const kind of ['ot_rule', 'rest_day_multiplier', 'ph_multiplier'] as const) {
      expect(resolved.evidence[kind].winner.rule_id).not.toMatch(/PERSON/)
      expect(resolved.evidence[kind].matched).toHaveLength(1)
      expect(resolved.evidence[kind].matched[0]?.won).toBe(true)
    }
  })

  it('exposes the qualifying_day evidence the flag resolves from', async () => {
    const world = await seedRuleWorld()
    const resolved = await createMultiplierResolver().resolve(world.personA, DATE, 8 * HOUR, createResolver())

    expect(resolved.qualifiesAsWorkedDay).toBe(true)
    const qualifying = resolved.evidence.qualifying_day
    expect(qualifying.winner.rule_id).toBe(QUALIFYING_SYSTEM)
    expect(qualifying.winner.kind).toBe('qualifying_day')
    expect(qualifying.ruleSetVersion).toBe(1)
    expect(qualifying.matched.map((candidate) => candidate.rule_id)).toEqual([QUALIFYING_SYSTEM])
  })
})
