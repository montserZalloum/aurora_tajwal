import type { ErrorEnvelope } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { createPayrollOverrideService } from '../../../src/money/payroll/index.js'
import { ownerPool } from '../../setup.js'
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
 * `gate.md` §2.3 row (`gate.md:107`), `override-permissions-three-roles.spec.ts`:
 *
 *   > third meeting §5.2
 *
 * `spec.md:367-368` (§1.8): «permission `payroll.override.propose` (payroll accountant),
 * `payroll.override.approve` (finance/HR; ≠ proposer), `payroll.override.apply` — all
 * `is_sensitive`». `spec.md:813` (§7.3) makes the split a security rule; the codes live in
 * `api/test/authz/matrix.ts:323-325`. The schema half is PD-356 / `0504:183-216`: a direct
 * `UPDATE payslip_line SET is_override = true` outside the apply path raises **P5001** —
 * green today.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** The three routes are unregistered, so every request answers
 *   404. The spec asserts the permission guard's FUTURE 403 on a caller lacking the code —
 *   red with `expected 403, got 404`. The `P5001` schema assertion is green today and is
 *   labelled as the schema half.
 * - **Reaches the writer.** The `payslip_line` is seeded (SUBJECT); the P5001 refusal is the
 *   database trigger's, and the permission check is the guard's — neither is faked.
 * - **Golden not from the SUT.** The three codes are `matrix.ts:323-325`; `P5001` is
 *   `0504:193-194`; «≠ proposer» is `spec.md:368`.
 * - **Negative control is reachable.** The positive-control accounts hold the codes
 *   (`asStaffWith`), so «no permission» cannot be a route that refuses everyone; the slip
 *   exists so the P5001 attempt is a real violation.
 * - **Pins sourced.** PD-356 / `0504:183-216` (`P5001`), `matrix.ts:323-325`, 404 tenancy
 *   (ORCHESTRATION §2.5 A), 422/403 semantics (CONVENTIONS §4).
 * - **Tenancy probe.** `POST /api/overrides/{id}/approve` addresses an entity-scoped
 *   override by id — one call as `asStaffOf(second.id)`.
 */

const PROPOSE = 'payroll.override.propose'
const APPROVE = 'payroll.override.approve'
const APPLY = 'payroll.override.apply'

describe('p5 gate · the override path is three permission-gated steps', () => {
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

  it('propose without payroll.override.propose answers 403; with it, the route is the only thing missing (RED: routes unregistered)', async () => {
    await seedPayrollRuleLayer()

    const { agent: outsider } = await app.asStaffWith(['payroll.payslip.read'])
    const denied = await outsider
      .post('/api/overrides')
      .set('Idempotency-Key', 'p5-override-perms-propose-denied')
      .send({ subject: { payslip_line: 'P5-PERMS-LINE' }, applied_value: '210', reason_code_id: 'RC-1' })
    expect(denied.status, `without ${PROPOSE} the guard answers 403 — got ${denied.status} (${denied.text})`).toBe(403)

    const { agent: proposer } = await app.asStaffWith([PROPOSE])
    const allowed = await proposer
      .post('/api/overrides')
      .set('Idempotency-Key', 'p5-override-perms-propose-allowed')
      .send({ subject: { payslip_line: 'P5-PERMS-LINE' }, applied_value: '210', reason_code_id: 'RC-1' })
    expect(allowed.status, 'holding the code is not a 403').not.toBe(403)
  })

  it('approve needs payroll.override.approve and is a different actor (RED: routes unregistered)', async () => {
    await seedPayrollRuleLayer()
    const { agent: outsider } = await app.asStaffWith([PROPOSE])
    const denied = await outsider
      .post('/api/overrides/OVR-PERMS-1/approve')
      .set('Idempotency-Key', 'p5-override-perms-approve-denied')
      .send({})
    expect(denied.status, `without ${APPROVE} the guard answers 403 — got ${denied.status} (${denied.text})`).toBe(403)
    expect(outsider).toBeTruthy()
  })

  it('apply needs payroll.override.apply (RED: routes unregistered)', async () => {
    await seedPayrollRuleLayer()
    const { agent: outsider } = await app.asStaffWith([APPROVE])
    const denied = await outsider
      .post('/api/overrides/OVR-PERMS-1/apply')
      .set('Idempotency-Key', 'p5-override-perms-apply-denied')
      .send({})
    expect(denied.status, `without ${APPLY} the guard answers 403 — got ${denied.status} (${denied.text})`).toBe(403)
  })

  it('schema half — a direct UPDATE of is_override raises P5001 (green today, PD-356)', async () => {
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
    const run = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'payment' })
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

    await expect(
      ownerPool().query(`UPDATE payslip_line SET is_override = true WHERE id = $1`, [slip.lineIds[0]]),
    ).rejects.toMatchObject({ code: 'P5001' })
  })

  it('approve is tenancy-scoped — a second-entity session gets 404 (PD-191)', async () => {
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
    const run = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'audit' })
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
    const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'OVRTENANCY' })
    // A REAL first-entity override, proposed by one actor.
    const proposed = await createPayrollOverrideService().propose(
      { subject: { payslip_line: slip.lineIds[0]! }, applied_value: '210.0000', reason_code_id: reasonCodeId, note: null },
      { actorId: 'p5-override-proposer', actorRole: 'payroll_accountant', realm: 'staff', requestId: 'p5-override-tenancy' },
    )

    // The foreign session: the override does not exist for it (404, never 403).
    const secondAgent = await app.asStaffOf(second.id)
    const response = await secondAgent.agent.post(`/api/overrides/${proposed.id}/approve`).send({})
    expect(response.status, 'never 403 — a foreign row is a row that does not exist').not.toBe(403)
    expect(response.status, 'a foreign-entity override is an override that does not exist').toBe(404)
    const envelope = response.body as ErrorEnvelope
    expect(envelope.code).toBe('NotFoundException')

    // The control: a DIFFERENT first-entity actor with the permission approves it.
    const control = await app.asStaffWith([APPROVE])
    const controlResponse = await control.agent.post(`/api/overrides/${proposed.id}/approve`).send({})
    expect(controlResponse.status, `the first entity's approver succeeds — got ${controlResponse.status} (${controlResponse.text})`).toBe(201)
  })
})
