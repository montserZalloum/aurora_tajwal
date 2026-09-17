import { DOMAIN_ERROR_CODES, RULE_KINDS, SCOPE_LEVELS } from '@tajwal/contracts'
import type { RuleKind, TargetingSubject } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import type { WriteContext } from '../../src/platform/db/repository.js'
import {
  createCompletenessChecker,
  type CohortSource,
} from '../../src/kernel/rules/index.js'
import { createPayrollRunService } from '../../src/money/payroll/index.js'
import {
  fixtureId,
  seedDraftRuleSet,
  seedTemplates,
  seedUser,
  target,
  type RuleSpec,
  type SeededTemplate,
} from '../fixtures/p0/index.js'
import {
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedTaxBracketsFixture,
} from '../fixtures/p5/index.js'
import { ownerPool } from '../setup.js'

/**
 * PRD-INV-16 as narrowed in PRD §3.3. `gate.md` §2.1 row 8:
 *
 *   > a resolved `premium_denominator > basic_denominator` halts the run at the
 *   > affected cohort; the flat OT 1.00 below basic 1.75 (GAS/JPMC) runs after the
 *   > acknowledged warning
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** Wave 1 (T05/T06) landed the run and the pricer; the
 *   run-time halt is `denominator_inversion` (0515) on the slip and in
 *   `payroll_run.halt_reasons`. The phase-0 completeness half (the
 *   `denominator_inversion` error and the `premium_below_basic` warning with its
 *   acknowledgement) is the file's anchor.
 * - **Reaches the writer.** The halt is the RUN's output; the inverted `ot_rule` is
 *   seeded through the real rule fixtures (subject) — `seedPayrollRuleLayer` writes it as
 *   the active system set's parameters, so the run resolves it through its snapshot
 *   (PD-377). The acknowledgement is written by phase 0's own checker
 *   (`createCompletenessChecker().acknowledge`).
 * - **Golden not from the SUT.** GAS basic denominator 156, premium 248 (290 ÷ 156 =
 *   1.859 vs 1.5 × 290 ÷ 248 = 1.754): `requirements.md:510` (D1) and `:515` (D6), the
 *   same figures `completeness-denominator.spec.ts:72-83` pins. Flat OT: basic 1.75,
 *   OT flat 1.00 — `requirements.md:510` (D1), `docs/PRD.md:2413` (§8.2 row 10).
 *   INV-16 as narrowed: `docs/PRD.md:1174-1179` (§4.6), `requirements.md:293` (BR-3).
 * - **Negative control is reachable.** In the checker half the inverted `ot_rule` targets
 *   the GAS cohort only; JPMC and Phosphate inherit the matched-denominator system rule.
 *   In the run half the flat-OT case (1.00 under 1.75, a WARNING) runs to `completed` on
 *   the same fixture shape that the inverted case halts, so the halt is INV-16's and not
 *   the run's disposition toward any ot_rule patch.
 * - **Pins sourced.** `denominator_inversion` / `premium_below_basic`:
 *   `api/src/kernel/rules/index.ts:214-215`; `premium_denominator <= basic_denominator`:
 *   `docs/PRD.md:1174-1175`.
 * - **Tenancy probe: N/A.** Service + kernel only.
 */

const PERIOD = '2026-05'
const PERIOD_DATE = '2026-05-15'
const SITE_GAS = 'SITE-INV16-GAS'
const SITE_JPMC = 'SITE-INV16-JPMC'
const SITE_PHOSPHATE = 'SITE-INV16-PHOSPHATE'

const CTX: WriteContext = {
  actorId: 'p5-inv16',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-inv16-inv-16',
}

function cohort(site: string, attendanceType: string): TargetingSubject {
  return {
    legal_entity: 'TAJWAL',
    site,
    department: `DEPT-${site}`,
    attendance_type: attendanceType,
    tags: [],
    date: PERIOD_DATE,
  }
}
const COHORTS = [cohort(SITE_GAS, 'شفتات'), cohort(SITE_JPMC, 'يوميات'), cohort(SITE_PHOSPHATE, 'شهري')]

function fixedCohorts(): CohortSource {
  return { enumerate: async () => COHORTS }
}

/** One system rule of every kind, matching every cohort; `ot_rule` uses matched denominators. */
function baseRules(templates: Map<RuleKind, SeededTemplate>): RuleSpec[] {
  return RULE_KINDS.map((kind, index) => ({
    id: fixtureId(`RINV16${kind.replaceAll('_', '')}`, index + 1),
    kind,
    targeting: target('legal_entity', 'eq', 'TAJWAL'),
    scopeLevel: SCOPE_LEVELS.system,
    priority: 0,
    templateId: templates.get(kind)!.id,
    parameters:
      kind === 'ot_rule'
        ? { enabled: true, basic_denominator: '248.0000', premium_denominator: '248.0000' }
        : { enabled: true },
  }))
}

function invertedRule(templates: Map<RuleKind, SeededTemplate>): RuleSpec {
  return {
    id: fixtureId('RINV16GAS248', 1),
    kind: 'ot_rule',
    targeting: target('site', 'eq', SITE_GAS),
    scopeLevel: SCOPE_LEVELS.site,
    priority: 0,
    templateId: templates.get('ot_rule')!.id,
    parameters: { enabled: true, basic_denominator: '156.0000', premium_denominator: '248.0000' },
  }
}

function flatOvertimeRule(templates: Map<RuleKind, SeededTemplate>): RuleSpec {
  return {
    id: fixtureId('RINV16JPMCFLAT', 2),
    kind: 'ot_rule',
    targeting: target('site', 'eq', SITE_JPMC),
    scopeLevel: SCOPE_LEVELS.site,
    priority: 0,
    templateId: templates.get('ot_rule')!.id,
    parameters: {
      enabled: true,
      basic_denominator: '8.0000',
      premium_denominator: '8.0000',
      basic_hourly: '1.7500',
      premium_flat_hourly: '1.0000',
    },
  }
}

async function seedSet(rules: RuleSpec[]): Promise<{ setId: string; author: string }> {
  const author = (await seedUser({ id: fixtureId('INV16AUTHOR', rules.length), login: `inv16-author-${rules.length}` })).id
  const { id: setId } = await seedDraftRuleSet({
    id: fixtureId('SETINV16', rules.length),
    name: 'INV-16 denominators',
    createdBy: author,
    rules,
  })
  return { setId, author }
}

/** One monthly subject under the given active `ot_rule` parameters, run for May 2026. */
async function runUnderOtRule(otRule: Record<string, unknown>): Promise<{
  runStatus: string
  runHalts: Array<{ reason: string; employment_contract_id?: string }>
  slipStatus: string | null
  slipHaltReason: string | null
  contractId: string
}> {
  await seedPayrollRuleLayer({ parameters: { ot_rule: otRule } })
  await seedTaxBracketsFixture()
  const month = await seedPayrollMonthFixture({
    period: P5_PERIOD_MAY,
    attendanceType: 'شهري',
    payRateKind: 'monthly',
    payRate: '600.0000',
    hoursPerDay: 8,
    restWeekdays: [5],
  })
  const period = await seedAccountingPeriodFixture({
    departmentId: month.department.id,
    yearMonth: P5_PERIOD_MAY,
  })
  const started = await createPayrollRunService().start(
    { accounting_period_id: period.id, version_kind: 'audit' },
    CTX,
  )
  const { rows: runs } = await ownerPool().query<{ status: string; halt_reasons: unknown }>(
    `SELECT status, halt_reasons FROM payroll_run WHERE id = $1`,
    [started.run_id],
  )
  const { rows: slips } = await ownerPool().query<{ status: string; halt_reason: string | null }>(
    `SELECT status, halt_reason FROM payslip WHERE payroll_run_id = $1 AND employment_contract_id = $2`,
    [started.run_id, month.contract.id],
  )
  return {
    runStatus: runs[0]?.status ?? 'missing',
    runHalts: Array.isArray(runs[0]?.halt_reasons)
      ? (runs[0]!.halt_reasons as Array<{ reason: string; employment_contract_id?: string }>)
      : [],
    slipStatus: slips[0]?.status ?? null,
    slipHaltReason: slips[0]?.halt_reason ?? null,
    contractId: month.contract.id,
  }
}

describe('INV-16 · premium denominators may not invert basic', () => {
  it('halts the run at the affected cohort: the slip is halted denominator_inversion, never priced', async () => {
    // GAS's file: premiums on 248 against a basic denominator of 156 (requirements.md:510,
    // :515) — as PD-383's ratios, a premium ratio above the basic one.
    const outcome = await runUnderOtRule({
      enabled: true,
      basic_denominator: '156.0000',
      premium_denominator: '248.0000',
    })
    expect(outcome.slipStatus, 'spec §2.4: a premium denominator above the basic one is a halt').toBe('halted')
    expect(outcome.slipHaltReason, '0515: INV-16 names its own reason').toBe('denominator_inversion')
    expect(outcome.runStatus).toBe('halted')
    expect(
      outcome.runHalts.map((halt) => halt.reason),
      'payroll_run.halt_reasons carries the same vocabulary',
    ).toContain('denominator_inversion')
    const { rows: lines } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM payslip_line l JOIN payslip p ON p.id = l.payslip_id
        WHERE p.employment_contract_id = $1`,
      [outcome.contractId],
    )
    expect(lines[0]?.n, 'a halted slip carries no priced line').toBe('0')
  })

  it('the flat-OT warning is acknowledged through phase 0 (green anchor)', async () => {
    const templates = await seedTemplates()
    const { setId, author } = await seedSet([...baseRules(templates), flatOvertimeRule(templates)])

    // Phase 0's own acknowledge path is the GREEN anchor: the report carries the
    // warning, and acknowledging it is what unblocks activation.
    const checker = createCompletenessChecker({ cohorts: fixedCohorts() })
    const report = await checker.check(setId, PERIOD, author)
    expect(report.warningCount, 'flat 1.00 under basic 1.75 warns, never errors').toBeGreaterThan(0)
    await checker.acknowledge(report.id, report.rows.map((row) => row.code), author)
    expect(report.rows.some((row) => row.code === 'premium_below_basic')).toBe(true)
  })

  it('runs after the flat-OT warning is acknowledged: 1.00 under 1.75 completes', async () => {
    // The run: the same shape the inverted case halts, under the acknowledged flat rule
    // (the p0 fixture templates and the seed's templates share ids, so the two halves
    // are two tests).
    const outcome = await runUnderOtRule({
      enabled: true,
      basic_denominator: '1.0000',
      premium_denominator: '1.0000',
      basic_hourly: '1.7500',
      premium_flat_hourly: '1.0000',
      variant: 'flat_per_hour',
    })
    expect(outcome.slipStatus, 'a warning never halts the run (PRD §4.6)').toBe('computed')
    expect(outcome.slipHaltReason).toBeNull()
    expect(outcome.runStatus).toBe('completed')
  })

  it('reports the GAS inversion as an error against its own cohort (green phase-0 anchor)', async () => {
    const templates = await seedTemplates()
    const { setId, author } = await seedSet([...baseRules(templates), invertedRule(templates)])
    const checker = createCompletenessChecker({ cohorts: fixedCohorts() })
    const report = await checker.check(setId, PERIOD, author)
    const errors = report.rows.filter((row) => row.severity === 'error')
    expect(errors.map((row) => row.code)).toEqual(['denominator_inversion'])
    expect(errors[0]?.cohort.site).toBe(SITE_GAS)
    expect(DOMAIN_ERROR_CODES.CompletenessErrors).toBeTruthy()
  })
})
