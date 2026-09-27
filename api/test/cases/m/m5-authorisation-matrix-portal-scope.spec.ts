import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { clientSheetResponseSchema } from '@tajwal/contracts'
import { createAuthService, type Principal } from '../../../src/kernel/iam/index.js'
import {
  PERMISSION_MATRIX,
  ROLE_REALM,
  allowedPermissions,
} from '../../authz/matrix.js'
import { seedContractFixture, seedOrgFixture, seedPersonFixture, type OrgFixture } from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedAttendanceRecordFixture } from '../../fixtures/p3/index.js'
import {
  seedChainFixture,
  seedExternalAdminFixture,
  seedExternalRepOf,
  type ChainFixture,
} from '../../fixtures/p6/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * M5 (authored) — the authorisation matrix generated at portal scope, plus the realm-
 * first and field-hiding behaviours the matrix predicts. `gate.md` §2 row `m5-
 * authorisation-matrix-portal-scope.spec.ts`; PD-454 (roles, codes, realm-by-module);
 * PD-459 (the audited-read shape); spec §2.9 last paragraph (realm before roles).
 *
 * RED (today):
 *   - The generated suite (§1) is `can()` in isolation — matrix.ts/kernel/iam/index.ts
 *     are BOTH landed, so every row here is GREEN already (reported in the structured
 *     output, per the brief: "say how many"). It is authored anyway because gate.md
 *     needs this file's row count to exist, and a portal-scope filter of a landed
 *     matrix is not itself a phase-6 implementation gap.
 *   - §2's three routes: `GET /api/approval-chains` and `GET /api/approvals/{station}/
 *     queue` 404 (`WorkflowModule` empty); `GET /api/users` is phase 0's own landed
 *     route and is realm-blocked already (cited, `scoped-external-rep.spec.ts:605`).
 *   - §3/§4 (`GET /portal/client/sheets/daily|monthly`): 404 (`PortalsModule` empty,
 *     `ClientPortalService` is P6-T10's `owedBy`).
 *   - §5: `POST /users/invite|{/reverify|/offboard}` are guarded by staff-only codes
 *     with no `portals.external_admin.*` OR'ed in (`users-admin.controller.ts`,
 *     checked) — an `external_client_admin` session is realm-blocked before the
 *     service's own same-client logic runs.
 *   - §6: `POST /approvals/{station}/act` 404s for the same reason as §2/§3.
 */

const PORTAL_SCOPE_ROWS = PERMISSION_MATRIX.filter(
  (row) =>
    ROLE_REALM[row.role] === 'external' ||
    row.permission.startsWith('portals.') ||
    row.permission.startsWith('workflow.'),
)

describe(`M5 §1 (authored) — the matrix generated at portal scope (${PORTAL_SCOPE_ROWS.length} rows)`, () => {
  // eslint-disable-next-line no-console
  console.log(`M5 §1: ${PORTAL_SCOPE_ROWS.length} generated rows (role.realm = external OR permission.module ∈ {portals, workflow})`)

  it.each(PORTAL_SCOPE_ROWS)('$role × $permission → $expect', ({ role, permission, expect: outcome }) => {
    // `can()` is a pure, synchronous check over a hand-built Principal (kernel/iam/
    // index.ts:518-526) — no DB round trip needed, unlike the matrix shard tests'
    // generated suite, which also exercises project() and therefore needs a real
    // ScopeContext. This suite is the PERMISSION half only, at portal scope.
    const principal: Principal = {
      userAccountId: `M5-${role}`,
      realm: ROLE_REALM[role],
      roles: [role],
      permissions: allowedPermissions(role),
      legalEntityId: 'LE-M5',
    }
    expect(createAuthService().can(principal, permission)).toBe(outcome === 'allow')
  })
})

async function seedDeptRecord(org: OrgFixture, n: number, entryDate: string): Promise<{ recordId: string }> {
  const person = await seedPersonFixture({ n: 95_000 + n, nameAr: `عامل م٥-${n}` })
  const contract = await seedContractFixture({
    n: 95_000 + n,
    personId: person.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
  })
  await seedRosterCoverFixture({ contractIds: [contract.id], period: entryDate.slice(0, 7), hours: 8, restWeekdays: [] })
  const record = await seedAttendanceRecordFixture({
    employmentContractId: contract.id,
    departmentId: org.openDepartmentId,
    entryDate,
    payableSeconds: 8 * 3600,
    deviceSeconds: 8 * 3600,
    status: 'captured',
  })
  return { recordId: record.id }
}

/** Walks every key, including nested objects/arrays, for one of the forbidden fields. */
function findForbiddenKey(value: unknown, forbidden: readonly string[], path = '$'): string | null {
  if (value === null || typeof value !== 'object') return null
  if (Array.isArray(value)) {
    for (const [i, item] of value.entries()) {
      const hit = findForbiddenKey(item, forbidden, `${path}[${i}]`)
      if (hit) return hit
    }
    return null
  }
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    if (forbidden.includes(key)) return `${path}.${key}`
    const hit = findForbiddenKey(nested, forbidden, `${path}.${key}`)
    if (hit) return hit
  }
  return null
}

const FORBIDDEN_FIELDS = ['national_id', 'pay_rate', 'ss_registered_wage', 'iban', 'bank_id', 'swift'] as const

const TODAY = '2026-05-06'

describe('M5 §2–§6 (authored) — realm-first, audited denial, hidden fields, the admin boundary', () => {
  let app: TestApp
  let jpmc: OrgFixture
  let cementra: OrgFixture
  let jpmcChain: ChainFixture

  // ONE app for the whole describe block (matches M4/M7/M12's own pattern) — a fresh
  // NestJS app per test, five times over, was both slow and the likelier source of the
  // inter-test approval_chain_pkey races a `createTestApp()`-per-`beforeEach` pattern
  // invites: the just-closed app's own in-flight work has no guaranteed boundary against
  // the next test's `beforeEach` truncation. Org/chain seeding stays in `beforeEach`,
  // AFTER `test/setup.ts`'s own global per-test truncation, which is what must be fresh.
  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  beforeEach(async () => {
    jpmc = await seedOrgFixture({ n: 501, clientCode: 'CST-JPMC-M5' })
    cementra = await seedOrgFixture({ n: 502, clientCode: 'CST-CMT-M5' })
    jpmcChain = await seedChainFixture({
      scopeKind: 'department',
      scopeRef: jpmc.openDepartmentId,
      clientApprovalEnabled: true,
    })
    // A second and third department for the JPMC rep's "three departments" scope
    // (spec §2.9's own JPMC rep — three mining/maintenance departments).
    await ownerPool().query(
      `INSERT INTO department (id, legal_entity_id, site_id, code, name_ar, opened_on, created_by)
       VALUES ($1, $3, $4, 'DEP-JPMC-M5-B', 'التعدين', '2026-01-01', 'fixture'),
              ($2, $3, $4, 'DEP-JPMC-M5-C', 'الصيانة', '2026-01-01', 'fixture')
       ON CONFLICT DO NOTHING`,
      ['DEPT-JPMC-M5B', 'DEPT-JPMC-M5C', jpmc.legalEntityId, jpmc.siteId],
    )
  })

  it('§2 — an external session with a directly inserted staff hr role → 403 on three phase-6 routes; GET /auth/me never lists it (cite phase-1 case 588)', async () => {
    const hrStationId = jpmcChain.stations.find((s) => s.stationKind === 'hr')!.id
    const rep = await seedExternalRepOf(app, {
      clientId: jpmc.clientId,
      scopes: [{ kind: 'department', ref: jpmc.openDepartmentId }],
    })

    // The gate row's own scenario (scoped-external-rep.spec.ts:557-582, cited, not
    // repeated): a staff role granted DIRECTLY, bypassing every service that would
    // have refused it.
    await ownerPool().query(
      `INSERT INTO role (id, code, name_ar, realm, is_system)
       VALUES ('ROLEHRM5X01', 'hr', 'الموارد البشرية', 'staff', true)
       ON CONFLICT (code) DO NOTHING`,
    )
    await ownerPool().query(
      `INSERT INTO user_role (id, user_account_id, role_id, granted_by, valid_from)
       SELECT 'URM5XREPHR01', $1, id, 'gate-sql', DATE '2020-01-01' FROM role WHERE code = 'hr'`,
      [rep.userAccountId],
    )

    const chains = await rep.agent.get('/api/approval-chains')
    expect(chains.status, `GET /api/approval-chains answered ${chains.status}`).toBe(403)

    const users = await rep.agent.get('/api/users')
    expect(users.status, `GET /api/users answered ${users.status} (phase-1 case 588, cited)`).toBe(403)

    const queue = await rep.agent.get(`/api/approvals/${hrStationId}/queue`)
    expect(queue.status, `GET /api/approvals/${hrStationId}/queue answered ${queue.status}`).toBe(403)

    const me = await rep.agent.get('/api/auth/me')
    expect(me.body.roles).not.toContain('hr')
    expect(me.body.permissions).not.toContain('workflow.approval.read')

    // PD-474 (orchestrator, from the gate walk): every guard-level 403 is an audited
    // attempt — gate.md §3 item 1's «the attempt appears in the audit endpoint» for the
    // rep's deep link to a staff screen. One `read` event, outcome denied, per refusal.
    const { rows: denied } = await ownerPool().query<{ entity_id: string; after: { outcome?: string; required?: string[] } }>(
      `SELECT entity_id, after FROM audit_event
        WHERE actor_id = $1 AND entity_type = 'route' AND action = 'read' AND after ->> 'outcome' = 'denied'`,
      [rep.userAccountId],
    )
    // (The HR-station queue refusal is the service's station-kind rule — PD-472 — behind
    // a route the rep's `portals.client.view` opens; the guard audits what IT refuses.)
    expect(denied.map((r) => r.entity_id)).toEqual(
      expect.arrayContaining(['GET /api/approval-chains', 'GET /api/users']),
    )
    expect(denied.find((r) => r.entity_id === 'GET /api/users')?.after.required).toContain('iam.user_account.read')
  })

  it('§3 — the JPMC rep requesting a Cementra sheet → 403 and one denied audit_event per PD-459', async () => {
    const rep = await seedExternalRepOf(app, {
      clientId: jpmc.clientId,
      scopes: [
        { kind: 'department', ref: jpmc.openDepartmentId },
        { kind: 'department', ref: 'DEPT-JPMC-M5B' },
        { kind: 'department', ref: 'DEPT-JPMC-M5C' },
      ],
    })

    const daily = await rep.agent.get(
      `/api/portal/client/sheets/daily?department_id=${cementra.openDepartmentId}&date=${TODAY}`,
    )
    expect(daily.status, `daily cross-client read answered ${daily.status}`).toBe(403)

    const monthly = await rep.agent.get(
      `/api/portal/client/sheets/monthly?department_id=${cementra.openDepartmentId}&period=2026-05`,
    )
    expect(monthly.status, `monthly cross-client read answered ${monthly.status}`).toBe(403)

    const { rows } = await ownerPool().query<{ after: { outcome: string }; actor_id: string | null }>(
      `SELECT after, actor_id FROM audit_event
        WHERE entity_type = 'attendance_sheet' AND entity_id = $1 AND action = 'read'`,
      [cementra.openDepartmentId],
    )
    expect(rows, 'PD-459: a denied read is audited too, one row per attempt').toHaveLength(2)
    for (const row of rows) {
      expect(row.after.outcome).toBe('denied')
      expect(row.actor_id).toBe(rep.userAccountId)
    }
  })

  it('§4 — the rep\'s own sheet never carries a sensitive key and is audited as one read naming the record ids', async () => {
    const rep = await seedExternalRepOf(app, {
      clientId: jpmc.clientId,
      scopes: [{ kind: 'department', ref: jpmc.openDepartmentId }],
    })
    const recordIds = [
      (await seedDeptRecord(jpmc, 1, TODAY)).recordId,
      (await seedDeptRecord(jpmc, 2, TODAY)).recordId,
    ]

    const response = await rep.agent.get(
      `/api/portal/client/sheets/daily?department_id=${jpmc.openDepartmentId}&date=${TODAY}`,
    )
    expect(response.status, `own-sheet read answered ${response.status}`).toBe(200)
    const parsed = clientSheetResponseSchema.parse(response.body)
    expect(parsed.rows.length).toBeGreaterThan(0)

    const forbiddenHit = findForbiddenKey(response.body, FORBIDDEN_FIELDS)
    expect(forbiddenHit, `found a forbidden key at ${forbiddenHit}`).toBeNull()

    const { rows: events } = await ownerPool().query<{ after: { outcome: string; record_ids?: string[] } }>(
      `SELECT after FROM audit_event
        WHERE entity_type = 'attendance_sheet' AND entity_id = $1 AND action = 'read'`,
      [jpmc.openDepartmentId],
    )
    expect(events, 'one served read, one audit_event').toHaveLength(1)
    expect(events[0]!.after.outcome).toBe('served')
    expect(new Set(events[0]!.after.record_ids ?? [])).toEqual(new Set(recordIds))
  })

  it('§5 — the external admin invites/re-verifies/offboards reps of its OWN client only', async () => {
    const otherOrg = await seedOrgFixture({ n: 503 })
    const admin = await seedExternalAdminFixture(app, { clientId: jpmc.clientId, n: 50 })
    const ownRep = await seedExternalRepOf(app, { clientId: jpmc.clientId, n: 51 })
    const otherRep = await seedExternalRepOf(app, { clientId: otherOrg.clientId, n: 52 })

    const inviteOwn = await admin.agent.post('/api/users/invite').send({
      realm: 'external',
      client_id: jpmc.clientId,
      login: 'm5-5-invitee-own',
      display_name: 'مدعو من نفس العميل',
      contact_email: 'own@client.example',
      roles: [],
      scopes: [],
    })
    expect(inviteOwn.status, `invite (own client) answered ${inviteOwn.status}`).toBe(201)

    const inviteOther = await admin.agent.post('/api/users/invite').send({
      realm: 'external',
      client_id: otherOrg.clientId,
      login: 'm5-5-invitee-other',
      display_name: 'مدعو من عميل آخر',
      contact_email: 'other@client.example',
      roles: [],
      scopes: [],
    })
    expect(inviteOther.status, `invite (other client) answered ${inviteOther.status}`).toBe(403)

    const reverifyOwn = await admin.agent.post(`/api/users/${ownRep.userAccountId}/reverify`).send({
      sponsor_contact: null,
    })
    expect(reverifyOwn.status, `reverify (own client) answered ${reverifyOwn.status}`).toBe(201)

    const reverifyOther = await admin.agent.post(`/api/users/${otherRep.userAccountId}/reverify`).send({
      sponsor_contact: null,
    })
    expect(reverifyOther.status, `reverify (other client) answered ${reverifyOther.status}`).toBe(403)

    const offboardOwn = await admin.agent.post(`/api/users/${ownRep.userAccountId}/offboard`).send({
      reason: 'انتهت علاقته بالعميل',
    })
    expect(offboardOwn.status, `offboard (own client) answered ${offboardOwn.status}`).toBe(201)

    const offboardOther = await admin.agent.post(`/api/users/${otherRep.userAccountId}/offboard`).send({
      reason: 'محاولة من عميل آخر',
    })
    expect(offboardOther.status, `offboard (other client) answered ${offboardOther.status}`).toBe(403)
  })

  it('§6 — portals.client.act/.batch are the rep\'s and NOT the admin\'s', async () => {
    const admin = await seedExternalAdminFixture(app, { clientId: jpmc.clientId, n: 53 })
    const clientStationId = jpmcChain.stations.find((s) => s.stationKind === 'client_rep')!.id
    const { recordId } = await seedDeptRecord(jpmc, 3, TODAY)

    const response = await admin.agent.post(`/api/approvals/${clientStationId}/act`).send({
      subject_kind: 'attendance_record',
      subject_ref: recordId,
      decision: 'approve',
    })
    expect(response.status, `the admin acting at the client station answered ${response.status}`).toBe(403)
  })
})
