import { SCOPE_LEVELS, type TargetingSubject } from '@tajwal/contracts'
import { beforeEach, describe, expect, it } from 'vitest'
import { createResolver } from '../../../src/kernel/rules/index.js'
import {
  activateSeededRuleSet,
  fixtureId,
  seedDraftRuleSet,
  seedTemplates,
  target,
} from '../../fixtures/p0/index.js'

/**
 * Phase-0 exit gate, scenario 1 — "the rules engine is exercised for real, not
 * trivially" (gate.md §1).
 *
 * v1.0 of this gate was "a trivial rule resolves and emits a trace", for the module
 * every later phase inherits. That is the kind of gate that passes for a year and
 * then fails in a payroll run. So: overlapping targeting across four scope levels
 * INCLUDING a person-scope rule, resolved for four different subjects, each landing
 * on a different rule, deterministically.
 *
 * The person-scope case is the one that matters most. Per-employee decisions are
 * real (requirements §9.2) and the honest place for them is a rule at
 * scope_level = person — visible to the resolver, the trace and the completeness
 * check. A per-person exception that lives anywhere else is the ~200 untraceable
 * adjustments the verification analysis found.
 *
 * Red until P0-T09. The fixture is raw SQL on purpose: this spec must fail because
 * the RESOLVER is missing, not because some other task has not run.
 */

const SITE_JPMC = 'SITE-JPMC'
const DEPT_MAINTENANCE = 'DEPT-MAINT-CENTRAL' // الصيانة المركزية
const PERSON_SPECIAL = 'PERSON-0001'
const PERSON_COLLEAGUE = 'PERSON-0002'
const PERSON_ELSEWHERE_SAME_SITE = 'PERSON-0003'
const PERSON_OTHER_SITE = 'PERSON-0004'

const DATE = '2026-05-15'

/** The four ph_multiplier rules, most specific last, plus the exclusion pair. */
type Seeded = {
  setId: string
  system: string
  site: string
  department: string
  person: string
  restBase: string
  restExclude: string
}

const REST_BASE = fixtureId('RULERESTSYSTEM', 5)
const REST_EXCLUDE = fixtureId('RULERESTEXCLUDE', 6)

async function seedOverlappingScopes(): Promise<Seeded> {
  const templates = await seedTemplates()
  const template = templates.get('ph_multiplier')!

  const rest = templates.get('rest_day_multiplier')!
  const ids = {
    system: fixtureId('RULEPHSYSTEM', 1),
    site: fixtureId('RULEPHSITE', 2),
    department: fixtureId('RULEPHDEPT', 3),
    person: fixtureId('RULEPHPERSON', 4),
    restBase: REST_BASE,
    restExclude: REST_EXCLUDE,
  }

  const { id: setId } = await seedDraftRuleSet({
    id: fixtureId('SETTHREESCOPES', 1),
    name: 'three scopes plus person',
    rules: [
      {
        id: ids.system,
        kind: 'ph_multiplier',
        targeting: target('legal_entity', 'eq', 'TAJWAL'),
        scopeLevel: SCOPE_LEVELS.system,
        priority: 0,
        templateId: template.id,
        parameters: { enabled: true, multiplier: '1.5000' },
      },
      {
        id: ids.site,
        kind: 'ph_multiplier',
        targeting: target('site', 'eq', SITE_JPMC),
        scopeLevel: SCOPE_LEVELS.site,
        priority: 0,
        templateId: template.id,
        parameters: { enabled: true, multiplier: '2.0000' },
      },
      {
        id: ids.department,
        kind: 'ph_multiplier',
        targeting: target('department', 'eq', DEPT_MAINTENANCE),
        scopeLevel: SCOPE_LEVELS.department,
        priority: 0,
        templateId: template.id,
        parameters: { enabled: true, multiplier: '2.2500' },
      },
      {
        // Third meeting §4.2: person include/exclude in the editor, resolved here.
        id: ids.person,
        kind: 'ph_multiplier',
        targeting: target('person', 'in', [PERSON_SPECIAL]),
        scopeLevel: SCOPE_LEVELS.person,
        priority: 0,
        templateId: template.id,
        parameters: { enabled: true, multiplier: '3.0000' },
      },
      // A second KIND in the SAME set, for the person-exclusion scenario below. One
      // set rather than two, because only the system set resolves and there can only
      // be one active system set per legal entity (migration 0006).
      {
        id: REST_BASE,
        kind: 'rest_day_multiplier',
        targeting: target('legal_entity', 'eq', 'TAJWAL'),
        scopeLevel: SCOPE_LEVELS.system,
        priority: 0,
        templateId: rest.id,
        parameters: { enabled: true, multiplier: '1.0000' },
      },
      {
        id: REST_EXCLUDE,
        kind: 'rest_day_multiplier',
        targeting: {
          all: [
            { attr: 'site', op: 'eq', value: SITE_JPMC },
            { attr: 'person', op: 'not_in', value: [PERSON_SPECIAL] },
          ],
        },
        scopeLevel: SCOPE_LEVELS.person,
        priority: 0,
        templateId: rest.id,
        parameters: { enabled: true, multiplier: '1.5000' },
      },
    ],
  })

  await activateSeededRuleSet(setId, { effectiveFrom: '2026-01-01' })
  return { setId, ...ids }
}

function subject(overrides: Partial<TargetingSubject>): TargetingSubject {
  return {
    legal_entity: 'TAJWAL',
    site: SITE_JPMC,
    department: DEPT_MAINTENANCE,
    tags: [],
    date: DATE,
    ...overrides,
  }
}

describe('phase-0 gate · overlapping targeting across four scope levels', () => {
  let seeded: Seeded

  beforeEach(async () => {
    seeded = await seedOverlappingScopes()
  })

  it('the person rule wins for that person', async () => {
    const resolver = createResolver()
    const resolution = await resolver.resolve(
      'ph_multiplier',
      subject({ person_id: PERSON_SPECIAL }),
      DATE,
    )
    expect(resolution.rule.id).toBe(seeded.person)
    expect(resolution.rule.scopeLevel).toBe(SCOPE_LEVELS.person)
    expect(resolution.parameters.multiplier).toBe('3.0000')
  })

  it('the department rule wins for their colleague in the same department', async () => {
    const resolver = createResolver()
    const resolution = await resolver.resolve(
      'ph_multiplier',
      subject({ person_id: PERSON_COLLEAGUE }),
      DATE,
    )
    expect(resolution.rule.id).toBe(seeded.department)
    expect(resolution.parameters.multiplier).toBe('2.2500')
  })

  it('the site rule wins elsewhere on the same site', async () => {
    const resolver = createResolver()
    const resolution = await resolver.resolve(
      'ph_multiplier',
      subject({ person_id: PERSON_ELSEWHERE_SAME_SITE, department: 'DEPT-STORES' }),
      DATE,
    )
    expect(resolution.rule.id).toBe(seeded.site)
    expect(resolution.parameters.multiplier).toBe('2.0000')
  })

  it('the system rule wins everywhere else', async () => {
    const resolver = createResolver()
    const resolution = await resolver.resolve(
      'ph_multiplier',
      subject({
        person_id: PERSON_OTHER_SITE,
        site: 'SITE-CEMENTRA',
        department: 'DEPT-OPERATIONS',
      }),
      DATE,
    )
    expect(resolution.rule.id).toBe(seeded.system)
    expect(resolution.parameters.multiplier).toBe('1.5000')
  })

  it('resolves identically a hundred times', async () => {
    // Determinism is the property the whole engine is for. If the answer depends on
    // row order, a plan cache or a Map iteration, it will be stable in a test run and
    // different in production — and nobody will know which month was which.
    const resolver = createResolver()
    const results = await Promise.all(
      Array.from({ length: 100 }, () =>
        resolver.resolve('ph_multiplier', subject({ person_id: PERSON_SPECIAL }), DATE),
      ),
    )
    const distinct = new Set(results.map((r) => `${r.rule.id}:${String(r.parameters.multiplier)}`))
    expect(distinct.size, 'every resolution must agree').toBe(1)
    expect([...distinct][0]).toBe(`${seeded.person}:3.0000`)
  })

  it('names the winning scope in the trace, and why it won', async () => {
    const resolver = createResolver()
    const { step } = await resolver.resolve(
      'ph_multiplier',
      subject({ person_id: PERSON_COLLEAGUE }),
      DATE,
    )
    expect(step.ruleId).toBe(seeded.department)
    // `from` has to say which scope beat which. "the department rule won" is not an
    // answer to "why this number"; "scope=department(...) > scope=site(...)" is.
    expect(step.from).toContain('department')
    expect(step.from).toContain(DEPT_MAINTENANCE)
  })

  it('excludes a person with not_in, leaving them on the next scope down', async () => {
    // The other half of third meeting §4.2: "everyone matching the rest, except these".
    const resolver = createResolver()

    const included = await resolver.resolve(
      'rest_day_multiplier',
      subject({ person_id: PERSON_COLLEAGUE }),
      DATE,
    )
    expect(included.rule.id).toBe(seeded.restExclude)
    expect(included.parameters.multiplier).toBe('1.5000')

    const excluded = await resolver.resolve(
      'rest_day_multiplier',
      subject({ person_id: PERSON_SPECIAL }),
      DATE,
    )
    expect(excluded.rule.id, 'the excluded person falls through to the system rule').toBe(
      seeded.restBase,
    )
    expect(excluded.parameters.multiplier).toBe('1.0000')
  })

  it('does not resolve against a site profile, which is a template and never activated', async () => {
    // spec §1.4: apply(profile, site) COPIES a profile's rules into the successor
    // draft of the system set, which then goes through fork -> dry run -> activate.
    // A profile that resolved directly would let a site's template silently override
    // the system set, with nothing in the trace to say a profile was involved.
    const templates = await seedTemplates()
    const profileRuleId = fixtureId('RULEPROFILEPH', 9)
    const { id: profileSetId } = await seedDraftRuleSet({
      id: fixtureId('SETPROFILE', 9),
      name: 'phosphate profile',
      version: 1,
      kind: 'site_profile',
      rules: [
        {
          id: profileRuleId,
          kind: 'ph_multiplier',
          targeting: target('site', 'eq', SITE_JPMC),
          scopeLevel: SCOPE_LEVELS.site,
          priority: 99,
          templateId: templates.get('ph_multiplier')!.id,
          parameters: { enabled: true, multiplier: '9.9999' },
        },
      ],
    })
    await activateSeededRuleSet(profileSetId, { effectiveFrom: '2026-01-01' })

    const resolution = await createResolver().resolve(
      'ph_multiplier',
      subject({ person_id: PERSON_ELSEWHERE_SAME_SITE, department: 'DEPT-STORES' }),
      DATE,
    )
    // Priority 99 at site level would have won outright had the profile been in scope.
    expect(resolution.rule.id).toBe(seeded.site)
    expect(resolution.parameters.multiplier).toBe('2.0000')
  })
})
