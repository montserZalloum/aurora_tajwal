import { readdir, readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  Money,
  SCOPE_LEVELS,
  truncate,
  type ResolutionTraceStep,
  type TargetingSubject,
  type TraceStepKind,
} from '@tajwal/contracts'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createMonthlyEvaluator } from '../../../src/kernel/rules/index.js'
import { registerPayrollDryRunEvaluator } from '../../../src/money/payroll/index.js'
import {
  activateSeededRuleSet,
  fixtureId,
  seedDraftRuleSet,
  seedTemplates,
  target,
} from '../../fixtures/p0/index.js'

// PD-362: `createMonthlyEvaluator()` reads the kernel's registry. This spec never boots
// `AppModule`, so it registers the payroll evaluator itself — one line, the same function
// `PayrollRunModule`'s constructor calls at boot.
beforeAll(() => {
  registerPayrollDryRunEvaluator()
})

/**
 * Phase-0 exit gate — gate.md §2, row `monthly-golden-576-9230.spec.ts`:
 * "spec §2.6 numbers exactly: line 576.9230, net 576.92, perfect attendance
 * 600.0000; trace steps match the PRD §4.5 example in kind order, `from` strings
 * and `formula.expr`; truncate is called at exactly the allowed call sites."
 *
 * Red until P0-T13 (dry run, activation guardrails, `pay_model.monthly`).
 * `createMonthlyEvaluator()` throws until then.
 *
 * THE FOURTH DECIMAL IS THE POINT.
 *
 * `600 ÷ (8 × 31) × (200 + 40 × 25/26 + 0)` is 576.923076…, and three defensible
 * implementations give three different answers:
 *
 *   576.9230  truncated at the line's NUMERIC(18,4) scale   — what the corpus does
 *   576.9231  rounded half-up at four decimals              — what a `toFixed` gives
 *   576.9229  computed from the DISPLAYED 38.4615 rest      — what a screen-shaped
 *             entitlement instead of from the ratio            implementation gives
 *
 * The customer's corpus truncates (PRD §4.5 v1.1 correction (c), INV-6). If ours
 * rounds instead, every row of phase 5's parallel run lands in difference bucket (d)
 * — "explained by rounding" — and a migration nobody can sign off is a migration
 * that does not happen. One hundredth of a fils at a time. So every assertion here
 * is on an exact string; there is no tolerance anywhere in this file, and a test
 * that asserted a rounded value would pass on a wrong implementation.
 *
 * WHERE THE INPUTS COME FROM.
 *
 * Spec §2.6: the rest-entitlement inputs (`roster_hours`, the weeks, the ratio) are
 * computed in phase 5 by `rest_proration`; in P0 the evaluator receives them as
 * inputs from the fixture, so the formula and the trace can be proven now. There is
 * no attendance data and no `employment_contract` in phase 0, and
 * `DryRunEvaluator.evaluate()` takes only `(ruleSetId, subject, period)` — so the
 * fixture supplies them the one way a subject-independent evaluator can read them:
 * as parameters on the `pay_model` rule that wins for the subject. That is also how
 * the dry-run gate expresses a per-person salary override (gate.md, a fixture salary
 * override for one person), so the two specs agree about what a P0 pay model is.
 *
 * The rule set deliberately reproduces the PRD's own arrangement: a system-scope
 * default and a site-scope rule for `Maint`, both matching, the site one winning.
 * A golden case resolved from a single rule would prove the arithmetic and nothing
 * about the engine that chose it.
 */

// --------------------------------------------------------------- the golden case
//
// Every number below is quoted from spec §2.6, which quotes PRD §4.5. None of it
// comes from an implementation; that is the rule in CONVENTIONS.md §5.

const PERIOD = '2026-05'
/** May 2026 begins on a Friday, so its Sat–Thu weeks are [6, 6, 6, 6, 2] = 26 days. */
const DATE = '2026-05-01'
const SITE_MAINT = 'Maint' // PRD §4.5: `scope=site(Maint) > scope=system`
/** PRD §4.5's subject: person 4471, the man who worked 25 of 26 available days. */
const PERSON_GOLDEN = 'PERSON-4471'
/** The same contract with nothing missed — the BR-7 sanity check of PRD §4.5. */
const PERSON_PERFECT = 'PERSON-4472'

const LINE_AMOUNT = '576.9230'
const NET_PAYABLE = '576.92'
const PERFECT_ATTENDANCE = '600.0000'
/** 40 × 25/26 = 38.461538…, truncated for display at four decimals. Never 38.4616. */
const REST_ENTITLEMENT_DISPLAYED = '38.4615'
/** PRD §4.5 verbatim. The ratio appears unrounded: the expression IS the computation. */
const PRD_FORMULA_EXPR = '600 ÷ (8 × 31) × (200 + 40 × 25/26 + 0)'

/**
 * The §2.6 inputs as the fixture supplies them.
 *
 * `calendar_days` is deliberately absent: PRD §4.5 has it `from: "computed(period)"`,
 * and an evaluator that accepted 31 as an input could be handed a month that does not
 * exist — which is exactly the defect v1.1 fixed in the PRD's own worked example.
 */
const GOLDEN_INPUTS = {
  enabled: true,
  salary: '600.0000',
  denominator_hours_per_day: 8,
  employed_days: 31,
  /** PH-INCLUSIVE pattern hours, 8 h × 26 days. NOT المطلوب (INV-22). */
  roster_hours: '208.0000',
  /** 25 worked days × 8 h, the day_classification rollup phase 4 will produce. */
  basic_hours: '200.0000',
  /** Weighted by available days (v1.1 correction (b)): Σ25 ÷ Σ26 = 0.961538… */
  weeks: [
    { worked: 6, available: 6 },
    { worked: 6, available: 6 },
    { worked: 6, available: 6 },
    { worked: 6, available: 6 },
    { worked: 1, available: 2 },
  ],
  min_qualifying_days: 0,
  holiday_allowance: '0.0000',
  authorised_overtime_hours: '0.0000',
}

/** The same month, nothing missed: basic 208 + rest 40 + holiday 0 = 248 = 8 × 31. */
const PERFECT_INPUTS = {
  ...GOLDEN_INPUTS,
  basic_hours: '208.0000',
  weeks: [
    { worked: 6, available: 6 },
    { worked: 6, available: 6 },
    { worked: 6, available: 6 },
    { worked: 6, available: 6 },
    { worked: 2, available: 2 },
  ],
}

/**
 * PRD §4.5's steps, in order — as PD-373 corrected them.
 *
 * PD-373: the dry-run/payroll trace carries NO `net_payable` step. Spec §1.2 v1.1 removed
 * `net_payable` from the payslip; the second truncation is the SETTLEMENT's (T13, INV-6
 * site 2), not a dry-run figure's. The one `rounding` step is `line_amount`, at the
 * line's NUMERIC(18,4) scale — so the PRD's single `{rounding, line_amount, net_payable}`
 * object becomes one step here, and the test that earlier asserted two now asserts one.
 */
const PRD_STEP_KINDS: readonly TraceStepKind[] = [
  'pay_model',
  'parameter', // calendar_days
  'parameter', // employed_days
  'parameter', // salary
  'input', // basic_hours
  'input', // rest_entitlement
  'input', // holiday_allowance
  'input', // authorised_overtime_hours
  'formula',
  'rounding', // line_amount, 4 dp (PD-373 — net_payable is the settlement's)
  'override',
]

type Seeded = { setId: string; systemRuleId: string; siteRuleId: string; personRuleId: string }

async function seedGoldenRuleSet(): Promise<Seeded> {
  const templates = await seedTemplates()
  const template = templates.get('pay_model')!

  const setId = fixtureId('SETMONTHLYGOLDEN', 1)
  const systemRuleId = fixtureId('RULEPAYSYSTEM', 1)
  const siteRuleId = fixtureId('RULEPAYMAINT', 2)
  const personRuleId = fixtureId('RULEPAYPERFECT', 3)

  await seedDraftRuleSet({
    id: setId,
    name: 'monthly golden',
    rules: [
      {
        // r_monthly_default of PRD §4.5: matches, loses to the site rule.
        id: systemRuleId,
        kind: 'pay_model',
        targeting: target('legal_entity', 'eq', 'TAJWAL'),
        scopeLevel: SCOPE_LEVELS.system,
        priority: 0,
        templateId: template.id,
        parameters: { ...GOLDEN_INPUTS, salary: '500.0000' },
      },
      {
        // r_maint_monthly: the winner, carrying the §2.6 inputs.
        id: siteRuleId,
        kind: 'pay_model',
        targeting: target('site', 'eq', SITE_MAINT),
        scopeLevel: SCOPE_LEVELS.site,
        priority: 0,
        templateId: template.id,
        parameters: GOLDEN_INPUTS,
      },
      {
        // The perfect-attendance colleague. A person-scope rule because the inputs
        // differ per person and, in P0, the inputs live on the rule.
        id: personRuleId,
        kind: 'pay_model',
        targeting: target('person', 'in', [PERSON_PERFECT]),
        scopeLevel: SCOPE_LEVELS.person,
        priority: 0,
        templateId: template.id,
        parameters: PERFECT_INPUTS,
      },
    ],
  })
  await activateSeededRuleSet(setId, { effectiveFrom: '2026-01-01' })
  return { setId, systemRuleId, siteRuleId, personRuleId }
}

function subject(personId: string): TargetingSubject {
  return {
    legal_entity: 'TAJWAL',
    site: SITE_MAINT,
    tags: [],
    person_id: personId,
    date: DATE,
  }
}

/** A named step, or a failure that says which one is missing rather than `undefined`. */
function stepOf(
  steps: readonly ResolutionTraceStep[],
  kind: TraceStepKind,
  label?: string,
): ResolutionTraceStep {
  const found = steps.find((step) => step.kind === kind && (label ?? step.label) === step.label)
  if (!found) {
    throw new Error(
      `the trace has no ${kind} step${label ? ` labelled ${label}` : ''} — PRD §4.5 requires one`,
    )
  }
  return found
}

describe('phase-0 gate · pay_model.monthly, the PRD §4.5 golden case', () => {
  let seeded: Seeded

  beforeEach(async () => {
    seeded = await seedGoldenRuleSet()
  })

  it('produces the line amount 576.9230, truncated and not rounded', async () => {
    const evaluator = createMonthlyEvaluator()
    const { amount } = await evaluator.evaluate(seeded.setId, subject(PERSON_GOLDEN), PERIOD)

    // Money, not a number and not a string: there is no supported way back to a
    // float from an amount, and the assertion is on the stated scale (INV-5).
    expect(amount).toBeInstanceOf(Money)
    expect(amount.toString()).toBe(LINE_AMOUNT)
    expect(amount.scale, 'the line is stated at its NUMERIC(18,4) scale').toBe(4)
    expect(amount.toJSON(), 'money crosses the wire as a string').toBe(LINE_AMOUNT)
  })

  it('nets 576.92 — the settlement-side truncation, no longer a trace step', async () => {
    // PD-373: spec §1.2 v1.1 removed `net_payable` from the payslip, so the dry-run trace
    // carries NO `net_payable` step; the 2-dp truncation is the SETTLEMENT's (T13, INV-6
    // site 2). The arithmetic stays here, on the returned amount only — `truncate(amount, 2)`
    // is a TEST call site, never an api/src one.
    const evaluator = createMonthlyEvaluator()
    const { amount } = await evaluator.evaluate(seeded.setId, subject(PERSON_GOLDEN), PERIOD)

    expect(truncate(amount, 2).toString()).toBe(NET_PAYABLE)
  })

  it('is not 576.9231 and not 576.9229 — the two ways to get this wrong', async () => {
    const evaluator = createMonthlyEvaluator()
    const { amount, steps } = await evaluator.evaluate(seeded.setId, subject(PERSON_GOLDEN), PERIOD)

    // The trace DISPLAYS the rest entitlement truncated to four decimals, exactly as
    // the PRD does. The line is nevertheless 576.9230, which is only reachable from
    // the ratio: 200 + 38.4615 gives 576.9229, a third number. Asserting both facts
    // in one place is what proves the computation ran at full precision rather than
    // off the screen value.
    expect(stepOf(steps, 'input', 'rest_entitlement').value).toBe(REST_ENTITLEMENT_DISPLAYED)
    expect(amount.toString()).not.toBe('576.9229')
    // 576.9231 is 576.923076… rounded half-up. TRUNC, never ROUND (INV-6).
    expect(amount.toString()).not.toBe('576.9231')
    expect(amount.toString()).toBe(LINE_AMOUNT)
  })

  it('pays exactly 600.0000 for perfect attendance', async () => {
    // BR-7 in one line: completion to 248 is the algebraic condition for being paid
    // in full — basic 208 + rest 40 + holiday 0 = 8 × 31. If this comes back as
    // 599.9999 the proration is losing a fraction on every full month, on every
    // employee, forever, and nobody will report it because it looks almost right.
    const evaluator = createMonthlyEvaluator()
    const { amount, steps } = await evaluator.evaluate(seeded.setId, subject(PERSON_PERFECT), PERIOD)

    expect(amount.toString()).toBe(PERFECT_ATTENDANCE)
    expect(stepOf(steps, 'rounding', 'line_amount').value).toBe(PERFECT_ATTENDANCE)
    // PD-373: the 2-dp figure is the settlement's; here it is the test's own arithmetic.
    expect(truncate(amount, 2).toString()).toBe('600.00')
    // The person-scope rule is what carried these inputs; the trace must say so.
    expect(stepOf(steps, 'pay_model').ruleId).toBe(seeded.personRuleId)
  })
})

describe('phase-0 gate · the golden trace is the PRD §4.5 trace', () => {
  let seeded: Seeded

  beforeEach(async () => {
    seeded = await seedGoldenRuleSet()
  })

  it('carries the PRD steps in kind order', async () => {
    const evaluator = createMonthlyEvaluator()
    const { steps } = await evaluator.evaluate(seeded.setId, subject(PERSON_GOLDEN), PERIOD)
    expect(steps.map((step) => step.kind)).toEqual([...PRD_STEP_KINDS])
  })

  it('names the rule that won and why it won', async () => {
    const evaluator = createMonthlyEvaluator()
    const { steps } = await evaluator.evaluate(seeded.setId, subject(PERSON_GOLDEN), PERIOD)
    const payModel = stepOf(steps, 'pay_model')

    // PRD §4.5: because "scope=site(Maint) > scope=system". "the site rule won" is
    // not an answer to "why this number"; the comparison is. `ResolutionTraceStep`
    // has no `matched` field, so `from` carries both sides of it (spec §2.2).
    expect(payModel.from).toBe('scope=site(Maint) > scope=system')
    expect(payModel.ruleId).toBe(seeded.siteRuleId)
    expect(payModel.templateCode).toBe('monthly')
    // The template version the set was ACTIVATED against, not the newest one — a
    // template change must never retroactively alter a number already paid.
    expect(payModel.templateVersion).toBe(1)
    expect(payModel.ruleSetVersion).toBe(1)
  })

  it('states where every parameter and input came from', async () => {
    const evaluator = createMonthlyEvaluator()
    const { steps } = await evaluator.evaluate(seeded.setId, subject(PERSON_GOLDEN), PERIOD)

    // Derived from the period, never accepted as an input: PRD §4.5's v1.1 defect (a)
    // was a worked example whose month did not exist.
    const calendarDays = stepOf(steps, 'parameter', 'calendar_days')
    expect(calendarDays.value).toBe('31')
    expect(calendarDays.from).toBe('computed(period)')

    // PRD §4.5 sources these from `employment_contract#9912`. There is no employment
    // contract until phase 1, so in P0 the provenance is the rule that won — which
    // is the point of the field either way: the step must name the row the number
    // came from, so that a month later someone can go and look at it.
    for (const label of ['employed_days', 'salary'] as const) {
      const step = stepOf(steps, 'parameter', label)
      expect(step.from, `${label} must name its source`).toContain(seeded.siteRuleId)
    }
    expect(stepOf(steps, 'parameter', 'employed_days').value).toBe('31')
    expect(stepOf(steps, 'parameter', 'salary').value).toBe('600.0000')
    expect(
      stepOf(steps, 'parameter', 'salary').unit,
      'an amount not marked `money` is rendered through Number() by the trace viewer',
    ).toBe('money')

    // 25 worked days × 8 h. Phase 4's day_classification rollup will produce it.
    const basicHours = stepOf(steps, 'input', 'basic_hours')
    expect(basicHours.value).toBe('200.0000')
    expect(basicHours.from).toContain(seeded.siteRuleId)

    // BR-6a, verbatim from PRD §4.5: gap 40 h × ratio 0.961538. The gap is
    // MAX(0, 8 × 31 − 208) and the ratio is weighted by available days, so a single
    // absence costs the same wherever in the month it falls (v1.1 correction (b)).
    expect(stepOf(steps, 'input', 'rest_entitlement').from).toBe(
      'BR-6a weekly proration: gap 40h × ratio 0.961538',
    )

    // Zero here is a statement about THIS contract's holiday calendar, not about the
    // month. The PRD spells that out because a bare "0" invites someone to conclude
    // May 2026 had no public holiday and to "fix" it.
    const holiday = stepOf(steps, 'input', 'holiday_allowance')
    expect(holiday.value).toBe('0.0000')
    expect(holiday.from).toContain('BR-8')
    expect(holiday.from).toContain('FR-FRI-11')
    expect(holiday.from).toContain('NOT an assertion')

    const overtime = stepOf(steps, 'input', 'authorised_overtime_hours')
    expect(overtime.value).toBe('0.0000')
    expect(overtime.from).toContain('FR-ATT-6')
  })

  it('prints the formula as it was evaluated, with the ratio unrounded', async () => {
    const evaluator = createMonthlyEvaluator()
    const { steps } = await evaluator.evaluate(seeded.setId, subject(PERSON_GOLDEN), PERIOD)
    const formula = stepOf(steps, 'formula')

    expect(formula.expr).toBe(PRD_FORMULA_EXPR)
    // Displaying a truncated input and then multiplying it gives 576.92298 — a third
    // number. An expression that shows 38.4615 is describing a computation that did
    // not happen.
    expect(formula.expr).not.toContain(REST_ENTITLEMENT_DISPLAYED)
    expect(formula.value).toBe(LINE_AMOUNT)
    expect(formula.unit).toBe('money')
  })

  it('states the ONE line truncation, followed by the override step (PD-373)', async () => {
    // PD-373: the trace's single `rounding` step is `line_amount`. Spec §1.2 v1.1 moved
    // `net_payable` to the settlement (T13), so a `net_payable` step here is a dry-run
    // figure nobody pays — the PRD §4.5 v1.1 correction (c) stated both; PD-373 states one.
    const evaluator = createMonthlyEvaluator()
    const { steps } = await evaluator.evaluate(seeded.setId, subject(PERSON_GOLDEN), PERIOD)

    const rounding = steps.filter((step) => step.kind === 'rounding')
    expect(rounding).toHaveLength(1)
    expect(rounding[0]?.label).toBe('line_amount')
    expect(rounding[0]?.value).toBe(LINE_AMOUNT)
    expect(rounding[0]?.unit).toBe('money')

    // The PRD's last step is `{kind: "override", applied: false}`. An absent override
    // step is indistinguishable from a trace that never looked for one, so the step
    // is present and says so.
    expect(steps.at(-1)?.kind).toBe('override')
    expect(steps.at(-1)?.from).toBeTruthy()

    // The trace is persisted as jsonb and read back a month later. Every value in it
    // is a string; a number in this payload is a float in the audit record.
    for (const step of steps) {
      if (step.value !== undefined) expect(typeof step.value).toBe('string')
    }
  })
})

// ------------------------------------------------------- INV-6 · truncation points
//
// `truncate()` is the single truncation function, and every call site is a DECLARED
// truncation point in the money model (packages/contracts/src/money.ts). Phase 5 retires
// phase 0's two dry-run sites (PD-362) and declares its own two (PD-355/PD-362):
//   · T06 — `payslip_line.amount = truncate(exact_amount, 4)` in `src/money/payroll/`;
//   · T13 — `settlement.net_payable = truncate(net, 2)` in `src/money/disbursement/`.
//
// This is the PHASE-0 gate, and it must stay green NOW and after T13 — so it asserts the
// SET of sites is a subset of the two declared, and that `src/money/payroll` has exactly
// one call. Today `disbursement` has none (T13 has not landed), so the total is one; after
// T13 it is two. The EXACT final count is asserted by `invariants/inv-06.spec.ts`, which
// deliberately stays red until T13 lands its second call.
//
// Note what is NOT on it. The trace displays the rest entitlement as 38.4615, but
// that is hours formatted for a screen; `truncate()` returns Money and using it on a
// duration is a category error, not a declared truncation.

const API_DIR = fileURLToPath(new URL('../../../', import.meta.url))
const API_SRC = fileURLToPath(new URL('../../../src', import.meta.url))

const DECLARED_TRUNCATIONS = [
  {
    site: 'src/money/payroll/',
    scale: 4,
    why: 'payslip_line.amount — truncate(exact_amount, 4); T06 line builder (0504)',
  },
  {
    site: 'src/money/disbursement/',
    scale: 2,
    why: 'settlement.net_payable — truncate(net, 2); T13 settle() (0510)',
  },
  // R-6 / PD-17 (amended): billing's three truncations, all in the ONE file
  // `src/money/billing/amounts.ts` — the line amount (4), the tax (4) and the document
  // grand total (3). One list entry for the one file; the per-call count is inv-06's job.
  {
    site: 'src/money/billing/',
    scale: 4,
    why: 'billing line amount / tax / grand_total — amounts.ts, the ONE billing money file (R-6, PD-17)',
  },
] as const

async function typescriptFilesUnder(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true })
  const files: string[] = []
  for (const entry of entries) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) files.push(...(await typescriptFilesUnder(full)))
    else if (entry.name.endsWith('.ts')) files.push(full)
  }
  return files
}

/** Source with comments removed, so a doc comment naming `truncate(…)` is not a call. */
function code(source: string): string {
  return source.replaceAll(/\/\*[\S\s]*?\*\//g, '').replaceAll(/(^|[^:])\/\/.*$/gm, '$1')
}

describe('phase-0 gate · INV-6 truncation points', () => {
  it('calls truncate() only at the declared sites — one today, two after T13', async () => {
    const files = await typescriptFilesUnder(API_SRC)
    const callSites: Array<{ file: string; calls: number }> = []
    for (const file of files) {
      const calls = code(await readFile(file, 'utf8')).match(/\btruncate\s*\(/g)?.length ?? 0
      if (calls > 0) callSites.push({ file: relative(API_DIR, file), calls })
    }

    const allowed = new Set(DECLARED_TRUNCATIONS.map((point) => point.site))
    const undeclared = callSites
      .filter((site) => ![...allowed].some((prefix) => site.file.startsWith(prefix)))
      .map((site) => site.file)
    expect(
      undeclared,
      `truncate() may only be called at a declared truncation point: ${[...allowed].join(', ')}`,
    ).toEqual([])

    // T06's site exists and is exactly one call (the line builder); T13's is zero until it
    // lands. The SET is bounded by the declared list; the exact count is inv-06's job.
    const payrollCalls = callSites
      .filter((site) => site.file.startsWith('src/money/payroll/'))
      .reduce((sum, site) => sum + site.calls, 0)
    expect(payrollCalls, 'src/money/payroll has exactly one truncate() call (T06)').toBe(1)

    const total = callSites.reduce((sum, site) => sum + site.calls, 0)
    expect(
      total,
      `INV-6 declares ${DECLARED_TRUNCATIONS.length} truncation points (${DECLARED_TRUNCATIONS.map(
        (point) => `${point.scale} dp: ${point.why}`,
      ).join('; ')}); T06's is live and T13's is not yet landed, so the total is 1 today ` +
        'and will be 2 after T13. A new site needs a gate row, not a merge.',
    ).toBeGreaterThanOrEqual(1)
    // R-6 raised the ceiling from 2 to 5: phase 5's two sites plus billing's three
    // (`src/money/billing/amounts.ts`: line amount 4 dp, tax 4 dp, grand total 3 dp —
    // PD-17 as amended) — and R-29 / PD-505's two profitability cuts in the same file (the usage
    // cost amount 4 dp, the coverage ratio 4 dp). An eighth call still needs a gate row, not a merge.
    expect(
      total,
      'no more than the two phase-5 sites plus billing’s five (PD-17, R-6, R-29) may exist',
    ).toBeLessThanOrEqual(7)
  })
})
