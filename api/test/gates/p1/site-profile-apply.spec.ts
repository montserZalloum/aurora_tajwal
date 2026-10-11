import {
  DOMAIN_ERROR_CODES,
  DomainError,
  SCOPE_LEVELS,
  conditionsOf,
  scopeLevelOf,
  type Targeting,
  type TargetingSubject,
} from '@tajwal/contracts'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { seedThrough } from '../../../db/seed/index.js'
import { siteProfileId, siteId } from '../../../db/seed/p1/keys.js'
import { registerPayrollDryRunEvaluator } from '../../../src/money/payroll/index.js'
import { createContractCohortSource } from '../../../src/kernel/identity/index.js'
import {
  PROFILE_SITE_TOKEN,
  retargetProfileTargeting,
  siteProfileApply,
  type SiteProfileApplication,
} from '../../../src/kernel/identity/onboarding/index.js'
import {
  createActivationService,
  createCompletenessChecker,
  createDryRunner,
  createMonthlyEvaluator,
  createTargetingCompiler,
  type CompletenessRow,
} from '../../../src/kernel/rules/index.js'
import { fixtureId, seedUser } from '../../fixtures/p0/index.js'
import {
  seedContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'

// PD-362: `createMonthlyEvaluator()` reads the kernel's registry; register the payroll
// evaluator for the specs that never boot `AppModule`.
beforeAll(() => {
  registerPayrollDryRunEvaluator()
})

/**
 * Phase-1 exit gate, gate.md §2 — `gates/p1/site-profile-apply.spec.ts`, PRD §4.4
 * guardrail 4: "applying Phosphate to JPMC produces a successor draft with the rules
 * retargeted to `site = JPMC`; completeness passes; activation follows the normal
 * guardrails". Manual gate §3 item 12 is the same flow through A-11 and A-12.
 *
 * Guardrail 4 exists so that «a new site is configured by picking the nearest and
 * adjusting, not by filling forty fields from blank» (PRD §4.4). `apply()` is the whole
 * of that promise: it copies a shipped profile's rules into a successor draft of the
 * ACTIVE SYSTEM SET, retargeted onto a real site, and then stops — completeness, dry run
 * and activation follow the ordinary path with the ordinary guardrails, because a rule
 * set that arrived by a shortcut is still a rule set that decides what people are paid.
 *
 * ## PD-32 is the trap, and it is the reason this file exists
 *
 * Spec §1.4 says a profile's rules "target the placeholder attribute `site = '$PROFILE'`".
 * THE SHIPPED SEED DOES NOT WRITE THAT. `api/db/seed/site-profiles.ts` writes
 * `site not_in ['$PROFILE']`, because read as `eq` the condition matches no cohort the
 * completeness check enumerates and all four shipped profiles would fail their own check
 * with a gap on every kind — while gate.md requires the opposite of them.
 *
 * So `apply()` must find a profile's rules BY THE `$PROFILE` TOKEN, whatever operator
 * carries it, and REPLACE THE WHOLE CONDITION with `site eq <the real site>`. What
 * happens if it is written as a search for `op === 'eq'`: nothing matches, the successor
 * draft keeps `site not_in ['$PROFILE']` unchanged, and because no real site is ever
 * literally `'$PROFILE'` that condition is TRUE FOR EVERY SITE. The copied rules are
 * site-scoped, so they would outrank the system rules for the whole estate. Completeness
 * would pass. The dry run would look plausible. The first activation would retarget every
 * site in the company onto one client's profile — and nothing in the report would say so.
 *
 * That failure is invisible to any assertion about the draft's shape, so it is asserted
 * semantically here, through the same compiler the resolver and the completeness check
 * share: every copied rule matches every cohort AT THE SITE and no cohort anywhere else.
 * `retargetProfileTargeting` is also tested directly, with no database, over both
 * encodings — the one the spec describes and the one the seed actually ships.
 *
 * Red until P1-T10 (`retargetProfileTargeting`, `siteProfileApply`), which throw
 * "P1-T10 has not run" today, and P1-T07 (`createContractCohortSource`).
 */

/** Spec §2.6's period; the same one both phases' gates use. */
const PERIOD = '2026-05'

/** The period's first day and its first EXCLUDED day — `[from, to)` (CONVENTIONS §3). */
const PERIOD_START = '2026-05-01'
const PERIOD_END = '2026-06-01'

/** seed-data `SITES`: JPMC = «الفوسفات — الشيدية», the site Phosphate is modelled on. */
const JPMC_SITE_CODE = 'JPMC'
const JPMC_CLIENT_CODE = 'CL-02'

/** The profile the gate row names — «الفوسفات — شفتات» (requirements §9.1). */
const PROFILE_CODE = 'PHOSPHATE'

const REASON = 'تهيئة موقع الفوسفات من نموذج الفوسفات الجاهز'

/** A site id for the pure helper tests. Any opaque string: the helper never reads a row. */
const A_REAL_SITE = 'STE-JPMC-0000000000000001'

type World = {
  /** The `rule_set` behind the seed-local PHOSPHATE profile id. */
  profileRuleSetId: string
  profileRuleCount: number
  activeSystemSetId: string
  activeSystemVersion: number
  systemRuleCount: number
  jpmcSiteId: string
  /** Another client's site entirely. Nothing about applying a profile here may touch it. */
  otherSiteId: string
  /** Who runs A-11. The successor draft is authored by him, so he may not activate it. */
  applier: string
  /** The second pair of eyes PRD §7.3 requires. */
  activator: string
}

type SetState = {
  status: string
  kind: string
  version: number
  created_by: string
  activated_by: string | null
  forked_from_id: string | null
  superseded_by: string | null
}

type RuleState = { id: string; kind: string; scope_level: number; targeting: Targeting }

async function setStateOf(ruleSetId: string): Promise<SetState> {
  const { rows } = await ownerPool().query<SetState>(
    `SELECT status, kind, version, created_by, activated_by, forked_from_id, superseded_by
       FROM rule_set WHERE id = $1`,
    [ruleSetId],
  )
  const state = rows[0]
  if (!state) throw new Error(`rule set ${ruleSetId} is missing`)
  return state
}

async function rulesOf(ruleSetId: string): Promise<RuleState[]> {
  const { rows } = await ownerPool().query<RuleState>(
    `SELECT id, kind, scope_level, targeting FROM rule
       WHERE rule_set_id = $1 AND archived_at IS NULL ORDER BY kind, id`,
    [ruleSetId],
  )
  return rows
}

/**
 * The two sites the flow needs: one to apply the profile to, and one that must be left
 * alone. Taken from `pnpm db:seed`'s own population once P1-T11 has run — JPMC is one of
 * the eight corpus sites — and stood up here from the fixtures until then, because the
 * phase-0 half of the seed creates no `site` rows at all. Both branches leave the same
 * thing behind: two real sites with people being paid at each in the period, which is what
 * makes "the copied rules reach these people and not those" an assertion about behaviour
 * rather than about an empty set.
 */
async function twoPopulatedSites(): Promise<{ jpmc: string; other: string }> {
  const seeded = await sitesFromTheSeed()
  if (seeded) return seeded

  const here = await seedOrgFixture({
    n: 1,
    clientCode: JPMC_CLIENT_CODE,
    clientNameAr: 'شركة مناجم الفوسفات الأردنية',
    siteCode: JPMC_SITE_CODE,
  })
  const elsewhere = await seedOrgFixture({ n: 2 })
  const lookups = await seedLookupsFixture({ commercialContractId: here.commercialContractId })

  for (const [index, org] of [here, elsewhere].entries()) {
    for (const offset of [1, 2]) {
      const n = 31 + index * 2 + offset
      const person = await seedPersonFixture({ n, nationalityId: lookups.nationalityIds[0] })
      await seedContractFixture({
        n,
        personId: person.id,
        siteId: org.siteId,
        departmentId: org.openDepartmentId,
        jobTitleId: lookups.jobTitleIds[offset - 1] ?? lookups.jobTitleIds[0],
        gradeId: lookups.gradeIds[offset - 1] ?? lookups.gradeIds[0],
        contractTypeId: lookups.contractTypeIds[0],
        workPackageId: org.workPackageId,
        attendanceType: 'شفتات',
      })
    }
  }

  return { jpmc: here.siteId, other: elsewhere.siteId }
}

/** JPMC and the busiest other site, both with live contracts in the period, or nothing. */
async function sitesFromTheSeed(): Promise<{ jpmc: string; other: string } | undefined> {
  const { rows } = await ownerPool().query<{ id: string }>(
    `SELECT s.id
       FROM site s
       JOIN employment_contract c ON c.site_id = s.id
        AND c.effective_from < $1::date
        AND (c.effective_to IS NULL OR c.effective_to > $2::date)
      GROUP BY s.id
      ORDER BY (s.id = $3) DESC, count(c.id) DESC`,
    [PERIOD_END, PERIOD_START, siteId(JPMC_SITE_CODE)],
  )
  const jpmc = rows.find((row) => row.id === siteId(JPMC_SITE_CODE))
  const other = rows.find((row) => row.id !== jpmc?.id)
  if (!jpmc || !other) return undefined
  return { jpmc: jpmc.id, other: other.id }
}

async function buildWorld(): Promise<World> {
  // Phase 1 only (P3-FIX-03): `seedAll()` now loads a full generated attendance month, and
  // this file reads no phase-2 or -3 table. `seedThrough` runs the same seed in the same order and
  // stops after the phase this gate is responsible for.
  await seedThrough('p1')

  const { rows: profileRows } = await ownerPool().query<{ rule_set_id: string }>(
    'SELECT rule_set_id FROM site_profile WHERE id = $1',
    [siteProfileId(PROFILE_CODE)],
  )
  const profileRuleSetId = profileRows[0]?.rule_set_id
  expect(profileRuleSetId, `site_profile ${PROFILE_CODE} must be seeded (guardrail 4)`).toBeDefined()

  const { rows: systemRows } = await ownerPool().query<{ id: string; version: number }>(
    `SELECT id, version FROM rule_set WHERE kind = 'system' AND status = 'active'`,
  )
  const activeSystem = systemRows[0]
  expect(activeSystem, 'the seed activates system rule set v1 (spec §6 item 9)').toBeDefined()

  const sites = await twoPopulatedSites()
  const applier = await seedUser({ id: fixtureId('USERAPPLYBY', 1), login: 'site-configurator' })
  const activator = await seedUser({ id: fixtureId('USERACTVATEBY', 2), login: 'payroll-manager' })

  return {
    profileRuleSetId: profileRuleSetId ?? '',
    profileRuleCount: (await rulesOf(profileRuleSetId ?? '')).length,
    activeSystemSetId: activeSystem?.id ?? '',
    activeSystemVersion: activeSystem?.version ?? 0,
    systemRuleCount: (await rulesOf(activeSystem?.id ?? '')).length,
    jpmcSiteId: sites.jpmc,
    otherSiteId: sites.other,
    applier: applier.id,
    activator: activator.id,
  }
}

async function applyPhosphate(world: World, by = world.applier): Promise<SiteProfileApplication> {
  return siteProfileApply(world.profileRuleSetId, world.jpmcSiteId, by, REASON)
}

async function enumerate(): Promise<TargetingSubject[]> {
  return createContractCohortSource().enumerate(PERIOD)
}

/**
 * Attempts the violation and insists it was impossible. A guardrail test that only checks
 * "no error was thrown when it should have been fine" is half a test; this one fails
 * loudly when the call is allowed through, and says what it returned.
 */
async function refused(attempt: () => Promise<unknown>): Promise<DomainError> {
  let allowed: unknown
  try {
    allowed = await attempt()
  } catch (error) {
    if (error instanceof DomainError) return error
    throw error
  }
  throw new Error(`the call was allowed (it returned ${JSON.stringify(allowed)}); it must be refused`)
}

/** A finding a person can act on, rather than a stack of object dumps. */
function describeRow(row: CompletenessRow): string {
  const parameter = row.parameter ? ` parameter=${row.parameter}` : ''
  return `${row.code} ${row.kind ?? ''}${parameter} cohort=${JSON.stringify(row.cohort)}`
}

/**
 * What a retargeted rule must look like, whatever encoding it came from: ONE `site`
 * condition, an `eq` on the real site, no placeholder left anywhere in the tree, and the
 * rule still site-scoped — a profile's rules are `scope_level = 3` and have to stay there,
 * or they stop outranking the system floor at the site they were applied to.
 */
function expectRetargetedOnto(targeting: Targeting, siteId: string): void {
  const siteConditions = conditionsOf(targeting).filter((c) => c.attr === 'site')
  expect(siteConditions, 'exactly one site condition — replaced, never added beside').toHaveLength(1)
  expect(siteConditions[0]?.op, 'the whole condition is replaced, not the operator flipped').toBe('eq')
  expect(siteConditions[0]?.value).toBe(siteId)
  expect(
    JSON.stringify(targeting),
    'a surviving $PROFILE token is a rule that targets every site but one',
  ).not.toContain(PROFILE_SITE_TOKEN)
  expect(scopeLevelOf(targeting)).toBe(SCOPE_LEVELS.site)
}

describe('PD-32 · retargetProfileTargeting, without a database', () => {
  it('rewrites the not_in placeholder the seed actually ships', async () => {
    // `api/db/seed/site-profiles.ts`, verbatim. This is the shape apply() will meet in
    // production, and the one an `op === "eq"` search silently fails to find.
    const shipped: Targeting = {
      all: [{ attr: 'site', op: 'not_in', value: [PROFILE_SITE_TOKEN] }],
    }

    const retargeted = retargetProfileTargeting(shipped, A_REAL_SITE)

    expectRetargetedOnto(retargeted, A_REAL_SITE)
    // The source rule is the seed's row, read once and copied many times. Rewriting it in
    // place would leave the second application of the same profile with a targeting that
    // already names the first site.
    expect(
      JSON.stringify(shipped),
      'the profile’s own targeting is not modified in place',
    ).toContain(PROFILE_SITE_TOKEN)
  })

  it('rewrites the eq placeholder spec §1.4 describes', async () => {
    // The encoding the spec's wording implies. Both must work: PD-32 records that the
    // long-run fix may move the profiles to `eq` once the completeness check can project
    // cohorts onto the placeholder, and apply() must not have to be rewritten that day.
    const literal: Targeting = { all: [{ attr: 'site', op: 'eq', value: PROFILE_SITE_TOKEN }] }

    expectRetargetedOnto(retargetProfileTargeting(literal, A_REAL_SITE), A_REAL_SITE)
  })

  it('finds the placeholder inside a nested tree and leaves every other condition alone', async () => {
    // "wherever it sits in the (nested) targeting tree". A profile refined by hand before
    // it is applied — «شفتات only», «not this grade» — must come through with those
    // refinements intact: they are the adjusting half of «pick the nearest and adjust».
    const nested: Targeting = {
      all: [
        { attr: 'attendance_type', op: 'eq', value: 'شفتات' },
        { all: [{ attr: 'site', op: 'not_in', value: [PROFILE_SITE_TOKEN] }] },
        { attr: 'grade', op: 'not_in', value: ['A+'] },
      ],
    }

    const retargeted = retargetProfileTargeting(nested, A_REAL_SITE)

    expectRetargetedOnto(retargeted, A_REAL_SITE)
    const conditions = conditionsOf(retargeted)
    expect(
      conditions.filter((c) => c.attr === 'attendance_type').map((c) => c.value),
      'the companion conditions survive the rewrite',
    ).toEqual(['شفتات'])
    expect(conditions.filter((c) => c.attr === 'grade').map((c) => c.value)).toEqual([['A+']])
    expect(conditions, 'no condition is dropped and none is invented').toHaveLength(3)
  })

  it('leaves targeting that carries no placeholder untouched', async () => {
    // How `retargetedRuleCount` can be counted at all: the helper rewrites what carries the
    // token and nothing else, so "zero rules were retargeted" is detectable and, per the
    // declaration, a FAILURE rather than a quiet success. A helper that appended
    // `site eq X` to every rule it was handed would also silently retarget a rule an author
    // had deliberately scoped somewhere else.
    const unrelated: Targeting = {
      all: [{ attr: 'attendance_type', op: 'eq', value: 'يوميات' }],
    }

    expect(retargetProfileTargeting(unrelated, A_REAL_SITE)).toEqual(unrelated)
  })
})

describe('A-11 · applying Phosphate to JPMC', () => {
  let world: World

  beforeEach(async () => {
    world = await buildWorld()
  })

  it('produces a successor DRAFT of the active system set and activates nothing', async () => {
    // Spec §2.7: apply() "copies the profile's rules into a successor draft of the active
    // system rule set … and stops there". Everything that makes a rule set safe — the dry
    // run, the completeness check, the second pair of eyes — happens after this call, so
    // this call must not have moved anything into production on its own.
    const application = await applyPhosphate(world)

    expect(application.siteId).toBe(world.jpmcSiteId)
    const draft = await setStateOf(application.ruleSetId)
    expect(draft.status, 'a draft, not a live set').toBe('draft')
    expect(draft.kind, 'a successor of the SYSTEM set, not a second profile').toBe('system')
    expect(draft.forked_from_id).toBe(world.activeSystemSetId)
    expect(draft.version).toBe(world.activeSystemVersion + 1)
    expect(draft.created_by, 'the applier authors it — which is what segregation of duties reads').toBe(
      world.applier,
    )
    expect(draft.activated_by).toBeNull()

    const previous = await setStateOf(world.activeSystemSetId)
    expect(previous.status, 'the live set is untouched until somebody activates the draft').toBe('active')
    expect(previous.superseded_by).toBeNull()

    // Both halves are in the draft: the system floor every other site keeps resolving
    // against, and the profile's rules for this one.
    const draftRules = await rulesOf(application.ruleSetId)
    expect(world.profileRuleCount, 'the profile ships one rule per kind').toBeGreaterThan(0)
    expect(draftRules).toHaveLength(world.systemRuleCount + world.profileRuleCount)
    expect(
      application.retargetedRuleCount,
      'zero retargeted rules is a profile copied estate-wide, never a quiet success',
    ).toBe(world.profileRuleCount)
  })

  it('retargets every copied rule onto that site and reaches nobody outside it', async () => {
    // PD-32, asserted where it bites. The shape assertions come first because they are what
    // a reader can act on; the semantic ones after, because they are the ones that catch
    // the `not_in` left unrewritten — a condition that is true for every site on earth.
    const application = await applyPhosphate(world)
    const draftRules = await rulesOf(application.ruleSetId)

    const siteScoped = draftRules.filter((rule) => rule.scope_level === SCOPE_LEVELS.site)
    expect(
      (await rulesOf(world.activeSystemSetId)).filter((rule) => rule.scope_level === SCOPE_LEVELS.site),
      'the seeded system set is entirely system-scope, so site-scope rules are the copied ones',
    ).toEqual([])
    expect(siteScoped).toHaveLength(world.profileRuleCount)
    for (const rule of siteScoped) {
      expectRetargetedOnto(rule.targeting, world.jpmcSiteId)
    }
    expect(
      draftRules
        .filter((rule) => JSON.stringify(rule.targeting).includes(PROFILE_SITE_TOKEN))
        .map((rule) => `${rule.kind} (${rule.id})`),
      'no placeholder survives anywhere in the successor draft',
    ).toEqual([])

    const cohorts = await enumerate()
    const here = cohorts.filter((cohort) => cohort.site === world.jpmcSiteId)
    const elsewhere = cohorts.filter((cohort) => cohort.site === world.otherSiteId)
    expect(here.length, 'people are paid at the site the profile was applied to').toBeGreaterThan(0)
    expect(elsewhere.length, 'and at another site, which this apply is not about').toBeGreaterThan(0)

    const compiler = createTargetingCompiler()
    for (const rule of siteScoped) {
      expect(
        here.filter((cohort) => !compiler.matches(rule.targeting, cohort)),
        `${rule.kind} must cover every cohort at the site it was applied to`,
      ).toEqual([])
      expect(
        elsewhere.filter((cohort) => compiler.matches(rule.targeting, cohort)).length,
        `${rule.kind} reaches another client's site — an unrewritten "not_in [$PROFILE]" is ` +
          'true everywhere, and these rules are site-scoped, so they would outrank the ' +
          'system set for the entire estate (PD-32)',
      ).toBe(0)
    }
  })

  it('passes the completeness check on the successor draft with zero errors', async () => {
    // A-12 run on the draft A-11 produced (manual gate §3 item 12). The draft has to be
    // complete for the WHOLE population, not only for the site: the copied rules win at
    // JPMC, the system rules still win everywhere else, and neither half may leave a gap.
    const application = await applyPhosphate(world)
    const cohorts = await enumerate()
    const checker = createCompletenessChecker({ cohorts: createContractCohortSource() })
    const report = await checker.check(application.ruleSetId, PERIOD, world.applier)

    expect(report.cohortCount, 'a check over zero cohorts proves nothing').toBe(cohorts.length)
    expect(report.cohortCount).toBeGreaterThan(0)

    const errors = report.rows.filter((row) => row.severity === 'error')
    const warnings = report.rows.filter((row) => row.severity === 'warning')
    expect(
      errors.slice(0, 5).map(describeRow),
      `${errors.length} error(s) on the applied draft; ${warnings.length} warning(s): ` +
        (warnings.length ? warnings.slice(0, 5).map(describeRow).join(' · ') : 'none'),
    ).toEqual([])
    expect(report.errorCount).toBe(0)

    // Two rules of one kind now match a JPMC cohort — the system rule and the site rule —
    // and that is not an ambiguity: they sit at different scope levels, so the site rule
    // wins outright (PRD §4.2). An `ambiguous` finding here would mean the copied rules
    // landed at the wrong scope.
    expect(report.rows.filter((row) => row.code === 'ambiguous')).toEqual([])
  })

  it('is sensitive: it refuses a blank reason and records what it did', async () => {
    // §2.7 marks apply() sensitive and audited. Applying a profile rewrites how a site is
    // paid; 422 `ReasonRequired` is the same refusal every other sensitive action gets, and
    // the reason travels with the audit event rather than living in somebody's memory.
    const refusal = await refused(() => siteProfileApply(world.profileRuleSetId, world.jpmcSiteId, world.applier, '   '))
    expect(refusal.code).toBe(DOMAIN_ERROR_CODES.ReasonRequired)
    expect(refusal.status).toBe(422)
    const { rows: draftsAfterRefusal } = await ownerPool().query<{ count: string }>(
      'SELECT count(*)::text AS count FROM rule_set WHERE forked_from_id = $1',
      [world.activeSystemSetId],
    )
    expect(
      Number(draftsAfterRefusal[0]?.count ?? '0'),
      'a refused apply leaves no half-built draft behind',
    ).toBe(0)

    const application = await applyPhosphate(world)
    const { rows } = await ownerPool().query<{
      actor_id: string | null
      entity_type: string
      entity_id: string | null
      reason: string | null
    }>(
      `SELECT actor_id, entity_type, entity_id, reason FROM audit_event WHERE action = 'apply'`,
    )
    expect(rows, 'one apply, one audit event').toHaveLength(1)
    expect(rows[0]?.actor_id).toBe(world.applier)
    expect(rows[0]?.reason).toBe(REASON)
    expect(['rule_set', 'site_profile']).toContain(rows[0]?.entity_type)
    // Which of the two rule sets the event names is a judgement call; naming neither is not.
    expect([world.profileRuleSetId, application.ruleSetId]).toContain(rows[0]?.entity_id)
  })
})

describe('A-11 · the applied draft still faces the normal guardrails', () => {
  let world: World

  beforeEach(async () => {
    world = await buildWorld()
  })

  it('refuses activation while nobody has dry-run it', async () => {
    // apply() attaches no reports, deliberately: a set that arrived by shortcut is a set
    // nobody has seen the cost of. Guardrail 3 (PRD §4.4) is checked first, so this is the
    // state a freshly applied profile is in until somebody runs A-12 and the dry run.
    const application = await applyPhosphate(world)

    const error = await refused(() =>
      createActivationService().activate(application.ruleSetId, world.activator, REASON),
    )

    expect(error.code).toBe(DOMAIN_ERROR_CODES.DryRunRequired)
    expect(error.status).toBe(409)
    expect((await setStateOf(application.ruleSetId)).status, 'it stayed a draft').toBe('draft')
    expect((await setStateOf(world.activeSystemSetId)).status).toBe('active')
  })

  it('refuses activation while the completeness report is missing', async () => {
    // The dry run alone is not enough: it says what the draft would PAY, not whether every
    // cohort resolves a rule of every kind. Both reports, both bound to the current version
    // hash (spec §2.5).
    const application = await applyPhosphate(world)
    await createDryRunner({
      evaluator: createMonthlyEvaluator(),
      cohorts: createContractCohortSource(),
    }).run(application.ruleSetId, PERIOD, world.applier)

    const error = await refused(() =>
      createActivationService().activate(application.ruleSetId, world.activator, REASON),
    )

    expect(error.code).toBe(DOMAIN_ERROR_CODES.CompletenessErrors)
    expect(error.status).toBe(409)
    expect((await setStateOf(application.ruleSetId)).status).toBe('draft')
  })

  it(
    'refuses the applier and admits a second pair of eyes, then supersedes the live set',
    async () => {
      // The whole A-11 → A-12 → dry run → activate path, in the order the manual gate walks
      // it. Segregation of duties (PRD §7.3) is checked LAST and against the DRAFT'S AUTHOR
      // — which apply() set to whoever ran it. The person who picked the profile is the
      // worst-placed person to confirm that it is what this site should be paid on.
      const application = await applyPhosphate(world)

      const checker = createCompletenessChecker({ cohorts: createContractCohortSource() })
      const report = await checker.check(application.ruleSetId, PERIOD, world.applier)
      expect(report.errorCount, 'the applied draft is complete before anyone activates it').toBe(0)
      // Acknowledgement is by CODE (`checker.acknowledge`), and activation refuses while a
      // warning is unacknowledged: a warning nobody has to answer for is one nobody reads.
      const warningCodes = [
        ...new Set(report.rows.filter((row) => row.severity === 'warning').map((row) => row.code)),
      ]
      if (warningCodes.length > 0) {
        await checker.acknowledge(report.id, warningCodes, world.activator)
      }
      await createDryRunner({
        evaluator: createMonthlyEvaluator(),
        cohorts: createContractCohortSource(),
      }).run(application.ruleSetId, PERIOD, world.applier)

      const refusal = await refused(() =>
        createActivationService().activate(application.ruleSetId, world.applier, REASON),
      )
      expect(refusal.code).toBe(DOMAIN_ERROR_CODES.AuthorActivatorSame)
      expect(refusal.status).toBe(409)
      expect((await setStateOf(application.ruleSetId)).status).toBe('draft')

      const activated = await createActivationService().activate(
        application.ruleSetId,
        world.activator,
        REASON,
      )
      expect(activated.status).toBe('active')
      expect(activated.activatedBy).toBe(world.activator)
      expect(activated.effectiveFrom, 'an active set is dated').not.toBeNull()

      // One active system set per legal entity, and the old one names its successor: both
      // halves commit or neither does (`rule_set_one_active_system`).
      const previous = await setStateOf(world.activeSystemSetId)
      expect(previous.status).toBe('superseded')
      expect(previous.superseded_by).toBe(application.ruleSetId)
      const { rows } = await ownerPool().query<{ count: string }>(
        `SELECT count(*)::text AS count FROM rule_set WHERE kind = 'system' AND status = 'active'`,
      )
      expect(Number(rows[0]?.count ?? '0')).toBe(1)
    },
    60_000,
  )
})
