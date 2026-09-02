import { RULE_KINDS, SCOPE_LEVELS, type RuleKind, type TargetingSubject } from '@tajwal/contracts'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  createCompletenessChecker,
  createSeedCohortSource,
  type CompletenessReport,
  type CompletenessRow,
} from '../../../src/kernel/rules/index.js'
import {
  condition,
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
 * Phase-0 exit gate · the completeness check can see person scope (gate.md §2 row
 * `completeness-person-scope.spec.ts`; third meeting §5.3).
 *
 * This is the smallest-looking row in the gate and the one that cost the most.
 *
 * The check as the previous vendor built it enumerated (site × department ×
 * attendance type × period) — the four attributes that were convenient — and never
 * saw person-scope rules at all. Person scope is the HIGHEST scope level, which
 * means it always wins at run time. A check blind to it therefore validates a
 * winner that is not the winner: it declares a configuration complete while one
 * employee is being paid by a rule nobody checked, or by no rule at all.
 *
 * The third meeting made that worse on purpose, and knew it: §4.2 accepted person
 * include/exclude in the rule editor because the client needs it — a supervisor who
 * appears at every site and gets swept up by the site targeting, an individually
 * agreed hourly rate, a calculation that varies by nationality. Every one of those
 * exceptions is a rule the old check could not see. §5.3 records the consequence
 * plainly: it stopped being a review note and became «خطأً يدفع مالاً».
 *
 * So the assertions below are not "the check finds something". They are: the finding
 * is attached to THAT PERSON'S cohort, and it is NOT attached to their colleagues —
 * because a check that reports the whole site is as blind as one that reports
 * nothing, only louder.
 *
 * Red until P0-T12 (the checker and the seed cohort source).
 */

/** Spec §2.6 works in 2026-05; every gate spec stays on the same period. */
const PERIOD = '2026-05'

/** Migration 0003 / spec §1.1: exactly one legal entity, code TAJWAL. */
const LEGAL_ENTITY = 'TAJWAL'

/**
 * The parameter this spec hollows out.
 *
 * `pay_model.monthly` divides by `8 × calendar_days` (spec §2.6), so
 * `denominator_hours_per_day` is the eight. A rule that does not carry it and a
 * template that has no default for it produce no number at all — which is exactly
 * the `missing_default` case the check exists for.
 */
const MISSING_PARAMETER = 'denominator_hours_per_day'

/** Complete parameters. `salary` is the PRD §4.5 golden case's 600.0000 (spec §2.6). */
const PAY_MODEL_COMPLETE = { enabled: true, salary: '600.0000', denominator_hours_per_day: 8 }

/** The same rule with the parameter removed — nothing left to fall back on. */
const PAY_MODEL_HOLLOW = { enabled: true, salary: '600.0000' }

type World = {
  cohorts: TargetingSubject[]
  templates: Map<RuleKind, SeededTemplate>
  /** The site all the people below work at. */
  site: string
  /** The one person the person-scope rules are about. */
  person: string
  /** Other people on the same site. Nothing in this spec may be reported against them. */
  colleagues: string[]
  checkedBy: string
}

/**
 * One system-scope rule per kind with the template defaults — the baseline a real
 * rule set carries (spec §6). It is here so the report contains the finding this
 * spec seeds and not a hundred incidental gaps, which would let "the finding is
 * scoped to one person" pass by drowning rather than by being true.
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
    // pay_model's denominator has had its default removed below, so the baseline
    // rule states it outright; every other kind is complete from its defaults.
    parameters: kind === 'pay_model' ? { ...PAY_MODEL_COMPLETE } : {},
  }))
}

/**
 * Takes the default off one template parameter.
 *
 * Guardrail 1 says every template parameter carries a default, and the seed asserts
 * it — but `missing_default` is a code the check has to raise, so the case has to be
 * constructible. It becomes real the day someone registers a template version with a
 * new parameter and forgets its default (spec §1.2, §2.4); the check is what stops
 * that reaching a payroll run. There is no fixture builder for a defaultless
 * parameter, hence the SQL.
 */
async function removeTemplateDefault(templateId: string, parameter: string): Promise<void> {
  await ownerPool().query(
    'UPDATE rule_template SET parameter_schema = parameter_schema #- $2::text[] WHERE id = $1',
    [templateId, `{properties,${parameter},default}`],
  )
  const { rows } = await ownerPool().query<{ has_default: boolean }>(
    `SELECT jsonb_exists(parameter_schema -> 'properties' -> $2, 'default') AS has_default
       FROM rule_template WHERE id = $1`,
    [templateId, parameter],
  )
  if (rows[0]?.has_default !== false) {
    throw new Error(`the fixture failed to remove the default for ${parameter}`)
  }
}

/**
 * One site, one person, and colleagues of theirs — read out of the cohort source
 * rather than hard-coded, because the enumeration is the thing under test. Sorting
 * makes the choice stable however the source orders its output.
 */
function pickCohortGroup(cohorts: TargetingSubject[]): {
  site: string
  person: string
  colleagues: string[]
} {
  const bySite = new Map<string, string[]>()
  for (const cohort of cohorts) {
    if (!cohort.site || !cohort.person_id) continue
    bySite.set(cohort.site, [...(bySite.get(cohort.site) ?? []), cohort.person_id])
  }
  for (const site of [...bySite.keys()].sort()) {
    const [person, ...rest] = [...(bySite.get(site) ?? [])].sort()
    if (person && rest.length >= 2) return { site, person, colleagues: rest.slice(0, 3) }
  }
  // Reaching here IS the §5.3 failure: cohorts without person_id cannot express a
  // person-scope finding at all, so the check would be blind whatever it reported.
  throw new Error(
    'the seed cohort source must project person_id and enumerate at least three people on one site',
  )
}

/** The A-10 deep link, taken apart (spec §2.4, third meeting §4.3). */
function fixLinkParams(link: string): URLSearchParams {
  const [path, query] = link.split('?')
  expect(path, 'a fix link must open the rule editor').toBe('/admin/rule-editor')
  return new URLSearchParams(query ?? '')
}

/** The person each finding is about, deduplicated. */
function peopleNamedBy(rows: CompletenessRow[]): Set<string | undefined> {
  return new Set(rows.map((row) => row.cohort.person_id))
}

async function runCheck(ruleSetId: string, by: string): Promise<CompletenessReport> {
  const checker = createCompletenessChecker({ cohorts: createSeedCohortSource() })
  return checker.check(ruleSetId, PERIOD, by)
}

describe('phase-0 gate · completeness sees person scope', () => {
  let world: World

  beforeEach(async () => {
    const cohorts = await createSeedCohortSource().enumerate(PERIOD)
    const templates = await seedTemplates()
    await removeTemplateDefault(templates.get('pay_model')!.id, MISSING_PARAMETER)
    const user = await seedUser({ id: fixtureId('USERCHECKER', 1), login: 'completeness-runner' })
    world = { cohorts, templates, ...pickCohortGroup(cohorts), checkedBy: user.id }
  })

  it('enumerates over the whole targeting attribute set, person scope included', async () => {
    // §5.3's remedy, verbatim: «يُوسَّع تعداد الفحص ليشمل كامل سمات الاستهداف —
    // المسمى، والدرجة، والجنسية، والوسم، ونوع العقد، ونطاق الشخص — لا الأربع الحالية».
    // The four current ones are site, department, attendance type and period.
    for (const attribute of [
      'site',
      'department',
      'attendance_type',
      'job_title',
      'grade',
      'nationality',
      'person_id',
    ] as const) {
      expect(
        world.cohorts.some((cohort) => cohort[attribute] !== undefined),
        `no cohort carries ${attribute} — the check is blind to rules that target it`,
      ).toBe(true)
    }
    // `tag` and `contract_type` come from the employment contract, which phase 1
    // creates; the vector still has to carry the tag slot so a tag rule can be seen.
    expect(world.cohorts.every((cohort) => Array.isArray(cohort.tags))).toBe(true)
    expect(world.cohorts.every((cohort) => cohort.legal_entity === LEGAL_ENTITY)).toBe(true)
    expect(world.cohorts.every((cohort) => cohort.date.startsWith(PERIOD))).toBe(true)
  })

  it('reports the site rule that only one person still falls to — for that person only', async () => {
    // The gate row itself. Three rules of one kind:
    //   system  — complete, wins everywhere else;
    //   site    — HOLLOW, missing a parameter with no default behind it;
    //   person  — complete, targets the site EXCEPT this one person (§4.2's supervisor
    //             who gets swept up by site targeting, in reverse).
    // The person-scope rule outranks the site rule, so it wins for every colleague and
    // the hollow site rule wins for exactly one person. A check that cannot see person
    // scope sees the person rule matching the whole site, concludes the site rule never
    // wins, and reports nothing at all.
    const setId = fixtureId('SETPERSONEXCLUDE', 1)
    const systemRule = fixtureId('RULEPAYSYSTEM', 1)
    const siteRule = fixtureId('RULEPAYSITE', 2)
    const personRule = fixtureId('RULEPAYEXCEPT', 3)
    const template = world.templates.get('pay_model')!

    await seedDraftRuleSet({
      id: setId,
      name: 'person exclusion leaves one person on the site rule',
      rules: [
        ...baselineRules(world.templates, ['pay_model']),
        {
          id: systemRule,
          kind: 'pay_model',
          targeting: target('legal_entity', 'eq', LEGAL_ENTITY),
          scopeLevel: SCOPE_LEVELS.system,
          templateId: template.id,
          parameters: { ...PAY_MODEL_COMPLETE },
        },
        {
          id: siteRule,
          kind: 'pay_model',
          targeting: target('site', 'eq', world.site),
          scopeLevel: SCOPE_LEVELS.site,
          templateId: template.id,
          parameters: { ...PAY_MODEL_HOLLOW },
        },
        {
          id: personRule,
          kind: 'pay_model',
          targeting: {
            all: [
              condition('site', 'eq', world.site),
              condition('person', 'not_in', [world.person]),
            ],
          },
          scopeLevel: SCOPE_LEVELS.person,
          templateId: template.id,
          parameters: { ...PAY_MODEL_COMPLETE },
        },
      ],
    })

    const report = await runCheck(setId, world.checkedBy)
    const findings = report.rows.filter(
      (row) => row.code === 'missing_default' && row.parameter === MISSING_PARAMETER,
    )

    expect(findings.length, 'the hollow site rule must be reported').toBeGreaterThan(0)
    expect(peopleNamedBy(findings)).toEqual(new Set([world.person]))
    for (const colleague of world.colleagues) {
      expect(
        findings.map((row) => row.cohort.person_id),
        'a colleague is paid by the person-scope rule and has nothing wrong with them',
      ).not.toContain(colleague)
    }

    const [finding] = findings
    expect(finding?.severity).toBe('error')
    expect(finding?.kind).toBe('pay_model')
    expect(finding?.cohort.site).toBe(world.site)
    // The rule named is the one that actually wins for this person. Naming the
    // person-scope rule instead would send someone to edit a rule that is correct.
    expect(finding?.rules).toEqual([siteRule])
    expect(finding?.message_ar).toMatch(/[\u0600-\u06FF]/)

    const params = fixLinkParams(finding?.fix_link ?? '')
    expect(params.get('set')).toBe(setId)
    expect(params.get('rule')).toBe(siteRule)
    expect(params.get('param')).toBe(MISSING_PARAMETER)

    // Nothing else about this kind is wrong anywhere in the population.
    const payModelErrors = report.rows.filter(
      (row) => row.severity === 'error' && row.kind === 'pay_model',
    )
    expect(peopleNamedBy(payModelErrors)).toEqual(new Set([world.person]))
  })

  it('reports a hollow person-scope rule against its one person, not their site', async () => {
    // The other direction of third meeting §4.2: a rule confined to one person — the
    // individually agreed rate. The site rule is sound; the person's own rule is not.
    // This is the case that pays real money wrongly, because the person-scope rule
    // wins at run time and a check that never enumerated the person never opened it.
    const setId = fixtureId('SETPERSONONLY', 2)
    const siteRule = fixtureId('RULEPAYSITEOK', 4)
    const personRule = fixtureId('RULEPAYONEPERSON', 5)
    const template = world.templates.get('pay_model')!

    await seedDraftRuleSet({
      id: setId,
      name: 'one person on their own hollow rule',
      rules: [
        ...baselineRules(world.templates, ['pay_model']),
        {
          id: siteRule,
          kind: 'pay_model',
          targeting: target('site', 'eq', world.site),
          scopeLevel: SCOPE_LEVELS.site,
          templateId: template.id,
          parameters: { ...PAY_MODEL_COMPLETE },
        },
        {
          id: personRule,
          kind: 'pay_model',
          targeting: target('person', 'in', [world.person]),
          scopeLevel: SCOPE_LEVELS.person,
          templateId: template.id,
          parameters: { ...PAY_MODEL_HOLLOW },
        },
      ],
    })

    const report = await runCheck(setId, world.checkedBy)
    const findings = report.rows.filter(
      (row) => row.code === 'missing_default' && row.parameter === MISSING_PARAMETER,
    )

    expect(findings.length, 'the hollow person rule must be reported').toBeGreaterThan(0)
    expect(peopleNamedBy(findings)).toEqual(new Set([world.person]))
    expect(findings[0]?.rules).toEqual([personRule])
    expect(fixLinkParams(findings[0]?.fix_link ?? '').get('rule')).toBe(personRule)
    // The colleagues resolve to the site rule and are complete. If the check reported
    // the site here it would have generalised a single agreement into a site policy.
    for (const colleague of world.colleagues) {
      const theirs = report.rows.filter((row) => row.cohort.person_id === colleague)
      expect(theirs, `nothing is wrong for ${colleague}`).toEqual([])
    }
  })

  it('reports a person excluded from the only rule of a kind as a gap of their own', async () => {
    // The blunt version of the same blindness: one rule, person-scoped, excluding one
    // employee — who is then covered by nothing. A person-blind check sees a rule that
    // matches the whole population and signs the set off; the employee's payroll line
    // has no rounding rule at all, and the run halts on them in the middle of a month.
    const setId = fixtureId('SETPERSONGAP', 3)
    const roundingRule = fixtureId('RULEROUNDEXCEPT', 6)

    await seedDraftRuleSet({
      id: setId,
      name: 'one person excluded from the only rounding rule',
      rules: [
        ...baselineRules(world.templates, ['rounding']),
        {
          id: roundingRule,
          kind: 'rounding',
          targeting: target('person', 'not_in', [world.person]),
          scopeLevel: SCOPE_LEVELS.person,
          templateId: world.templates.get('rounding')!.id,
          parameters: {},
        },
      ],
    })

    const report = await runCheck(setId, world.checkedBy)
    const gaps = report.rows.filter((row) => row.code === 'gap' && row.kind === 'rounding')

    expect(gaps, 'the excluded person is covered by nothing').toHaveLength(1)
    expect(peopleNamedBy(gaps)).toEqual(new Set([world.person]))
    expect(gaps[0]?.severity).toBe('error')
    expect(gaps[0]?.cohort.site).toBe(world.site)
    expect(gaps[0]?.rules).toEqual([])
    expect(fixLinkParams(gaps[0]?.fix_link ?? '').get('set')).toBe(setId)

    // And the report's own arithmetic still agrees with the rows it carries.
    expect(report.cohortCount).toBe(world.cohorts.length)
    expect(report.errorCount).toBe(report.rows.filter((row) => row.severity === 'error').length)
  })
})
