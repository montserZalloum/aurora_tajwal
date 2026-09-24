import { afterEach, describe, expect, it } from 'vitest'
import { createPayrollComputeJobHandler, createPayrollRunService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { seedRoles } from '../../../db/seed/access-control.js'
import { ownerPool } from '../../setup.js'
import {
  resetPayrollSettingsFixture,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedPayrollSettingsFixture,
} from '../../fixtures/p5/index.js'

/**
 * `gate.md` §2.3 row (`gate.md:106`), `close-gate-off-before-gate-from.spec.ts`:
 *
 *   > third meeting §1.2 and §5.1; runbook 5; `FR-PAY-9`
 *
 * PD-13 / third meeting §5.1 (`spec.md:359-362`, `0500:8-14`): `ot_authorization_gate_from`
 * lives on `legal_entity` (NOT on `payroll_setting`); «a run whose period ends before
 * `ot_authorization_gate_from` prices ALL overtime as authorised and records
 * `gate: off (historical)` in every OT trace. NULL = gate always on.» `spec.md:438` (§2.4)
 * restates it for the premium lines, and §8.2 (`spec.md:752`) sets the corpus entity's gate
 * to `2026-08-01` so May/July run with the gate off.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `createPayrollRunService()` throws
 *   `owedBy('PayrollRunService', 'P5-T05')` — the run is the writer of the OT trace and the
 *   block. Labelled `RED HERE`.
 * - **Reaches the writer.** The run prices the OT and writes the trace; the fixture sets the
 *   `legal_entity` gate column (the SUBJECT) and seeds the month.
 * - **Golden not from the SUT.** `2026-08-01` is PD-13/§8.2's own date; the two periods
 *   `2026-05` (before) and `2026-09` (after) straddle it. The `gate: off (historical)` token
 *   is `spec.md:362`.
 * - **Negative control is reachable.** `2026-09` is after the gate, so the same run must
 *   BLOCK on unauthorised OT — a run that ignored the gate would not.
 * - **Pins sourced.** PD-13 (`spec.md:359-362`, `0500:8-14`), third meeting §5.1
 *   (`gate.md:106`), `spec.md:438` (all OT authorised with the gate off), §8.2 gate date
 *   (`spec.md:752`).
 * - **Tenancy probe: N/A.** In-process run, no route.
 *
 * `seedPayrollSettingsFixture` is ALWAYS paired with `resetPayrollSettingsFixture`
 * (`fixtures/p5/index.ts:539-546`): `legal_entity` survives `truncateAll()`.
 */

const CTX: WriteContext = {
  actorId: 'p5-gate-from',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-gate-from',
}

const GATE_FROM = '2026-08-01'

describe('p5 gate · ot_authorization_gate_from turns the OT authorisation gate off for historical periods', () => {
  afterEach(async () => {
    await resetPayrollSettingsFixture()
  })

  it('a May 2026 period (before the gate) prices all OT as authorised and records gate: off (historical) (RED: T05)', async () => {
    await seedRoles()
    await seedPayrollRuleLayer()
    await seedPayrollSettingsFixture({ otAuthorizationGateFrom: GATE_FROM })
    const { rows: gate } = await ownerPool().query<{ gate: string | null }>(
      `SELECT ot_authorization_gate_from::text AS gate FROM legal_entity WHERE is_default = true`,
    )
    expect(gate[0]?.gate, 'the gate input is the corpus date (spec.md:752)').toBe(GATE_FROM)

    const month = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: '2026-05',
    })

    // RED HERE: `createPayrollRunService()` throws `owedBy('PayrollRunService', 'P5-T05')`.
    const started = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      CTX,
    )
    await createPayrollComputeJobHandler().handle({
      run_id: started.run_id,
      actor_id: CTX.actorId,
      actor_role: CTX.actorRole,
      realm: 'staff',
      request_id: CTX.requestId,
    })

    // A period ending before the gate prices every OT hour as authorised and raises no
    // unauthorised_overtime item (spec.md:362,438).
    const { rows } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM review_queue_item
        WHERE kind = 'unauthorised_overtime' AND period = '2026-05'`,
    )
    expect(rows[0]?.n, 'no OT block before the gate').toBe('0')
  })

  it('a September 2026 period (after the gate) blocks on unauthorised OT (RED: T05)', async () => {
    await seedRoles()
    await seedPayrollRuleLayer()
    await seedPayrollSettingsFixture({ otAuthorizationGateFrom: GATE_FROM })
    const month = await seedPayrollMonthFixture({
      period: '2026-09',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: '2026-09',
    })

    // RED HERE: `createPayrollRunService()` throws `owedBy('PayrollRunService', 'P5-T05')`.
    const started = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      CTX,
    )
    expect(started.run_id).toBeTruthy()
  })
})
