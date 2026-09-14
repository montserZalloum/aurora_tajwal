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
 * `gate.md` §2, `cases/d/d5-personal-rest-multiplier.spec.ts`:
 *
 *   > طه حسن and عبد العظيم resolve `rest_day_multiplier = 1.5` at person scope over the
 *   > shifts profile's 1.25; their colleagues on the same pattern resolve 1.25; the trace
 *   > names the winner.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `createMultiplierResolver()` throws
 *   `owedBy('MultiplierResolver', 'P4-T07')`.
 * - **Reaches the writer.** T07's resolver over the production `createResolver()`; the fixtures
 *   seed the persons/contracts and a REAL activated rule set authored against `templateId(kind)`.
 * - **Golden not from the SUT.** spec §3's `rest_day_multiplier` values (1.5 person / 1.25
 *   profile) are the rules this file authors; the evidence shape is spec §2.10 (FIX-04).
 * - **Negative control is reachable.** The colleague on the same shift profile resolves 1.25
 *   with a single (system) candidate, so a resolver that returned the person rule for everyone
 *   fails.
 * - **Pins sourced.** spec §2.6, spec §3, D5, FIX-04's `RuleMatchEvidence`.
 * - **Tenancy probe: N/A.** No route.
 */

const HOUR = 3600
const DATE = '2026-05-14'

const REST_PROFILE_RULE_ID = 'RULE-P4-D5-REST-PROFILE'
const REST_TAHA_RULE_ID = 'RULE-P4-D5-REST-TAHA'
const OT_SYSTEM_RULE_ID = 'RULE-P4-D5-OT-SYSTEM'
const PH_SYSTEM_RULE_ID = 'RULE-P4-D5-PH-SYSTEM'
const QUALIFYING_SYSTEM_RULE_ID = 'RULE-P4-D5-QUALIFYING'

const PERSON_PRIORITY = 20
const PROFILE_PRIORITY = 0

type World = {
  taha: TargetingSubject
  colleague: TargetingSubject
}

async function seedRuleWorld(): Promise<World> {
  const org = await seedOrgFixture()
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
  const taha = await seedPersonFixture({ n: 1, nameAr: 'طه حسن' })
  const colleague = await seedPersonFixture({ n: 2, nameAr: 'عبد العظيم' })
  const tahaContract = await seedContractFixture({
    n: 1,
    personId: taha.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[0],
    gradeId: lookups.gradeIds[0],
    attendanceType: 'شفتات',
  })
  const colleagueContract = await seedContractFixture({
    n: 2,
    personId: colleague.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[1],
    gradeId: lookups.gradeIds[1],
    attendanceType: 'شفتات',
  })

  await seedRuleTemplates()
  const { id } = await seedDraftRuleSet({
    id: 'RS-P4-D5',
    name: 'p4 d5 rules',
    rules: [
      {
        id: OT_SYSTEM_RULE_ID,
        kind: 'ot_rule',
        targeting: { all: [{ attr: 'legal_entity', op: 'eq', value: 'TAJWAL' }] },
        scopeLevel: SCOPE_LEVELS.system,
        templateId: templateId('ot_rule'),
        parameters: { enabled: true, basic_denominator: '1.0000', premium_denominator: '1.0000', basic_hourly: '1.0000', premium_flat_hourly: '1.7500' },
      },
      {
        id: REST_PROFILE_RULE_ID,
        kind: 'rest_day_multiplier',
        targeting: { all: [{ attr: 'attendance_type', op: 'eq', value: 'شفتات' }] },
        scopeLevel: SCOPE_LEVELS.system,
        priority: PROFILE_PRIORITY,
        templateId: templateId('rest_day_multiplier'),
        parameters: { enabled: true, multiplier: '1.2500' },
      },
      {
        id: REST_TAHA_RULE_ID,
        kind: 'rest_day_multiplier',
        targeting: { all: [{ attr: 'person', op: 'in', value: [taha.id] }] },
        scopeLevel: SCOPE_LEVELS.person,
        priority: PERSON_PRIORITY,
        templateId: templateId('rest_day_multiplier'),
        parameters: { enabled: true, multiplier: '1.5000' },
      },
      {
        id: PH_SYSTEM_RULE_ID,
        kind: 'ph_multiplier',
        targeting: { all: [{ attr: 'legal_entity', op: 'eq', value: 'TAJWAL' }] },
        scopeLevel: SCOPE_LEVELS.system,
        templateId: templateId('ph_multiplier'),
        parameters: { enabled: true, multiplier: '1.5000' },
      },
      {
        id: QUALIFYING_SYSTEM_RULE_ID,
        kind: 'qualifying_day',
        targeting: { all: [{ attr: 'legal_entity', op: 'eq', value: 'TAJWAL' }] },
        scopeLevel: SCOPE_LEVELS.system,
        templateId: templateId('qualifying_day'),
        parameters: { enabled: true, rule: 'any_basic_hours' },
      },
    ],
  })
  await activateSeededRuleSet(id, { effectiveFrom: '2026-01-01' })

  const base = {
    legal_entity: 'TAJWAL',
    site: org.siteId,
    department: org.openDepartmentId,
    attendance_type: 'شفتات',
    date: DATE,
  } as const
  return {
    taha: { ...base, person_id: taha.id, tags: [tahaContract.id] },
    colleague: { ...base, person_id: colleague.id, tags: [colleagueContract.id] },
  }
}

describe('D5 · a person-scope rest_day_multiplier overrides the profile', () => {
  it('طه حسن resolves 1.5 at person scope; his colleague resolves the profile 1.25', async () => {
    const world = await seedRuleWorld()

    // RED HERE: the factory throws `owedBy('MultiplierResolver', 'P4-T07')`.
    const forTaha = await createMultiplierResolver().resolve(world.taha, DATE, 4 * HOUR, createResolver())
    const forColleague = await createMultiplierResolver().resolve(world.colleague, DATE, 4 * HOUR, createResolver())

    const tahaRest = forTaha.multipliers.rest_day
    expect(tahaRest?.rule_id).toBe(REST_TAHA_RULE_ID)
    expect(tahaRest?.scope).toBe('person')
    expect(tahaRest?.because).toContain('scope=person')
    expect(tahaRest?.value).toBe('1.5000')

    const tahaEvidence = forTaha.evidence.rest_day_multiplier
    expect(tahaEvidence.winner.rule_id).toBe(REST_TAHA_RULE_ID)
    expect(tahaEvidence.ruleSetVersion).toBe(1)
    expect(tahaEvidence.matched.map((candidate) => candidate.rule_id)).toEqual([
      REST_TAHA_RULE_ID,
      REST_PROFILE_RULE_ID,
    ])
    expect(tahaEvidence.matched.map((candidate) => candidate.priority)).toEqual([
      PERSON_PRIORITY,
      PROFILE_PRIORITY,
    ])
    expect(tahaEvidence.matched.filter((candidate) => candidate.won)).toHaveLength(1)

    expect(forColleague.multipliers.rest_day?.rule_id).toBe(REST_PROFILE_RULE_ID)
    expect(forColleague.multipliers.rest_day?.value).toBe('1.2500')
    const colleagueEvidence = forColleague.evidence.rest_day_multiplier
    expect(colleagueEvidence.winner.rule_id).toBe(REST_PROFILE_RULE_ID)
    expect(colleagueEvidence.matched.map((candidate) => candidate.rule_id)).toEqual([
      REST_PROFILE_RULE_ID,
    ])
  })
})
