import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { overrideListResponseSchema } from '@tajwal/contracts'
import { createPayrollOverrideService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import { seedReasonCode, seedUser } from '../../fixtures/p0/index.js'
import {
  HOUR,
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
import { expectPagedList } from '../../support/paging.js'

/**
 * `gates/p5/overrides-list.spec.ts` — PD-425 (P5-FIX-18).
 *
 * `GET /overrides?subject=&status=` lists a line's overrides in the P5-FIX-01 envelope
 * (`{rows, total_row_count, totals}`, PD-94) under `payroll.override.read`. NOT a
 * collision with the kernel's audit read, which PD-425 moved to `GET /overrides/audit`
 * (`audit.override.read`) so this route can own the base path the P-4 strip reads.
 * Scoping is `scoped()`'s: a foreign entity's overrides are absent, never a 403
 * (PD-191, CONVENTIONS §5). The query is a `strictObject`, so an unknown key is 422
 * (PD-178).
 *
 * ## §2.5 A — the checks this file answers
 * - **Reaches the writer.** The overrides are written by the REAL
 *   `createPayrollOverrideService().propose`/`approve`, so the rows, their statuses and
 *   their proposer/approver are the service's outcome, never fixture-authored.
 * - **Golden not from the SUT.** The applied values (`210`, `25.0000`) are the inputs;
 *   the envelope's `total_row_count` is its own count (PD-94).
 * - **Tenancy probe.** A second-entity caller gets an EMPTY list (PD-191) — and never a
 *   403, which would be the permission guard wearing the wrong clothes.
 * - **422 for an unknown key** (PD-178).
 */

const CTX: WriteContext = {
  actorId: 'p5-overrides-list-proposer',
  actorRole: 'payroll_accountant',
  realm: 'staff',
  requestId: 'p5-overrides-list',
}
const APPROVER = 'p5-overrides-list-approver'

type Seeded = { lines: string[]; proposed: string; approved: string }

/** Two lines on one payslip; one override proposed, the other proposed then approved. */
async function seedLineOverrides(): Promise<Seeded> {
  await seedUser({ id: CTX.actorId, login: CTX.actorId })
  await seedUser({ id: APPROVER, login: APPROVER })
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
    gross: '700.0000',
    deductions: '0.0000',
    net: '700.0000',
    lines: [
      { lineType: 'basic', hourClass: 'basic', quantitySeconds: 208 * HOUR, exactAmount: '503.2258' },
      { lineType: 'allowance_general', hourClass: null, quantitySeconds: null, exactAmount: '25.0000' },
    ],
  })
  const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'OVRLIST' })
  const service = createPayrollOverrideService()

  const proposed = await service.propose(
    {
      subject: { payslip_line: slip.lineIds[0]! },
      applied_value: '210',
      reason_code_id: reasonCodeId,
      note: null,
    },
    CTX,
  )
  const toApprove = await service.propose(
    {
      subject: { payslip_line: slip.lineIds[1]! },
      applied_value: '25.0000',
      reason_code_id: reasonCodeId,
      note: null,
    },
    CTX,
  )
  await service.approve(toApprove.id, { ...CTX, actorId: APPROVER, reason: 'موافقة' })
  return { lines: slip.lineIds, proposed: proposed.id, approved: toApprove.id }
}

describe('gate p5 · overrides-list: GET /overrides is scoped, filtered and counted (PD-425, PD-94, PD-191)', () => {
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

  it('serves a line’s overrides in a {rows, total_row_count, totals} envelope (PD-425)', async () => {
    const seeded = await seedLineOverrides()

    const { agent } = await app.asStaff()
    const response = await agent
      .get('/api/overrides')
      .query({ subject: JSON.stringify({ payslip_line: seeded.lines[0] }) })
    expect(response.status, response.text).toBe(200)
    const envelope = overrideListResponseSchema.parse(response.body)
    expect(envelope.total_row_count).toBe(1)
    const row = envelope.rows[0]!
    expect(row.id).toBe(seeded.proposed)
    expect(row.status).toBe('proposed')
    expect(row.subject_ref['payslip_line']).toBe(seeded.lines[0])
    expect(row.proposed_by).toBe(CTX.actorId)
    expect(row.proposed_by_display_name).toBe(CTX.actorId)
    expect(row.approved_by).toBeNull()
    expect(row.applied_value).toBe('210')
    expect(typeof row.money_effect, 'the money effect is shown on the row').toBe('string')

    // The compact `payslip_line:{id}` form the ruling names is answered too.
    const compact = await agent
      .get('/api/overrides')
      .query({ subject: `payslip_line:${seeded.lines[0]}` })
    expect(compact.status, compact.text).toBe(200)
    expect(overrideListResponseSchema.parse(compact.body).total_row_count).toBe(1)
  })

  it('accepts canonical paging for the override list (CONVENTIONS §4)', async () => {
    await seedLineOverrides()

    const { agent } = await app.asStaff()
    await expectPagedList(agent, '/api/overrides', {
      orderKey: 'id',
      totalsKeys: [],
      limit: 1,
    })
  })

  it('carries the approver and the status once approved, and filters by status', async () => {
    const seeded = await seedLineOverrides()

    const { agent } = await app.asStaff()
    const otherLine = await agent
      .get('/api/overrides')
      .query({ subject: JSON.stringify({ payslip_line: seeded.lines[1] }) })
    expect(otherLine.status, otherLine.text).toBe(200)
    const advanced = overrideListResponseSchema.parse(otherLine.body)
    expect(advanced.total_row_count).toBe(1)
    expect(advanced.rows[0]?.status).toBe('approved')
    expect(advanced.rows[0]?.approved_by).toBe(APPROVER)
    expect(advanced.rows[0]?.approved_by_display_name).toBe(APPROVER)
    expect(advanced.rows[0]?.applied_value).toBe('25.0000')

    // The whole entity, then the same set filtered by status.
    const all = overrideListResponseSchema.parse((await agent.get('/api/overrides')).body)
    expect(all.total_row_count).toBe(2)
    const pending = overrideListResponseSchema.parse(
      (await agent.get('/api/overrides').query({ status: 'proposed' })).body,
    )
    expect(pending.total_row_count).toBe(1)
    expect(pending.rows[0]?.id).toBe(seeded.proposed)
  })

  it('refuses an unknown query key with 422 (PD-178)', async () => {
    const { agent } = await app.asStaff()
    const response = await agent.get('/api/overrides?bogus=1')
    expect(response.status, response.text).toBe(422)
  })

  it('TENANCY — a second-entity caller sees an empty list, never the first entity’s rows', async () => {
    const seeded = await seedLineOverrides()

    // CONTROL FIRST (PD-191): the same-entity call must not be empty.
    const control = await app.asStaff()
    const controlResponse = await control.agent
      .get('/api/overrides')
      .query({ subject: JSON.stringify({ payslip_line: seeded.lines[0] }) })
    expect(overrideListResponseSchema.parse(controlResponse.body).total_row_count).toBe(1)

    const { agent } = await app.asStaffOf(second.id)
    const response = await agent
      .get('/api/overrides')
      .query({ subject: JSON.stringify({ payslip_line: seeded.lines[0] }) })
    expect(response.status, 'never 403 (PD-191)').not.toBe(403)
    expect(response.status, response.text).toBe(200)
    const envelope = overrideListResponseSchema.parse(response.body)
    expect(envelope.rows, 'a second entity sees no first-entity override').toHaveLength(0)
    expect(envelope.total_row_count).toBe(0)
  })
})
