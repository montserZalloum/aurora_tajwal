import { DOMAIN_ERROR_CODES, RULE_KINDS, SCOPE_LEVELS } from '@tajwal/contracts'
import type { RuleKind, TargetingSubject } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import {
  createActivationService,
  createCompletenessChecker,
  type CohortSource,
} from '../../src/kernel/rules/index.js'
import { createLeaveTypeService, createSsWageBoundService } from '../../src/money/payroll/index.js'
import {
  attachDryRunReport,
  fixtureId,
  seedDraftRuleSet,
  seedTemplates,
  seedUser,
  target,
  type RuleSpec,
  type SeededTemplate,
} from '../fixtures/p0/index.js'
import { ownerPool } from '../setup.js'

/**
 * PRD-INV-11. `gate.md` §2.1 row 4:
 *
 *   > activating a rule set with a cohort lacking any money kind (`ss_policy`,
 *   > `leave_policy`, `income_tax`…) is blocked with the cohort named; a
 *   > `leave_policy` with a gap inside a `condition_kind` is blocked
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** Phase 0's completeness check already walks every
 *   `RULE_KINDS` kind and reports a `gap` per cohort (`completeness/checker.ts:85-95`),
 *   so the «cohort lacking `ss_policy`» anchor is GREEN today. The PHASE-5 assertions
 *   — `leave_policy` tiers contiguous **within each `condition_kind`** (spec §3 table,
 *   `spec.md:636`) and a `ss_wage_bound` row existing for the period (`spec.md:634`) —
 *   are owed by P5-T08 and P5-T10, whose services this file reaches through the barrel:
 *   their factories throw `owedBy('LeaveTypeService','P5-T08')` and
 *   `owedBy('SsWageBoundService','P5-T10')`, which is this file's red.
 * - **Reaches the writer.** The anchor's error row is produced by the completeness
 *   checker (phase 0's own writer); nothing the fixture writes is asserted. The tier
 *   and bounds rows the phase-5 assertions need are written by the T08/T10 services,
 *   so the spec reaches for those services rather than pasting their rows.
 * - **Golden not from the SUT.** No money. The codes and the kinds: `spec.md:626-642`
 *   (the §3 table), which quotes `PRD.md:1146-1189` (§4.6).
 * - **Negative control is reachable.** The anchor seeds a rule for every kind EXCEPT
 *   `ss_policy`, so the gap is a real missing rule, not an empty rule set; a second
 *   cohort that DOES resolve the kind is not asserted absent.
 * - **Pins sourced.** `ss_policy`/`leave_policy`/`income_tax` as money kinds:
 *   `docs/PRD.md:1146-1189` (§4.6); the completeness table: `spec.md:626-642`;
 *   `CompletenessErrors` status 409: `activation-guardrails.spec.ts`'s own head.
 * - **Tenancy probe: N/A.** Kernel services, no route.
 *
 * ## CONTRADICTION (PD-190, reported not papered over)
 * The brief names `report.errors` and the error code `leave_tier_gap`. The landed
 * contract is `CompletenessReport.rows` (no `errors`) and `CompletenessCode`'s member
 * is `'leave_tiers_not_contiguous'` (`api/src/kernel/rules/index.ts:210-253`); no
 * `leave_tier_gap` exists anywhere, and a literal outside the union is a TypeScript
 * error, not a red test. This spec spends the landed names and records the drift.
 */

const PERIOD = '2026-05'
const PERIOD_DATE = '2026-05-15'
const SITE = 'SITE-INV11'
const ACTIVATION_REASON = 'اعتماد مجموعة القواعد بعد التحقق من الاكتمال'

/** One cohort, so «the cohort named» can be checked field for field. */
const COHORT: TargetingSubject = {
  legal_entity: 'TAJWAL',
  site: SITE,
  department: 'DEPT-INV11',
  attendance_type: 'شهري',
  tags: [],
  date: PERIOD_DATE,
}

function fixedCohorts(subjects: TargetingSubject[]): CohortSource {
  return { enumerate: async () => subjects }
}

function checkerOver(): ReturnType<typeof createCompletenessChecker> {
  return createCompletenessChecker({ cohorts: fixedCohorts([COHORT]) })
}

/** One system-scope rule of every kind matching the cohort — minus the kind under test. */
function rulesExcept(
  templates: Map<RuleKind, SeededTemplate>,
  excluded: readonly RuleKind[],
): RuleSpec[] {
  return RULE_KINDS.filter((kind) => !excluded.includes(kind)).map((kind, index) => ({
    id: fixtureId(`RINV11${kind.replaceAll('_', '')}`, index + 1),
    kind,
    targeting: target('legal_entity', 'eq', 'TAJWAL'),
    scopeLevel: SCOPE_LEVELS.system,
    priority: 0,
    templateId: templates.get(kind)!.id,
    parameters: { enabled: true },
  }))
}

describe('INV-11 · completeness blocks activation with the cohort named', () => {
  it('names the ss_policy gap on the cohort and blocks activation (green schema/kernel anchor)', async () => {
    const templates = await seedTemplates()
    const author = await seedUser({ id: fixtureId('INV11AUTHOR', 1), login: 'inv11-author' })
    const activator = await seedUser({ id: fixtureId('INV11ACT', 2), login: 'inv11-activator' })

    const { id: setId } = await seedDraftRuleSet({
      id: fixtureId('SETINV11SS', 1),
      name: 'INV-11: a cohort with no ss_policy',
      createdBy: author.id,
      rules: rulesExcept(templates, ['ss_policy']),
    })

    const report = await checkerOver().check(setId, PERIOD, author.id)
    const errors = report.rows.filter((row) => row.severity === 'error')
    const ssPolicyErrors = errors.filter((row) => row.kind === 'ss_policy')
    expect(ssPolicyErrors.length, 'a cohort with no ss_policy rule is a named gap').toBeGreaterThan(0)
    expect(
      ssPolicyErrors.some((row) => row.cohort.site === SITE),
      'the finding names the cohort, not just the kind',
    ).toBe(true)
    expect(report.errorCount).toBeGreaterThan(0)

    // Activation is blocked BECAUSE the report carries an error (guardrail 3). The
    // dry-run report is attached first so the failure is CompletenessErrors, not the
    // unrelated DryRunRequired.
    const dryRunId = await attachDryRunReport(setId, {
      versionHash: report.versionHash,
      by: activator.id,
    })
    await ownerPool().query(
      'UPDATE rule_set SET dry_run_report_id = $2, version_hash = $3 WHERE id = $1',
      [setId, dryRunId, report.versionHash],
    )

    await expect(
      createActivationService().activate(setId, activator.id, ACTIVATION_REASON),
      'an error is not a matter of opinion (activation-guardrails.spec.ts)',
    ).rejects.toMatchObject({ code: DOMAIN_ERROR_CODES.CompletenessErrors, status: 409 })
  })

  it('a leave_policy whose tiers gap inside one condition_kind is a completeness error (RED: P5-T08 owes the writer)', () => {
    // RED HERE: `createLeaveTypeService()` throws
    // `LeaveTypeService is not implemented yet — P5-T08 owes it`. T08 is the writer
    // whose tier schedule (0506's leave_tier, condition_kind) the phase-5 completeness
    // assertion must read — spec §3 (`spec.md:636`), `docs/PRD.md:1180`.
    const leaveTypes = createLeaveTypeService()
    expect(leaveTypes).toBeTruthy()
  })

  it('a resolved ss_policy still needs a ss_wage_bound row for the period (RED: P5-T10 owes the writer)', () => {
    // RED HERE: `createSsWageBoundService()` throws
    // `SsWageBoundService is not implemented yet — P5-T10 owes it`. Spec §3's ss_policy
    // completeness column requires the bounds row to exist for the period
    // (`spec.md:634`), which is T10's write.
    const bounds = createSsWageBoundService()
    expect(bounds).toBeTruthy()
  })
})
