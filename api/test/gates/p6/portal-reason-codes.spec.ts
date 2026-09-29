import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedOrgFixture, type OrgFixture } from '../../fixtures/p1/index.js'
import { seedExternalRepOf } from '../../fixtures/p6/index.js'
import { loadCloseReasonCodes, loadWorkflowReasonCodes } from '../../../db/seed/p6/reason-codes.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, seedSecondLegalEntity, type TestApp } from '../../support/app.js'

/**
 * `gates/p6/portal-reason-codes.spec.ts` — P6-FIX-06.
 *
 * The rep's reject modal (C-1/C-2, `useReasonCodes('workflow')` at
 * `app/src/api/identity.ts:489-494`) calls `GET /reason-codes?domain=workflow`, and
 * that route was `@RequirePermission('audit.reason_code.read')` alone
 * (`reason-code.controller.ts:47`) — a staff-only code an external session can never
 * hold (`permissionRealm()`, `kernel/iam/index.ts`: the external realm satisfies only
 * `portals.*`). The gate walk found the modal offering «اختر السبب…» alone right after
 * P6-FIX-04 seeded the vocabulary; curl as U-171 → 403 `PermissionDenied`.
 *
 * Ruling PD-481: the route ALSO opens on `portals.client.act` (PD-34's OR-at-the-door,
 * the same shape PD-474 gave `GET /persons`), and an EXTERNAL principal is answered
 * the reject vocabulary only — `domain = 'workflow'`, `retired_at IS NULL` — whatever
 * `?domain=` it sent (a narrowing, never a refusal); a staff session's read is
 * unchanged. PD-478: the reject vocabulary is `domain = 'workflow'`.
 *
 * RED FOR THE RIGHT REASON (before this fix): case (a)/(b) 403 `PermissionDenied`
 * (the external realm holds no `audit.*` code at all) — never a fixture error, never a
 * 404 route gap (the route is already registered).
 */

type ListResponse<T> = { rows: T[]; total_row_count: number; totals: Record<string, unknown> }
type ReasonCodeRow = { id: string; domain: string; code: string; retired_at: string | null }

function listOf(res: { status: number; text: string; body: unknown }): ListResponse<ReasonCodeRow> {
  expect(res.status, res.text).toBe(200)
  return res.body as ListResponse<ReasonCodeRow>
}

let app: TestApp

beforeAll(async () => {
  app = await createTestApp()
})

afterAll(async () => {
  await app?.close()
})

type World = { org: OrgFixture; activeWorkflowId: string; retiredWorkflowId: string; payrollId: string }

/**
 * Tables truncate per TEST (`setup.ts`'s `beforeEach`, CONVENTIONS §5 / PD-147) —
 * `beforeAll` data is gone before the first `it()` runs. Every test therefore seeds
 * its own world, the same idiom `reject-reason-tenancy.spec.ts` uses for
 * `seedChainWorld`.
 */
async function seedWorld(n: number): Promise<World> {
  const org = await seedOrgFixture({ n, clientCode: `CST-P6PRC${n}` })
  const activeWorkflowId = await seedReasonCode({ domain: 'workflow', code: 'P6PRCACTIVE', requiresNote: false })
  const retiredWorkflowId = await seedReasonCode({ domain: 'workflow', code: 'P6PRCRETIRED', requiresNote: false })
  await ownerPool().query('UPDATE reason_code SET retired_at = now() WHERE id = $1', [retiredWorkflowId])
  const payrollId = await seedReasonCode({ domain: 'payroll', code: 'P6PRCPAYROLL', requiresNote: false })
  return { org, activeWorkflowId, retiredWorkflowId, payrollId }
}

describe('P6-FIX-06 — GET /reason-codes opens on portals.client.act, narrowed to the reject vocabulary (PD-481)', () => {
  it('B03 — phase-6 seed gives a second-entity rep workflow choices and that entity close reasons', async () => {
    const second = await seedSecondLegalEntity()
    let repId: string | undefined
    try {
      const org = await seedOrgFixture({ n: 654, clientCode: 'CST-B03' })
      const rep = await seedExternalRepOf(app, { clientId: org.clientId, n: 654 })
      repId = rep.userAccountId
      await ownerPool().query('UPDATE user_account SET legal_entity_id = $2 WHERE id = $1', [rep.userAccountId, second.id])
      await ownerPool().query(
        `INSERT INTO reason_code (id, legal_entity_id, domain, code, name_ar)
         VALUES ('BD-B03-CUSTOM', $1, 'workflow', 'RC-W1', 'صياغة العميل')`,
        [second.id],
      )
      await loadWorkflowReasonCodes()
      await loadCloseReasonCodes()

      const response = listOf(await rep.agent.get('/api/reason-codes').query({ domain: 'workflow' }))
      expect(response.rows.map((row) => row.code)).toContain('RC-W1')
      expect(response.rows.map((row) => row.code)).toContain('RC-W2')
      const { rows } = await ownerPool().query<{ domain: string; code: string; name_ar: string; created_by: string | null }>(
        `SELECT domain, code, name_ar, created_by FROM reason_code WHERE legal_entity_id = $1 AND
          ((domain = 'workflow' AND code IN ('RC-W1', 'RC-W2')) OR (domain = 'close' AND code = 'RC-CL1'))`,
        [second.id],
      )
      expect(rows.map((row) => `${row.domain}:${row.code}`).sort()).toEqual(['close:RC-CL1', 'workflow:RC-W1', 'workflow:RC-W2'])
      expect(rows.find((row) => row.code === 'RC-W1')).toMatchObject({ name_ar: 'صياغة العميل', created_by: null })
      expect(rows.find((row) => row.code === 'RC-W2')?.created_by).toBe('seed:p6')
    } finally {
      if (repId) await ownerPool().query('DELETE FROM external_user_link WHERE user_account_id = $1', [repId])
      await second.cleanup()
    }
  })

  it('a — an external rep session GET ?domain=workflow → 200, every row domain=workflow, no retired row', async () => {
    const { org, activeWorkflowId, retiredWorkflowId, payrollId } = await seedWorld(651)
    const rep = await seedExternalRepOf(app, { clientId: org.clientId, n: 651 })

    const res = listOf(await rep.agent.get('/api/reason-codes').query({ domain: 'workflow' }))

    expect(res.rows.length, JSON.stringify(res.rows)).toBeGreaterThan(0)
    for (const row of res.rows) {
      expect(row.domain, JSON.stringify(row)).toBe('workflow')
      expect(row.retired_at, JSON.stringify(row)).toBeNull()
    }
    expect(res.rows.map((r) => r.id)).toContain(activeWorkflowId)
    expect(res.rows.map((r) => r.id), 'a retired workflow code must not appear').not.toContain(retiredWorkflowId)
    expect(res.rows.map((r) => r.id), 'a payroll code must not appear').not.toContain(payrollId)
  })

  it('b — the same session GET ?domain=payroll and GET (no domain) still answer ONLY active workflow rows (the narrowing)', async () => {
    const { org, retiredWorkflowId, payrollId } = await seedWorld(652)
    const rep = await seedExternalRepOf(app, { clientId: org.clientId, n: 652 })

    const withPayrollDomain = listOf(await rep.agent.get('/api/reason-codes').query({ domain: 'payroll' }))
    expect(withPayrollDomain.rows.length, JSON.stringify(withPayrollDomain.rows)).toBeGreaterThan(0)
    for (const row of withPayrollDomain.rows) {
      expect(row.domain, `?domain=payroll answered ${JSON.stringify(row)} for an external session`).toBe('workflow')
      expect(row.retired_at).toBeNull()
    }
    expect(withPayrollDomain.rows.map((r) => r.id), 'payroll rows must never reach an external session').not.toContain(
      payrollId,
    )

    const noDomain = listOf(await rep.agent.get('/api/reason-codes'))
    expect(noDomain.rows.length, JSON.stringify(noDomain.rows)).toBeGreaterThan(0)
    for (const row of noDomain.rows) {
      expect(row.domain, `no ?domain= answered ${JSON.stringify(row)} for an external session`).toBe('workflow')
      expect(row.retired_at).toBeNull()
    }
    expect(noDomain.rows.map((r) => r.id)).not.toContain(payrollId)
    expect(noDomain.rows.map((r) => r.id)).not.toContain(retiredWorkflowId)
  })

  it('c — a staff session with audit.reason_code.read and ?domain=payroll still gets the payroll rows (unchanged)', async () => {
    const { payrollId } = await seedWorld(653)
    const { agent: staff } = await app.asStaffWith(['audit.reason_code.read'])

    const res = listOf(await staff.get('/api/reason-codes').query({ domain: 'payroll' }))
    expect(res.rows.map((r) => r.id), JSON.stringify(res.rows)).toContain(payrollId)
    for (const row of res.rows) {
      expect(row.domain, JSON.stringify(row)).toBe('payroll')
    }
  })

  it('d — a staff session WITHOUT audit.reason_code.read → 403 (the OR admits portals.client.act, which no staff role holds)', async () => {
    const { agent: staff } = await app.asStaffWith(['audit.audit_event.read'])

    const res = await staff.get('/api/reason-codes').query({ domain: 'workflow' })
    expect(res.status, `a staff session lacking audit.reason_code.read answered ${res.status}`).toBe(403)
  })
})
