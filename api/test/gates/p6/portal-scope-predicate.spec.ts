import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { clientDepartmentsResponseSchema } from '@tajwal/contracts'
import { seedOrgFixture, type OrgFixture } from '../../fixtures/p1/index.js'
import { seedChainFixture, seedExternalRepOf } from '../../fixtures/p6/index.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { expectPagedList } from '../../support/paging.js'

/**
 * Re-pinned by PD-632: attendance portal reads identify the client through
 * department → site → client; `data_scope` cannot make another client's sheet visible.
 * `gates/p6/portal-scope-predicate.spec.ts` — P6-T10's own gate (the brief's "Change"
 * section, item 4): the hard predicate `portal-scope.ts` implements (`externalClientOf`/
 * `assertDepartmentInClient`/`employeePersonOf`) beats a `data_scope` row that says
 * otherwise, beats realm before it beats permission (PD-454's own "realm-first" rule,
 * restated at portal scope), and refuses a staff account with no `person_id` bound —
 * three cases M5/M12 do not already cover directly:
 *
 *   1. a rep's `data_scope` NAMES a department of ANOTHER client (a misconfiguration a
 *      real invite path never produces, spec §2.9's own INSERT block, but a directly
 *      inserted row can) — still 403, because `assertDepartmentInClient` never reads
 *      `data_scope` at all (M5 §3 is the SAME predicate with no misconfigured scope row
 *      in the way; this case is the row's own defeat).
 *   2. a staff session on the client routes — 403 before either handler's body runs,
 *      realm first (`portals.client.view` is external-realm only, PD-34/PD-454).
 *   3. `/portal/me` for a staff account holding `workflow.employee.view` but no
 *      `person_id` — `employeePersonOf`'s own refusal.
 */

const DATE = '2026-05-06'

describe('portal-scope-predicate (gates/p6, authored) — the hard client_id/person_id predicates beat data_scope and realm', () => {
  let app: TestApp
  let clientA: OrgFixture
  let clientB: OrgFixture

  beforeEach(async () => {
    app = await createTestApp()
    clientA = await seedOrgFixture({ n: 601, clientCode: 'CST-A-P6SCOPE' })
    clientB = await seedOrgFixture({ n: 602, clientCode: 'CST-B-P6SCOPE' })
    await seedChainFixture({
      scopeKind: 'client',
      scopeRef: clientB.clientId,
      clientApprovalEnabled: true,
      stations: [
        { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor', required: true },
        { sequence: 2, stationKind: 'client_rep', roleCode: 'external_client_rep', required: true },
      ],
    })
  })

  afterEach(async () => {
    await app?.close()
  })

  it('1 — a rep of client A whose data_scope directly names a department of client B still 403s on that sheet', async () => {
    // `seedExternalRepOf` writes the client-wide scope row for clientA AND, additively,
    // this one extra row — clientB's OWN department, a misconfiguration no invite path
    // (spec §2.9's own INSERT: "only client/site/department of THAT client — any other
    // ref -> 422") produces, but a directly-written row (this fixture, the gate's own
    // idiom every other M5/gate case in this phase uses) can.
    const rep = await seedExternalRepOf(app, {
      clientId: clientA.clientId,
      scopes: [{ kind: 'department', ref: clientB.openDepartmentId }],
    })

    const daily = await rep.agent.get(
      `/api/portal/client/sheets/daily?department_id=${clientB.openDepartmentId}&date=${DATE}`,
    )
    expect(
      daily.status,
      `a data_scope row naming clientB's department answered ${daily.status} — the hard client_id predicate must win`,
    ).toBe(403)

    const monthly = await rep.agent.get(
      `/api/portal/client/sheets/monthly?department_id=${clientB.openDepartmentId}&period=2026-05`,
    )
    expect(monthly.status, `monthly answered ${monthly.status}`).toBe(403)
  })

  it('4 — GET /portal/client/departments lists the client\'s departments inside the session\'s scopes and never another client\'s (PD-473)', async () => {
    // Scoped to ONE of client A's departments and, by misconfiguration, to a department of
    // client B: the read serves the one A department and never B's.
    const rep = await seedExternalRepOf(app, {
      clientId: clientA.clientId,
      scopes: [
        { kind: 'department', ref: clientA.openDepartmentId },
        { kind: 'department', ref: clientB.openDepartmentId },
      ],
    })
    const res = await rep.agent.get('/api/portal/client/departments')
    expect(res.status, res.text).toBe(200)
    const body = clientDepartmentsResponseSchema.parse(res.body)
    expect(body.rows.map((r) => r.id)).toContain(clientA.openDepartmentId)
    expect(body.rows.map((r) => r.id), "client B's department never appears").not.toContain(clientB.openDepartmentId)
    expect(body.total_row_count).toBe(body.rows.length)
    await expectPagedList(rep.agent, '/api/portal/client/departments', {
      limit: 1,
      orderKey: 'id',
      totalsKeys: [],
    })

    // A staff session cannot read it (realm first).
    const { agent: staff } = await app.asStaff()
    expect((await staff.get('/api/portal/client/departments')).status).toBe(403)
  })

  it('2 — a fully-permitted STAFF session 403s on the client routes (realm first, portals.client.view is external-realm only)', async () => {
    const { agent: staff } = await app.asStaff()

    const daily = await staff.get(
      `/api/portal/client/sheets/daily?department_id=${clientA.openDepartmentId}&date=${DATE}`,
    )
    expect(daily.status, `a fully-permitted staff session answered ${daily.status}`).toBe(403)

    const monthly = await staff.get(
      `/api/portal/client/sheets/monthly?department_id=${clientA.openDepartmentId}&period=2026-05`,
    )
    expect(monthly.status, `monthly answered ${monthly.status}`).toBe(403)
  })

  it('3 — /portal/me and /portal/me/attendance for a staff account holding workflow.employee.view but no person_id → 403 (PD-472)', async () => {
    const { agent: noPerson } = await app.asStaffWith(['workflow.employee.view'])

    // `/portal/me/attendance` genuinely needs a bound person to answer (own records
    // only, spec §2.10) — `employeePersonOf` refuses it the same way
    // `assertDepartmentInClient` refuses an out-of-scope department.
    const attendance = await noPerson.get('/api/portal/me/attendance').query({ period: '2026-05' })
    expect(attendance.status, `a session with no user_account.person_id answered ${attendance.status}`).toBe(403)

    // PD-472 (orchestrator ruling): `/portal/me` itself is refused too — the employee
    // portal is a PERSON's view, and an account bound to no person has nothing to show
    // (M12 case 6 binds its accounts to a person before asserting reachability).
    const me = await noPerson.get('/api/portal/me')
    expect(me.status, `/portal/me answered ${me.status}`).toBe(403)
  })
})
