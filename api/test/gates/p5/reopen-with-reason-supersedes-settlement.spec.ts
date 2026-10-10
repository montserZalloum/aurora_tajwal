import type { ErrorEnvelope } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'
import {
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedSettlementFixture,
} from '../../fixtures/p5/index.js'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'

/**
 * `gate.md` §2.3 row (`gate.md:106`), `reopen-with-reason-supersedes-settlement.spec.ts`:
 *
 *   > third meeting §1.2 and §5.1; runbook 5; `FR-PAY-9`
 *
 * `spec.md:606-607` (§2.17): `reopen(period, reason)` needs top permission AND a reason
 * code; `reopened_count += 1`; downstream «the settlement is superseded, a new run sequence
 * starts». `FR-WFL-5` (`requirements.md:247`): post-close edits only by top permission with
 * a mandatory reason. The body schema is `reopenPeriodSchema` (`periods.ts:65-69`) — a
 * missing `reason_code_id` is a Zod refusal, 422 (CONVENTIONS §4).
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `POST /api/payroll/periods/{id}/reopen` is unregistered, so
 *   the request answers 404. The spec asserts the FUTURE 422 (no reason) — red with
 *   `expected 422, got 404`, never `expect(status).toBe(404)`.
 * - **Reaches the writer.** `reopened_count`, the period's status and the settlement's
 *   `superseded` status are the reopen service's outputs; the fixture seeds the closed period
 *   and the assembled settlement (SUBJECT).
 * - **Golden not from the SUT.** `reopened_count = 1` is `spec.md:607`; `reason_code_id` is
 *   required by `periods.ts:65-69`; `settlement.status ∈ {assembled, settled, superseded}`
 *   is `enums.ts:227`.
 * - **Negative control is reachable.** The with-reason call proves the path exists, so the
 *   422 cannot be a route that refuses every body.
 * - **Pins sourced.** 422 for a Zod refusal (CONVENTIONS §4); 200 for the POST that updates
 *   (PD-178); 404 tenancy (ORCHESTRATION §2.5 A); `reopened_count`/supersede (`spec.md:606-607`).
 * - **Tenancy probe.** `POST /api/payroll/periods/{id}/reopen` addresses an entity-scoped row
 *   by id — one call as `asStaffOf(second.id)`.
 */

const CTX: WriteContext = {
  actorId: 'p5-reopen',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-reopen',
}

describe('p5 gate · reopen needs a reason and supersedes the settlement', () => {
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

  it('reopen without reason_code_id answers 422; with one it reopens and supersedes the settlement (RED: route unregistered)', async () => {
    await seedPayrollRuleLayer()
    const org = await seedOrgFixture()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
      workedDays: [],
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: org.openDepartmentId,
      yearMonth: P5_PERIOD_MAY,
      status: 'closed',
    })
    const settlement = await seedSettlementFixture({
      personId: month.person.id,
      periodRef: P5_PERIOD_MAY,
      payslipIds: ['P5-REOPEN-SLIP'],
      gross: '600.0000',
      deductions: '23.0800',
      net: '576.9230',
      settled: true,
    })
    const { agent } = await app.asStaff()

    const noReason = await agent
      .post(`/api/payroll/periods/${period.id}/reopen`)
      .set('Idempotency-Key', 'p5-reopen-noreason-1')
      .send({ note: 'بدون سبب' })
    expect(
      noReason.status,
      `reopen without a reason code is a 422 Zod refusal — got ${noReason.status} (${noReason.text})`,
    ).toBe(422)

    const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'REOPEN' })
    const reopened = await agent
      .post(`/api/payroll/periods/${period.id}/reopen`)
      .set('Idempotency-Key', 'p5-reopen-1')
      .send({ reason_code_id: reasonCodeId })
    expect(reopened.status, `reopen with a reason — got ${reopened.status} (${reopened.text})`).toBe(200)

    const { rows: periods } = await ownerPool().query<{ status: string; reopened_count: number }>(
      `SELECT status, reopened_count FROM accounting_period WHERE id = $1`,
      [period.id],
    )
    expect(periods[0]?.status, 'back to reopened (spec.md:607)').toBe('reopened')
    expect(periods[0]?.reopened_count, 'reopened_count increments once').toBe(1)

    const { rows: settlements } = await ownerPool().query<{ status: string }>(
      `SELECT status FROM settlement WHERE id = $1`,
      [settlement.id],
    )
    expect(settlements[0]?.status, 'the settlement is superseded (spec.md:607)').toBe('superseded')
  })

  it('a new run sequence opens after reopen (RED: PayrollRunService is T05)', async () => {
    await seedPayrollRuleLayer()
    const org = await seedOrgFixture()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
      workedDays: [],
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: org.openDepartmentId,
      yearMonth: P5_PERIOD_MAY,
      status: 'reopened',
    })
    expect(month.person.id).toBeTruthy()

    // RED HERE: `createPayrollRunService()` throws `owedBy('PayrollRunService', 'P5-T05')`.
    const started = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      CTX,
    )
    expect(started.run_id).toBeTruthy()
  })

  it('reopen is tenancy-scoped — a second-entity session gets 404 (PD-191)', async () => {
    await seedPayrollRuleLayer()
    const org = await seedOrgFixture()
    const period = await seedAccountingPeriodFixture({
      departmentId: org.openDepartmentId,
      yearMonth: P5_PERIOD_MAY,
      status: 'closed',
    })

    const control = await app.asStaff()
    const controlResponse = await control.agent
      .post(`/api/payroll/periods/${period.id}/reopen`)
      .send({ reason_code_id: (await seedReasonCode({ domain: 'payroll', code: 'P5REOPENCONTROL' })) })
    expect(
      controlResponse.status,
      'route not registered yet — red for the right reason until P5-T15 lands',
    ).not.toBe(404)

    const { agent } = await app.asStaffOf(second.id)
    const response = await agent
      .post(`/api/payroll/periods/${period.id}/reopen`)
      .send({ reason_code_id: (await seedReasonCode({ domain: 'payroll', code: 'P5REOPENSECOND' })) })
    expect(response.status, 'never 403 — a foreign row is a row that does not exist').not.toBe(403)
    expect(response.status, 'a foreign-entity period is a period that does not exist').toBe(404)
    const envelope = response.body as ErrorEnvelope
    expect(envelope.code).toBe('NotFoundException')
  })
})
