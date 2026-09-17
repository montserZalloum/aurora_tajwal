import { describe, expect, it } from 'vitest'
import {
  HOUR,
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { createProjectionService } from '../../../src/operations/rostering/index.js'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { ownerPool } from '../../setup.js'

/**
 * Case E10 — `gate.md` §2.2 row `e10-absentee-required-168-to-160.spec.ts` (gate.md:39):
 *
 *   > PH/absence interaction: المطلوب excludes PH; roster_hours includes it
 *
 * Sources, line by line:
 *   · requirements.md:531 (case E10) — «Absentee's مطلوب 168→160 around the Eid block |
 *     PH/absence interaction | AMCO 5 (D6)».
 *   · PRD-INV-22 / spec.md:160 (§1.3) — «`roster_hours` IS PH-INCLUSIVE and is NOT
 *     المطلوب»; `rostering_projection`'s CHECK `roster_seconds >= required_seconds`
 *     (api/db/migrations/0201_rostering_projections.sql, CONSTRAINT
 *     `rostering_projection_roster_covers_required`).
 *   · The projection read: `createProjectionService()` (operations/rostering/index.ts:400);
 *     `RequiredHoursResponse.required` and `RosterHoursResponse.roster`
 *     (packages/contracts/src/rostering/projection.ts:65-93).
 *   · The rest row is T07's: `rest_entitlement.roster_seconds` is PH-inclusive
 *     (0505_rest_entitlement.sql:29-31, spec.md:141).
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** The projection half is GREEN (phase 2 landed); the run
 *   half is `owedBy('PayrollRunService', 'P5-T05')` (the rest row is T07's OUTCOME).
 * - **Reaches the writer.** `refreshProjection` materialises the projection inside its own
 *   transaction before reading it back (read.ts:74-92), so the numbers are the engine's, not
 *   the fixture's; the `rest_entitlement` row is the run's.
 * - **Golden not from the SUT.** 168 h → 160 h is requirements.md:531; the pattern is
 *   `weekdayMonth` with one PH inside (fixtures/p2/fixtures.spec.ts:50-62's own shape).
 * - **Negative control is reachable.** `roster_seconds >= required_seconds` is a landed
 *   CHECK; a projection walk that skipped PH in both would violate it.
 * - **Pins sourced.** The two quantities are named in contracts (projection.ts:70-87) and
 *   the CHECK is 0201's `rostering_projection_roster_covers_required`.
 * - **Tenancy probe: N/A.** In-process services, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-e10',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-e10-required-roster',
}

describe('E10 · المطلوب excludes the PH; roster_hours includes it', () => {
  it('a 21-day pattern with one PH inside: required 160 h, roster 168 h (INV-22)', async () => {
    await seedPayrollRuleLayer()
    // One PH (25 May, a Monday) inside a Fri+Sat-rest pattern: 21 pattern days, one PH.
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      restWeekdays: [5, 6],
      publicHolidays: ['2026-05-25'],
    })

    const { rows: entity } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM legal_entity WHERE is_default = true LIMIT 1`,
    )
    const legalEntityId = entity[0]?.id
    if (!legalEntityId) throw new Error('E10: no default legal entity')
    const scope: ScopeContext = {
      principal: {
        userAccountId: 'p5-e10',
        realm: 'staff',
        roles: [],
        permissions: [],
        legalEntityId,
      },
      scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
      asOf: '2026-05-31',
    }

    const projections = createProjectionService()
    const required = await projections.requiredHours(scope, {
      contract: month.contract.id,
      period: P5_PERIOD_MAY,
      face: 'payroll',
    })
    expect(required.rows[0]?.required.seconds, 'requirements.md:531 — 20 worked days × 8 h').toBe(
      160 * HOUR,
    )
    const roster = await projections.rosterHours(scope, {
      contract: month.contract.id,
      period: P5_PERIOD_MAY,
    })
    expect(roster.rows[0]?.roster.seconds, 'INV-22 — PH-inclusive: 21 pattern days × 8 h').toBe(
      168 * HOUR,
    )
  })

  it('the rest_entitlement row carries the PH-inclusive roster_seconds (owedBy T07)', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      restWeekdays: [5, 6],
      publicHolidays: ['2026-05-25'],
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: P5_PERIOD_MAY,
    })

    // RED HERE: owedBy('PayrollRunService', 'P5-T05'); the rest row itself is T07's.
    const run = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      CTX,
    )
    const { rows: slips } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM payslip WHERE payroll_run_id = $1 AND person_id = $2`,
      [run.run_id, month.person.id],
    )
    const slipId = slips[0]?.id
    if (!slipId) throw new Error('E10: the run produced no payslip for the subject')
    const { rows: rest } = await ownerPool().query<{ roster_seconds: number }>(
      `SELECT roster_seconds FROM rest_entitlement WHERE payslip_id = $1`,
      [slipId],
    )
    expect(rest[0]?.roster_seconds, 'INV-22 / 0505:29-31 — the PH-inclusive figure, not 160 h').toBe(
      168 * HOUR,
    )
  })
})
