import { DOMAIN_ERROR_CODES, RULE_KINDS, SCOPE_LEVELS } from '@tajwal/contracts'
import type { RuleKind, TargetingSubject } from '@tajwal/contracts'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  createActivationService,
  createCompletenessChecker,
  type CohortSource,
  type CompletenessReport,
  type CompletenessRow,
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
 * Phase-4 case **D6**, `gate.md` §2:
 *
 *   > a shifts profile with `premium_denominator = 248` and basic on المطلوب
 *   > (156 / 144) fails the completeness check with `denominator_inversion` naming the
 *   > cohort; the plan default passes; the daily-wage flat 1 JD/h below basic 1.75
 *   > yields a warning requiring acknowledgement, and activation succeeds after it
 *   > (`INV-16` as narrowed in PRD §3.3).
 *
 * `INV-16` lands in this phase **only** as a configuration-time assertion: the arithmetic
 * that consumes the denominators is phase 5's (spec §3, README's "Out" list). So there is no
 * classification engine under test here and no `Money` arithmetic — the subjects are phase
 * 0's shipped completeness check and activation service, exercised with the shifts template's
 * own parameters. That is exactly why this file reuses the phase-0 fixtures
 * (`seedTemplates` / `seedDraftRuleSet` / `seedUser` / `target`) rather than inventing a
 * profile loader: D6 is a completeness scenario, not a second configuration loader.
 *
 * ## The two shapes, and why they must stay two shapes
 *
 * BR-3 / INV-16 names two configurations that both put the premium hour below the basic one,
 * and PRD §3.3's narrowing gives them opposite verdicts:
 *
 *   the DEFECT   — the GAS shifts profile ran basic on `salary ÷ المطلوب` (156 h at GAS1,
 *                  144 h at GAS2) while every premium ran on the monthly `÷ 248`. Nobody
 *                  negotiated that; it drifted month to month with المطلوب. `error` /
 *                  `denominator_inversion`, and activation is refused outright.
 *   the CONTRACT — the daily-wage site pays basic `(hours ÷ 8) × 14` = 1.75 JOD/h with a
 *                  negotiated flat 1.00 JOD/h overtime. That is a commercial term someone
 *                  signed (D1), so it is a `warning` / `premium_below_basic` requiring a named
 *                  acknowledgement — never a silent pass, never an error that blocks a live
 *                  contract. If either verdict flips, the other's gate cannot be configured
 *                  at all or underpays quietly; the whole point of D6 is to pin both.
 *
 * ## The cohorts are named, not counted
 *
 * `groupByWinningRule` makes a denominator finding a property of the RULE, so two distinct
 * shifts rules (156 and 144) yield two rows, each truncated to its own site + attendance type
 * by `scopeTruncatedCohort` (`candidates.ts:153`). A control monthly cohort on the system
 * rule proves the healthy default is left alone — a check that fires on everything is
 * indistinguishable from one that fires on nothing.
 *
 * ## Fixture discipline
 *
 * The fixture's `ot_rule` template defaults are the HEALTHY pair — `basic_denominator` =
 * `premium_denominator` = 1.0000, `basic_hourly` 1.0000 and `premium_flat_hourly` 1.7500 —
 * which are deliberately NOT an inversion (`ot_rule.ts:13-23`: the template ships matched
 * denominators precisely so a rule set on pure defaults can activate). Every world therefore
 * states the denominators it wants explicitly rather than inheriting them, so the base rule
 * cannot shadow the shape the case is about (same reasoning as phase 0's
 * `completeness-denominator.spec.ts`). The dry run report and the acknowledgement are written
 * as SQL because the P0 rules surface owns them; the checker's own `report.id` and
 * `report.versionHash` are read to bind the dry run and the acknowledgement to it, while the
 * findings themselves are asserted from the checker's result, never re-derived in SQL.
 */

// ------------------------------------------------------------------ the corpus

const SITE_GAS_1 = 'SITE-GAS-1'
const SITE_GAS_2 = 'SITE-GAS-2'
const SITE_DAILY = 'SITE-DAILY-JPMC'
const SITE_MONTHLY = 'SITE-MONTHLY-PHOSPHATE'

const PERIOD = '2026-05'
const PERIOD_DATE = '2026-05-15'

/** GAS1's المطلوب is 156 h, GAS2's is 144 h; both premiums were copied onto the monthly 248. */
const GAS_1_BASIC_DENOMINATOR = '156.0000'
const GAS_2_BASIC_DENOMINATOR = '144.0000'
const GAS_PREMIUM_DENOMINATOR = '248.0000'

/** The healthy plan default BR-3 prescribes: premium denominator = basic denominator. */
const HEALTHY_DENOMINATOR = '248.0000'

/** Case D1: matched denominators, a negotiated flat 1.00 below the 1.75 basic hourly rate. */
const DAILY_WAGE_DENOMINATOR = '8.0000'
const DAILY_BASIC_HOURLY = '1.7500'
const DAILY_FLAT_OVERTIME_HOURLY = '1.0000'

const RULE_GAS_1_INVERSION = fixtureId('RGAS156', 1)
const RULE_GAS_2_INVERSION = fixtureId('RGAS144', 2)
const RULE_DAILY_FLAT = fixtureId('RDAILYFLAT', 3)

const ACTIVATION_REASON = 'الأجر اليومي المتفق عليه في العقد التجاري — أُقرّ التحذير'

// ------------------------------------------------------------------- cohorts

function cohort(site: string, attendanceType: string, department: string): TargetingSubject {
  return {
    legal_entity: 'TAJWAL',
    site,
    department,
    attendance_type: attendanceType,
    tags: [],
    date: PERIOD_DATE,
  }
}

const COHORT_GAS_1 = cohort(SITE_GAS_1, 'shifts', 'DEPT-SHIFTS-1')
const COHORT_GAS_2 = cohort(SITE_GAS_2, 'shifts', 'DEPT-SHIFTS-2')
const COHORT_DAILY = cohort(SITE_DAILY, 'daily_wage', 'DEPT-MAINT-CENTRAL')
const COHORT_MONTHLY = cohort(SITE_MONTHLY, 'monthly', 'DEPT-OPERATIONS')

const COHORTS = [COHORT_GAS_1, COHORT_GAS_2, COHORT_DAILY, COHORT_MONTHLY]

/** Pinned population — the checker never enumerates the real (empty) population in a case. */
function fixedCohorts(subjects: TargetingSubject[]): CohortSource {
  return { enumerate: async () => subjects }
}

// -------------------------------------------------------------- the rule sets

/**
 * One system-scope rule of every kind with matched denominators, matching every cohort. The
 * checker must resolve every kind for every cohort or the report is a wall of `gap` rows and
 * nothing can be concluded about BR-3 (guardrail 1).
 */
function baseRules(templates: Map<RuleKind, SeededTemplate>): RuleSpec[] {
  return RULE_KINDS.map((kind, index) => ({
    id: fixtureId(`RBASE${kind.replaceAll('_', '')}`, index + 1),
    kind,
    targeting: target('legal_entity', 'eq', 'TAJWAL'),
    scopeLevel: SCOPE_LEVELS.system,
    priority: 0,
    templateId: templates.get(kind)!.id,
    parameters:
      kind === 'ot_rule'
        ? { enabled: true, basic_denominator: HEALTHY_DENOMINATOR, premium_denominator: HEALTHY_DENOMINATOR }
        : {},
  }))
}

/** One GAS shifts site: basic on المطلوب, premium on the monthly 248. The BR-3 defect. */
function shiftsInversionRule(
  templates: Map<RuleKind, SeededTemplate>,
  options: { id: string; site: string; basicDenominator: string },
): RuleSpec {
  return {
    id: options.id,
    kind: 'ot_rule',
    targeting: target('site', 'eq', options.site),
    scopeLevel: SCOPE_LEVELS.site,
    priority: 0,
    templateId: templates.get('ot_rule')!.id,
    parameters: {
      enabled: true,
      basic_denominator: options.basicDenominator,
      premium_denominator: GAS_PREMIUM_DENOMINATOR,
    },
  }
}

/** Case D1: matched denominators, but a negotiated flat overtime rate below basic. */
function flatOvertimeRule(templates: Map<RuleKind, SeededTemplate>): RuleSpec {
  return {
    id: RULE_DAILY_FLAT,
    kind: 'ot_rule',
    targeting: target('site', 'eq', SITE_DAILY),
    scopeLevel: SCOPE_LEVELS.site,
    priority: 0,
    templateId: templates.get('ot_rule')!.id,
    parameters: {
      enabled: true,
      basic_denominator: DAILY_WAGE_DENOMINATOR,
      premium_denominator: DAILY_WAGE_DENOMINATOR,
      basic_hourly: DAILY_BASIC_HOURLY,
      premium_flat_hourly: DAILY_FLAT_OVERTIME_HOURLY,
    },
  }
}

type World = { setId: string; author: string; activator: string }

async function seedWorld(options: {
  id: string
  gasInversions?: boolean
  flatOvertime?: boolean
}): Promise<World> {
  const templates = await seedTemplates()

  // Two staff accounts, because activation refuses an activator who is also the author once a
  // second account exists (PRD §7.3). One account would make these tests pass for a reason
  // that has nothing to do with INV-16.
  const author = await seedUser({ id: fixtureId('STAFFA', 1), login: 'rule-author' })
  const activator = await seedUser({
    id: fixtureId('STAFFB', 2),
    login: 'rule-activator',
    roles: [{ code: 'payroll_accountant', permissions: ['rules.rule_set.activate'] }],
  })

  const rules = baseRules(templates)
  if (options.gasInversions) {
    rules.push(
      shiftsInversionRule(templates, {
        id: RULE_GAS_1_INVERSION,
        site: SITE_GAS_1,
        basicDenominator: GAS_1_BASIC_DENOMINATOR,
      }),
      shiftsInversionRule(templates, {
        id: RULE_GAS_2_INVERSION,
        site: SITE_GAS_2,
        basicDenominator: GAS_2_BASIC_DENOMINATOR,
      }),
    )
  }
  if (options.flatOvertime) rules.push(flatOvertimeRule(templates))

  const { id: setId } = await seedDraftRuleSet({
    id: options.id,
    name: 'INV-16 denominators (D6)',
    createdBy: author.id,
    rules,
  })
  return { setId, author: author.id, activator: activator.id }
}

// ------------------------------------------------------------------- helpers

const errorsOf = (report: CompletenessReport): CompletenessRow[] =>
  report.rows.filter((row) => row.severity === 'error')

function checkerOver(subjects: TargetingSubject[] = COHORTS) {
  return createCompletenessChecker({ cohorts: fixedCohorts(subjects) })
}

/**
 * The state a draft is in once its dry run has been read: a report bound to the hash the
 * report was computed for. `activateSeededRuleSet` would also flip the set to active, which is
 * exactly what these cases must not do — the question is what `activate()` itself decides.
 */
async function attachDryRunReport(setId: string, versionHash: string, by: string): Promise<void> {
  const id = fixtureId('DRYRUN', 9)
  await ownerPool().query(
    `INSERT INTO dry_run_report (id, rule_set_id, version_hash, period, ran_by, status, row_count)
     VALUES ($1, $2, $3, $4, $5, 'complete', $6)`,
    [id, setId, versionHash, PERIOD, by, COHORTS.length],
  )
  await ownerPool().query(
    'UPDATE rule_set SET dry_run_report_id = $2, version_hash = $3 WHERE id = $1',
    [setId, id, versionHash],
  )
}

/** What A-12's acknowledgement checkbox posts (spec §2.4, §5 A-12). */
async function acknowledgeWarnings(reportId: string, codes: string[], by: string): Promise<void> {
  await ownerPool().query(
    `UPDATE completeness_report
        SET acknowledged_warnings = $2::jsonb, acknowledged_by = $3, acknowledged_at = now()
      WHERE id = $1`,
    [reportId, JSON.stringify(codes), by],
  )
}

async function statusOf(setId: string): Promise<string | undefined> {
  const { rows } = await ownerPool().query<{ status: string }>(
    'SELECT status FROM rule_set WHERE id = $1',
    [setId],
  )
  return rows[0]?.status
}

// ------------------------------------------------------------------ scenarios

describe('D6 · a premium denominator above the basic one is an error naming the shifts cohort', () => {
  let world: World

  beforeEach(async () => {
    world = await seedWorld({ id: fixtureId('SETGAS248', 1), gasInversions: true })
  })

  it('reports premium ÷248 against basic المطلوب 156 and 144 as two errors, one per shifts site', async () => {
    const report = await checkerOver().check(world.setId, PERIOD, world.author)

    const errors = errorsOf(report)
    // Exactly two: the base rules cover every kind for every cohort, so anything else on this
    // list means the check reported something it was not asked about.
    expect(
      errors.map((row) => row.code),
      'the two seeded shifts inversions should be the only errors',
    ).toEqual(['denominator_inversion', 'denominator_inversion'])

    // "Naming the affected shifts cohort/profile" is the deliverable (INV-11). The rows follow
    // the cohort enumeration order (`COHORTS`), so GAS1 precedes GAS2; each row carries its own
    // winning rule id, asserted below.
    expect(errors.map((row) => row.cohort.site)).toEqual([SITE_GAS_1, SITE_GAS_2])
    expect(
      errors.map((row) => row.cohort.attendance_type),
      'the finding is about the shifts profile at each site, not some other cohort',
    ).toEqual(['shifts', 'shifts'])
    expect(errors.map((row) => row.kind)).toEqual(['ot_rule', 'ot_rule'])
    expect(errors.map((row) => row.parameter)).toEqual([
      'premium_denominator',
      'premium_denominator',
    ])
    expect(errors.map((row) => row.rules)).toEqual([
      [RULE_GAS_1_INVERSION],
      [RULE_GAS_2_INVERSION],
    ])
    expect(report.errorCount).toBe(2)

    // The finding states the invariant it broke, so a fixer knows which side moved without
    // re-deriving BR-3 from the rule.
    for (const error of errors) {
      expect(error.message_ar).toContain('premium_denominator')
      expect(error.message_ar).toContain('basic_denominator')
    }
  })

  it('leaves the healthy monthly cohort on matched denominators alone', async () => {
    const report = await checkerOver().check(world.setId, PERIOD, world.author)
    // The system rule's premium denominator equals its basic denominator, so Phosphate must
    // not appear. A report that cries wolf on healthy cohorts stops being read.
    expect(errorsOf(report).map((row) => row.cohort.site)).toEqual([SITE_GAS_1, SITE_GAS_2])
    expect(errorsOf(report).some((row) => row.cohort.site === SITE_MONTHLY)).toBe(false)
  })

  it('links each finding to the rule and the parameter that has to change', async () => {
    const report = await checkerOver().check(world.setId, PERIOD, world.author)
    for (const [index, ruleId] of [RULE_GAS_1_INVERSION, RULE_GAS_2_INVERSION].entries()) {
      const link = errorsOf(report)[index]?.fix_link ?? ''
      expect(link).toContain(`set=${world.setId}`)
      expect(link).toContain(`rule=${ruleId}`)
      expect(link).toContain('param=premium_denominator')
    }
  })

  it('blocks activation outright — an error is not a matter of opinion', async () => {
    const report = await checkerOver().check(world.setId, PERIOD, world.author)
    await attachDryRunReport(world.setId, report.versionHash, world.activator)

    await expect(
      createActivationService().activate(world.setId, world.activator, ACTIVATION_REASON),
    ).rejects.toMatchObject({ code: DOMAIN_ERROR_CODES.CompletenessErrors, status: 409 })

    expect(await statusOf(world.setId), 'the draft must not have moved').toBe('draft')
  })
})

describe('D6 · the healthy plan default passes', () => {
  it('reports no error and activates the matched-denominator set', async () => {
    const world = await seedWorld({ id: fixtureId('SETHEALTHY', 4) })
    const report = await checkerOver().check(world.setId, PERIOD, world.author)

    expect(errorsOf(report), 'premium = basic is BR-3’s own healthy default').toEqual([])
    expect(report.errorCount).toBe(0)

    await attachDryRunReport(world.setId, report.versionHash, world.activator)
    const activated = await createActivationService().activate(
      world.setId,
      world.activator,
      ACTIVATION_REASON,
    )
    expect(activated.status).toBe('active')
    expect(await statusOf(world.setId)).toBe('active')
  })
})

describe('D6 · a negotiated flat overtime rate under basic is a warning, not an error', () => {
  let world: World

  beforeEach(async () => {
    world = await seedWorld({ id: fixtureId('SETDAILYFLAT', 5), flatOvertime: true })
  })

  it('reports flat 1.00 overtime under basic 1.75 as a warning on the daily-wage cohort', async () => {
    const report = await checkerOver().check(world.setId, PERIOD, world.author)

    // This is the assertion PRD §3.3's narrowing exists for. If it becomes an error, the
    // Shidiya/JPMC/GAS daily-wage files cannot be configured at all.
    expect(
      errorsOf(report).map((row) => row.code),
      'a negotiated flat overtime rate is a commercial term, not a misconfiguration',
    ).toEqual([])
    expect(report.errorCount).toBe(0)

    const warnings = report.rows.filter((row) => row.severity === 'warning')
    expect(warnings.map((row) => row.code)).toEqual(['premium_below_basic'])
    expect(warnings[0]?.severity).toBe('warning')
    expect(warnings[0]?.kind).toBe('ot_rule')
    expect(warnings[0]?.cohort.site).toBe(SITE_DAILY)
    expect(warnings[0]?.cohort.attendance_type).toBe('daily_wage')
    expect(warnings[0]?.rules).toContain(RULE_DAILY_FLAT)
    expect(warnings[0]?.parameter).toBe('premium_flat_hourly')
    expect(report.warningCount).toBe(1)
  })

  it('blocks activation while the warning is unacknowledged', async () => {
    const report = await checkerOver().check(world.setId, PERIOD, world.author)
    await attachDryRunReport(world.setId, report.versionHash, world.activator)

    // WarningsUnacknowledged, not CompletenessErrors: the report has ZERO errors, and telling
    // an operator "the completeness check found errors" when it found none sends them looking
    // for a fault that is not there.
    await expect(
      createActivationService().activate(world.setId, world.activator, ACTIVATION_REASON),
    ).rejects.toMatchObject({ code: DOMAIN_ERROR_CODES.WarningsUnacknowledged, status: 409 })

    expect(await statusOf(world.setId)).toBe('draft')
  })

  it('records the acknowledgement on the report and then activates the set', async () => {
    const report = await checkerOver().check(world.setId, PERIOD, world.author)
    await attachDryRunReport(world.setId, report.versionHash, world.activator)

    await acknowledgeWarnings(report.id, ['premium_below_basic'], world.activator)

    // The acknowledgement lives on the report with a name and a time — a tick that leaves no
    // row is the same as no tick a year later in a dispute.
    const { rows } = await ownerPool().query<{
      acknowledged_warnings: string[]
      acknowledged_by: string | null
      acknowledged_at: Date | null
    }>(
      `SELECT acknowledged_warnings, acknowledged_by, acknowledged_at
         FROM completeness_report WHERE id = $1`,
      [report.id],
    )
    expect(rows[0]?.acknowledged_warnings).toEqual(['premium_below_basic'])
    expect(rows[0]?.acknowledged_by).toBe(world.activator)
    expect(rows[0]?.acknowledged_at).not.toBeNull()

    const activated = await createActivationService().activate(
      world.setId,
      world.activator,
      ACTIVATION_REASON,
    )
    expect(activated.status).toBe('active')
    expect(await statusOf(world.setId)).toBe('active')
  })
})
