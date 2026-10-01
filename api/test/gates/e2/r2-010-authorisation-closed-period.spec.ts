import { AUTHORIZATION_DOCUMENT_PART } from '@tajwal/contracts'
import type { ErrorEnvelope, OvertimeAuthorizationRow } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedReasonCode, seedUser } from '../../fixtures/p0/index.js'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import { seedOvertimeAuthorizationFixture, withAttendanceSettings } from '../../fixtures/p3/index.js'
import { P5_PERIOD_MAY, seedAccountingPeriodFixture } from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * R2-010/PD-565 — an overtime authorisation is a payroll/classification INPUT (spec §2.14):
 * it changes what a record's overtime MEANS, authorised vs unauthorised. Before this fix,
 * `POST /overtime-authorizations` accepted and stored a `from_date`/`to_date` dated inside an
 * already-closed `accounting_period` with no error, no warning, no marker — the classification
 * runner's own `periodLock.isLocked` gate silently skipped re-classifying the covered records
 * three layers downstream, so the row sat in A-17's list, «نشط», permanently and silently
 * inert. `revoke()` had the identical gap for an existing authorisation.
 *
 * Every world below seeds the CLOSED month via `seedAccountingPeriodFixture` directly (never
 * through a write this lane's own guard would refuse), so the fixture always succeeds and the
 * refusal under test is the SUT's own `assertAuthorisationPeriodOpen`
 * (`authorisation-support.ts`), never a fixture ordering accident.
 */

const CLOSED_MONTH = P5_PERIOD_MAY
const OPEN_MONTH = '2026-06'

function assertSanity(response: { status: number; text: string }): void {
  expect(response.status, "not a permission failure wearing this outcome's clothes (PD-164)").not.toBe(403)
  expect(response.status, "a controller that exists but throws is not this file's subject").not.toBe(500)
}

async function authCount(): Promise<number> {
  const { rows } = await ownerPool().query<{ n: string }>('SELECT count(*)::text AS n FROM overtime_authorization')
  return Number(rows[0]?.n ?? '0')
}

async function storedObjectCount(): Promise<number> {
  const { rows } = await ownerPool().query<{ n: string }>('SELECT count(*)::text AS n FROM stored_object')
  return Number(rows[0]?.n ?? '0')
}

async function seedWorld(monthStatus: 'closed' | 'open' | 'proposed', n: number) {
  const org = await seedOrgFixture({ n })
  const yearMonth = monthStatus === 'open' ? OPEN_MONTH : CLOSED_MONTH
  const period = await seedAccountingPeriodFixture({ departmentId: org.openDepartmentId, yearMonth, status: monthStatus })
  const reasonCodeId = await seedReasonCode({ domain: 'overtime_authorization', code: `R2010${n}` })
  return { org, reasonCodeId, periodId: period.id }
}

async function withdrawProposal(agent: Agent, periodId: string, key: string): Promise<void> {
  const response = await agent
    .post(`/api/payroll/periods/${periodId}/withdraw-close`)
    .set('Idempotency-Key', key)
    .send({ note: 'سحب اقتراح الإقفال لتحديث التفويض' })
  expect(response.status, response.text).toBe(200)
}

function postAuthorisation(
  agent: Agent,
  idempotencyKey: string,
  fields: { departmentId: string; fromDate: string; toDate: string; reasonCodeId: string; requestedBy: string },
) {
  return agent
    .post('/api/overtime-authorizations')
    .set('Idempotency-Key', idempotencyKey)
    .field('scope_kind', 'department_period')
    .field('scope_ref', fields.departmentId)
    .field('department_id', fields.departmentId)
    .field('from_date', fields.fromDate)
    .field('to_date', fields.toDate)
    .field('reason_code_id', fields.reasonCodeId)
    .field('requested_by', fields.requestedBy)
    .attach(AUTHORIZATION_DOCUMENT_PART, Buffer.from('r2-010 fixture bytes, not a real document'), {
      filename: 'r2-010.pdf',
      contentType: 'application/pdf',
    })
}

describe('R2-010/PD-565 — an overtime authorisation refuses a closed month', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  it('create: a range fully inside a closed month is 409 PeriodClosed, and nothing is stored', async () => {
    await withAttendanceSettings({ otAuthorizationGateFrom: null }, async () => {
      const { org, reasonCodeId } = await seedWorld('closed', 9801)
      const { agent, userAccountId } = await app.asStaff()
      const requestedBy = (await seedUser({ id: 'r2010-req-1' })).id
      const before = { auths: await authCount(), objects: await storedObjectCount() }

      const response = await postAuthorisation(agent, 'r2010-closed-full', {
        departmentId: org.openDepartmentId,
        fromDate: `${CLOSED_MONTH}-05`,
        toDate: `${CLOSED_MONTH}-10`,
        reasonCodeId,
        requestedBy,
      })
      assertSanity(response)
      expect(response.status, response.text).toBe(409)
      const body = response.body as ErrorEnvelope
      expect(body.code).toBe('PeriodClosed')
      expect(body.details?.year_month).toBe(CLOSED_MONTH)
      expect(userAccountId).toBeTruthy()

      expect(await authCount(), 'refused up front — no overtime_authorization row').toBe(before.auths)
      expect(await storedObjectCount(), 'refused BEFORE the document store — no orphan object').toBe(before.objects)
    })
  })

  it('create: a range partly overlapping a closed month (starts open, ends closed) is 409 PeriodClosed naming the closed month, and nothing is stored', async () => {
    await withAttendanceSettings({ otAuthorizationGateFrom: null }, async () => {
      const org = await seedOrgFixture({ n: 9802 })
      await seedAccountingPeriodFixture({ departmentId: org.openDepartmentId, yearMonth: CLOSED_MONTH, status: 'closed' })
      // The month straddling into is left OPEN — only the closed one should be named.
      const reasonCodeId = await seedReasonCode({ domain: 'overtime_authorization', code: 'R20109802' })
      const { agent } = await app.asStaff()
      const requestedBy = (await seedUser({ id: 'r2010-req-2' })).id
      const before = { auths: await authCount(), objects: await storedObjectCount() }

      const response = await postAuthorisation(agent, 'r2010-closed-partial', {
        departmentId: org.openDepartmentId,
        fromDate: `${CLOSED_MONTH}-25`,
        toDate: `${OPEN_MONTH}-05`,
        reasonCodeId,
        requestedBy,
      })
      assertSanity(response)
      expect(response.status, response.text).toBe(409)
      const body = response.body as ErrorEnvelope
      expect(body.code).toBe('PeriodClosed')
      expect(body.details?.year_month).toBe(CLOSED_MONTH)

      expect(await authCount(), 'a partial overlap is refused too — no row').toBe(before.auths)
      expect(await storedObjectCount()).toBe(before.objects)
    })
  })

  it('create: a range entirely inside an open month is 201', async () => {
    await withAttendanceSettings({ otAuthorizationGateFrom: null }, async () => {
      const { org, reasonCodeId } = await seedWorld('open', 9803)
      const { agent } = await app.asStaff()
      const requestedBy = (await seedUser({ id: 'r2010-req-3' })).id

      const response = await postAuthorisation(agent, 'r2010-open-control', {
        departmentId: org.openDepartmentId,
        fromDate: `${OPEN_MONTH}-05`,
        toDate: `${OPEN_MONTH}-10`,
        reasonCodeId,
        requestedBy,
      })
      assertSanity(response)
      expect(response.status, response.text).toBe(201)
      const body = response.body as OvertimeAuthorizationRow
      expect(body.status).toBe('authorised')
    })
  })

  it('create: a proposed-month authorisation is 409 PeriodProposed, stores nothing, and succeeds after withdrawClose', async () => {
    await withAttendanceSettings({ otAuthorizationGateFrom: null }, async () => {
      const { org, reasonCodeId, periodId } = await seedWorld('proposed', 9806)
      const { agent } = await app.asStaff()
      const requestedBy = (await seedUser({ id: 'r2010-proposed-create-requester' })).id
      const before = { auths: await authCount(), objects: await storedObjectCount() }
      const fields = {
        departmentId: org.openDepartmentId,
        fromDate: `${CLOSED_MONTH}-05`,
        toDate: `${CLOSED_MONTH}-10`,
        reasonCodeId,
        requestedBy,
      }
      const refused = await postAuthorisation(agent, 'r2010-proposed-create-refused', fields)
      expect(refused.status, refused.text).toBe(409)
      expect((refused.body as ErrorEnvelope).code).toBe('PeriodProposed')
      expect(await authCount()).toBe(before.auths)
      expect(await storedObjectCount()).toBe(before.objects)

      await withdrawProposal(agent, periodId, 'r2010-proposed-create-withdraw')
      const retried = await postAuthorisation(agent, 'r2010-proposed-create-retry', fields)
      expect(retried.status, retried.text).toBe(201)
    })
  })

  it('revoke: an existing authorisation covering a closed month is 409 PeriodClosed, and the row stays authorised', async () => {
    const org = await seedOrgFixture({ n: 9804 })
    await seedAccountingPeriodFixture({ departmentId: org.openDepartmentId, yearMonth: CLOSED_MONTH, status: 'closed' })
    const authorisation = await seedOvertimeAuthorizationFixture({
      departmentId: org.openDepartmentId,
      fromDate: `${CLOSED_MONTH}-03`,
      toDate: `${CLOSED_MONTH}-07`,
      requestedBy: 'r2010-revoke-requester',
      authorisedBy: 'r2010-revoke-authoriser',
    })
    const reasonCodeId = await seedReasonCode({ domain: 'overtime_authorization', code: 'R20109804' })
    const { agent } = await app.asStaff()

    const response = await agent
      .post(`/api/overtime-authorizations/${authorisation.id}/revoke`)
      .send({ reason_code_id: reasonCodeId, note: 'محاولة إلغاء بعد إقفال الشهر' })
    assertSanity(response)
    expect(response.status, response.text).toBe(409)
    const body = response.body as ErrorEnvelope
    expect(body.code).toBe('PeriodClosed')
    expect(body.details?.year_month).toBe(CLOSED_MONTH)

    const { rows } = await ownerPool().query<{ status: string; revoked_by: string | null }>(
      'SELECT status, revoked_by FROM overtime_authorization WHERE id = $1',
      [authorisation.id],
    )
    expect(rows[0]).toEqual({ status: 'authorised', revoked_by: null })
  })

  it('revoke: control — the SAME revoke over an authorisation in an open month succeeds', async () => {
    const org = await seedOrgFixture({ n: 9805 })
    await seedAccountingPeriodFixture({ departmentId: org.openDepartmentId, yearMonth: OPEN_MONTH, status: 'open' })
    const authorisation = await seedOvertimeAuthorizationFixture({
      departmentId: org.openDepartmentId,
      fromDate: `${OPEN_MONTH}-03`,
      toDate: `${OPEN_MONTH}-07`,
      requestedBy: 'r2010-revoke-open-requester',
      authorisedBy: 'r2010-revoke-open-authoriser',
    })
    const reasonCodeId = await seedReasonCode({ domain: 'overtime_authorization', code: 'R20109805' })
    const { agent } = await app.asStaff()

    const response = await agent
      .post(`/api/overtime-authorizations/${authorisation.id}/revoke`)
      .send({ reason_code_id: reasonCodeId, note: 'إلغاء عادي' })
    assertSanity(response)
    expect(response.status, response.text).toBe(200)
    expect((response.body as OvertimeAuthorizationRow).status).toBe('revoked')
  })

  it('revoke: a proposed-month authorisation stays unchanged until withdrawClose, then the same revoke succeeds', async () => {
    const { org, reasonCodeId, periodId } = await seedWorld('proposed', 9807)
    const authorisation = await seedOvertimeAuthorizationFixture({
      departmentId: org.openDepartmentId,
      fromDate: `${CLOSED_MONTH}-03`,
      toDate: `${CLOSED_MONTH}-07`,
      requestedBy: 'r2010-proposed-revoke-requester',
      authorisedBy: 'r2010-proposed-revoke-authoriser',
    })
    const { agent } = await app.asStaff()
    const revoke = () => agent
      .post(`/api/overtime-authorizations/${authorisation.id}/revoke`)
      .send({ reason_code_id: reasonCodeId, note: 'إلغاء التفويض' })
    const refused = await revoke()
    expect(refused.status, refused.text).toBe(409)
    expect((refused.body as ErrorEnvelope).code).toBe('PeriodProposed')
    const unchanged = await ownerPool().query<{ status: string; revoked_by: string | null }>(
      'SELECT status, revoked_by FROM overtime_authorization WHERE id = $1', [authorisation.id],
    )
    expect(unchanged.rows[0]).toEqual({ status: 'authorised', revoked_by: null })

    await withdrawProposal(agent, periodId, 'r2010-proposed-revoke-withdraw')
    const retried = await revoke()
    expect(retried.status, retried.text).toBe(200)
    expect((retried.body as OvertimeAuthorizationRow).status).toBe('revoked')
  })
})
