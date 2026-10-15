import { AUTHORIZATION_DOCUMENT_PART } from '@tajwal/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { allowedPermissions } from '../../authz/matrix.js'
import { seedReasonCode, seedUser } from '../../fixtures/p0/index.js'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import { withAttendanceSettings } from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

const OPTIONS_PATH = '/api/overtime-authorizations/requester-options'
const FOREIGN_ENTITY_ID = 'LE-A17-REQUESTER-FOREIGN'

function pdfBytes(): Buffer {
  return Buffer.from('%PDF-1.4 a17 requester options fixture')
}

describe('A-17 narrow requester options', () => {
  let app: TestApp
  let org: Awaited<ReturnType<typeof seedOrgFixture>>
  let reasonCodeId: string
  let offeredRequesterId: string

  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app?.close() })
  beforeEach(async () => {
    org = await seedOrgFixture()
    reasonCodeId = await seedReasonCode({ domain: 'overtime_authorization', code: 'A17REQ' })
    const requester = await seedUser({
      id: 'a17req-active-staff',
      login: 'a17req-active',
      scopes: [{ kind: 'department', ref: org.openDepartmentId }],
    })
    offeredRequesterId = requester.id
    await seedUser({ id: 'a17req-inactive-staff', login: 'a17req-inactive', status: 'suspended' })
    await seedUser({ id: 'a17req-client-user', login: 'a17req-client', realm: 'external' })

    await ownerPool().query(
      'INSERT INTO legal_entity (id, code, name_ar, is_default) VALUES ($1, $2, $3, false) ON CONFLICT (id) DO NOTHING',
      [FOREIGN_ENTITY_ID, 'A17REQF', 'كيان خيارات طلب أجنبي'],
    )
    await seedUser({ id: 'a17req-foreign-staff', login: 'a17req-foreign' })
    await ownerPool().query('UPDATE user_account SET legal_entity_id = $2 WHERE id = $1', [
      'a17req-foreign-staff', FOREIGN_ENTITY_ID,
    ])
  })

  it.each(['department_head', 'site_manager'] as const)(
    '%s reads only active same-entity staff picker fields and cannot use the broad users directory',
    async (role) => {
      const { agent, userAccountId } = await app.asStaffWith(allowedPermissions(role))
      const result = await agent.get(OPTIONS_PATH)

      expect(result.status, result.text).toBe(200)
      expect(result.body.rows).toContainEqual({
        id: offeredRequesterId,
        display_name: 'a17req-active',
      })
      expect(result.body.rows).not.toContainEqual(expect.objectContaining({ id: userAccountId }))
      expect(result.body.rows.map((row: { id: string }) => row.id)).not.toContain('a17req-inactive-staff')
      expect(result.body.rows.map((row: { id: string }) => row.id)).not.toContain('a17req-client-user')
      expect(result.body.rows.map((row: { id: string }) => row.id)).not.toContain('a17req-foreign-staff')
      for (const row of result.body.rows) {
        expect(Object.keys(row).sort()).toEqual(['display_name', 'id'])
      }
      expect((await agent.get('/api/users').query({ realm: 'staff' })).status).toBe(403)
    },
  )

  it('uses the caller data scope across legal entities, matching create eligibility', async () => {
    // Keep one active requester in the default entity and suppress the foreign fixture.
    // The caller's principal is moved to the second entity while retaining its default
    // entity scope and receiving a second data_scope row.
    await ownerPool().query("UPDATE user_account SET status = 'suspended' WHERE id = 'a17req-foreign-staff'")
    const { agent, userAccountId } = await app.asStaffWith(allowedPermissions('department_head'))
    await ownerPool().query('UPDATE user_account SET legal_entity_id = $2 WHERE id = $1', [userAccountId, FOREIGN_ENTITY_ID])
    await ownerPool().query(
      `INSERT INTO data_scope (id, user_account_id, scope_kind, scope_ref, granted_by, valid_from)
       VALUES ('DS-A17REQ-MULTI-ENTITY', $1, 'legal_entity', $2, 'seed', DATE '2020-01-01')`,
      [userAccountId, FOREIGN_ENTITY_ID],
    )

    const offered = await agent.get(OPTIONS_PATH)
    expect(offered.status, offered.text).toBe(200)
    expect(offered.body.rows.map((row: { id: string }) => row.id)).toContain(offeredRequesterId)
    expect(offered.body.rows.map((row: { id: string }) => row.id)).not.toContain(userAccountId)
    expect(offered.body.rows.map((row: { id: string }) => row.id)).not.toContain('a17req-foreign-staff')
    expect(offered.body.rows.map((row: { id: string }) => row.id)).not.toContain('system')

    // Only the real active requester in A is eligible; the built-in system account is not
    // a human staff requester. Creating every returned option proves the shared predicate.
    expect(offered.body.rows.map((row: { id: string }) => row.id)).toEqual([offeredRequesterId])
    await withAttendanceSettings({ otAuthorizationGateFrom: null }, async () => {
      for (const [index, row] of offered.body.rows.entries()) {
        const created = await agent
          .post('/api/overtime-authorizations')
          .set('Idempotency-Key', `a17-requester-multi-entity-create-${index}`)
          .field('scope_kind', 'department_period')
          .field('scope_ref', org.openDepartmentId)
          .field('department_id', org.openDepartmentId)
          .field('from_date', index === 0 ? '2026-08-10' : '2026-09-10')
          .field('to_date', index === 0 ? '2026-08-20' : '2026-09-20')
          .field('reason_code_id', reasonCodeId)
          .field('requested_by', row.id)
          .attach(AUTHORIZATION_DOCUMENT_PART, pdfBytes(), {
            filename: `a17-requester-multi-entity-${index}.pdf`,
            contentType: 'application/pdf',
          })
        expect(created.status, created.text).toBe(201)
        expect(created.body.requested_by).toBe(row.id)
      }
    })
  })

  it('allows a department-scoped head to list and submit for that department only', async () => {
    const otherDepartmentRequester = await seedUser({
      id: 'a17req-other-department-staff',
      login: 'a17req-other-department',
      scopes: [{ kind: 'department', ref: org.closedDepartmentId }],
    })
    const { agent, userAccountId } = await app.asStaffWith(allowedPermissions('department_head'))
    await ownerPool().query('DELETE FROM data_scope WHERE user_account_id = $1', [userAccountId])
    await ownerPool().query(
      `INSERT INTO data_scope (id, user_account_id, scope_kind, scope_ref, granted_by, valid_from)
       VALUES ('DS-A17REQ-DEPARTMENT-ONLY', $1, 'department', $2, 'seed', DATE '2020-01-01')`,
      [userAccountId, org.openDepartmentId],
    )

    const offered = await agent.get(OPTIONS_PATH)
    expect(offered.status, offered.text).toBe(200)
    expect(offered.body.rows.map((row: { id: string }) => row.id)).toContain(offeredRequesterId)
    // Lower-scope users can identify themselves in the picker, but the existing
    // create-time segregation rule still refuses self-approval.
    expect(offered.body.rows.map((row: { id: string }) => row.id)).toContain(userAccountId)
    expect(offered.body.rows.map((row: { id: string }) => row.id)).not.toContain(otherDepartmentRequester.id)

    await withAttendanceSettings({ otAuthorizationGateFrom: null }, async () => {
      const accepted = await agent
        .post('/api/overtime-authorizations')
        .set('Idempotency-Key', 'a17-requester-department-create')
        .field('scope_kind', 'department_period')
        .field('scope_ref', org.openDepartmentId)
        .field('department_id', org.openDepartmentId)
        .field('from_date', '2026-08-10')
        .field('to_date', '2026-08-20')
        .field('reason_code_id', reasonCodeId)
        .field('requested_by', offeredRequesterId)
        .attach(AUTHORIZATION_DOCUMENT_PART, pdfBytes(), {
          filename: 'a17-requester-department.pdf',
          contentType: 'application/pdf',
        })
      expect(accepted.status, accepted.text).toBe(201)

      const refused = await agent
        .post('/api/overtime-authorizations')
        .set('Idempotency-Key', 'a17-requester-other-department-refused')
        .field('scope_kind', 'department_period')
        .field('scope_ref', org.closedDepartmentId)
        .field('department_id', org.closedDepartmentId)
        .field('from_date', '2026-09-10')
        .field('to_date', '2026-09-20')
        .field('reason_code_id', reasonCodeId)
        .field('requested_by', offeredRequesterId)
        .attach(AUTHORIZATION_DOCUMENT_PART, pdfBytes(), {
          filename: 'a17-requester-other-department.pdf',
          contentType: 'application/pdf',
        })
      expect([403, 422]).toContain(refused.status)
    })
  })

  it('allows a site-scoped head to submit for departments at that site', async () => {
    const otherOrg = await seedOrgFixture({ n: 2 })
    const siteRequester = await seedUser({
      id: 'a17req-site-staff',
      login: 'a17req-site',
      scopes: [{ kind: 'site', ref: org.siteId }],
    })
    const otherSiteRequester = await seedUser({
      id: 'a17req-other-site-staff',
      login: 'a17req-other-site',
      scopes: [{ kind: 'site', ref: otherOrg.siteId }],
    })
    const { agent, userAccountId } = await app.asStaffWith(allowedPermissions('site_manager'))
    await ownerPool().query('DELETE FROM data_scope WHERE user_account_id = $1', [userAccountId])
    await ownerPool().query(
      `INSERT INTO data_scope (id, user_account_id, scope_kind, scope_ref, granted_by, valid_from)
       VALUES ('DS-A17REQ-SITE-ONLY', $1, 'site', $2, 'seed', DATE '2020-01-01')`,
      [userAccountId, org.siteId],
    )

    const offered = await agent.get(OPTIONS_PATH)
    expect(offered.status, offered.text).toBe(200)
    expect(offered.body.rows.map((row: { id: string }) => row.id)).toContain(userAccountId)
    expect(offered.body.rows.map((row: { id: string }) => row.id)).toContain(siteRequester.id)
    expect(offered.body.rows.map((row: { id: string }) => row.id)).not.toContain(otherSiteRequester.id)

    await withAttendanceSettings({ otAuthorizationGateFrom: null }, async () => {
      const accepted = await agent
        .post('/api/overtime-authorizations')
        .set('Idempotency-Key', 'a17-requester-site-create')
        .field('scope_kind', 'department_period')
        .field('scope_ref', org.closedDepartmentId)
        .field('department_id', org.closedDepartmentId)
        .field('from_date', '2026-08-10')
        .field('to_date', '2026-08-20')
        .field('reason_code_id', reasonCodeId)
        .field('requested_by', siteRequester.id)
        .attach(AUTHORIZATION_DOCUMENT_PART, pdfBytes(), {
          filename: 'a17-requester-site.pdf',
          contentType: 'application/pdf',
        })
      expect(accepted.status, accepted.text).toBe(201)

      const refused = await agent
        .post('/api/overtime-authorizations')
        .set('Idempotency-Key', 'a17-requester-outside-site-refused')
        .field('scope_kind', 'department_period')
        .field('scope_ref', otherOrg.openDepartmentId)
        .field('department_id', otherOrg.openDepartmentId)
        .field('from_date', '2026-09-10')
        .field('to_date', '2026-09-20')
        .field('reason_code_id', reasonCodeId)
        .field('requested_by', siteRequester.id)
        .attach(AUTHORIZATION_DOCUMENT_PART, pdfBytes(), {
          filename: 'a17-requester-outside-site.pdf',
          contentType: 'application/pdf',
        })
      expect([403, 422]).toContain(refused.status)
    })
  })

  it('keeps the entity-scoped project-manager requester list unchanged', async () => {
    const { agent, userAccountId } = await app.asStaffWith(allowedPermissions('project_manager'))
    const result = await agent.get(OPTIONS_PATH)

    expect(result.status, result.text).toBe(200)
    expect(result.body.rows.map((row: { id: string }) => row.id)).toContain(offeredRequesterId)
    expect(result.body.rows.map((row: { id: string }) => row.id)).not.toContain(userAccountId)

    await withAttendanceSettings({ otAuthorizationGateFrom: null }, async () => {
      const created = await agent
        .post('/api/overtime-authorizations')
        .set('Idempotency-Key', 'a17-requester-project-manager-create')
        .field('scope_kind', 'department_period')
        .field('scope_ref', org.openDepartmentId)
        .field('department_id', org.openDepartmentId)
        .field('from_date', '2026-09-10')
        .field('to_date', '2026-09-20')
        .field('reason_code_id', reasonCodeId)
        .field('requested_by', offeredRequesterId)
        .attach(AUTHORIZATION_DOCUMENT_PART, pdfBytes(), {
          filename: 'a17-requester-project-manager.pdf',
          contentType: 'application/pdf',
        })
      expect(created.status, created.text).toBe(201)
      expect(created.body.requested_by).toBe(offeredRequesterId)
    })
  })

  it('denies a role without attendance.ot_authorisation.manage', async () => {
    const { agent } = await app.asStaffWith(allowedPermissions('hr'))
    expect((await agent.get(OPTIONS_PATH)).status).toBe(403)
  })

  it('accepts an active requester returned by the endpoint on create', async () => {
    const { agent } = await app.asStaffWith(allowedPermissions('department_head'))
    await withAttendanceSettings({ otAuthorizationGateFrom: null }, async () => {
      const offered = await agent.get(OPTIONS_PATH)
      expect(offered.status, offered.text).toBe(200)
      expect(offered.body.rows.map((row: { id: string }) => row.id)).toContain(offeredRequesterId)

      const created = await agent
        .post('/api/overtime-authorizations')
        .set('Idempotency-Key', 'a17-requester-offered-create')
        .field('scope_kind', 'department_period')
        .field('scope_ref', org.openDepartmentId)
        .field('department_id', org.openDepartmentId)
        .field('from_date', '2026-08-10')
        .field('to_date', '2026-08-20')
        .field('reason_code_id', reasonCodeId)
        .field('requested_by', offeredRequesterId)
        .attach(AUTHORIZATION_DOCUMENT_PART, pdfBytes(), {
          filename: 'a17-requester-offered.pdf',
          contentType: 'application/pdf',
        })

      expect(created.status, created.text).toBe(201)
      expect(created.body.requested_by).toBe(offeredRequesterId)
    })
  })

  it('rejects the system account as requested_by with a field error', async () => {
    const { agent } = await app.asStaffWith(allowedPermissions('department_head'))
    await withAttendanceSettings({ otAuthorizationGateFrom: null }, async () => {
      const created = await agent
        .post('/api/overtime-authorizations')
        .set('Idempotency-Key', 'a17-requester-system-refused')
        .field('scope_kind', 'department_period')
        .field('scope_ref', org.openDepartmentId)
        .field('department_id', org.openDepartmentId)
        .field('from_date', '2026-10-10')
        .field('to_date', '2026-10-20')
        .field('reason_code_id', reasonCodeId)
        .field('requested_by', 'system')
        .attach(AUTHORIZATION_DOCUMENT_PART, pdfBytes(), {
          filename: 'a17-requester-system-refused.pdf',
          contentType: 'application/pdf',
        })

      expect(created.status, created.text).toBe(422)
      expect(created.body.details.fields).toContainEqual(expect.objectContaining({
        path: 'requested_by',
        code: 'not_found',
      }))
    })
  })
})
