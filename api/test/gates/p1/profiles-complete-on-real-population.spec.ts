import { SCOPE_LEVELS, type Targeting, type TargetingSubject } from '@tajwal/contracts'
import { EMPLOYEES } from '@tajwal/seed-data'
import { beforeEach, describe, expect, it } from 'vitest'
import { seedThrough } from '../../../db/seed/index.js'
import { siteProfileId } from '../../../db/seed/p1/keys.js'
import { createContractCohortSource } from '../../../src/kernel/identity/index.js'
import { PROFILE_SITE_TOKEN } from '../../../src/kernel/identity/onboarding/index.js'
import {
  createCompletenessChecker,
  createTargetingCompiler,
  type CompletenessRow,
} from '../../../src/kernel/rules/index.js'
import { ownerPool } from '../../setup.js'

/**
 * Phase-1 exit gate, gate.md §2 — `gates/p1/profiles-complete-on-real-population.spec.ts`,
 * PRD §4.6: "the active system rule set and the four profiles pass the completeness check
 * over `ContractCohortSource` with zero errors".
 *
 * This is the successor to `gates/p0/profiles-complete.spec.ts`, and the difference
 * between them is the whole of phase 1. Phase 0 checked the shipped configuration against
 * `SeedCohortSource` — a projection of a TypeScript array. Phase 1 checks the same
 * configuration against the population the database actually holds: real
 * `employment_contract` rows, real sites, real tags, people with two contracts, people
 * hired mid-month, people archived. Nothing about the rule sets changed. If they stop
 * passing here, it is because the configuration was only ever complete with respect to a
 * fixture, which is the same class of mistake as a completeness check that enumerates the
 * four convenient attributes (third meeting §5.3).
 *
 * Why it has to be all five sets and not just the profiles:
 *
 *   - The ACTIVE SYSTEM SET is the floor every later rule inherits from
 *     (`db/seed/system-rule-set.ts`: one system-scope rule per kind, targeting
 *     `legal_entity = TAJWAL`). If it stops covering the population, every cohort reports
 *     a gap on every kind and phase 5's first payroll run halts on the whole company.
 *   - THE FOUR PROFILES are guardrail 4 (PRD §4.4): «a new site is configured by picking
 *     the nearest and adjusting». That is only a shortcut if the starting point is sound.
 *     A shipped profile that fails its own check is a trap — the first site configured
 *     from it inherits the gap, and the person who has to fix it is a supervisor who did
 *     not author the profile and has no idea which parameter was never filled in.
 *
 * PD-32 is why the profiles can pass at all against a REAL population: their rules carry
 * `site not_in ['$PROFILE']`, not `site eq '$PROFILE'`. No real site is ever literally
 * `$PROFILE`, so the condition is true for every real cohort and the profile is complete
 * for the population it will be applied to. Read as `eq`, all four would fail with a gap
 * on every kind — so this file asserts the encoding too, because that failure would
 * otherwise arrive as a wall of thousands of gap rows with nothing pointing at its cause.
 *
 * Red until P1-T07 (`createContractCohortSource`) and P1-T11 (the phase-1 seed, which is
 * what puts a population under `seedAll()`).
 *
 * For the implementer of either: spec §2.6 puts `commercial_contract_id` in the vector,
 * and `api/src/kernel/rules/completeness/additional-checks.ts` THROWS the moment a cohort
 * carries `commercial_contract` while `missing_correction_policy` is unimplemented — a
 * deliberate tripwire ("loud rather than silent"). PRD §4.6 lists that assertion as
 * `PRD-INV-19`, and phase 1 is where it stops being vacuous: every commercial contract in
 * use must resolve a `correction_policy`. The seeded system set has one at system scope,
 * so wiring the check up is what makes these tests pass — not deleting the tripwire.
 */

/** Spec §2.6's period; the same one phase 0's gate and the golden case use. */
const PERIOD = '2026-05'

/** The period's first day and its first EXCLUDED day — `[from, to)` (CONVENTIONS §3). */
const PERIOD_START = '2026-05-01'
const PERIOD_END = '2026-06-01'

/**
 * The five rule sets the gate row names. `code: null` is the active system set, which
 * lives in `rule_set` rather than in the `site_profile` catalogue; the four others are the
 * shipped profiles, with the pay model each is built around (spec §3, requirements §9.1).
 */
const TARGETS = [
  { name: 'the active system rule set v1', code: null, pay_model: 'the floor every rule inherits' },
  { name: 'PHOSPHATE', code: 'PHOSPHATE', pay_model: 'shifts — ÷ المطلوب, premiums ÷ 248' },
  { name: 'MAINT', code: 'MAINT', pay_model: 'daily wage — hours × 18/16' },
  { name: 'GOLDEN', code: 'GOLDEN', pay_model: 'daily wage — (basic ÷ 12) × (salary ÷ 27)' },
  { name: 'SHUTDOWN', code: 'SHUTDOWN', pay_model: 'flat cycle — 12 h' },
]

/** The four seed-local profile keys used to derive stable profile ids (spec §6 item 10). */
const PROFILE_CODES = ['PHOSPHATE', 'MAINT', 'GOLDEN', 'SHUTDOWN']

async function ruleSetIdOf(code: string | null): Promise<string> {
  if (code === null) {
    const { rows } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM rule_set WHERE kind = 'system' AND status = 'active'`,
    )
    const id = rows[0]?.id
    expect(id, 'the seed activates system rule set v1 (spec §6 item 9, INV-15)').toBeDefined()
    return id ?? ''
  }
  const { rows } = await ownerPool().query<{ rule_set_id: string }>(
    'SELECT rule_set_id FROM site_profile WHERE id = $1',
    [siteProfileId(code)],
  )
  const id = rows[0]?.rule_set_id
  expect(id, `site_profile ${code} should be seeded (spec §1.4, guardrail 4)`).toBeDefined()
  return id ?? ''
}

/** A finding a person can act on, rather than a stack of object dumps. */
function describeRow(row: CompletenessRow): string {
  const parameter = row.parameter ? ` parameter=${row.parameter}` : ''
  const kind = row.kind ? ` ${row.kind}` : ''
  return `${row.code}${kind}${parameter} cohort=${JSON.stringify(row.cohort)} rules=[${row.rules.join(', ')}]`
}

async function enumerate(): Promise<TargetingSubject[]> {
  return createContractCohortSource().enumerate(PERIOD)
}

/** Distinct people the DATABASE says hold a live contract in the period. */
async function livePeopleCount(): Promise<number> {
  const { rows } = await ownerPool().query<{ count: string }>(
    `SELECT count(DISTINCT c.person_id)::text AS count
       FROM employment_contract c
       JOIN person p ON p.id = c.person_id
      WHERE p.status NOT IN ('draft', 'archived')
        AND c.effective_from < $1::date
        AND (c.effective_to IS NULL OR c.effective_to > $2::date)`,
    [PERIOD_END, PERIOD_START],
  )
  return Number(rows[0]?.count ?? '0')
}

async function countOf(table: 'person' | 'employment_contract' | 'site'): Promise<number> {
  const { rows } = await ownerPool().query<{ count: string }>(
    `SELECT count(*)::text AS count FROM ${table}`,
  )
  return Number(rows[0]?.count ?? '0')
}

describe('phase-1 gate · the shipped configuration over the real population', () => {
  beforeEach(async () => {
    // Phase 1 only (P3-FIX-03): `seedAll()` now loads a full generated attendance month, and
    // this file reads no phase-2 or -3 table. `seedThrough` runs the same seed in the same order and
    // stops after the phase this gate is responsible for.
    await seedThrough('p1')
  })

  it('runs over the seeded population, not over an empty one', async () => {
    // A check that enumerated nothing passes trivially, which is exactly how a completeness
    // check quietly stops being one (third meeting §5.3). Everything below this test is
    // meaningless without it, so it is asserted first and against the DATABASE rather than
    // against the source's own answer.
    const persons = await countOf('person')
    const contracts = await countOf('employment_contract')
    expect(
      persons,
      `pnpm db:seed must load the ${EMPLOYEES.length} synthetic people plus the witnesses ` +
        '(spec §6 item 4) — a "real population" gate over a handful of rows is a fixture test',
    ).toBeGreaterThanOrEqual(EMPLOYEES.length)
    expect(contracts, 'every seeded person holds at least one contract').toBeGreaterThan(0)
    expect(await countOf('site'), 'the eight corpus sites (seed-data SITES)').toBeGreaterThan(0)

    const cohorts = await enumerate()
    expect(cohorts.length, 'a check over zero cohorts proves nothing').toBeGreaterThan(0)

    // Nobody who is being paid this month is missing from the check, and nobody who is not
    // is in it. This is the population-scale version of §5.3's complaint: the previous
    // vendor's check certified a set complete while a man was excluded by name from the one
    // rule that covered him, and the reason it could is that he was never enumerated.
    const enumerated = new Set(cohorts.map((cohort) => cohort.person_id))
    expect(
      enumerated.size,
      'one cohort at least for every person with a live contract in the period (spec §2.6)',
    ).toBe(await livePeopleCount())
    expect(cohorts.every((cohort) => cohort.person_id !== undefined)).toBe(true)
    expect(cohorts.every((cohort) => cohort.site !== undefined)).toBe(true)
  })

  it('leaves every cohort inside the reach of the active system set', async () => {
    // The floor. `db/seed/system-rule-set.ts` targets `{legal_entity eq 'TAJWAL'}` at
    // scope 0 and priority 0 for every kind, and `seed-idempotent.spec.ts` pins that every
    // rule in it is system-scope. So a cohort the floor's targeting does not match is a
    // cohort with no rule of ANY kind — one gap per kind, for one person, from one
    // projection mistake. PD-384's priority-1 pay_model rules sit ABOVE the floor and
    // target one attendance type each; they are meant to miss the other cohorts, so only
    // priority 0 is asserted here.
    //
    // Asserted separately from the zero-error tests below because it is the single most
    // likely way for them to fail and the one whose cause is least visible in a report of
    // several thousand identical gap rows: a vector that projects the legal entity's ULID
    // where the seeded rules name its CODE matches nothing at all.
    const cohorts = await enumerate()
    const compiler = createTargetingCompiler()
    const { rows } = await ownerPool().query<{ targeting: Targeting }>(
      `SELECT DISTINCT targeting FROM rule
         WHERE rule_set_id = $1 AND archived_at IS NULL AND priority = 0`,
      [await ruleSetIdOf(null)],
    )
    expect(rows.length, 'the active system set has rules').toBeGreaterThan(0)

    for (const row of rows) {
      const unmatched = cohorts.filter((cohort) => !compiler.matches(row.targeting, cohort))
      expect(
        unmatched.slice(0, 3).map((cohort) => JSON.stringify(cohort)),
        `${unmatched.length} of ${cohorts.length} cohorts are outside ` +
          `${JSON.stringify(row.targeting)} — the seeded system rules name the legal entity ` +
          'by CODE (TAJWAL), so a cohort projecting its id instead matches no rule at all',
      ).toEqual([])
    }
  })

  it.each(TARGETS)(
    '$name passes the completeness check over ContractCohortSource with zero errors',
    async (target) => {
      const cohorts = await enumerate()
      const checker = createCompletenessChecker({ cohorts: createContractCohortSource() })
      const report = await checker.check(await ruleSetIdOf(target.code), PERIOD, 'gate')

      // Over ContractCohortSource, as the gate row says — not over a placeholder population
      // projected for the profiles' convenience. PD-32 left that projection to phase 1 and
      // phase 1 does not need it: `not_in ['$PROFILE']` is true for every real cohort, so
      // the profile is complete for the population it will actually be applied to. A report
      // whose cohort count is not the source's count was computed over something else.
      expect(
        report.cohortCount,
        'the check must run over the whole live population, not a subset of it',
      ).toBe(cohorts.length)
      expect(report.cohortCount).toBeGreaterThan(0)

      const errors = report.rows.filter((row) => row.severity === 'error')
      const warnings = report.rows.filter((row) => row.severity === 'warning')
      const warningList = warnings.length ? warnings.slice(0, 5).map(describeRow).join(' · ') : 'none'

      // Warnings are allowed — BR-3's flat-OT case is a warning by design (PRD §4.6) — so
      // they are listed rather than asserted away, and a reader of a failing run sees both
      // halves at once. Only the first few errors are printed: a projection mistake produces
      // one per cohort per kind, and a thousand-line message is a message nobody reads.
      expect(
        errors.slice(0, 5).map(describeRow),
        `${target.name} (${target.pay_model}) must ship clean over the real population. ` +
          `${errors.length} error(s), ${warnings.length} warning(s). Warnings: ${warningList}`,
      ).toEqual([])
      expect(report.errorCount).toBe(0)
    },
  )

  it('keeps the $PROFILE placeholder the four profiles pass with (PD-32)', async () => {
    // The encoding the tests above depend on, asserted where a change to it would otherwise
    // surface as thousands of unexplained gaps:
    //
    //   - the token is still literally present in every profile rule's targeting, because
    //     phase 1's `apply(profile, site)` finds a profile's rules BY THAT TOKEN and by
    //     nothing else (`retargetProfileTargeting`, `site-profile-apply.spec.ts`);
    //   - the rules are still site-scoped (`scope_level = 3`), which is what a "site
    //     profile" declares and what makes the copied rules outrank the system floor at the
    //     site they are applied to.
    //
    // Rewriting the seed to `site eq '$PROFILE'` — spec §1.4's literal wording — would make
    // every profile fail its own check against a real population, which is the opposite of
    // what gate.md requires of it.
    //
    // This one is a scan over seeded state rather than over behaviour, so it is green
    // today; it was sabotage-checked by rewriting the four profiles' targeting to a real
    // site id in the database, and it fails naming all 24 rules of each profile.
    for (const code of PROFILE_CODES) {
      const { rows } = await ownerPool().query<{
        id: string
        kind: string
        scope_level: number
        targeting: Targeting
      }>(
        `SELECT id, kind, scope_level, targeting FROM rule
           WHERE rule_set_id = $1 AND archived_at IS NULL
           ORDER BY kind`,
        [await ruleSetIdOf(code)],
      )

      expect(rows.length, `${code} must carry one rule per kind`).toBeGreaterThan(0)
      const withoutToken = rows.filter(
        (row) => !JSON.stringify(row.targeting).includes(PROFILE_SITE_TOKEN),
      )
      expect(
        withoutToken.map((row) => `${row.kind} (${row.id})`),
        `${code} rules apply() could not find by the ${PROFILE_SITE_TOKEN} token`,
      ).toEqual([])
      const wrongScope = rows.filter((row) => row.scope_level !== SCOPE_LEVELS.site)
      expect(
        wrongScope.map((row) => `${row.kind} at scope ${row.scope_level}`),
        `${code} is a SITE profile; its rules are site-scoped`,
      ).toEqual([])
    }
  })
})
