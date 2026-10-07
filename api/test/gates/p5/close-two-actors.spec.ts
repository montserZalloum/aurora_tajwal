import type { ErrorEnvelope } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ownerPool } from '../../setup.js'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import {
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
} from '../../fixtures/p5/index.js'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'

/**
 * `gate.md` §2.3 row (`gate.md:106`), `close-two-actors.spec.ts`:
 *
 *   > third meeting §1.2 and §5.1; runbook 5; `FR-PAY-9`
 *
 * The two-step close of `spec.md:600-607` (§2.17) and `FR-WFL-5` (`requirements.md:247`):
 * the payroll accountant *proposes* the close, finance/HR *approves* it, and **the approver
 * is never the proposer** — `accounting_period_segregation` (`0502:53-54`) is the schema half
 * (green today), `SameActor` (`errors.ts:490-500`) the service half. Approval freezes the
 * already-frozen payment-version run as `snapshot_run_id` (`0502:74-76`, spec §2.17).
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `POST /api/payroll/periods/{id}/approve-close` is
 *   unregistered (`PayrollPeriodModule` is an empty `@Module({})`), so the request answers
 *   404 in the one envelope. The spec asserts the FUTURE success status, so it is red with
 *   `expected 200, got 404` — never an `expect(status).toBe(404)`.
 * - **Reaches the writer.** The `snapshot_run_id` and the run's `frozen` flag are the close
 *   service's outputs; the fixture seeds the open period and the payment run it freezes.
 * - **Golden not from the SUT.** Statuses/columns are spec §2.17 (`spec.md:600-607`) and
 *   `0502`; `SameActor` is `errors.ts:490-500`. No money.
 * - **Negative control is reachable.** The same-actor case has TWO real actors available
 *   (`app.asStaff()` twice); the different-actor case proves the two-step path is reachable,
 *   so «never same actor» cannot be a route that refuses everything.
 * - **Pins sourced.** 200 for a POST that updates (CONVENTIONS §4, PD-178); 409 `SameActor`
 *   (`spec.md:660`); 23514 `accounting_period_segregation` (`0502:53-54`); 404 in the
 *   envelope for a foreign entity's id (ORCHESTRATION §2.5 A, PD-191).
 * - **Tenancy probe.** `POST /api/payroll/periods/{id}/approve-close` addresses an
 *   entity-scoped row by id — ONE call as `asStaffOf(second.id)` against entity 1's period,
 *   with an entity-1 positive control first.
 */

describe('p5 gate · close two actors', () => {
  let app: TestApp
  let second: SecondLegalEntity

  beforeAll(async () => {
    app = await createTestApp()
    second = await seedSecondLegalEntity()
  })

  afterAll(async () => {
    await second?.cleanup()
    await app?.close()
  })

  it('propose-close then approve-close by the SAME actor answers 409 SameActor', async () => {
    await seedPayrollRuleLayer()
    const org = await seedOrgFixture()
    const period = await seedAccountingPeriodFixture({
      departmentId: org.openDepartmentId,
      yearMonth: P5_PERIOD_MAY,
    })
    const run = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'payment', status: 'completed' })
    const { agent } = await app.asStaff()
    const frozen = await agent
      .post(`/api/payroll/runs/${run.id}/freeze`)
      .set('Idempotency-Key', 'p5-close-two-actors-freeze-1')
      .send({ reason: 'اعتماد النسخة النهائية قبل التسوية' })
    expect(frozen.status, `freeze the final payment run — got ${frozen.status} (${frozen.text})`).toBe(201)

    const proposed = await agent
      .post(`/api/payroll/periods/${period.id}/propose-close`)
      .set('Idempotency-Key', 'p5-close-two-actors-propose-1')
      .send({})
    expect(proposed.status, `propose-close must update the period — got ${proposed.status} (${proposed.text})`).toBe(200)

    const same = await agent
      .post(`/api/payroll/periods/${period.id}/approve-close`)
      .set('Idempotency-Key', 'p5-close-two-actors-approve-1')
      .send({})
    expect(same.status, `the proposer may not approve — got ${same.status} (${same.text})`).toBe(409)
    const envelope = same.body as ErrorEnvelope
    expect(envelope.code, 'errors.ts:490-500').toBe('SameActor')
  })

  it('approve-close by a DIFFERENT actor closes the period and snapshots the already-frozen payment run', async () => {
    await seedPayrollRuleLayer()
    const org = await seedOrgFixture()
    const period = await seedAccountingPeriodFixture({
      departmentId: org.openDepartmentId,
      yearMonth: P5_PERIOD_MAY,
    })
    const run = await seedPayrollRunFixture({
      accountingPeriodId: period.id,
      versionKind: 'payment',
      status: 'completed',
    })
    const proposer = await app.asStaff()
    const approver = await app.asStaff()
    const frozen = await proposer.agent
      .post(`/api/payroll/runs/${run.id}/freeze`)
      .set('Idempotency-Key', 'p5-close-two-actors-freeze-2')
      .send({ reason: 'اعتماد النسخة النهائية قبل التسوية' })
    expect(frozen.status, `freeze the final payment run — got ${frozen.status} (${frozen.text})`).toBe(201)

    const proposed = await proposer.agent
      .post(`/api/payroll/periods/${period.id}/propose-close`)
      .set('Idempotency-Key', 'p5-close-two-actors-propose-2')
      .send({})
    expect(proposed.status, `propose-close — got ${proposed.status} (${proposed.text})`).toBe(200)

    const approved = await approver.agent
      .post(`/api/payroll/periods/${period.id}/approve-close`)
      .set('Idempotency-Key', 'p5-close-two-actors-approve-2')
      .send({})
    expect(approved.status, `a different actor approves — got ${approved.status} (${approved.text})`).toBe(200)

    const { rows: periods } = await ownerPool().query<{ status: string; snapshot_run_id: string | null }>(
      `SELECT status, snapshot_run_id FROM accounting_period WHERE id = $1`,
      [period.id],
    )
    expect(periods[0]?.status, 'the period is closed (spec.md:604)').toBe('closed')
    expect(periods[0]?.snapshot_run_id, 'the payment run is the frozen snapshot').toBe(run.id)

    const { rows: runs } = await ownerPool().query<{ frozen: boolean }>(
      `SELECT frozen FROM payroll_run WHERE id = $1`,
      [run.id],
    )
    expect(runs[0]?.frozen, 'close preserves the run frozen earlier in P-2').toBe(true)
  })

  it('schema half — accounting_period_segregation refuses proposer = approver (green today)', async () => {
    const org = await seedOrgFixture()
    const { userAccountId } = await app.asStaff()

    await expect(
      ownerPool().query(
        `INSERT INTO accounting_period
           (id, department_id, year_month, status, proposed_by, approved_by, closed_at)
         VALUES ('APER-P5-CLOSE-SAME', $1, $2, 'closed', $3, $3, now())`,
        [org.openDepartmentId, P5_PERIOD_MAY, userAccountId],
      ),
    ).rejects.toMatchObject({ code: '23514', constraint: 'accounting_period_segregation' })
  })

  it('approve-close is tenancy-scoped — a second-entity session gets 404 (PD-191)', async () => {
    await seedPayrollRuleLayer()
    const org = await seedOrgFixture()
    const period = await seedAccountingPeriodFixture({
      departmentId: org.openDepartmentId,
      yearMonth: P5_PERIOD_MAY,
    })
    const run = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'payment', status: 'completed' })

    const control = await app.asStaff()
    const frozen = await control.agent
      .post(`/api/payroll/runs/${run.id}/freeze`)
      .set('Idempotency-Key', 'p5-close-two-actors-freeze-3')
      .send({ reason: 'اعتماد النسخة النهائية قبل التسوية' })
    expect(frozen.status, `freeze the final payment run — got ${frozen.status} (${frozen.text})`).toBe(201)
    const proposed = await control.agent
      .post(`/api/payroll/periods/${period.id}/propose-close`)
      .set('Idempotency-Key', 'p5-close-two-actors-propose-3')
      .send({})
    expect(proposed.status, `positive control proposes before the tenancy probe — got ${proposed.status} (${proposed.text})`).toBe(200)
    const controlResponse = await control.agent
      .post(`/api/payroll/periods/${period.id}/approve-close`)
      .send({})
    expect(
      controlResponse.status,
      'the same-actor positive control reaches the close route after a real frozen-run proposal',
    ).toBe(409)

    const { agent } = await app.asStaffOf(second.id)
    const response = await agent.post(`/api/payroll/periods/${period.id}/approve-close`).send({})
    expect(response.status, 'never 403 — a foreign row is a row that does not exist').not.toBe(403)
    expect(response.status, 'a foreign-entity period is a period that does not exist').toBe(404)
  })
})
