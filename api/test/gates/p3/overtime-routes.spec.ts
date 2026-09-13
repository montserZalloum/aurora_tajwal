import type {
  ErrorEnvelope,
  OvertimeAuthorizationListResponse,
  OvertimeAuthorizationRow,
  UnauthorisedOvertimeListResponse,
} from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedContractFixture, seedOrgFixture } from '../../fixtures/p1/index.js'
import {
  seedAttendanceRecordFixture,
  seedOvertimeAuthorizationFixture,
} from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * P3-T28 — the two A-17 routes deferred by PD-179 until this falsifier existed.
 *
 * SOURCED PINS (PD-343): revocation is a 200 status change, never a delete. The writer sets
 * the migration's five revocation fields and writes one audit event in the same transaction;
 * the request's note is both `revoke_note` and the audit reason. The outstanding list is
 * exactly empty in phase 3 because `UnauthorisedOvertimeRow.unauthorised` comes from phase
 * 4's absent `day_classification.unauthorised_overtime_hours`; it must not manufacture the
 * number from payable attendance or an authorisation ceiling.
 *
 * RED FOR THE RIGHT REASON. Both positive requests currently answer Nest's router-miss 404;
 * the sanity guard excludes fixture, permission and controller-throw failures before the
 * future 200 pin. The invalid-query case is checked only after the route exists.
 *
 * REACHES THE WRITER. The fixtures create only the SUBJECTS: a live authorisation and, for
 * the negative control, a payable attendance record plus a deliberately insufficient
 * authorisation. Every revocation column and the audit row asserted below must be produced
 * by the POST itself. No fixture writes an unauthorised quantity or queue outcome.
 *
 * GOLDEN / NEGATIVE CONTROL. Zero is PD-343's phase-boundary answer, not a value derived
 * from the SUT. The 12 h payable record beside a 1 h ceiling makes the tempting forbidden
 * proxy non-zero, so a synthetic `payable - ceiling` implementation cannot pass by accident.
 * The by-id tenancy probe lives in `tenancy-probe.spec.ts`, as P3-T29 requires.
 */

const PERIOD = '2026-08'

function assertRouteSanity(response: { status: number; text: string }): void {
  expect([200, 404], response.text).toContain(response.status)
  expect(response.status, 'not a permission failure wearing the route gap\'s clothes').not.toBe(403)
  expect(response.status, 'a registered controller that throws is not a missing route').not.toBe(500)
}

describe('P3-T28 · overtime revoke and unauthorised routes (PD-179, PD-343)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  it('POST /api/overtime-authorizations/{id}/revoke keeps the row and atomically records the revocation and audit', async () => {
    const org = await seedOrgFixture()
    const authorisation = await seedOvertimeAuthorizationFixture({
      departmentId: org.openDepartmentId,
      fromDate: '2026-08-01',
      toDate: '2026-08-31',
      requestedBy: 'p3-t28-requester',
      authorisedBy: 'p3-t28-authoriser',
    })
    const reasonCodeId = await seedReasonCode({ domain: 'attendance', code: 'P3T28REVOKE' })
    const note = 'أُلغي التفويض بعد تعديل خطة الموقع'
    const { agent, userAccountId } = await app.asStaff()

    const response = await agent
      .post(`/api/overtime-authorizations/${authorisation.id}/revoke`)
      .send({ reason_code_id: reasonCodeId, note })

    assertRouteSanity(response)
    expect(
      response.status,
      `PD-343: the existing-row mutation answers 200 — got ${response.status} (${response.text})`,
    ).toBe(200)
    if (response.status !== 200) return

    const body = response.body as OvertimeAuthorizationRow
    expect(body.id).toBe(authorisation.id)
    expect(body.status).toBe('revoked')
    expect(body.revoked_by).toBe(userAccountId)
    expect(body.revoked_at).toBeTruthy()
    expect(body.revoke_reason_code_id).toBe(reasonCodeId)
    expect(body.document_key).toBe(authorisation.documentKey)

    const { rows: stored } = await ownerPool().query<{
      status: string
      revoked_by: string | null
      revoked_at: string | null
      revoke_reason_code_id: string | null
      revoke_note: string | null
    }>(
      `SELECT status, revoked_by, revoked_at::text AS revoked_at,
              revoke_reason_code_id, revoke_note
         FROM overtime_authorization WHERE id = $1`,
      [authorisation.id],
    )
    expect(stored).toHaveLength(1)
    expect(stored[0]).toMatchObject({
      status: 'revoked',
      revoked_by: userAccountId,
      revoke_reason_code_id: reasonCodeId,
      revoke_note: note,
    })
    expect(stored[0]?.revoked_at).toBeTruthy()

    const { rows: audits } = await ownerPool().query<{
      actor_id: string | null
      action: string
      reason: string | null
      reason_code_id: string | null
    }>(
      `SELECT actor_id, action, reason, reason_code_id
         FROM audit_event
        WHERE entity_type = 'overtime_authorization' AND entity_id = $1
        ORDER BY at DESC`,
      [authorisation.id],
    )
    expect(audits).toEqual([
      {
        actor_id: userAccountId,
        action: 'update',
        reason: note,
        reason_code_id: reasonCodeId,
      },
    ])

    const list = await agent
      .get('/api/overtime-authorizations')
      .query({ department: org.openDepartmentId, status: 'revoked' })
    expect(list.status, list.text).toBe(200)
    const listBody = list.body as OvertimeAuthorizationListResponse
    expect(listBody.rows.map((row) => row.id)).toContain(authorisation.id)
  })

  it('GET /api/overtime/unauthorised returns the honest phase-3 zero instead of inferring hours from attendance or ceilings', async () => {
    const contract = await seedContractFixture()
    if (contract.departmentId === null) {
      throw new Error('fixture bug: P3-T28 needs a contract with a department')
    }
    await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: contract.departmentId,
      entryDate: '2026-08-15',
      deviceSeconds: 12 * 3_600,
      payableSeconds: 12 * 3_600,
    })
    await seedOvertimeAuthorizationFixture({
      departmentId: contract.departmentId,
      fromDate: '2026-08-01',
      toDate: '2026-08-31',
      hoursCeiling: '1.00',
      requestedBy: 'p3-t28-list-requester',
      authorisedBy: 'p3-t28-list-authoriser',
    })
    const { agent } = await app.asStaff()

    const response = await agent
      .get('/api/overtime/unauthorised')
      .query({ period: PERIOD, department: contract.departmentId })

    assertRouteSanity(response)
    expect(
      response.status,
      `PD-343: phase 3 serves the typed zero list — got ${response.status} (${response.text})`,
    ).toBe(200)
    if (response.status !== 200) return

    expect(response.body as UnauthorisedOvertimeListResponse).toEqual({
      rows: [],
      total_row_count: 0,
      totals: {
        unauthorised: { seconds: 0 },
        contract_count: 0,
        blocking_count: 0,
      },
    })
  })

  it('GET /api/overtime/unauthorised still validates the required period through the contract schema', async () => {
    const { agent } = await app.asStaff()
    const route = await agent.get('/api/overtime/unauthorised').query({ period: PERIOD })
    assertRouteSanity(route)
    expect(route.status, route.text).toBe(200)
    if (route.status !== 200) return

    const response = await agent.get('/api/overtime/unauthorised')
    expect(response.status, response.text).toBe(422)
    const envelope = response.body as ErrorEnvelope
    expect(envelope.code).toBe('ValidationFailed')
    expect(envelope.trace_id).toBeTruthy()
  })
})
