import { AUTHORIZATION_DOCUMENT_PART } from '@tajwal/contracts'
import type { ErrorEnvelope } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedReasonCode, seedUser } from '../../fixtures/p0/index.js'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import { seedOvertimeAuthorizationFixture, withAttendanceSettings } from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * PD-571 (owner decision, 27 Sep 2026) — OT-authorisation reasons are A-21's own vocabulary,
 * the `overtime_authorization` domain A-17 reads. `0303`'s FK into `reason_code` accepts any
 * domain, and before this the service only checked that the code existed in the caller's
 * entity: an SS or advance reason (now edited on A-6) or a retired OT code authorised
 * overtime through the API although A-17 never offers either. Create and revoke now refuse
 * both with the same per-field 422 a missing code gets, before anything is stored.
 */

type FieldError = { path: string; code: string }

function fieldsOf(response: { body: unknown }): FieldError[] {
  return ((response.body as ErrorEnvelope).details?.['fields'] as FieldError[] | undefined) ?? []
}

async function counts(): Promise<{ auths: number; objects: number }> {
  const { rows } = await ownerPool().query<{ auths: string; objects: string }>(
    'SELECT (SELECT count(*) FROM overtime_authorization)::text AS auths, (SELECT count(*) FROM stored_object)::text AS objects',
  )
  return { auths: Number(rows[0]?.auths ?? '0'), objects: Number(rows[0]?.objects ?? '0') }
}

function postAuthorisation(
  agent: Agent,
  key: string,
  fields: { departmentId: string; reasonCodeId: string; requestedBy: string },
) {
  return agent
    .post('/api/overtime-authorizations')
    .set('Idempotency-Key', key)
    .field('scope_kind', 'department_period')
    .field('scope_ref', fields.departmentId)
    .field('department_id', fields.departmentId)
    .field('from_date', '2026-06-05')
    .field('to_date', '2026-06-10')
    .field('reason_code_id', fields.reasonCodeId)
    .field('requested_by', fields.requestedBy)
    .attach(AUTHORIZATION_DOCUMENT_PART, Buffer.from('pd-571 fixture bytes, not a real document'), {
      filename: 'pd571.pdf',
      contentType: 'application/pdf',
    })
}

describe('PD-571 · an OT authorisation takes only a live A-21 overtime reason', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  it('create: an SS reason and a retired OT reason are refused per field; a live OT reason is accepted', async () => {
    await withAttendanceSettings({ otAuthorizationGateFrom: null }, async () => {
      const org = await seedOrgFixture({ n: 5711 })
      const requestedBy = (await seedUser({ id: 'pd571-req-1' })).id
      const { agent } = await app.asStaff()
      const ssReason = await seedReasonCode({ domain: 'ss', code: 'PD571SS' })
      const retiredOt = await seedReasonCode({ domain: 'overtime_authorization', code: 'PD571OLD' })
      await ownerPool().query('UPDATE reason_code SET retired_at = now() WHERE id = $1', [retiredOt])
      const liveOt = await seedReasonCode({ domain: 'overtime_authorization', code: 'PD571LIVE' })
      const before = await counts()

      const wrong = await postAuthorisation(agent, 'pd571-ss', { departmentId: org.openDepartmentId, reasonCodeId: ssReason, requestedBy })
      expect(wrong.status, wrong.text).toBe(422)
      expect(fieldsOf(wrong)).toContainEqual(expect.objectContaining({ path: 'reason_code_id', code: 'wrong_domain' }))

      const old = await postAuthorisation(agent, 'pd571-old', { departmentId: org.openDepartmentId, reasonCodeId: retiredOt, requestedBy })
      expect(old.status, old.text).toBe(422)
      expect(fieldsOf(old)).toContainEqual(expect.objectContaining({ path: 'reason_code_id', code: 'retired' }))

      expect(await counts(), 'both refusals stored nothing — no row, no orphan document').toEqual(before)

      const ok = await postAuthorisation(agent, 'pd571-live', { departmentId: org.openDepartmentId, reasonCodeId: liveOt, requestedBy })
      expect(ok.status, ok.text).toBe(201)
    })
  })

  it('A-21 POST /reason-codes: a blank English name (null) is accepted; ss and advance are refused toward A-6', async () => {
    const { agent } = await app.asStaff()
    const ok = await agent
      .post('/api/reason-codes')
      .set('Idempotency-Key', 'pd571-a21-null-en')
      .send({ domain: 'overtime_authorization', code: 'PD571NULLEN', name_ar: 'سبب بلا اسم إنجليزي', name_en: null, requires_note: false, requires_approval: false })
    expect(ok.status, ok.text).toBe(201)
    expect(ok.body.name_en).toBeNull()

    for (const domain of ['ss', 'advance']) {
      const refused = await agent
        .post('/api/reason-codes')
        .set('Idempotency-Key', `pd571-a21-${domain}`)
        .send({ domain, code: 'PD571VIAA21', name_ar: 'لا يُحفظ', name_en: null })
      expect(refused.status, refused.text).toBe(422)
      expect((refused.body as ErrorEnvelope).details?.['lookup_kind']).toBe(domain === 'ss' ? 'ss-reasons' : 'advance-reasons')
    }
    const { rows } = await ownerPool().query<{ n: string }>("SELECT count(*)::text AS n FROM reason_code WHERE code = 'PD571VIAA21'")
    expect(rows[0]?.n).toBe('0')
  })

  it('revoke: an advance reason is refused and the authorisation stays authorised; an OT reason revokes it', async () => {
    await withAttendanceSettings({ otAuthorizationGateFrom: null }, async () => {
      const org = await seedOrgFixture({ n: 5712 })
      const authorisation = await seedOvertimeAuthorizationFixture({
        departmentId: org.openDepartmentId,
        fromDate: '2026-06-01',
        toDate: '2026-06-30',
        requestedBy: 'pd571-revoke-requester',
        authorisedBy: 'pd571-revoke-authoriser',
      })
      const advanceReason = await seedReasonCode({ domain: 'advance', code: 'PD571ADV' })
      const otReason = await seedReasonCode({ domain: 'overtime_authorization', code: 'PD571REV' })
      const { agent } = await app.asStaff()

      const wrong = await agent
        .post(`/api/overtime-authorizations/${authorisation.id}/revoke`)
        .send({ reason_code_id: advanceReason, note: 'سبب من قائمة السلف' })
      expect(wrong.status, wrong.text).toBe(422)
      expect(fieldsOf(wrong)).toContainEqual(expect.objectContaining({ path: 'reason_code_id', code: 'wrong_domain' }))
      const { rows } = await ownerPool().query<{ status: string }>('SELECT status FROM overtime_authorization WHERE id = $1', [authorisation.id])
      expect(rows[0]?.status).toBe('authorised')

      const ok = await agent
        .post(`/api/overtime-authorizations/${authorisation.id}/revoke`)
        .send({ reason_code_id: otReason, note: 'إلغاء صحيح' })
      expect(ok.status, ok.text).toBe(200)
    })
  })
})
