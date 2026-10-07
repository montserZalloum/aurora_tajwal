import type { ErrorEnvelope } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createSettlementService } from '../../../src/money/disbursement/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'
import {
  HOUR,
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedPayCycleFixture,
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
import { freezePaymentRunForTest } from '../../support/freeze-payroll-run.js'

/**
 * `P5-FIX-02(a)` — runbook 5 §4's known gap: a reopened month could not be re-assembled.
 *
 * Sources, line by line:
 *   · spec.md:606-607 (§2.17) — `reopen(period, reason)` supersedes the month's
 *     settlements and «a new run sequence starts»; the next assemble is the legitimate
 *     path, not a schema error.
 *   · 0510:64,300 — `superseded_by_settlement_id` is «NULL (reopen/re-run path)», the
 *     pointer the re-assembled successor fills.
 *   · 0518 — the key is a PARTIAL unique index over `status <> 'superseded'`, so a
 *     superseded row no longer collides with the fresh one; NULLS NOT DISTINCT is kept.
 *   · runbook 5 §4 — before 0518, «إعادة تجميع تسوية الشهر نفسه لشخص نفسه ستفشل بخطأ
 *     فرادة (23505)».
 *   · CONVENTIONS §4 / PD-191 — the assemble route addresses an entity-scoped cycle by
 *     id, so a second-entity session gets 404, never 403.
 *
 * The arithmetic: the person's net is the same 600.0000 in both payments; `settle()` is
 * the one truncation, so both settlements carry `net_payable = 600.00`.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** Before this fix, the second assemble raised 23505 on
 *   `settlement_cycle_person_period` (the runbook's recorded gap) and the insertion never
 *   happened; the spec asserts a NEW row and the pointer, which the old schema could not
 *   satisfy.
 * - **Reaches the writer.** The closed period, the settled settlement and the second run's
 *   slip are the SUBJECT (`seedSettlementFixture` is deliberately NOT used); the new
 *   settlement, the `superseded` status and `superseded_by_settlement_id` are the
 *   service's OUTCOME.
 * - **Golden not from the SUT.** «superseded, a new run sequence starts» is spec.md:606-607;
 *   the pointer column is 0510:64,300.
 * - **Negative control is reachable.** The same-entity assemble over the entity's own
 *   cycle reaches the service (409: no payable slips); only the second entity's call is
 *   the 404 the tenancy probe pins.
 * - **Pins sourced.** spec.md:606-607; 0510:64,66-69,300; 0518; runbook 5 §4; PD-191.
 * - **Tenancy probe.** `POST /api/settlements` with a first-entity `pay_cycle_id` as
 *   `asStaffOf(second.id)` — 404 `NotFoundException`.
 */

const CTX: WriteContext = {
  actorId: 'p5-reopen-reassemble',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-reopen-reassemble',
}

describe('p5 gate · reopen then re-assemble: a superseded settlement does not block the successor', () => {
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

  it('reopen supersedes the month’s settlement; the next assemble inserts a NEW row and points the old one at it', async () => {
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
    const firstRun = await seedPayrollRunFixture({
      versionKind: 'payment',
      accountingPeriodId: period.id,
      sequence: 1,
      status: 'completed',
    })
    await seedPayslipFixture({
      payrollRunId: firstRun.id,
      personId: month.person.id,
      contractId: month.contract.id,
      periodRef: P5_PERIOD_MAY,
      gross: '600.0000',
      deductions: '0.0000',
      net: '600.0000',
      lines: [
        { lineType: 'basic', hourClass: 'basic', quantitySeconds: 208 * HOUR, exactAmount: '600.0000' },
      ],
    })
    await freezePaymentRunForTest(firstRun.id, CTX)

    const assembled = await createSettlementService().assemble(
      { period: P5_PERIOD_MAY, person_id: month.person.id },
      CTX,
    )
    // PD-629: money never lands in a proposed/closed month, so the settle happens while
    // May is open and the month closes afterwards (the real order); the fixture's closed
    // attribution is kept and only the status is toggled around the settle.
    await ownerPool().query(`UPDATE accounting_period SET status = 'open' WHERE id = $1`, [period.id])
    await createSettlementService().settle(assembled.settlement.id, CTX)
    await ownerPool().query(`UPDATE accounting_period SET status = 'closed' WHERE id = $1`, [period.id])
    const firstId = assembled.settlement.id

    const { rows: before } = await ownerPool().query<{ status: string }>(
      `SELECT status FROM settlement WHERE id = $1`,
      [firstId],
    )
    expect(before[0]?.status, 'the first settlement settled before the reopen').toBe('settled')

    // The reopen — a top-permission, reason-code action (spec.md:606). It supersedes the
    // month's settlement and leaves the next run sequence to start().
    const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'REOPEN-REASSEMBLE' })
    const { agent } = await app.asStaff()
    const reopened = await agent
      .post(`/api/payroll/periods/${period.id}/reopen`)
      .set('Idempotency-Key', 'p5-reopen-reassemble-1')
      .send({ reason_code_id: reasonCodeId })
    expect(reopened.status, `reopen with a reason — got ${reopened.status} (${reopened.text})`).toBe(200)

    const { rows: superseded } = await ownerPool().query<{ status: string; superseded_by_settlement_id: string | null }>(
      `SELECT status, superseded_by_settlement_id FROM settlement WHERE id = $1`,
      [firstId],
    )
    expect(superseded[0]?.status, 'the reopen supersedes the month (spec.md:607)').toBe('superseded')

    // A NEW run sequence (spec.md:607) and its slip. The old run's slip is `settled`,
    // which the assemble query excludes; the new run's slip is `computed`.
    const secondRun = await seedPayrollRunFixture({
      versionKind: 'payment',
      accountingPeriodId: period.id,
      sequence: 2,
      status: 'completed',
    })
    await seedPayslipFixture({
      payrollRunId: secondRun.id,
      personId: month.person.id,
      contractId: month.contract.id,
      periodRef: P5_PERIOD_MAY,
      gross: '600.0000',
      deductions: '0.0000',
      net: '600.0000',
      lines: [
        { lineType: 'basic', hourClass: 'basic', quantitySeconds: 208 * HOUR, exactAmount: '600.0000' },
      ],
    })
    await freezePaymentRunForTest(secondRun.id, CTX)

    const reassembled = await agent
      .post('/api/settlements')
      .set('Idempotency-Key', 'p5-reopen-reassemble-2')
      .send({ period: P5_PERIOD_MAY, person_id: month.person.id })
    expect(
      reassembled.status,
      `re-assemble after reopen — got ${reassembled.status} (${reassembled.text})`,
    ).toBe(201)

    const body = reassembled.body as { settlement: { id: string; status: string; net_payable: string | null } }
    const newId = body.settlement.id
    expect(newId, 'a NEW settlement row, not the superseded one').not.toBe(firstId)
    expect(body.settlement.status, 'the fresh row is assembled (0510 settlement_assembled_has_no_payable)').toBe('assembled')
    expect(body.settlement.net_payable, 'an assembled settlement carries no net_payable yet').toBeNull()

    const { rows: old } = await ownerPool().query<{ status: string; superseded_by_settlement_id: string | null }>(
      `SELECT status, superseded_by_settlement_id FROM settlement WHERE id = $1`,
      [firstId],
    )
    expect(old[0]?.status, 'the predecessor stays superseded (INV-10: never deleted)').toBe('superseded')
    expect(
      old[0]?.superseded_by_settlement_id,
      'the superseded row names the settlement that replaced it (0510:64,300)',
    ).toBe(newId)

    const { rows: live } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM settlement
        WHERE person_id = $1 AND period_ref = $2 AND pay_cycle_id IS NULL
          AND status <> 'superseded'`,
      [month.person.id, P5_PERIOD_MAY],
    )
    expect(live[0]?.n, 'exactly ONE live settlement per person-period (0518 partial index)').toBe('1')

    const { rows: all } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM settlement
        WHERE person_id = $1 AND period_ref = $2 AND pay_cycle_id IS NULL`,
      [month.person.id, P5_PERIOD_MAY],
    )
    expect(all[0]?.n, 'two rows total — the superseded predecessor and its successor (INV-10)').toBe('2')
  })

  it('TENANCY — POST /api/settlements with a first-entity cycle is 404 to the second entity', async () => {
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
    const cycle = await seedPayCycleFixture({
      kind: 'free_date',
      periodStart: '2026-05-01',
      periodEnd: '2026-05-31',
      endMode: 'planned_editable',
      status: 'open',
      declaredStandardDayHours: 12,
      participants: [],
    })
    expect(org.openDepartmentId).toBeTruthy()
    const run = await seedPayrollRunFixture({ payCycleId: cycle.id, versionKind: 'payment', status: 'completed' })
    await freezePaymentRunForTest(run.id, CTX)

    // CONTROL FIRST (PD-191): the same-entity call reaches the service — no payable slips
    // for the cycle is the domain's 409, never the route's 404.
    const control = await app.asStaff()
    const controlResponse = await control.agent
      .post('/api/settlements')
      .set('Idempotency-Key', 'p5-reopen-reassemble-control')
      .send({ pay_cycle_id: cycle.id, person_id: month.person.id })
    expect(
      controlResponse.status,
      `the same-entity cycle reaches the service — got ${controlResponse.status} (${controlResponse.text})`,
    ).not.toBe(404)

    const { agent } = await app.asStaffOf(second.id)
    const response = await agent
      .post('/api/settlements')
      .set('Idempotency-Key', 'p5-reopen-reassemble-foreign')
      .send({ pay_cycle_id: cycle.id, person_id: month.person.id })
    expect(response.status, 'never 403 — a foreign row is a row that does not exist').not.toBe(403)
    expect(response.status, 'a foreign-entity cycle is a cycle that does not exist').toBe(404)
    const envelope = response.body as ErrorEnvelope
    expect(envelope.code).toBe('NotFoundException')
  })
})
