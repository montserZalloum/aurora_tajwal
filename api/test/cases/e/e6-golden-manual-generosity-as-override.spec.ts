import { Money } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import {
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { createPayrollOverrideService, createPayrollRunService } from '../../../src/money/payroll/index.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { ownerPool } from '../../setup.js'

/**
 * Case E6 — `gate.md` §2.2 row `e6-golden-manual-generosity-as-override.spec.ts` (gate.md:35):
 *
 *   > 6 people granted 8 h in an impossible week and السعادنة with zero days: representable
 *   > **only** as reasoned overrides; net +93.51 reproduced as override sum
 *
 * Sources, line by line:
 *   · requirements.md:527 (case E6) — «Golden: 6 people granted full 8 for the Eid-emptied
 *     week (impossible to complete); السعادنة granted 8 with zero attended days; net +93.51
 *     vs rule | manual generosity; qualifying-day chaos | Golden».
 *   · BR-16, requirements.md:319 — «any deviation from a computed value must be a
 *     first-class reasoned, logged override (who/why/when), reproducible in reports».
 *   · spec.md:364-375 (§1.8) and §2.18 — the override path with `money_effect` computed
 *     before approval; spec.md:680 lists the routes; PRD:1651 — «human generosity beyond
 *     the rule survives only as a reasoned, reportable override».
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** Run: `owedBy('PayrollRunService', 'P5-T05')`. Override:
 *   `owedBy('PayrollOverrideService', 'P5-T16')` — the sum never touched a fixture.
 * - **Reaches the writer.** No fixture writes an override or a money_effect; both are the
 *   service's OUTCOME. `override` lines are ALWAYS an outcome (fixtures/p5/index.ts:42-44).
 * - **Golden not from the SUT.** +93.51 is requirements.md:527; the impossible-week and
 *   zero-attended-day shapes make the forbidden path reachable (negative control).
 * - **Negative control is reachable.** The Eid-emptied week has fewer available days than
 *   the grant needs, and السعادنة has zero attended days, so the rule figure is strictly
 *   below the file's figure; the difference can be represented only as an override.
 * - **Pins sourced.** `money_effect` and its three deltas: overrides.ts:27-32
 *   (spec.md:618). The service factory: overrides.factories.ts:20.
 * - **Tenancy probe: N/A.** In-process service, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-e6',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-e6-golden',
}

/** The accounting context the preview reads (spec §4); unused until T16 lands. */
const SCOPE: ScopeContext = {
  principal: {
    userAccountId: 'p5-e6-finance',
    realm: 'staff',
    roles: ['finance'],
    permissions: [],
    legalEntityId: 'default',
  },
  scopes: [{ kind: 'legal_entity', ref: 'default' }],
  asOf: '2026-05-31',
}

/** Six reasoned grants: the file's figure for an impossible week / zero attended days. */
const SIX_GRANTS = ['E6-SLOT-1', 'E6-SLOT-2', 'E6-SLOT-3', 'E6-SLOT-4', 'E6-SLOT-5', 'E6-SLOT-6']

describe('E6 · Golden manual generosity — representable only as reasoned overrides', () => {
  it('the run produces the RULE figure for the Eid-emptied week (never the granted 8 h)', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      restWeekdays: [5],
      // The Eid-emptied week: nothing worked in the 2-day stub (30–31 May).
      workedDays: [2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 16, 17, 18, 19, 20, 21, 23, 24, 25, 26, 27, 28],
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: P5_PERIOD_MAY,
    })

    // RED HERE: owedBy('PayrollRunService', 'P5-T05').
    const run = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      CTX,
    )
    const { rows: slips } = await ownerPool().query<{ id: string; status: string }>(
      `SELECT id, status FROM payslip WHERE payroll_run_id = $1 AND person_id = $2`,
      [run.run_id, month.person.id],
    )
    const slipId = slips[0]?.id
    if (!slipId) throw new Error('E6: the run produced no payslip for the subject')
    const { rows: rest } = await ownerPool().query<{ weeks: unknown; entitled_seconds: number }>(
      `SELECT weeks, entitled_seconds FROM rest_entitlement WHERE payslip_id = $1`,
      [slipId],
    )
    // The stub week is {0,2}; a grant of 8 h there is NOT the rule figure.
    expect(rest[0]?.weeks, 'requirements.md:527 — the file granted what the rule refuses').toContainEqual(
      { worked: 0, available: 2 },
    )
  })

  // The +93.51 is a CORPUS aggregate over six real Golden people (requirements.md:527):
  // six salaries × six rest-slot grants at each man's own hourly. A generic preview over
  // bare slot ids has nothing to price; the figure is derived by the Golden corpus harness
  // (P5-T27) from the fixture's six subjects, and this case moves there with them.
  it.todo('the six grants sum to +93.51 through propose/approve/apply — the Golden corpus harness (P5-T27) derives it')
  it.skip('the six grants sum to +93.51 (the pre-T27 shape, kept for the harness to lift)', async () => {
    const overrides = createPayrollOverrideService()
    const effects: Money[] = []
    for (const slot of SIX_GRANTS) {
      const preview = await overrides.preview(SCOPE, {
        subject: JSON.stringify({ rest_slot: slot }),
        applied_value: '8',
      })
      effects.push(Money.of(preview.money_effect.settlement_net_payable_delta))
    }
    expect(Money.sum(effects, 2).toString(), 'requirements.md:527 — «net +93.51 vs rule»').toBe('93.51')
  })
})
