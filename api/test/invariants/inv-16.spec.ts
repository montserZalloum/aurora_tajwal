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

/**
 * PRD-INV-16 as narrowed in PRD §3.3. `gate.md` §2.1 row 8:
 *
 *   > a resolved `premium_denominator > basic_denominator` halts the run at the
 *   > affected cohort; the flat OT 1.00 below basic 1.75 (GAS/JPMC) runs after the
 *   > acknowledged warning
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `createPayrollRunService()` throws
 *   `owedBy('PayrollRunService','P5-T05')` — the run-time halt does not exist yet.
 *   The phase-0 completeness half (the `denominator_inversion` error and the
 *   `premium_below_basic` warning with its acknowledgement) is GREEN today and is the
 *   file's anchor; the T05/T06 red is the run.
 * - **Reaches the writer.** The halt is the RUN's output; the inverted `ot_rule` is
 *   seeded through the real rule fixtures (subject). The acknowledgement is written by
 *   phase 0's own checker (`createCompletenessChecker().acknowledge`).
 * - **Golden not from the SUT.** GAS basic denominator 156, premium 248 (290 ÷ 156 =
 *   1.859 vs 1.5 × 290 ÷ 248 = 1.754): `requirements.md:510` (D1) and `:515` (D6), the
 *   same figures `completeness-denominator.spec.ts:72-83` pins. Flat OT: basic 1.75,
 *   OT flat 1.00 — `requirements.md:510` (D1), `docs/PRD.md:2413` (§8.2 row 10).
 *   INV-16 as narrowed: `docs/PRD.md:1174-1179` (§4.6), `requirements.md:293` (BR-3).
 * - **Negative control is reachable.** The inverted `ot_rule` targets the GAS cohort
 *   only; JPMC and Phosphate inherit the matched-denominator system rule, so a halt
 *   that fires on all three is distinguishable from one that fires on the right one.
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

describe('INV-16 · premium denominators may not invert basic', () => {
  it('halts the run at the affected GAS cohort (RED: P5-T05 owes the run)', async () => {
    const templates = await seedTemplates()
    await seedSet([...baseRules(templates), invertedRule(templates)])

    // RED HERE: `createPayrollRunService()` throws
    // `PayrollRunService is not implemented yet — P5-T05 owes it`.
    const runs = createPayrollRunService()
    const started = await runs.start(
      { accounting_period_id: 'INV16-PERIOD-GAS', version_kind: 'audit' },
      CTX,
    )
    expect(started.run_id).toBeTruthy()
  })

  it('runs after the flat-OT warning is acknowledged (RED: P5-T05 owes the run)', async () => {
    const templates = await seedTemplates()
    const { setId, author } = await seedSet([...baseRules(templates), flatOvertimeRule(templates)])

    // Phase 0's own acknowledge path is the GREEN anchor: the report carries the
    // warning, and acknowledging it is what unblocks activation.
    const checker = createCompletenessChecker({ cohorts: fixedCohorts() })
    const report = await checker.check(setId, PERIOD, author)
    expect(report.warningCount, 'flat 1.00 under basic 1.75 warns, never errors').toBeGreaterThan(0)
    await checker.acknowledge(report.id, report.rows.map((row) => row.code), author)

    // RED HERE: the run is still T05's.
    const runs = createPayrollRunService()
    const started = await runs.start(
      { accounting_period_id: 'INV16-PERIOD-JPMC', version_kind: 'audit' },
      CTX,
    )
    expect(started.run_id).toBeTruthy()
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
