import { RULE_KINDS, SCOPE_LEVELS, type RuleKind, type TargetingSubject } from '@tajwal/contracts'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  createActivationService,
  createCompletenessChecker,
  createSeedCohortSource,
  type CompletenessReport,
} from '../../../src/kernel/rules/index.js'
import {
  fixtureId,
  seedDraftRuleSet,
  seedTemplates,
  seedUser,
  target,
  type RuleSpec,
  type SeededTemplate,
} from '../../fixtures/p0/index.js'
import { ownerPool } from '../../setup.js'

/**
 * Phase-0 exit gate · the completeness check rejects a seeded gap and a seeded
 * ambiguity, with the cohort named (gate.md §1, INV-11; gate.md §2 row
 * `completeness-gap-and-ambiguity.spec.ts`).
 *
 * The two defects fail differently in the business, and both fail late.
 *
 * A gap — a cohort no rule of some kind matches — is a payroll run that stops in
 * the middle of a month with people waiting to be paid, because `resolve()` raises
 * NoRuleResolves rather than inventing a default (PRD §4.2). An ambiguity — two
 * rules tying on scope and priority — is worse, because the halt arrives at exactly
 * the same late moment but the configuration looked finished. Neither is a bug in
 * the engine; both are a configuration nobody could see was incomplete.
 *
 * So the check has to find them BEFORE activation and say four things about each:
 * what kind of finding it is, which cohort it is about, which rules are involved,
 * and where to go and fix it. The last one is not decoration — third meeting §4.3
 * asked for «روح صلّح هون، في قيمة ناقصة»: a direct link to the screen and the
 * field. A report that says "3 errors" without saying where is the report the
 * previous vendor's tooling produced, and nobody ever acted on it.
 *
 * Red until P0-T12 (the checker and the seed cohort source). The activation
 * assertion additionally needs P0-T13.
 */

/** Spec §2.6 works in 2026-05; keeping every gate spec on one period keeps them comparable. */
const PERIOD = '2026-05'

/** Migration 0003 / spec §1.1: exactly one legal entity, code TAJWAL. */
const LEGAL_ENTITY = 'TAJWAL'

const SET_ID = fixtureId('SETCOMPLETENESS', 1)
const ROUNDING_RULE = fixtureId('RULEROUNDINGMOST', 1)
const TIE_A = fixtureId('RULEPHTIEA', 1)
const TIE_B = fixtureId('RULEPHTIEB', 2)

type World = {
  setId: string
  cohorts: TargetingSubject[]
  /** The site left with no `rounding` rule. */
  gapSite: string
  /** The site where two ph_multiplier rules tie. */
  tieSite: string
  author: string
  activator: string
}

/**
 * One system-scope rule per kind, with the template defaults. This is the baseline a
 * real rule set has (spec §6: the seeded system set carries one system rule per
 * kind), and it exists here so that the only findings in the report are the two this
 * spec seeds on purpose. Without it every kind would gap on every cohort and the
 * assertions below would be true by accident.
 */
function baselineRules(
  templates: Map<RuleKind, SeededTemplate>,
  skip: readonly RuleKind[],
): RuleSpec[] {
  return RULE_KINDS.filter((kind) => !skip.includes(kind)).map((kind, index) => ({
    id: fixtureId('BASELINE', index + 1),
    kind,
    targeting: target('legal_entity', 'eq', LEGAL_ENTITY),
    scopeLevel: SCOPE_LEVELS.system,
    priority: 0,
    templateId: templates.get(kind)!.id,
    parameters: {},
  }))
}

/**
 * Sites, ordered, taken from the cohort source itself rather than hard-coded.
 *
 * The subject under test IS the enumeration: a spec that hard-coded a site id would
 * be asserting something about `packages/seed-data` instead. Sorting keeps the
 * choice stable whatever order the source returns.
 */
function sitesOf(cohorts: TargetingSubject[]): string[] {
  return [...new Set(cohorts.map((c) => c.site).filter((s): s is string => Boolean(s)))].sort()
}

/**
 * The A-10 deep link, taken apart: `/admin/rule-editor?set=<id>&rule=<id>&param=<name>`
 * (spec §2.4, third meeting §4.3). A finding you cannot navigate to is noise.
 */
function fixLinkParams(link: string): URLSearchParams {
  const [path, query] = link.split('?')
  expect(path, 'a fix link must open the rule editor').toBe('/admin/rule-editor')
  return new URLSearchParams(query ?? '')
}

/**
 * A completed dry run pinned to the set's current version hash.
 *
 * Guardrail 3 makes activation refuse without one, and this spec is about the OTHER
 * guardrail — the completeness errors. Written as SQL because `activateSeededRuleSet`
 * would also flip the set to active, which is precisely what must not happen here.
 */
async function attachDryRunReport(ruleSetId: string, by: string): Promise<string> {
  const id = fixtureId('DRYRUNBLOCKED', 12)
  await ownerPool().query(
    `INSERT INTO dry_run_report (id, rule_set_id, version_hash, period, ran_by, status)
     SELECT $1, id, version_hash, $3, $4, 'complete' FROM rule_set WHERE id = $2`,
    [id, ruleSetId, PERIOD, by],
  )
  await ownerPool().query('UPDATE rule_set SET dry_run_report_id = $2 WHERE id = $1', [
    ruleSetId,
    id,
  ])
  return id
}

async function seedWorld(): Promise<World> {
  const cohorts = await createSeedCohortSource().enumerate(PERIOD)
  const sites = sitesOf(cohorts)
  const [gapSite, tieSite] = sites
  if (!gapSite || !tieSite) {
    throw new Error('the seed cohort source must span at least two sites for this scenario')
  }
  const covered = sites.filter((site) => site !== gapSite)

  const templates = await seedTemplates()
  const author = await seedUser({ id: fixtureId('USERAUTHOR', 1), login: 'rules-author' })
  const activator = await seedUser({
    id: fixtureId('USERACTIVATOR', 2),
    login: 'rules-activator',
    roles: [{ code: 'payroll_accountant', permissions: ['rules.rule_set.activate'] }],
  })

  await seedDraftRuleSet({
    id: SET_ID,
    name: 'system v1 with one gap and one tie',
    createdBy: author.id,
    rules: [
      // Everything is covered at system scope except `rounding`, which is the kind
      // this scenario leaves a hole in.
      ...baselineRules(templates, ['rounding']),
      {
        // The seeded GAP: rounding is configured for every site but one. Rounding is
        // the right kind to leave uncovered — it is the difference between paying a
        // quarter-hour and paying to the minute on every line of every payslip, and
        // an uncovered site is not a smaller answer, it is no answer at all.
        id: ROUNDING_RULE,
        kind: 'rounding',
        targeting: target('site', 'in', covered),
        scopeLevel: SCOPE_LEVELS.site,
        priority: 0,
        templateId: templates.get('rounding')!.id,
        parameters: {},
      },
      {
        // The seeded AMBIGUITY: two site rules of the same kind, same scope level,
        // same priority, both matching. This is the pair `tie-halts.spec.ts` proves
        // the resolver halts on; here it must be reported a week earlier instead.
        id: TIE_A,
        kind: 'ph_multiplier',
        targeting: target('site', 'eq', tieSite),
        scopeLevel: SCOPE_LEVELS.site,
        priority: 10,
        templateId: templates.get('ph_multiplier')!.id,
        parameters: { enabled: true, multiplier: '2.0000' },
      },
      {
        id: TIE_B,
        kind: 'ph_multiplier',
        targeting: target('site', 'eq', tieSite),
        scopeLevel: SCOPE_LEVELS.site,
        priority: 10,
        templateId: templates.get('ph_multiplier')!.id,
        parameters: { enabled: true, multiplier: '2.5000' },
      },
    ],
  })

  return { setId: SET_ID, cohorts, gapSite, tieSite, author: author.id, activator: activator.id }
}

async function runCheck(ruleSetId: string, by: string): Promise<CompletenessReport> {
  const checker = createCompletenessChecker({ cohorts: createSeedCohortSource() })
  return checker.check(ruleSetId, PERIOD, by)
}

describe('phase-0 gate · completeness reports a seeded gap and a seeded ambiguity', () => {
  let world: World

  beforeEach(async () => {
    world = await seedWorld()
  })

  it('reports the gap as an error, naming the cohorts it leaves uncovered', async () => {
    const report = await runCheck(world.setId, world.author)
    const gaps = report.rows.filter((row) => row.code === 'gap' && row.kind === 'rounding')

    expect(gaps.length, 'the uncovered site must be reported').toBeGreaterThan(0)
    // Only the uncovered site. A check that reports a gap everywhere is as useless as
    // one that reports it nowhere: the configurator stops reading either way.
    expect(new Set(gaps.map((row) => row.cohort.site))).toEqual(new Set([world.gapSite]))

    // Every cohort at that site, not a sample of one. The person fixing this needs to
    // know the extent of the hole before deciding whether one rule closes it.
    const uncovered = world.cohorts.filter((cohort) => cohort.site === world.gapSite)
    expect(gaps).toHaveLength(uncovered.length)

    const departments = new Set(uncovered.map((cohort) => cohort.department))
    for (const row of gaps) {
      expect(row.severity).toBe('error')
      // A gap has no rules by definition: nothing matched. The rule ids on this row
      // would be a guess, and a guess here sends someone to edit the wrong rule.
      expect(row.rules).toEqual([])
      // The cohort VECTOR, not just a label — the check enumerates over the whole
      // targeting attribute set (third meeting §5.3), so the row names more than one
      // attribute of the cohort it is about.
      expect(row.cohort.site).toBe(world.gapSite)
      expect(departments).toContain(row.cohort.department)
      // The report is read in Arabic by the person who configures the rules.
      expect(row.message_ar).toMatch(/[\u0600-\u06FF]/)
      expect(fixLinkParams(row.fix_link).get('set')).toBe(world.setId)
    }
  })

  it('reports the tie as an error, naming both rules and a link to one of them', async () => {
    const report = await runCheck(world.setId, world.author)
    const ties = report.rows.filter((row) => row.code === 'ambiguous' && row.kind === 'ph_multiplier')

    expect(ties.length, 'the tie must be reported').toBeGreaterThan(0)
    expect(new Set(ties.map((row) => row.cohort.site))).toEqual(new Set([world.tieSite]))
    expect(ties).toHaveLength(
      world.cohorts.filter((cohort) => cohort.site === world.tieSite).length,
    )

    for (const row of ties) {
      expect(row.severity).toBe('error')
      // BOTH ids. "A conflict occurred" is not actionable; the pair is, because the
      // fix is always to delete one of them or to separate their targeting.
      expect([...row.rules].sort()).toEqual([TIE_A, TIE_B].sort())
      expect(row.message_ar).toMatch(/[\u0600-\u06FF]/)
      const params = fixLinkParams(row.fix_link)
      expect(params.get('set')).toBe(world.setId)
      expect([TIE_A, TIE_B]).toContain(params.get('rule'))
    }

    // The tie is an ambiguity, never a gap: two rules matched. Reporting it as a gap
    // would send the configurator off to write a third rule and make it worse.
    expect(
      report.rows.filter((row) => row.code === 'gap' && row.kind === 'ph_multiplier'),
    ).toEqual([])
  })

  it('counts what it reports — cohortCount, errorCount and rows agree', async () => {
    const report = await runCheck(world.setId, world.author)

    // The source is asked twice, here and inside the check, and must answer the same
    // thing both times; otherwise the report is about a population nobody can name.
    expect(report.cohortCount).toBe(world.cohorts.length)
    // Equivalence-class reduction (spec §2.4): two subjects with the same vector are
    // one cohort, so no vector appears twice.
    const vectors = world.cohorts.map((cohort) => JSON.stringify(cohort))
    expect(new Set(vectors).size).toBe(world.cohorts.length)

    expect(report.errorCount).toBe(report.rows.filter((row) => row.severity === 'error').length)
    expect(report.warningCount).toBe(report.rows.filter((row) => row.severity === 'warning').length)
    expect(report.errorCount, 'two defects were seeded on purpose').toBeGreaterThan(0)
  })

  it('persists the report, counts and all, against the set it checked', async () => {
    // Activation reads this row, not the object the caller happens to be holding
    // (spec §2.5), so what is written has to be what was reported.
    const report = await runCheck(world.setId, world.author)
    const { rows } = await ownerPool().query<{
      rule_set_id: string
      version_hash: string
      cohort_count: number
      error_count: number
      row_count: number
    }>(
      `SELECT rule_set_id, version_hash, cohort_count, error_count,
              jsonb_array_length("rows") AS row_count
         FROM completeness_report WHERE id = $1`,
      [report.id],
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]?.rule_set_id).toBe(world.setId)
    expect(rows[0]?.version_hash).toBe(report.versionHash)
    expect(rows[0]?.cohort_count).toBe(report.cohortCount)
    expect(rows[0]?.error_count).toBe(report.errorCount)
    expect(rows[0]?.row_count).toBe(report.rows.length)
  })
})

describe('phase-0 gate · activation while completeness errors stand', () => {
  let world: World

  beforeEach(async () => {
    world = await seedWorld()
  })

  it('refuses with 409 CompletenessErrors, and the set stays a draft', async () => {
    // Guardrail 3 has two halves; this test isolates the second. The dry run is
    // attached first so a refusal cannot be DryRunRequired wearing another name.
    await runCheck(world.setId, world.author)
    await attachDryRunReport(world.setId, world.activator)

    const activation = createActivationService()
    await expect(
      activation.activate(world.setId, world.activator, 'تفعيل رغم وجود أخطاء'),
    ).rejects.toMatchObject({ code: 'CompletenessErrors', status: 409 })

    // An invariant is only proven by the attempt failing to change anything. A refusal
    // that still flipped the status would pay the gap site on an unconfigured rule.
    const { rows } = await ownerPool().query<{ status: string; activated_by: string | null }>(
      'SELECT status, activated_by FROM rule_set WHERE id = $1',
      [world.setId],
    )
    expect(rows[0]?.status).toBe('draft')
    expect(rows[0]?.activated_by).toBeNull()
  })
})
