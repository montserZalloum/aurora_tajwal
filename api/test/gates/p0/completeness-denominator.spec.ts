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
 * Phase-0 exit gate, `completeness-denominator.spec.ts` (gate.md §2):
 * "premium_denominator > basic_denominator -> error; flat OT 1.00 below basic 1.75 ->
 * warning requiring acknowledgement, activation allowed after acknowledgement
 * (INV-16 as narrowed in PRD §3.3)".
 *
 * BR-3 / INV-16. An overtime hour that pays less than a basic hour is almost always a
 * misconfiguration — but not always, and the difference is the whole point of the v1.1
 * narrowing. Two shapes, two verdicts:
 *
 *   the DEFECT   GAS shifts ran basic on `salary ÷ المطلوب` while every premium ran on
 *                `salary ÷ 248` (case D6). Nobody negotiated that; it came from copying
 *                the monthly formula into the premium columns, and it DRIFTS — the same
 *                worker's premium ratio moves month to month with المطلوب and no
 *                contractual event behind it. Rejected: `error / denominator_inversion`.
 *
 *   the CONTRACT Shidiya/JPMC/GAS daily wage pays basic `(hours ÷ 8) × 14` = 1.75 JOD/h
 *                with overtime at a negotiated flat 1.00 JOD/h (case D1). That is a
 *                commercial term someone signed. PRD v1.0 stated INV-16 as a blanket
 *                "premium rate ≥ basic rate", which rejects it — and those files are
 *                units in the §8.2 parallel run that must reconcile with an empty
 *                bucket (d), so the invariant as written made the document's own
 *                acceptance gate unpassable. Warned: `warning / premium_below_basic`,
 *                and a person has to say they have seen it.
 *
 * Getting the distinction wrong is expensive in both directions. An error where a
 * warning belongs blocks a live contract and someone works around the system. A warning
 * where an error belongs underpays people quietly for years, which is what happened.
 *
 * Red until P0-T12 (the completeness check) and P0-T13 (activation). The rule sets are
 * seeded through the fixtures rather than through saveRule() so the failure names the
 * missing checker, not a missing writer.
 */

// ------------------------------------------------------------------ the corpus

/** Sites carry the corpus names; the codes themselves are fixture-local. */
const SITE_GAS = 'SITE-GAS'
const SITE_JPMC = 'SITE-JPMC'
const SITE_PHOSPHATE = 'SITE-PHOSPHATE'

const PERIOD = '2026-05'
const PERIOD_DATE = '2026-05-15'

/**
 * requirements.md case D6 — "GAS shifts: basic 1.859–2.014/h vs OT/rest 1.462, PH 1.754
 * — premium hour cheaper than basic". The two denominators behind those rates: basic on
 * المطلوب (156 h at GAS1, 144 h at GAS2) and premiums on the monthly 248. On a 290 JOD
 * scale that is 290/156 = 1.859 basic against 1.5 × 290/248 = 1.754 on a public holiday.
 */
const GAS_BASIC_DENOMINATOR = '156.0000'
const GAS_PREMIUM_DENOMINATOR = '248.0000'

/**
 * requirements.md §216 and case D1 — "Ahmad Akram (Shidiya daily K): 336h → 240 basic +
 * 96 OT; pay (240÷8)×14 + 96×1 = 516". Basic 14 ÷ 8 = 1.75 JOD/h, overtime a flat
 * 1.00 JOD/h. The denominators are equal here (BR-3's default: the premium denominator
 * defaults to the basic one), so the only thing below basic is the negotiated rate.
 */
const DAILY_WAGE_DENOMINATOR = '8.0000'
const DAILY_BASIC_HOURLY = '1.7500'
const DAILY_FLAT_OVERTIME_HOURLY = '1.0000'

/** The healthy default BR-3 prescribes: premium denominator = basic denominator. */
const MATCHED_DENOMINATOR = '248.0000'

const RULE_GAS_INVERSION = fixtureId('RGAS248', 1)
const RULE_JPMC_FLAT_OT = fixtureId('RJPMCFLAT', 2)

const ACTIVATION_REASON = 'الأجر اليومي المتفق عليه في العقد التجاري — أُقرّ التحذير'

// ------------------------------------------------------------------- cohorts
//
// Three cohorts, one per site, so "the cohort named" can actually be checked: a finding
// that fires on all three would be indistinguishable from a finding that fires on none.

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

const COHORT_GAS = cohort(SITE_GAS, 'shifts', 'DEPT-SHIFTS')
const COHORT_JPMC = cohort(SITE_JPMC, 'daily_wage', 'DEPT-MAINT-CENTRAL')
const COHORT_PHOSPHATE = cohort(SITE_PHOSPHATE, 'monthly', 'DEPT-OPERATIONS')

const COHORTS = [COHORT_GAS, COHORT_JPMC, COHORT_PHOSPHATE]

/** The seed cohort source is P0-T12's own; these specs pin the population instead. */
function fixedCohorts(subjects: TargetingSubject[]): CohortSource {
  return { enumerate: async () => subjects }
}

// -------------------------------------------------------------- the rule sets

/**
 * One system-scope rule of every kind, matching every cohort, with the template
 * defaults. Without it the report is a wall of `gap` rows and nothing can be concluded
 * about the denominator check at all — least of all that a set with a flat overtime rate
 * activates, which needs a report with zero errors in it.
 *
 * `ot_rule` is the exception: its parameters are stated rather than inherited, because
 * the fixture template's defaults (basic 1.0000, premium 1.7500) are themselves an
 * inversion under INV-16 and would seed the very finding these scenarios are isolating.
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
        ? {
            enabled: true,
            basic_denominator: MATCHED_DENOMINATOR,
            premium_denominator: MATCHED_DENOMINATOR,
          }
        : {},
  }))
}

/** Case D6: premiums on ÷248 while basic sits on المطلوب. The defect BR-3 names. */
function invertedDenominatorRule(templates: Map<RuleKind, SeededTemplate>): RuleSpec {
  return {
    id: RULE_GAS_INVERSION,
    kind: 'ot_rule',
    targeting: target('site', 'eq', SITE_GAS),
    scopeLevel: SCOPE_LEVELS.site,
    priority: 0,
    templateId: templates.get('ot_rule')!.id,
    parameters: {
      enabled: true,
      basic_denominator: GAS_BASIC_DENOMINATOR,
      premium_denominator: GAS_PREMIUM_DENOMINATOR,
    },
  }
}

/** Case D1: matched denominators, but a negotiated flat overtime rate below basic. */
function flatOvertimeRule(templates: Map<RuleKind, SeededTemplate>): RuleSpec {
  return {
    id: RULE_JPMC_FLAT_OT,
    kind: 'ot_rule',
    targeting: target('site', 'eq', SITE_JPMC),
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
  inversion?: boolean
  flatOvertime?: boolean
}): Promise<World> {
  const templates = await seedTemplates()

  // Two staff accounts, because activation refuses an activator who is also the author
  // once a second staff account exists (PRD §7.3). One account would make these tests
  // pass for a reason that has nothing to do with denominators.
  const author = await seedUser({ id: fixtureId('STAFFA', 1), login: 'rule-author' })
  const activator = await seedUser({
    id: fixtureId('STAFFB', 2),
    login: 'rule-activator',
    roles: [{ code: 'payroll_accountant', permissions: ['rules.rule_set.activate'] }],
  })

  const rules = baseRules(templates)
  if (options.inversion) rules.push(invertedDenominatorRule(templates))
  if (options.flatOvertime) rules.push(flatOvertimeRule(templates))

  const { id: setId } = await seedDraftRuleSet({
    id: options.id,
    name: 'INV-16 denominators',
    createdBy: author.id,
    rules,
  })
  return { setId, author: author.id, activator: activator.id }
}

// ------------------------------------------------------------------- helpers

const errorsOf = (report: CompletenessReport): CompletenessRow[] =>
  report.rows.filter((row) => row.severity === 'error')

const warningsOf = (report: CompletenessReport): CompletenessRow[] =>
  report.rows.filter((row) => row.severity === 'warning')

function checkerOver(subjects: TargetingSubject[] = COHORTS) {
  return createCompletenessChecker({ cohorts: fixedCohorts(subjects) })
}

/**
 * The state a draft is in once its dry run has been read: a report bound to the hash the
 * report was computed for. `activateSeededRuleSet` in the fixtures writes this AND flips
 * the set to active, which is exactly what these scenarios must not do — the question
 * here is what activate() itself decides.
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

/**
 * What the A-12 acknowledgement checkbox posts (spec §2.4 and §5 A-12): the warnings the
 * person accepted, who they were and when. Written as SQL because the P0 rules surface
 * has no acknowledge() — the columns in migration 0006 are the contract the gate names.
 */
async function acknowledgeWarnings(reportId: string, codes: string[], by: string): Promise<void> {
  await ownerPool().query(
    `UPDATE completeness_report
        SET acknowledged_warnings = $2::jsonb, acknowledged_by = $3, acknowledged_at = now()
      WHERE id = $1`,
    [reportId, JSON.stringify(codes), by],
  )
}

type StoredReport = {
  error_count: number
  warning_count: number
  acknowledged_warnings: string[]
  acknowledged_by: string | null
  acknowledged_at: Date | null
}

async function storedReport(id: string): Promise<StoredReport | undefined> {
  const { rows } = await ownerPool().query<StoredReport>(
    `SELECT error_count, warning_count, acknowledged_warnings, acknowledged_by, acknowledged_at
       FROM completeness_report WHERE id = $1`,
    [id],
  )
  return rows[0]
}

async function statusOf(setId: string): Promise<string | undefined> {
  const { rows } = await ownerPool().query<{ status: string }>(
    'SELECT status FROM rule_set WHERE id = $1',
    [setId],
  )
  return rows[0]?.status
}

// ------------------------------------------------------------------ scenarios

describe('phase-0 gate · INV-16 · a premium denominator above the basic one is an error', () => {
  let world: World

  beforeEach(async () => {
    world = await seedWorld({ id: fixtureId('SETGAS248', 1), inversion: true })
  })

  it('reports the GAS ÷248 premium denominator as an error against that cohort', async () => {
    const report = await checkerOver().check(world.setId, PERIOD, world.author)

    const errors = errorsOf(report)
    // Exactly one error: the base set covers every kind for every cohort, so anything
    // else on this list means the check is reporting something it was not asked about.
    expect(
      errors.map((row) => row.code),
      'the seeded inversion should be the only error',
    ).toEqual(['denominator_inversion'])

    const inversion = errors[0]
    expect(inversion?.severity).toBe('error')
    expect(inversion?.kind).toBe('ot_rule')
    // "The cohort named" is the whole deliverable (INV-11). A finding that says a
    // denominator is inverted somewhere is a finding nobody can act on.
    expect(inversion?.cohort.site).toBe(SITE_GAS)
    expect(inversion?.rules).toContain(RULE_GAS_INVERSION)
    expect(inversion?.parameter).toBe('premium_denominator')
    expect(report.errorCount).toBe(1)
  })

  it('leaves the cohorts on matched denominators alone', async () => {
    // JPMC and Phosphate inherit the system rule, whose two denominators are equal.
    // Reporting them would send someone to fix a rule that is not broken, and a report
    // that cries wolf on healthy cohorts stops being read.
    const report = await checkerOver().check(world.setId, PERIOD, world.author)
    const sites = errorsOf(report).map((row) => row.cohort.site)
    expect(sites).toEqual([SITE_GAS])
  })

  it('links the finding to the rule and the parameter that has to change', async () => {
    // Third meeting §4.3: the fix link is the difference between a report and a to-do
    // list nobody works through.
    const report = await checkerOver().check(world.setId, PERIOD, world.author)
    const link = errorsOf(report)[0]?.fix_link ?? ''
    expect(link).toContain(`set=${world.setId}`)
    expect(link).toContain(`rule=${RULE_GAS_INVERSION}`)
    expect(link).toContain('param=premium_denominator')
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

describe('phase-0 gate · INV-16 · a negotiated flat overtime rate is a warning', () => {
  let world: World

  beforeEach(async () => {
    world = await seedWorld({ id: fixtureId('SETJPMCFLAT', 2), flatOvertime: true })
  })

  it('reports flat 1.00 overtime under basic 1.75 as a warning, never as an error', async () => {
    const report = await checkerOver().check(world.setId, PERIOD, world.author)

    // This is the assertion the v1.1 narrowing exists for. If it ever becomes an error,
    // the Shidiya/JPMC/GAS daily-wage files cannot be configured at all and §8.2's
    // parallel-run gate cannot reconcile them.
    expect(
      errorsOf(report).map((row) => row.code),
      'a negotiated flat overtime rate is a commercial term, not a misconfiguration',
    ).toEqual([])
    expect(report.errorCount).toBe(0)

    const warnings = warningsOf(report)
    expect(warnings.map((row) => row.code)).toEqual(['premium_below_basic'])
    expect(warnings[0]?.severity).toBe('warning')
    expect(warnings[0]?.kind).toBe('ot_rule')
    expect(warnings[0]?.cohort.site).toBe(SITE_JPMC)
    expect(warnings[0]?.rules).toContain(RULE_JPMC_FLAT_OT)
    expect(report.warningCount).toBe(1)
  })

  it('blocks activation while the warning is unacknowledged', async () => {
    // A warning nobody has to answer is a warning nobody reads. The point of the
    // narrowing is not that the inversion is tolerated — it is that a person accepts it
    // by name before payroll starts paying it.
    //
    // WarningsUnacknowledged, not CompletenessErrors: this report has ZERO errors, and
    // the sibling case above pins errorCount at 0 for this same rule set. Telling an
    // operator "the completeness check found errors" when it found none sends them
    // looking for a fault that is not there. The two codes exist precisely to keep
    // "you have something to fix" and "you have something to accept" apart.
    const report = await checkerOver().check(world.setId, PERIOD, world.author)
    await attachDryRunReport(world.setId, report.versionHash, world.activator)

    await expect(
      createActivationService().activate(world.setId, world.activator, ACTIVATION_REASON),
    ).rejects.toMatchObject({ code: DOMAIN_ERROR_CODES.WarningsUnacknowledged, status: 409 })

    expect(await statusOf(world.setId)).toBe('draft')
  })

  it('records the acknowledgement on the report and then lets the set activate', async () => {
    const report = await checkerOver().check(world.setId, PERIOD, world.author)
    await attachDryRunReport(world.setId, report.versionHash, world.activator)

    await acknowledgeWarnings(report.id, ['premium_below_basic'], world.activator)

    // The acknowledgement lives on the report, with a name and a time against it — a
    // tick that leaves no row is the same as no tick a year later in a dispute.
    const stored = await storedReport(report.id)
    expect(stored?.acknowledged_warnings).toEqual(['premium_below_basic'])
    expect(stored?.acknowledged_by).toBe(world.activator)
    expect(stored?.acknowledged_at).not.toBeNull()

    const activated = await createActivationService().activate(
      world.setId,
      world.activator,
      ACTIVATION_REASON,
    )
    expect(activated.status).toBe('active')
    expect(await statusOf(world.setId)).toBe('active')
  })
})

describe('phase-0 gate · INV-16 · acknowledging a warning does not clear an error', () => {
  let world: World

  beforeEach(async () => {
    world = await seedWorld({
      id: fixtureId('SETGASJPMC', 3),
      inversion: true,
      flatOvertime: true,
    })
  })

  it('reports the GAS error and the JPMC warning side by side', async () => {
    const report = await checkerOver().check(world.setId, PERIOD, world.author)

    expect(errorsOf(report).map((row) => row.code)).toEqual(['denominator_inversion'])
    expect(errorsOf(report)[0]?.cohort.site).toBe(SITE_GAS)

    const flat = warningsOf(report).find((row) => row.cohort.site === SITE_JPMC)
    expect(flat?.code, 'the flat contract still only warns, next door to a real error').toBe(
      'premium_below_basic',
    )
  })

  it('still refuses activation after every warning has been acknowledged', async () => {
    const report = await checkerOver().check(world.setId, PERIOD, world.author)
    await attachDryRunReport(world.setId, report.versionHash, world.activator)

    // Acknowledge everything a person could tick. The error is not on that list, and no
    // amount of acknowledging is allowed to reach it — otherwise the acknowledgement
    // checkbox becomes a way to activate anything.
    await acknowledgeWarnings(
      report.id,
      warningsOf(report).map((row) => row.code),
      world.activator,
    )

    await expect(
      createActivationService().activate(world.setId, world.activator, ACTIVATION_REASON),
    ).rejects.toMatchObject({ code: DOMAIN_ERROR_CODES.CompletenessErrors, status: 409 })

    expect(await statusOf(world.setId)).toBe('draft')

    const stored = await storedReport(report.id)
    expect(stored?.acknowledged_by, 'the acknowledgement was recorded').toBe(world.activator)
    expect(stored?.error_count, 'and it changed nothing about the error').toBeGreaterThan(0)
  })
})

describe('phase-7 gate · classification source and billing OT pairing', () => {
  async function seedPairingWorld(options: {
    source: string
    regularHours: string | null
    billingSource?: string
    setSuffix: string
  }): Promise<{ setId: string; author: string }> {
    const templates = await seedTemplates()
    const author = await seedUser({
      id: fixtureId(`STAFFPAIR${options.setSuffix}`, 1),
      login: `pairing-author-${options.setSuffix.toLowerCase()}`,
    })
    const rules = baseRules(templates).filter(
      ({ kind }) => kind !== 'classification_source' && kind !== 'billing_ot',
    )
    rules.push({
      id: fixtureId(`RSRC${options.setSuffix}`, 2),
      kind: 'classification_source',
      targeting: target('legal_entity', 'eq', 'TAJWAL'),
      scopeLevel: SCOPE_LEVELS.system,
      priority: 0,
      templateId: templates.get('classification_source')!.id,
      parameters: {
        enabled: true,
        source: options.source,
        regular_hours: options.regularHours,
      },
    })
    if (options.billingSource !== undefined) {
      rules.push({
        id: fixtureId(`RBILL${options.setSuffix}`, 3),
        kind: 'billing_ot',
        targeting: target('legal_entity', 'eq', 'TAJWAL'),
        scopeLevel: SCOPE_LEVELS.system,
        priority: 0,
        templateId: templates.get('billing_ot')!.id,
        parameters: {
          enabled: true,
          source: options.billingSource,
        },
      })
    }

    const { id: setId } = await seedDraftRuleSet({
      id: fixtureId(`SETPAIR${options.setSuffix}`, 4),
      name: 'classification source and billing OT pairing',
      createdBy: author.id,
      rules,
    })
    return { setId, author: author.id }
  }

  it('requires regular_hours and by_checkout_time for checkout_threshold', async () => {
    const world = await seedPairingWorld({
      source: 'checkout_threshold',
      regularHours: null,
      billingSource: 'from_classification',
      setSuffix: 'CT',
    })
    const report = await checkerOver([COHORT_GAS]).check(world.setId, PERIOD, world.author)

    expect(errorsOf(report).map((row) => row.code).toSorted()).toEqual(
      ['checkout_threshold_regular_hours_missing', 'classification_billing_ot_mismatch'].toSorted(),
    )
  })

  it('requires checkout_threshold for billing by_checkout_time', async () => {
    const world = await seedPairingWorld({
      source: 'roster_comparison',
      regularHours: null,
      billingSource: 'by_checkout_time',
      setSuffix: 'OT',
    })
    const report = await checkerOver([COHORT_GAS]).check(world.setId, PERIOD, world.author)

    expect(errorsOf(report).map((row) => row.code)).toEqual(['classification_billing_ot_mismatch'])
  })

  it('reports a missing billing_ot resolution for checkout_threshold', async () => {
    const world = await seedPairingWorld({
      source: 'checkout_threshold',
      regularHours: '8',
      setSuffix: 'MISSING',
    })
    const report = await checkerOver([COHORT_GAS]).check(world.setId, PERIOD, world.author)

    expect(errorsOf(report).map((row) => row.code)).toContain('classification_billing_ot_mismatch')
    expect(
      errorsOf(report).find((row) => row.code === 'classification_billing_ot_mismatch')?.kind,
    ).toBe('classification_source')
  })
})
