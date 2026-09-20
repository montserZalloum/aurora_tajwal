import { Money, NOT_IMPLEMENTED_TEMPLATE, SCOPE_LEVELS, type RuleKind } from '@tajwal/contracts'
import { EMPLOYEES } from '@tajwal/seed-data'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  createDryRunner,
  createMonthlyEvaluator,
  createSeedCohortSource,
  type DryRunReport,
} from '../../../src/kernel/rules/index.js'
import { registerPayrollDryRunEvaluator } from '../../../src/money/payroll/index.js'
import {
  activateSeededRuleSet,
  fixtureId,
  seedDraftRuleSet,
  seedTemplates,
  target,
} from '../../fixtures/p0/index.js'
import { ownerPool } from '../../setup.js'

// PD-362: `createMonthlyEvaluator()` reads the kernel's registry; this spec never boots
// `AppModule`, so it registers the payroll evaluator itself.
beforeAll(() => {
  registerPayrollDryRunEvaluator()
})

/**
 * Phase-0 exit gate — "a dry run reports a per-employee money difference"
 * (gate.md §1; §2 row `api/test/gates/p0/dry-run-money-difference.spec.ts`).
 * Green when P0-T13 lands: the dry runner, the monthly evaluator, and the cohort
 * source they walk.
 *
 * The dry run is the only thing standing between an edited rule set and a payroll
 * month. Nobody can read a rule set and know what it will pay; they can read a
 * report that says «هذا الشخص كان 576.9230 وصار 634.6153». So the report has to be
 * two things at once: complete over the whole population — an unchanged person
 * missing from the report is indistinguishable from an unchanged person listed at
 * zero, and only one of those has been checked — and honest about what it could not
 * compute.
 *
 * The scenario is the ordinary one: someone gives one worker a rise. The draft is
 * the active set plus a single person-scope `pay_model.monthly` rule carrying a new
 * salary. Exactly one person may move; everyone else must be reported, and reported
 * at 0.0000. A dry run that quietly narrows itself to the rows that changed is how a
 * rule edit with an unnoticed side effect reaches a payslip.
 *
 * The other half is spec §2.5 and the `dry_run_report.skipped` comment in migration
 * 0006: templates with no evaluator are reported as skipped, never as a zero
 * difference. "No change" and "not computed" are different answers, and only one of
 * them is safe to activate on. In P0 that is every kind except `pay_model.monthly`,
 * so this is not a hypothetical — most of the set is uncomputed, and the report has
 * to say so out loud.
 */

/** The golden month (PRD §4.5): 2026-05, 31 calendar days, 26 available Sat–Thu days. */
const PERIOD = '2026-05'
const LEGAL_ENTITY = 'TAJWAL'
const RAN_BY = 'payroll-accountant'

/** PRD §4.5's golden salary, and a 10% rise for one person on top of it. */
const BASE_SALARY = '600.0000'
const RAISED_SALARY = '660.0000'
const FULL_RAISE = '60.0000'

/**
 * The person who gets the rise. Taken from the seed population rather than invented,
 * because the dry run walks the cohorts that population produces: a rule targeting
 * somebody who does not exist would produce a report with no changed row and pass
 * for the wrong reason. This assumes the cohort source projects `person_id` as the
 * seed employee's job number, which is the only identifier a P0 subject has.
 */
const RAISED_PERSON = EMPLOYEES[0]?.jobNo ?? 'NO-SEEDED-EMPLOYEE'

/** Money on the wire is a fixed four-decimal string — never a JS number (CONVENTIONS §6). */
const MONEY_4DP = /^-?\d+\.\d{4}$/

type Seeded = { activeSetId: string; draftSetId: string; draftHash: string }

/**
 * The active set and its successor draft. The draft is the active set copied, plus
 * one extra rule — nothing else differs — so any difference the report shows can
 * only have come from that one parameter.
 */
async function seedActiveAndDraft(): Promise<Seeded> {
  const templates = await seedTemplates()
  const payModel = templates.get('pay_model')!
  const rounding = templates.get('rounding')!
  const phMultiplier = templates.get('ph_multiplier')!

  const everyone = target('legal_entity', 'eq', LEGAL_ENTITY)
  const activeSetId = fixtureId('SETACTIVEV', 1)
  const draftSetId = fixtureId('SETDRAFTV', 2)
  const draftHash = 'hash-draft-v2'

  await seedDraftRuleSet({
    id: activeSetId,
    name: 'system v1',
    version: 1,
    versionHash: 'hash-active-v1',
    createdBy: 'author',
    rules: [
      {
        id: fixtureId('RULEACTPAY', 1),
        kind: 'pay_model',
        targeting: everyone,
        scopeLevel: SCOPE_LEVELS.system,
        templateId: payModel.id,
        parameters: { enabled: true, salary: BASE_SALARY, denominator_hours_per_day: 8 },
      },
      // Two kinds with no evaluator in P0. They are here because a real set has
      // them, and because the report must name them rather than average them in.
      {
        id: fixtureId('RULEACTROUND', 2),
        kind: 'rounding',
        targeting: everyone,
        scopeLevel: SCOPE_LEVELS.system,
        templateId: rounding.id,
        parameters: { enabled: true },
      },
      {
        id: fixtureId('RULEACTPH', 3),
        kind: 'ph_multiplier',
        targeting: everyone,
        scopeLevel: SCOPE_LEVELS.system,
        templateId: phMultiplier.id,
        parameters: { enabled: true },
      },
    ],
  })
  await activateSeededRuleSet(activeSetId, {
    effectiveFrom: '2026-01-01',
    versionHash: 'hash-active-v1',
  })

  await seedDraftRuleSet({
    id: draftSetId,
    name: 'system v2',
    version: 2,
    versionHash: draftHash,
    createdBy: 'author',
    rules: [
      {
        id: fixtureId('RULEDRAFTPAY', 1),
        kind: 'pay_model',
        targeting: everyone,
        scopeLevel: SCOPE_LEVELS.system,
        templateId: payModel.id,
        parameters: { enabled: true, salary: BASE_SALARY, denominator_hours_per_day: 8 },
      },
      {
        id: fixtureId('RULEDRAFTROUND', 2),
        kind: 'rounding',
        targeting: everyone,
        scopeLevel: SCOPE_LEVELS.system,
        templateId: rounding.id,
        parameters: { enabled: true },
      },
      {
        id: fixtureId('RULEDRAFTPH', 3),
        kind: 'ph_multiplier',
        targeting: everyone,
        scopeLevel: SCOPE_LEVELS.system,
        templateId: phMultiplier.id,
        parameters: { enabled: true },
      },
      // The whole difference between the two sets: one person, one new salary.
      {
        id: fixtureId('RULEDRAFTRAISE', 4),
        kind: 'pay_model',
        targeting: target('person', 'in', [RAISED_PERSON]),
        scopeLevel: SCOPE_LEVELS.person,
        templateId: payModel.id,
        parameters: { enabled: true, salary: RAISED_SALARY, denominator_hours_per_day: 8 },
      },
    ],
  })

  return { activeSetId, draftSetId, draftHash }
}

async function runDryRun(ruleSetId: string): Promise<DryRunReport> {
  // The evaluator is constructed first on purpose. Until P0-T13 lands this is the
  // line that throws, so the failure names the task that owns this gate rather than
  // P0-T12's cohort source.
  const runner = createDryRunner({
    evaluator: createMonthlyEvaluator(),
    cohorts: createSeedCohortSource(),
  })
  return runner.run(ruleSetId, PERIOD, RAN_BY)
}

/** The kinds in this set whose template has no evaluator, read back from the schema. */
async function kindsWithNoEvaluator(ruleSetId: string): Promise<RuleKind[]> {
  const { rows } = await ownerPool().query<{ kind: RuleKind }>(
    `SELECT DISTINCT r.kind
       FROM rule r
       JOIN rule_template t ON t.id = r.template_id
      WHERE r.rule_set_id = $1 AND t.implementation_key = $2
      ORDER BY 1`,
    [ruleSetId, NOT_IMPLEMENTED_TEMPLATE],
  )
  return rows.map((row) => row.kind)
}

describe('phase-0 gate · a dry run reports a per-employee money difference', () => {
  let seeded: Seeded

  beforeEach(async () => {
    seeded = await seedActiveAndDraft()
  })

  it('lists the raised person with before, after and delta as Money strings', async () => {
    const report = await runDryRun(seeded.draftSetId)

    const raised = report.rows.filter((row) => row.subject.person_id === RAISED_PERSON)
    expect(raised.length, 'the person the draft raises must appear in the report').toBeGreaterThan(
      0,
    )

    for (const row of raised) {
      expect(row.person_name_ar).toBe(EMPLOYEES[0]?.name)
      expect(row.before, 'before is a four-decimal string, not a float').toMatch(MONEY_4DP)
      expect(row.after).toMatch(MONEY_4DP)
      expect(row.delta).toMatch(MONEY_4DP)

      // The three columns have to reconcile with each other. A delta computed on a
      // different footing from the two amounts beside it is the sort of thing an
      // accountant finds by hand, once, in a month that has already been paid.
      expect(Money.of(row.after).sub(Money.of(row.before)).toString()).toBe(row.delta)

      expect(Money.of(row.delta).isZero(), 'the raised person did move').toBe(false)
      expect(Money.of(row.delta).isNegative(), 'a rise cannot pay less').toBe(false)

      // PRD §4.5: perfect attendance over the golden month pays the salary exactly
      // (600.0000 on a 600.0000 salary), so the ratio the formula multiplies the
      // salary by is at most 1. A 60.0000 rise in the parameter therefore raises the
      // line by at most 60.0000, and by less for anyone who missed a rostered hour.
      expect(Money.of(row.delta).cmp(Money.of(FULL_RAISE))).toBeLessThanOrEqual(0)
    }
  })

  it('reports everyone else, at exactly 0.0000', async () => {
    const report = await runDryRun(seeded.draftSetId)

    const others = report.rows.filter((row) => row.subject.person_id !== RAISED_PERSON)
    expect(others.length, 'the rest of the population is reported, not filtered out').toBeGreaterThan(
      0,
    )

    // Stated as a set so a failure prints the offending values rather than a count.
    expect(new Set(others.map((row) => row.delta))).toEqual(new Set(['0.0000']))
    expect(
      others.filter((row) => row.before !== row.after),
      'nobody else may move when only one person-scope rule was added',
    ).toEqual([])
  })

  it('counts the whole population, not the rows that changed', async () => {
    const report = await runDryRun(seeded.draftSetId)
    // The same source the runner walks, asked separately: "the population" is not a
    // number this spec is free to invent (INV-9 — aggregates are computed over the
    // full set and state their row count; the wire name is `total_row_count`).
    const population = await createSeedCohortSource().enumerate(PERIOD)

    expect(population.length, 'a one-row population would prove nothing').toBeGreaterThan(1)
    expect(report.rowCount).toBe(population.length)
    expect(report.rows.length).toBe(report.rowCount)

    // And the same count survives to the stored report, bound to the hash the
    // activation guardrail will later check it against.
    const { rows } = await ownerPool().query<{
      row_count: number
      version_hash: string
      status: string
    }>('SELECT row_count, version_hash, status FROM dry_run_report WHERE id = $1', [report.id])
    expect(rows[0]?.row_count).toBe(population.length)
    expect(rows[0]?.version_hash).toBe(seeded.draftHash)
    expect(rows[0]?.status).toBe('complete')
  })

  it('reports templates with no evaluator as skipped, never as a zero delta', async () => {
    const report = await runDryRun(seeded.draftSetId)
    const uncomputable = await kindsWithNoEvaluator(seeded.draftSetId)

    expect(uncomputable.length, 'the draft carries kinds P0 cannot evaluate').toBeGreaterThan(0)
    expect([...new Set(report.skipped.map((entry) => entry.kind))].sort()).toEqual(uncomputable)

    // `pay_model` is the one kind P0 does evaluate. If it ever appears here, the
    // money differences in the rows above are not differences at all.
    expect(report.skipped.map((entry) => entry.kind)).not.toContain('pay_model')

    for (const entry of report.skipped) {
      expect(
        entry.reason.trim().length,
        'a skipped kind states why, or the reader assumes it was checked',
      ).toBeGreaterThan(0)
    }
  })
})
