import { AUTHORIZATION_DOCUMENT_PART } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { seedReasonCode, seedUser } from '../../fixtures/p0/index.js'
import { seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { withAttendanceSettings } from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * R2-006 (rules-engine QA run 02): `requested_by` names the STAFF USER who requested
 * the overtime — 0303's own comment calls `requested_by <> authorised_by` "the one
 * control that stops a supervisor approving their own overtime" (PRD §7.3), and the
 * list query's `LEFT JOIN user_account requested_user ON requested_user.id =
 * oa.requested_by` (`authorisation-support.ts`) already treated it as an account id.
 * A-17 (the only caller of this route with a UI) posted the targeted employee's
 * PERSON id instead — a value that can never equal a session's account id, so the
 * segregation CHECK passed vacuously every time.
 *
 * This file is `assertCreateReferencesResolve`'s own new fourth check
 * (`authorisation-support.ts`), end to end over real HTTP: a person id (or any id
 * naming no staff account) 422s before the document is ever stored, a same-as-
 * authoriser account still 409s (the segregation check runs FIRST and is unaffected
 * by this fix), and a real, different staff account's create answers 201 and reads
 * back with its display name resolved through the SAME join.
 *
 * `authorisation-document-required.spec.ts` owns the document-required path end to
 * end; `tenancy-probe.spec.ts` owns the cross-entity resolution of all four checked
 * references together. This file owns `requested_by`'s own existence/realm check in
 * isolation, which neither of those was written to prove.
 */

const FROM_DATE = '2026-08-10'
const TO_DATE = '2026-08-20'

function pdfBytes(tag: string): Buffer {
  return Buffer.from(`%PDF-1.4 r2-006 ${tag} fixture — not a real PDF, just bytes`)
}

describe('R2-006 · requested_by must name a real staff user_account', () => {
  let app: TestApp
  let agent: Agent
  let userAccountId: string
  let departmentId: string
  let reasonCodeId: string

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  beforeEach(async () => {
    const staff = await app.asStaff()
    agent = staff.agent
    userAccountId = staff.userAccountId
    const org = await seedOrgFixture()
    departmentId = org.openDepartmentId
    reasonCodeId = await seedReasonCode({ domain: 'overtime_authorization', code: 'R2006OT' })
  })

  function baseRequest(requestedBy: string, idempotencyKey: string) {
    return agent
      .post('/api/overtime-authorizations')
      .set('Idempotency-Key', idempotencyKey)
      .field('scope_kind', 'department_period')
      .field('scope_ref', departmentId)
      .field('department_id', departmentId)
      .field('from_date', FROM_DATE)
      .field('to_date', TO_DATE)
      .field('reason_code_id', reasonCodeId)
      .field('requested_by', requestedBy)
  }

  it('refuses a PERSON id in requested_by with a 422 naming the field, in Arabic, before any document is stored', async () => {
    await withAttendanceSettings({ otAuthorizationGateFrom: null }, async () => {
      const person = await seedPersonFixture({ n: 1 })
      const originalName = 'r2-006-person-id.pdf'

      const response = await baseRequest(person.id, 'r2-006-person-id')
        .attach(AUTHORIZATION_DOCUMENT_PART, pdfBytes('person-id'), {
          filename: originalName,
          contentType: 'application/pdf',
        })

      expect(response.status, `expected 422 ValidationFailed — got ${response.status} (${response.text})`).toBe(422)
      const envelope = response.body as {
        code: string
        message_ar: string
        details: { fields: Array<{ path: string; code: string }> }
      }
      expect(envelope.code).toBe('ValidationFailed')
      expect(envelope.message_ar.length, 'the top-level refusal must carry an Arabic message').toBeGreaterThan(0)
      const requestedByField = envelope.details.fields.find((f) => f.path === 'requested_by') as
        | { path: string; code: string; message_ar?: string }
        | undefined
      expect(requestedByField, 'requested_by is not named among the failing fields').toBeTruthy()
      expect(requestedByField?.code).toBe('not_found')
      expect(
        requestedByField?.message_ar?.length,
        'the per-field refusal must carry an Arabic message naming مقدِّم الطلب',
      ).toBeGreaterThan(0)

      // Ordering (0303's own comment): the object is stored FIRST, the row SECOND — a
      // request refused before the transaction opens must leave no orphan.
      const { rows } = await ownerPool().query('SELECT 1 FROM stored_object WHERE original_name = $1', [
        originalName,
      ])
      expect(rows, 'a document was written to the store for a request that should refuse before storage').toHaveLength(0)
    })
  })

  it('refuses an EXTERNAL-realm account in requested_by — the segregation this column exists for is staff-internal', async () => {
    await withAttendanceSettings({ otAuthorizationGateFrom: null }, async () => {
      const externalAccount = await seedUser({ id: 'r2-006-external-requester', realm: 'external' })

      const response = await baseRequest(externalAccount.id, 'r2-006-external-realm').attach(
        AUTHORIZATION_DOCUMENT_PART,
        pdfBytes('external-realm'),
        { filename: 'r2-006-external.pdf', contentType: 'application/pdf' },
      )

      expect(response.status, `expected 422 ValidationFailed — got ${response.status} (${response.text})`).toBe(422)
      const envelope = response.body as { details: { fields: Array<{ path: string }> } }
      expect(envelope.details.fields.map((f) => f.path)).toContain('requested_by')
    })
  })

  it('still refuses 409 SegregationOfDuties when requested_by is the caller\'s own (real, staff) account — the CHECK never reaches a 500', async () => {
    await withAttendanceSettings({ otAuthorizationGateFrom: null }, async () => {
      const response = await baseRequest(userAccountId, 'r2-006-self-requester').attach(
        AUTHORIZATION_DOCUMENT_PART,
        pdfBytes('self-requester'),
        { filename: 'r2-006-self.pdf', contentType: 'application/pdf' },
      )

      // The segregation check (controller, BEFORE assertCreateReferencesResolve) fires
      // first and is a clean DomainError 409 — this fix's own new existence check for
      // requested_by must not race it into a different status, and 0303's raw CHECK
      // constraint (which would answer an opaque 23514/500) must never be reached at all.
      expect(
        response.status,
        `expected a clean 409 (SegregationOfDuties) — got ${response.status} (${response.text})`,
      ).toBe(409)
      const envelope = response.body as { code: string; message_ar: string }
      expect(envelope.code).toBe('SegregationOfDuties')
      expect(envelope.message_ar.length).toBeGreaterThan(0)
    })
  })

  it('accepts a real, different staff account as requested_by — 201, and the list resolves its display name through the same join', async () => {
    await withAttendanceSettings({ otAuthorizationGateFrom: null }, async () => {
      const requester = await seedUser({ id: 'r2-006-valid-requester', login: 'r2006-requester' })

      const createResponse = await baseRequest(requester.id, 'r2-006-valid-requester').attach(
        AUTHORIZATION_DOCUMENT_PART,
        pdfBytes('valid-requester'),
        { filename: 'r2-006-valid.pdf', contentType: 'application/pdf' },
      )

      expect(createResponse.status, `expected 201 — got ${createResponse.status} (${createResponse.text})`).toBe(201)
      const created = createResponse.body as { id?: string; requested_by?: string }
      expect(created.requested_by).toBe(requester.id)

      const listResponse = await agent.get('/api/overtime-authorizations').query({ department: departmentId })
      expect(listResponse.status).toBe(200)
      const found = (listResponse.body as { rows?: Array<{ id: string; requested_by_display_name?: string | null }> })
        .rows?.find((row) => row.id === created.id)
      expect(found, 'the created authorisation is missing from the list').toBeTruthy()
      // R2-006's own consequence #2, closed: requested_by_display_name was ALWAYS null
      // before this fix (the join never matched a person id) — now it resolves for real.
      expect(found?.requested_by_display_name).toBe('r2006-requester')
    })
  })
})
