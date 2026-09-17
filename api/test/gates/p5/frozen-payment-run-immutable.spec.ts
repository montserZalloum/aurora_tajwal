import type { ErrorEnvelope } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createOverrideService } from '../../../src/kernel/audit/index.js'
import { createPayrollOverrideService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import { appRolePool, ownerPool } from '../../setup.js'
import {
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
  seedPayslipFixture,
} from '../../fixtures/p5/index.js'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'

/**
 * `gate.md` §2.3 row (`gate.md:106`), `frozen-payment-run-immutable.spec.ts`:
 *
 *   > third meeting §1.2 and §5.1; runbook 5; `FR-PAY-9`
 *
 * `spec.md:369-374` (§1.8) and `spec.md:616` (§2.18): `apply()` is «REJECTED with 409
 * `PeriodClosed` when `accounting_period.status ∈ {closed}` — after close the path is
 * فروقات (settlement_component in the next period), never an edit».
 *
 * ## // RULED: PD-374 — the frozen-run rail is now a schema fact
 *
 * L5's P5-T03 CONTRADICTION («gate.md:106 says immutable; 0503/0504 shipped no rail») was
 * real and is now closed by `api/db/migrations/0514_frozen_run_immutable.sql` (PD-374):
 * `payroll_frozen_run_guard()` raises SQLSTATE **P5004** on EVERY UPDATE of a `payslip_line`
 * under a frozen run, and on any money/identity UPDATE of its `payslip` (gross, deductions,
 * net, employment_contract_id, person_id, is_person_primary, period_ref, payroll_run_id).
 * `payslip.status` and `trace_id` stay writable because disbursement runs after the close
 * (BR-19). The schema half below is GREEN today; the service half (409 `PeriodClosed` on
 * `POST /overrides/{id}/apply`) is the red.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `POST /api/overrides/{id}/apply` is unregistered, so it
 *   answers 404; the spec asserts the FUTURE 409 `PeriodClosed` — red with
 *   `expected 409, got 404`. A later `it()` reaches T16's factory directly and gets
 *   `owedBy('PayrollOverrideService', 'P5-T16')`.
 * - **Reaches the writer.** The schema half attempts the UPDATE as the app role against rows
 *   `seedPayrollRunFixture`/`seedPayslipFixture` seeded (SUBJECT); the rail is the trigger's.
 *   The override is seeded through the phase-0 KERNEL service (a real writer).
 * - **Golden not from the SUT.** `PeriodClosed` is `errors.ts:462-473`; the rail is
 *   `0514:22-68` (PD-374); the rule is `spec.md:369-374,616`.
 * - **Negative control is reachable.** The period IS closed, the override IS approved, and
 *   the run IS frozen, so a service that ignored the close would apply. In the schema half,
 *   `payslip.status = 'settled'` is the permitted write that proves the trigger is not just
 *   refusing every UPDATE.
 * - **Pins sourced.** 409 `PeriodClosed` (`spec.md:616`, `errors.ts:462-473`); P5004/PD-374
 *   (`0514:22-68`); 404 tenancy (ORCHESTRATION §2.5 A).
 * - **Tenancy probe.** `POST /api/overrides/{id}/apply` addresses an entity-scoped row by id
 *   — one call as `asStaffOf(second.id)` against entity 1's override.
 */

const CTX: WriteContext = {
  actorId: 'p5-frozen-run',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-frozen-run',
}

describe('p5 gate · a frozen payment run refuses a post-close override apply', () => {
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

  it('POST /overrides/{id}/apply on a closed period answers 409 PeriodClosed (RED: route unregistered)', async () => {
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
    await seedAccountingPeriodFixture({
      departmentId: org.openDepartmentId,
      yearMonth: P5_PERIOD_MAY,
      status: 'closed',
    })
    const run = await seedPayrollRunFixture({
      accountingPeriodId: (
        await ownerPool().query<{ id: string }>(
          `SELECT id FROM accounting_period WHERE department_id = $1 AND year_month = $2`,
          [org.openDepartmentId, P5_PERIOD_MAY],
        )
      ).rows[0]!.id,
      versionKind: 'payment',
      status: 'frozen',
      frozen: true,
    })
    const slip = await seedPayslipFixture({
      payrollRunId: run.id,
      personId: month.person.id,
      contractId: month.contract.id,
      periodRef: P5_PERIOD_MAY,
      gross: '600.0000',
      deductions: '0.0000',
      net: '600.0000',
      lines: [
        { lineType: 'basic', hourClass: 'basic', quantitySeconds: 208 * 3600, exactAmount: '600.00000000000000000000' },
      ],
    })
    const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'OVR' })
    const kernel = createOverrideService()
    const proposed = await kernel.propose({
      subjectRef: { payslip_line: slip.lineIds[0] },
      computedValue: '600.0000',
      appliedValue: '610.0000',
      moneyEffect: '10.0000',
      reasonCodeId,
      note: 'قيمة يدوية',
      proposedBy: 'p5-actor',
    })
    await kernel.approve(proposed.id, 'p5-approver', 'موافقة')

    const { agent } = await app.asStaff()
    const response = await agent
      .post(`/api/overrides/${proposed.id}/apply`)
      .set('Idempotency-Key', 'p5-frozen-run-apply-1')
      .send({})
    expect(
      response.status,
      `apply after close is 409 PeriodClosed — got ${response.status} (${response.text})`,
    ).toBe(409)
    const envelope = response.body as ErrorEnvelope
    expect(envelope.code, 'errors.ts:462-473').toBe('PeriodClosed')
  })

  it('schema half — a frozen run refuses line/money UPDATEs but lets status move (GREEN: 0514/PD-374)', async () => {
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
    })
    const run = await seedPayrollRunFixture({
      accountingPeriodId: period.id,
      versionKind: 'payment',
      status: 'frozen',
      frozen: true,
    })
    const slip = await seedPayslipFixture({
      payrollRunId: run.id,
      personId: month.person.id,
      contractId: month.contract.id,
      periodRef: P5_PERIOD_MAY,
      gross: '600.0000',
      deductions: '0.0000',
      net: '600.0000',
      lines: [
        { lineType: 'basic', hourClass: 'basic', quantitySeconds: 208 * 3600, exactAmount: '600.00000000000000000000' },
      ],
    })

    const pool = appRolePool()
    try {
      // Any UPDATE of a line under the frozen run is refused (0514:36-39).
      await expect(
        pool.query(`UPDATE payslip_line SET amount = 0.0000, exact_amount = 0.0000 WHERE id = $1`, [
          slip.lineIds[0],
        ]),
      ).rejects.toMatchObject({ code: 'P5004' })

      // A money column of the frozen slip's row is refused (0514:40-51).
      await expect(
        pool.query(`UPDATE payslip SET net = 0.0000 WHERE id = $1`, [slip.id]),
      ).rejects.toMatchObject({ code: 'P5004' })

      // The negative control: `status` is NOT money or identity — disbursement runs after
      // the close (BR-19), so settle()/hold may still mark the slip.
      const settled = await pool.query(`UPDATE payslip SET status = 'settled' WHERE id = $1`, [slip.id])
      expect(settled.rowCount, 'a frozen run lets its slip move to settled').toBe(1)
      const { rows } = await ownerPool().query<{ status: string }>(
        `SELECT status FROM payslip WHERE id = $1`,
        [slip.id],
      )
      expect(rows[0]?.status).toBe('settled')
    } finally {
      await pool.end()
    }
  })

  it('the payroll override service is the writer (RED: PayrollOverrideService is T16)', async () => {
    // RED HERE: `createPayrollOverrideService()` throws `owedBy('PayrollOverrideService', 'P5-T16')`.
    const service = createPayrollOverrideService()
    expect(typeof service.apply).toBe('function')
    expect(CTX.actorId).toBe('p5-frozen-run')
  })

  it('override apply is tenancy-scoped — a second-entity session gets 404 (PD-191)', async () => {
    await seedPayrollRuleLayer()
    const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'OVR2' })
    const kernel = createOverrideService()
    const proposed = await kernel.propose({
      subjectRef: { payslip_line: 'P5-FROZEN-LINE' },
      computedValue: '1.0000',
      appliedValue: '2.0000',
      moneyEffect: '1.0000',
      reasonCodeId,
      note: 'تينَنسي',
      proposedBy: 'p5-actor',
    })
    await kernel.approve(proposed.id, 'p5-approver', 'موافقة')

    const control = await app.asStaff()
    const controlResponse = await control.agent.post(`/api/overrides/${proposed.id}/apply`).send({})
    expect(
      controlResponse.status,
      'route not registered yet — red for the right reason until P5-T16 lands',
    ).not.toBe(404)

    const { agent } = await app.asStaffOf(second.id)
    const response = await agent.post(`/api/overrides/${proposed.id}/apply`).send({})
    expect(response.status, 'never 403 — a foreign row is a row that does not exist').not.toBe(403)
    expect(response.status, 'a foreign-entity override is an override that does not exist').toBe(404)
    const envelope = response.body as ErrorEnvelope
    expect(envelope.code).toBe('NotFoundException')
  })
})
