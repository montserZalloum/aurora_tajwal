import {
  AmbiguousRuleResolution,
  DOMAIN_ERROR_CODES,
  SCOPE_LEVELS,
  type TargetingSubject,
} from '@tajwal/contracts'
import { beforeEach, describe, expect, it } from 'vitest'
import { createResolver, type Resolution } from '../../../src/kernel/rules/index.js'
import {
  activateSeededRuleSet,
  condition,
  fixtureId,
  seedDraftRuleSet,
  seedTemplates,
  target,
} from '../../fixtures/p0/index.js'

/**
 * Phase-0 exit gate, scenario 2 — gate.md §2, row `tie-halts.spec.ts`:
 * "two site-level rules, same priority, both matching → AmbiguousRuleResolution with
 * both rule ids and the subject; no rule_id fallback; API returns 409 with
 * details.rules = [a, b]".
 *
 * This is the single most important behavioural guarantee in the engine, and the
 * spec is blunt about it (spec §2.2): when the top two candidates tie on
 * (scope_level, priority) the resolution HALTS. It does not fall back to the lower
 * rule id, the row that happened to be inserted first, or the next candidate down.
 *
 * The reason is not tidiness. A tie-break that picks a winner produces a number that
 * is stable, plausible and arbitrary — worse than a failure, because nobody
 * investigates a number that looks fine. The tie in this fixture is the ordinary
 * one: a site's public-holiday multiplier was set up once, and then set up again for
 * night shift, and neither author touched the priority. Both rules are defensible.
 * Whichever one an implementation silently preferred, somebody would be paid the
 * other one's answer for a year.
 *
 * The mirror-image failure is a HALT that fires when there is no tie at all — an
 * engine that stops a payroll run over a well-formed rule set is not safe either,
 * it is merely unusable. Hence the last three scenarios: the same overlap with
 * different priorities resolves, a subject outside the overlap resolves, and equal
 * priorities at different scope levels are not a tie.
 *
 * Red until P0-T09. The fixture is raw SQL through the shared builders on purpose:
 * this spec must fail because the RESOLVER is missing, not because P0-T08 or P0-T13
 * has not run.
 */

const SITE_JPMC = 'SITE-JPMC'
const DEPT_MAINTENANCE = 'DEPT-MAINT-CENTRAL' // الصيانة المركزية
const TAG_NIGHT = '01JTAGNIGHT000000000000000001'
const PERSON_NIGHT = 'PERSON-0007'

const DATE = '2026-05-15'

type Seeded = {
  setId: string
  /** The tie: two site-scope ph_multiplier rules, priority 0, both matching. */
  tieA: string
  tieB: string
  /** A perfectly good ph_multiplier rule underneath the tie. It must not rescue it. */
  phSystem: string
  /** The same overlap, on another kind, with the priorities the authors forgot. */
  restHigh: string
  restLow: string
  /** Equal priority, different scope levels — the case that must NOT halt. */
  midSite: string
  midDept: string
}

/**
 * One active system rule set carrying three kinds, so that the tie and its two
 * controls are resolved against exactly the same set, the same subject and the same
 * date. Anything that differs between the halting case and the resolving case other
 * than the thing under test would let a wrong implementation pass one of them.
 */
async function seedTie(): Promise<Seeded> {
  const templates = await seedTemplates()
  const ph = templates.get('ph_multiplier')!
  const rest = templates.get('rest_day_multiplier')!
  const midnight = templates.get('midnight_ph')!

  const ids = {
    // TIE_A sorts before TIE_B and is inserted first, so an engine that quietly
    // prefers the lower id, or the first row the database happened to return, would
    // hand back 2.0000 — a plausible multiplier that nobody would ever query.
    tieA: fixtureId('RULETIEA', 11),
    tieB: fixtureId('RULETIEB', 12),
    phSystem: fixtureId('RULEPHSYSTEM', 13),
    restHigh: fixtureId('RULERESTHIGH', 21),
    restLow: fixtureId('RULERESTLOW', 22),
    midSite: fixtureId('RULEMIDSITE', 31),
    midDept: fixtureId('RULEMIDDEPT', 32),
  }

  /** «كل من في موقع الجسر العربي» — the site rule as first written. */
  const siteOnly = target('site', 'eq', SITE_JPMC)
  /** The same site, refined to night shift by a later author. Still site-scoped:
   *  a tag does not make a rule more specific in the scope sense (targeting.ts). */
  const siteAndNight = {
    all: [condition('site', 'eq', SITE_JPMC), condition('tag', 'has', TAG_NIGHT)],
  }

  const { id: setId } = await seedDraftRuleSet({
    id: fixtureId('SETTIE', 1),
    name: 'tie on (scope_level, priority)',
    rules: [
      {
        id: ids.tieA,
        kind: 'ph_multiplier',
        targeting: siteOnly,
        scopeLevel: SCOPE_LEVELS.site,
        priority: 0,
        templateId: ph.id,
        parameters: { enabled: true, multiplier: '2.0000' },
      },
      {
        id: ids.tieB,
        kind: 'ph_multiplier',
        targeting: siteAndNight,
        scopeLevel: SCOPE_LEVELS.site,
        priority: 0,
        templateId: ph.id,
        parameters: { enabled: true, multiplier: '2.5000' },
      },
      {
        id: ids.phSystem,
        kind: 'ph_multiplier',
        targeting: target('legal_entity', 'eq', 'TAJWAL'),
        scopeLevel: SCOPE_LEVELS.system,
        priority: 0,
        templateId: ph.id,
        parameters: { enabled: true, multiplier: '1.5000' },
      },
      {
        // The identical overlap, one priority apart. This is what the authors of the
        // tie above were supposed to do, and it is the difference between a rule set
        // that resolves and one that halts.
        id: ids.restHigh,
        kind: 'rest_day_multiplier',
        targeting: siteAndNight,
        scopeLevel: SCOPE_LEVELS.site,
        priority: 10,
        templateId: rest.id,
        parameters: { enabled: true, multiplier: '1.5000' },
      },
      {
        id: ids.restLow,
        kind: 'rest_day_multiplier',
        targeting: siteOnly,
        scopeLevel: SCOPE_LEVELS.site,
        priority: 0,
        templateId: rest.id,
        parameters: { enabled: true, multiplier: '1.2500' },
      },
      {
        id: ids.midSite,
        kind: 'midnight_ph',
        targeting: siteOnly,
        scopeLevel: SCOPE_LEVELS.site,
        priority: 0,
        templateId: midnight.id,
        parameters: { enabled: true },
      },
      {
        id: ids.midDept,
        kind: 'midnight_ph',
        targeting: target('department', 'eq', DEPT_MAINTENANCE),
        scopeLevel: SCOPE_LEVELS.department,
        priority: 0,
        templateId: midnight.id,
        parameters: { enabled: true },
      },
    ],
  })

  await activateSeededRuleSet(setId, { effectiveFrom: '2026-01-01' })
  return { setId, ...ids }
}

/** A night-shift worker at JPMC: the one person both tied rules claim. */
function subject(overrides: Partial<TargetingSubject> = {}): TargetingSubject {
  return {
    legal_entity: 'TAJWAL',
    site: SITE_JPMC,
    department: DEPT_MAINTENANCE,
    person_id: PERSON_NIGHT,
    tags: [TAG_NIGHT],
    date: DATE,
    ...overrides,
  }
}

/**
 * Runs a resolution that must not succeed. Returning a value here is the failure the
 * whole file exists to prevent, so it is reported as one — with the rule the engine
 * chose, because "expected a rejection" alone would not tell the implementer which
 * tie-break they had accidentally written.
 */
async function expectHalt(run: () => Promise<Resolution>): Promise<AmbiguousRuleResolution> {
  let winner: Resolution
  try {
    winner = await run()
  } catch (error) {
    if (error instanceof AmbiguousRuleResolution) return error
    throw error
  }
  throw new Error(
    `resolution returned rule ${winner.rule.id} instead of halting on the tie; ` +
      'a tie-break that produces a number is exactly what PRD §4.2 forbids',
  )
}

/** `details.rules`, read defensively — the shape is part of the API contract. */
function ruleIdsOf(halt: AmbiguousRuleResolution): string[] {
  const rules = halt.details['rules']
  if (!Array.isArray(rules)) {
    throw new Error(`details.rules must be an array of rule ids, got ${JSON.stringify(rules)}`)
  }
  return rules.map((value: unknown) => String(value))
}

/** `details.subject` — the vector the two rules both matched. */
function subjectOf(halt: AmbiguousRuleResolution): Record<string, unknown> {
  const matched = halt.details['subject']
  if (typeof matched !== 'object' || matched === null) {
    throw new Error(`details.subject must be the attribute vector, got ${JSON.stringify(matched)}`)
  }
  return matched as Record<string, unknown>
}

describe('phase-0 gate · a deliberate tie halts and names both rules', () => {
  let seeded: Seeded

  beforeEach(async () => {
    seeded = await seedTie()
  })

  it('halts instead of picking a winner', async () => {
    const resolver = createResolver()
    const halt = await expectHalt(() =>
      resolver.resolve('ph_multiplier', subject(), DATE),
    )
    expect(halt).toBeInstanceOf(AmbiguousRuleResolution)
    expect(halt.code).toBe(DOMAIN_ERROR_CODES.AmbiguousRuleResolution)
  })

  it('names both tied rules, and only those two', async () => {
    // The person who has to fix this needs to know WHICH two rules. "A conflict
    // occurred" sends them reading the whole rule set; two ids send them to the
    // editor with both rows in front of them (fix_link, third meeting §4.3).
    const resolver = createResolver()
    const halt = await expectHalt(() => resolver.resolve('ph_multiplier', subject(), DATE))

    const named = ruleIdsOf(halt)
    expect(named, 'exactly the two candidates that tied').toHaveLength(2)
    // Order is not part of the contract — which of two equals is named first is
    // meaningless — so the assertion is on the pair, not on the sequence.
    expect(named.toSorted()).toEqual([seeded.tieA, seeded.tieB].toSorted())
  })

  it('carries the subject the two rules both matched', async () => {
    // Without the subject the report is unactionable: the same pair of rules is
    // harmless for everyone outside the overlap, and the question the payroll
    // accountant is actually holding is "whose number is this?".
    const resolver = createResolver()
    const halt = await expectHalt(() => resolver.resolve('ph_multiplier', subject(), DATE))

    const matched = subjectOf(halt)
    expect(matched['site']).toBe(SITE_JPMC)
    expect(matched['person_id']).toBe(PERSON_NIGHT)
    expect(matched['tags']).toEqual([TAG_NIGHT])
    expect(halt.details['kind'], 'which kind failed to resolve').toBe('ph_multiplier')
  })

  it('surfaces as a 409 envelope with details.rules = [a, b]', async () => {
    // The API contract from gate.md, asserted at the boundary the exception filter
    // serialises: a DomainError's status and its envelope. There is no HTTP route
    // for resolution in P0 (P0-T10 builds the platform), so this is the whole of
    // what "the API returns 409" can mean today — and it is the part that must not
    // drift, because the client renders `code` and `details`, never the prose.
    const resolver = createResolver()
    const halt = await expectHalt(() => resolver.resolve('ph_multiplier', subject(), DATE))

    expect(halt.status).toBe(409)
    const envelope = halt.toEnvelope('01TRACEFORTHEHALT000000000')
    expect(envelope.code).toBe(DOMAIN_ERROR_CODES.AmbiguousRuleResolution)
    expect(envelope.trace_id).toBe('01TRACEFORTHEHALT000000000')
    expect(envelope.details?.['rules']).toHaveLength(2)
    expect(envelope.details?.['subject']).toBeDefined()
    // Arabic first (CONVENTIONS §6): the operator reads message_ar, so the kind that
    // failed has to be in it, not only in the English text.
    expect(envelope.message_ar).toContain('ph_multiplier')
  })

  it('does not fall through to the matching system rule underneath the tie', async () => {
    // The tie is decided on the TOP TWO candidates, not on "is there any rule that
    // resolves". A system-wide ph_multiplier of 1.5000 matches this subject too, and
    // an engine that skipped past the tie to the next candidate would return a
    // number that is defensible in isolation and wrong in fact.
    const resolver = createResolver()
    const halt = await expectHalt(() => resolver.resolve('ph_multiplier', subject(), DATE))

    expect(ruleIdsOf(halt), 'the fallback rule is not an answer').not.toContain(seeded.phSystem)
  })

  it('halts identically on fifty consecutive calls', async () => {
    // A tie-break nobody wrote can still appear: row order from the planner, a Map
    // iteration, a sort that is not stable. Such an engine halts in the test run and
    // pays somebody in production, or the reverse. The guarantee is that the same
    // input never once produces a winner and never names a different pair.
    const resolver = createResolver()
    const halts = await Promise.all(
      Array.from({ length: 50 }, () =>
        expectHalt(() => resolver.resolve('ph_multiplier', subject(), DATE)),
      ),
    )

    const signatures = new Set(
      halts.map((halt) => `${halt.code}:${ruleIdsOf(halt).toSorted().join('|')}`),
    )
    expect(signatures.size, 'every call must halt on the same pair').toBe(1)
    expect([...signatures][0]).toBe(
      `${DOMAIN_ERROR_CODES.AmbiguousRuleResolution}:${[seeded.tieA, seeded.tieB].toSorted().join('|')}`,
    )
  })

  it('resolves cleanly when the same overlap carries different priorities', async () => {
    // Proof that the halt is about the TIE and not about the overlap. Overlapping
    // targeting is normal and intended — «كل الموقع» plus «الوردية الليلية» is how
    // people actually describe their rules. Priority is the author's answer to which
    // one wins, and when they have given one the engine must take it.
    const resolver = createResolver()
    const resolution = await resolver.resolve('rest_day_multiplier', subject(), DATE)

    expect(resolution.rule.id).toBe(seeded.restHigh)
    expect(resolution.rule.priority).toBe(10)
    expect(resolution.parameters['multiplier']).toBe('1.5000')
  })

  it('resolves for a subject that only one of the tied rules matches', async () => {
    // The halt belongs to a cohort, not to the rule set. A day-shift colleague on the
    // same site matches TIE_A alone, so their public holiday is payable while the
    // night-shift tie is being fixed — otherwise one careless rule would stop the
    // month for everybody at the site.
    const resolver = createResolver()
    const resolution = await resolver.resolve(
      'ph_multiplier',
      subject({ person_id: 'PERSON-0008', tags: [] }),
      DATE,
    )

    expect(resolution.rule.id).toBe(seeded.tieA)
    expect(resolution.parameters['multiplier']).toBe('2.0000')
  })

  it('does not treat equal priorities at different scope levels as a tie', async () => {
    // Scope is compared first and priority only within a scope level (spec §2.2).
    // Priority 0 is the default, so nearly every pair of rules in a real set shares
    // it; an engine that compared priority before scope would halt on the ordinary
    // case of a department rule refining a site rule. A false halt in payroll is not
    // a safe failure — it is a run that cannot be completed for a set that is
    // perfectly well formed.
    const resolver = createResolver()
    const resolution = await resolver.resolve('midnight_ph', subject(), DATE)

    expect(resolution.rule.id).toBe(seeded.midDept)
    expect(resolution.rule.scopeLevel).toBe(SCOPE_LEVELS.department)
    expect(resolution.step.from, 'the trace says which scope beat which').toContain('department')
  })
})
