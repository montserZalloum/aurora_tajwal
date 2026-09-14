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
import { GRID_JPMC_SHADEEH, gridRowByName } from '../../fixtures/p4/index.js'

/**
 * `gate.md` §2, `cases/d/d4-personal-flat-day-rate.spec.ts`:
 *
 *   > احمد غنيمه resolves a person-scope `ot_rule` (`same_rate`) over the site's rule;
 *   > `resolved_multipliers.ot.rule_id` is the person rule, the trace says
 *   > `scope=person(…) > scope=site(…)`; his buckets are the ordinary identity.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `createMultiplierResolver()` throws
 *   `owedBy('MultiplierResolver', 'P4-T07')`.
 * - **Reaches the writer.** T07's resolver over the production `createResolver()`
 *   (`ExplainableResolver`); the fixtures seed the person/contract and a REAL activated rule
 *   set authored against `templateId(kind)`.
 * - **Golden not from the SUT.** `07-jpmc-shadeeh/grid.json` supplies احمد غنيمه's day cells;
 *   the winner/candidates/priorities/`ruleSetVersion` are the rules this file AUTHORS.
 * - **Negative control is reachable.** A site-scope and a system-scope `ot_rule` also match, so
 *   a resolver that ignored scope level cannot land on the person rule; the evidence must list
 *   all three, not a single invented winner.
 * - **Pins sourced.** spec §2.6, spec §2.10 (FIX-04's `evidence`/`RuleMatchEvidence`), D4.
 * - **Landed-template note.** The shipped `ot_rule` template carries `basic_hourly` /
 *   `premium_flat_hourly`, not spec §3's `same_rate` enum; «same rate» is expressed by equal
 *   hourly parameters. Reported, not papered over.
 * - **Tenancy probe: N/A.** No route.
 */

const HOUR = 3600
const DATE = '2026-07-02'

const OT_PERSON_RULE_ID = 'RULE-P4-D4-OT-PERSON'
const OT_SITE_RULE_ID = 'RULE-P4-D4-OT-SITE'
const OT_SYSTEM_RULE_ID = 'RULE-P4-D4-OT-SYSTEM'
const REST_SYSTEM_RULE_ID = 'RULE-P4-D4-REST-SYSTEM'
const PH_SYSTEM_RULE_ID = 'RULE-P4-D4-PH-SYSTEM'
const QUALIFYING_SYSTEM_RULE_ID = 'RULE-P4-D4-QUALIFYING'

const PERSON_PRIORITY = 20
const SITE_PRIORITY = 10
const SYSTEM_PRIORITY = 0

const RULE_SET_ID = 'RS-P4-D4'

type World = {
  legalEntityId: string
  siteId: string
  departmentId: string
  personId: string
}

async function seedRuleWorld(): Promise<World> {
  const org = await seedOrgFixture()
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
  const person = await seedPersonFixture({ n: 1, nameAr: 'احمد غنيمه السيد احمد' })
  const contract = await seedContractFixture({
    n: 1,
    personId: person.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[0],
    gradeId: lookups.gradeIds[0],
    attendanceType: 'يوميات',
  })

  await seedRuleTemplates()
  const { id } = await seedDraftRuleSet({
    id: RULE_SET_ID,
    name: 'p4 d4 rules',
    rules: [
      {
        id: OT_SYSTEM_RULE_ID,
        kind: 'ot_rule',
        targeting: { all: [{ attr: 'legal_entity', op: 'eq', value: 'TAJWAL' }] },
        scopeLevel: SCOPE_LEVELS.system,
        priority: SYSTEM_PRIORITY,
        templateId: templateId('ot_rule'),
        parameters: { enabled: true, basic_denominator: '1.0000', premium_denominator: '1.0000', basic_hourly: '2.0000', premium_flat_hourly: '2.0000' },
      },
      {
        id: OT_SITE_RULE_ID,
        kind: 'ot_rule',
        targeting: { all: [{ attr: 'site', op: 'eq', value: org.siteId }] },
        scopeLevel: SCOPE_LEVELS.site,
        priority: SITE_PRIORITY,
        templateId: templateId('ot_rule'),
        parameters: { enabled: true, basic_denominator: '1.0000', premium_denominator: '1.0000', basic_hourly: '2.0000', premium_flat_hourly: '2.0000' },
      },
      {
        id: OT_PERSON_RULE_ID,
        kind: 'ot_rule',
        targeting: { all: [{ attr: 'person', op: 'in', value: [person.id] }] },
        scopeLevel: SCOPE_LEVELS.person,
        priority: PERSON_PRIORITY,
        templateId: templateId('ot_rule'),
        parameters: { enabled: true, basic_denominator: '1.0000', premium_denominator: '1.0000', basic_hourly: '1.7500', premium_flat_hourly: '1.7500' },
      },
      {
        id: REST_SYSTEM_RULE_ID,
        kind: 'rest_day_multiplier',
        targeting: { all: [{ attr: 'legal_entity', op: 'eq', value: 'TAJWAL' }] },
        scopeLevel: SCOPE_LEVELS.system,
        templateId: templateId('rest_day_multiplier'),
        parameters: { enabled: true, multiplier: '1.2500' },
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

  return {
    legalEntityId: org.legalEntityId,
    siteId: org.siteId,
    departmentId: contract.departmentId ?? org.openDepartmentId,
    personId: person.id,
  }
}

function subjectOf(world: World): TargetingSubject {
  return {
    legal_entity: 'TAJWAL',
    site: world.siteId,
    department: world.departmentId,
    attendance_type: 'يوميات',
    person_id: world.personId,
    tags: [],
    date: DATE,
  }
}

describe('D4 · a person-scope ot_rule wins over the site rule', () => {
  it('the corpus day is the ordinary identity (basic = MIN(A, R), overtime = MAX(A − R, 0))', () => {
    const row = gridRowByName(GRID_JPMC_SHADEEH, 'احمد غنيمه السيد احمد')
    const day = row.days.find((d) => d.roster_hours !== null && d.actual_hours !== null)!
    const actual = day.actual_hours! * HOUR
    const roster = day.roster_hours! * HOUR
    expect(day.expected.basic * HOUR).toBe(Math.min(actual, roster))
    expect(day.expected.overtime * HOUR).toBe(Math.max(actual - roster, 0))
  })

  it('resolves the person rule and exposes the full ot_rule candidate evidence', async () => {
    const world = await seedRuleWorld()
    const subject = subjectOf(world)

    // RED HERE: the factory throws `owedBy('MultiplierResolver', 'P4-T07')`.
    const resolved = await createMultiplierResolver().resolve(subject, DATE, 8 * HOUR, createResolver())

    // The stored multiplier winner.
    const ot = resolved.multipliers.ot
    expect(ot?.rule_id).toBe(OT_PERSON_RULE_ID)
    expect(ot?.kind).toBe('ot_rule')
    expect(ot?.scope).toBe('person')
    expect(ot?.because).toContain('scope=person')
    expect(ot?.because).toContain('scope=site')
    expect(ot?.value).toBe('1.7500')

    // FIX-04 evidence: EVERY matching candidate, exact winner, scope and INTEGER priority.
    const evidence = resolved.evidence.ot_rule
    expect(evidence.winner.rule_id).toBe(OT_PERSON_RULE_ID)
    expect(evidence.ruleSetVersion).toBe(1)
    expect(evidence.matched.map((candidate) => candidate.rule_id)).toEqual([
      OT_PERSON_RULE_ID,
      OT_SITE_RULE_ID,
      OT_SYSTEM_RULE_ID,
    ])
    expect(evidence.matched.map((candidate) => candidate.scope)).toEqual(['person', 'site', 'system'])
    expect(evidence.matched.map((candidate) => candidate.priority)).toEqual([
      PERSON_PRIORITY,
      SITE_PRIORITY,
      SYSTEM_PRIORITY,
    ])
    const winners = evidence.matched.filter((candidate) => candidate.won)
    expect(winners, 'exactly one winner').toHaveLength(1)
    expect(winners[0]?.rule_id).toBe(OT_PERSON_RULE_ID)
    for (const candidate of evidence.matched) {
      expect(Number.isInteger(candidate.priority), 'priority is an integer').toBe(true)
      expect(candidate.because.length).toBeGreaterThan(0)
    }
  })

  it('exposes the qualifying_day winner the flag was computed from', async () => {
    const world = await seedRuleWorld()
    const resolved = await createMultiplierResolver().resolve(subjectOf(world), DATE, 8 * HOUR, createResolver())

    expect(resolved.qualifiesAsWorkedDay).toBe(true)
    expect(resolved.evidence.qualifying_day.winner.rule_id).toBe(QUALIFYING_SYSTEM_RULE_ID)
    expect(resolved.evidence.qualifying_day.winner.kind).toBe('qualifying_day')
    expect(resolved.evidence.qualifying_day.ruleSetVersion).toBe(1)
  })
})
