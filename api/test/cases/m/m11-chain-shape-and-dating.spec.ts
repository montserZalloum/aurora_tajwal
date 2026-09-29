import {
  DOMAIN_ERROR_CODES,
  approvalChainWithStationsSchema,
  type ErrorEnvelope,
  type StationKind,
} from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedContractFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedAttendanceRecordFixture } from '../../fixtures/p3/index.js'
import {
  seedChainFixture,
  seedStationActor,
  seedSubjectAtStation,
  type ChainFixture,
  type ChainFixtureStation,
} from '../../fixtures/p6/index.js'
import { ownerPool } from '../../setup.js'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'
import { expectPagedList } from '../../support/paging.js'

/**
 * `gate.md` §2 (`docs/phases/phase-6-workflow-portals/gate.md:41`), row
 * `m11-chain-shape-and-dating.spec.ts`:
 *
 *   > Chain resolution picks department > work package > site > client > legal entity;
 *   > two chains at the same specificity overlapping in time → constraint error;
 *   > toggling `client_approval_enabled` forks a dated successor and a subject already
 *   > in flight finishes on its original chain; stations must have `role_id` in the
 *   > chain's realm expectations (`is_external` ⇔ external-realm role).
 *
 * `tasks.md`'s wave-1 test list maps a `chain-resolution.spec.ts` row onto the M files
 * — **it is not a separate file**: this file (M11) covers chain resolution, dating,
 * the overlap halt, the fork, and the station realm law in full, per the brief.
 *
 * PINS:
 *   · spec.md §2.1 (139–152): `resolveChain` — candidates valid on `entry_date`, picked
 *     by specificity department > work_package > site > client > legal_entity; two
 *     chains at the same specificity valid on the same date → "configuration error at
 *     save time (EXCLUDE on (scope_kind, scope_ref, daterange))."
 *   · PD-39: `[from, to)` half-open, applied to every dated table in this schema,
 *     `approval_chain` included (`0601`'s own header cites it).
 *   · PD-461: a same-specificity overlapping chain is 409 `ChainOverlap`, never a 500 —
 *     the service catches Postgres's `23P01` on `approval_chain_no_overlap` and answers
 *     the standing chain's id in `details`.
 *   · `0601_approval_chains.sql`: `approval_chain_no_overlap` EXCLUDE;
 *     `approval_chain.client_approval_enabled`'s own comment — "toggling this on a live
 *     chain forks a new dated chain — never an in-place flip."
 *   · `packages/contracts/src/workflow/chain.ts`: `createApprovalChainSchema`,
 *     `updateApprovalChainSchema`, `updateStationSchema`, `resolveChainQuerySchema`,
 *     `approvalChainWithStationsSchema`.
 *   · `0004_audit.sql`: `audit_event.action` CHECK already admits `'update'` — no new
 *     verb needed for case 6.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** Every route is unregistered
 *   (`WorkflowModule` is `@Module({})`) — every assertion checks the FUTURE success
 *   shape first (`expect(res.status, …).toBe(200)`/`201`), so the file is red with
 *   `expected 200, got 404`; response bodies are additionally parsed against their
 *   contract schema.
 * - **Reaches the writer.** Every resolved chain id, fork shape, station edit and audit
 *   row is what the (nonexistent) `ChainService`/station route is supposed to produce;
 *   fixtures only place chains, subjects and roles that already existed BEFORE the call
 *   under test.
 * - **Golden not from the SUT.** The scope hierarchy (case 1), the dates (case 2) and
 *   the standing chain's id (case 3) are all what THIS FILE seeded.
 * - **Negative control is reachable.** Case 1 re-queries after each chain is end-dated,
 *   proving each fallback step is real, not a coincidence of one fixture's shape; case
 *   3's green-today EXCLUDE check proves the 409 has a real constraint to translate.
 * - **Pins sourced.** See the PINS block; case 5's field path (`stations.<i>.role_id`)
 *   is the brief/gate.md row's own words, cited verbatim in that case's assertion.
 * - **Tenancy probe.** Case 7, both `GET .../{id}` and the fork `PUT`.
 */

function stationOf(chain: ChainFixture, kind: StationKind): ChainFixtureStation {
  const station = chain.stations.find((s) => s.stationKind === kind)
  if (!station) throw new Error(`stationOf: chain ${chain.chainId} has no ${kind} station`)
  return station
}

let app: TestApp
let second: SecondLegalEntity

beforeAll(async () => {
  app = await createTestApp()
  second = await seedSecondLegalEntity()
  // WORKAROUND for a landed fixture defect — see m1-rejection-one-station.spec.ts's
  // own beforeAll comment for the full derivation (PD-190: `api/test/fixtures/p0/
  // index.ts:298,358`'s `user_role` id collides with `seedExternalRepFixture`'s fixed
  // `n=1` client-rep id when this is the first seedUser-driven call in the file).
  await app.asStaff()
})

afterAll(async () => {
  await ownerPool().query('DELETE FROM approval_station WHERE chain_id IN (SELECT id FROM approval_chain WHERE legal_entity_id = $1)', [second?.id])
  await ownerPool().query('DELETE FROM approval_chain WHERE legal_entity_id = $1', [second?.id])
  await second?.cleanup()
  await app?.close()
})

describe('M11 (authored) — chain shape and dating (spec §1.1, §2.1; PD-39, PD-461)', () => {
  it('B02 — list rows and total are limited to the caller entity', async () => {
    const org = await seedOrgFixture()
    const own = await seedChainFixture({ n: 81, scopeKind: 'legal_entity', scopeRef: org.legalEntityId, clientApprovalEnabled: false })
    const foreign = await seedChainFixture({ n: 82, scopeKind: 'legal_entity', scopeRef: second.id, clientApprovalEnabled: false })
    await ownerPool().query('UPDATE approval_chain SET legal_entity_id = $2 WHERE id = $1', [foreign.chainId, second.id])

    const { agent: firstStaff } = await app.asStaff()
    const { agent: secondStaff } = await app.asStaffOf(second.id)
    const first = await firstStaff.get('/api/approval-chains')
    const other = await secondStaff.get('/api/approval-chains')
    expect(first.status, first.text).toBe(200)
    expect(other.status, other.text).toBe(200)
    const firstPage = first.body as { rows: Array<{ id: string }>; total_row_count: number }
    const otherPage = other.body as { rows: Array<{ id: string }>; total_row_count: number }
    expect(firstPage.rows.map((row) => row.id)).toEqual([own.chainId])
    expect(firstPage.total_row_count).toBe(1)
    expect(otherPage.rows.map((row) => row.id)).toEqual([foreign.chainId])
    expect(otherPage.total_row_count).toBe(1)
  })

  it('case 1 — resolution picks department > site > client > legal_entity, falling back as each narrower chain ends (spec §2.1; RED)', async () => {
    const org = await seedOrgFixture()
    const leChain = await seedChainFixture({
      n: 1,
      scopeKind: 'legal_entity',
      scopeRef: org.legalEntityId,
      clientApprovalEnabled: false,
    })
    const clientChain = await seedChainFixture({
      n: 2,
      scopeKind: 'client',
      scopeRef: org.clientId,
      clientApprovalEnabled: false,
    })
    const siteChain = await seedChainFixture({
      n: 3,
      scopeKind: 'site',
      scopeRef: org.siteId,
      clientApprovalEnabled: false,
    })
    const deptChain = await seedChainFixture({
      n: 4,
      scopeKind: 'department',
      scopeRef: org.openDepartmentId,
      clientApprovalEnabled: false,
    })
    const { agent } = await app.asStaff()
    const paged = await expectPagedList(agent, '/api/approval-chains', {
      limit: 2,
      orderKey: 'id',
      totalsKeys: [],
    })
    expect(paged.all.total_row_count, 'the four seeded chains are counted outside the page').toBe(4)
    const date = '2026-05-15'
    const resolveUrl = `/api/approval-chains/resolve?department_id=${org.openDepartmentId}&date=${date}`

    const deptRes = await agent.get(resolveUrl)
    expect(deptRes.status, `resolve (all four present) — got ${deptRes.status} (${deptRes.text})`).toBe(200)
    let body = approvalChainWithStationsSchema.parse(deptRes.body)
    expect(body.id, 'most specific wins — department').toBe(deptChain.chainId)

    await ownerPool().query('UPDATE approval_chain SET valid_to = $2::date WHERE id = $1', [deptChain.chainId, date])
    const siteRes = await agent.get(resolveUrl)
    expect(siteRes.status).toBe(200)
    body = approvalChainWithStationsSchema.parse(siteRes.body)
    expect(body.id, 'department chain ended — falls to site').toBe(siteChain.chainId)

    await ownerPool().query('UPDATE approval_chain SET valid_to = $2::date WHERE id = $1', [siteChain.chainId, date])
    const clientRes = await agent.get(resolveUrl)
    expect(clientRes.status).toBe(200)
    body = approvalChainWithStationsSchema.parse(clientRes.body)
    expect(body.id, 'site chain ended too — falls to client').toBe(clientChain.chainId)

    await ownerPool().query('UPDATE approval_chain SET valid_to = $2::date WHERE id = $1', [clientChain.chainId, date])
    const leRes = await agent.get(resolveUrl)
    expect(leRes.status).toBe(200)
    body = approvalChainWithStationsSchema.parse(leRes.body)
    expect(body.id, 'client chain ended too — falls all the way to legal_entity').toBe(leChain.chainId)
  })

  it('case 2 — dating: [2026-05-01, 2026-06-01) then a successor from 2026-06-01 — the boundary date picks the SECOND (PD-39 half-open; RED)', async () => {
    const org = await seedOrgFixture()
    const first = await seedChainFixture({
      n: 1,
      scopeRef: org.openDepartmentId,
      clientApprovalEnabled: false,
      validFrom: '2026-05-01',
    })
    await ownerPool().query("UPDATE approval_chain SET valid_to = '2026-06-01' WHERE id = $1", [first.chainId])
    const secondChain = await seedChainFixture({
      n: 2,
      scopeRef: org.openDepartmentId,
      clientApprovalEnabled: false,
      validFrom: '2026-06-01',
    })
    const { agent } = await app.asStaff()

    const beforeRes = await agent.get(
      `/api/approval-chains/resolve?department_id=${org.openDepartmentId}&date=2026-05-31`,
    )
    expect(beforeRes.status, `date=2026-05-31 — got ${beforeRes.status} (${beforeRes.text})`).toBe(200)
    expect(approvalChainWithStationsSchema.parse(beforeRes.body).id, 'still inside the first chain').toBe(first.chainId)

    const onRes = await agent.get(
      `/api/approval-chains/resolve?department_id=${org.openDepartmentId}&date=2026-06-01`,
    )
    expect(onRes.status, `date=2026-06-01 — got ${onRes.status} (${onRes.text})`).toBe(200)
    expect(
      approvalChainWithStationsSchema.parse(onRes.body).id,
      'PD-39: [from, to) — the boundary date belongs to the SECOND chain, not the first',
    ).toBe(secondChain.chainId)
  })

  it('case 3 — two chains at the same scope overlapping in time: POST answers 409 ChainOverlap naming the standing chain (PD-461; RED)', async () => {
    const org = await seedOrgFixture()
    const standing = await seedChainFixture({ n: 1, scopeRef: org.openDepartmentId, clientApprovalEnabled: false })
    const supervisorRoleId = stationOf(standing, 'supervisor').roleId

    const { agent } = await app.asStaff()
    const res = await agent
      .post('/api/approval-chains')
      .set('Idempotency-Key', 'm11-3-create')
      .send({
        scope_kind: 'department',
        scope_ref: org.openDepartmentId,
        name_ar: 'سلسلة متداخلة',
        client_approval_enabled: false,
        valid_from: '2026-03-01',
        stations: [{ sequence: 1, role_id: supervisorRoleId, station_kind: 'supervisor' }],
      })
    expect(res.status, `overlapping create — got ${res.status} (${res.text})`).toBe(409)
    const envelope = res.body as ErrorEnvelope
    expect(envelope.code, 'errors.ts DOMAIN_ERROR_CODES.ChainOverlap (PD-461)').toBe(DOMAIN_ERROR_CODES.ChainOverlap)
    expect(
      (envelope.details as Record<string, unknown> | undefined)?.['standing_chain_id'],
      "PD-461: the standing chain's id in details",
    ).toBe(standing.chainId)
  })

  it('case 3b — the EXCLUDE approval_chain_no_overlap independently refuses an overlapping owner-pool INSERT (0601; green today)', async () => {
    const org = await seedOrgFixture()
    await seedChainFixture({ n: 1, scopeRef: org.openDepartmentId, clientApprovalEnabled: false })
    await expect(
      ownerPool().query(
        `INSERT INTO approval_chain (id, scope_kind, scope_ref, name_ar, client_approval_enabled, valid_from)
         VALUES ('CHAIN-M113B0000000001', 'department', $1, 'x', false, '2026-03-01')`,
        [org.openDepartmentId],
      ),
    ).rejects.toMatchObject({ code: '23P01', constraint: 'approval_chain_no_overlap' })
  })

  it("case 4a — PUT forks a dated successor: the old chain's valid_to is the fork date, the new chain has NO client_rep station (0601's own comment; RED)", async () => {
    const org = await seedOrgFixture()
    const chain = await seedChainFixture({ n: 1, scopeRef: org.openDepartmentId, clientApprovalEnabled: true })
    const { agent } = await app.asStaff()

    const res = await agent
      .put(`/api/approval-chains/${chain.chainId}`)
      .set('Idempotency-Key', 'm11-4a')
      .send({ client_approval_enabled: false, valid_from: '2026-05-16' })
    expect(res.status, `fork — got ${res.status} (${res.text})`).toBe(200)
    const body = approvalChainWithStationsSchema.parse(res.body)
    expect(body.client_approval_enabled, 'the toggle applied on the NEW chain').toBe(false)
    expect(
      body.stations.some((s) => s.station_kind === 'client_rep'),
      'the fork drops the client station entirely',
    ).toBe(false)

    const { rows } = await ownerPool().query<{ valid_to: string | null }>(
      'SELECT valid_to FROM approval_chain WHERE id = $1',
      [chain.chainId],
    )
    expect(rows[0]?.valid_to, 'NEVER an in-place edit — the OLD chain row itself ends at the fork date').toBe(
      '2026-05-16',
    )
  })

  it('case 4b — a subject already in flight when a chain forks finishes on the chain it started (0601: "subjects already in flight finish on the chain they started on"; RED)', async () => {
    const org = await seedOrgFixture()
    const oldChain = await seedChainFixture({
      n: 1,
      scopeRef: org.openDepartmentId,
      clientApprovalEnabled: true,
      validFrom: '2026-01-01',
    })
    await ownerPool().query("UPDATE approval_chain SET valid_to = '2026-05-16' WHERE id = $1", [oldChain.chainId])
    // The precondition — a fork already exists at this scope — is established directly
    // (the PUT route under test is a SEPARATE case, 4a); what this case tests is which
    // chain an ALREADY-IN-FLIGHT subject follows, never whether the fork route itself works.
    await seedChainFixture({
      n: 2,
      scopeRef: org.openDepartmentId,
      clientApprovalEnabled: false,
      validFrom: '2026-05-16',
    })
    const oldHr = stationOf(oldChain, 'hr')
    const oldPayroll = stationOf(oldChain, 'payroll_intake')

    const person = await seedPersonFixture()
    const contract = await seedContractFixture({
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
    })
    await seedRosterCoverFixture({ contractIds: [contract.id], period: '2026-05', hours: 8, restWeekdays: [] })
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: org.openDepartmentId,
      entryDate: '2026-05-10',
      payableSeconds: 8 * 3600,
      deviceSeconds: 8 * 3600,
      status: 'captured',
    })
    await seedSubjectAtStation({ recordId: record.id, stationId: oldHr.id })
    const hrActor = await seedStationActor(app, {
      roleCode: 'hr',
      scopes: [{ kind: 'legal_entity', ref: org.legalEntityId }],
    })

    const res = await hrActor.agent
      .post(`/api/approvals/${oldHr.id}/act`)
      .set('Idempotency-Key', `m11-4b-${record.id}`)
      .send({ subject_kind: 'attendance_record', subject_ref: record.id, decision: 'approve' })
    expect(res.status, `HR approve on the OLD chain — got ${res.status} (${res.text})`).toBe(200)

    const { rows } = await ownerPool().query<{ current_station_id: string | null }>(
      'SELECT current_station_id FROM attendance_record WHERE id = $1',
      [record.id],
    )
    expect(rows[0]?.current_station_id, 'follows the OLD chain to ITS payroll_intake, never the new one').toBe(
      oldPayroll.id,
    )
  })

  it('case 4c — a record entering AFTER the fork resolves to the new chain and, after supervisor approval, carries NO client_approval row (spec §2.1/§2.4; RED)', async () => {
    const org = await seedOrgFixture()
    const oldChain = await seedChainFixture({
      n: 1,
      scopeRef: org.openDepartmentId,
      clientApprovalEnabled: true,
      validFrom: '2026-01-01',
    })
    await ownerPool().query("UPDATE approval_chain SET valid_to = '2026-05-16' WHERE id = $1", [oldChain.chainId])
    const newChain = await seedChainFixture({
      n: 2,
      scopeRef: org.openDepartmentId,
      clientApprovalEnabled: false,
      validFrom: '2026-05-16',
    })
    const newSupervisor = stationOf(newChain, 'supervisor')
    const newHr = stationOf(newChain, 'hr')

    const person = await seedPersonFixture()
    const contract = await seedContractFixture({
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
    })
    await seedRosterCoverFixture({ contractIds: [contract.id], period: '2026-05', hours: 8, restWeekdays: [] })
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: org.openDepartmentId,
      entryDate: '2026-05-20',
      payableSeconds: 8 * 3600,
      deviceSeconds: 8 * 3600,
      status: 'captured',
    })

    const { agent } = await app.asStaff()
    const resolveRes = await agent.get(
      `/api/approval-chains/resolve?department_id=${org.openDepartmentId}&date=2026-05-20`,
    )
    expect(resolveRes.status, `resolve — got ${resolveRes.status} (${resolveRes.text})`).toBe(200)
    expect(
      approvalChainWithStationsSchema.parse(resolveRes.body).id,
      "PD-39: 2026-05-20 is on/after the new chain's valid_from",
    ).toBe(newChain.chainId)

    await seedSubjectAtStation({ recordId: record.id, stationId: newSupervisor.id })
    const supervisorActor = await seedStationActor(app, {
      roleCode: 'site_supervisor',
      scopes: [{ kind: 'department', ref: org.openDepartmentId }],
    })
    const actRes = await supervisorActor.agent
      .post(`/api/approvals/${newSupervisor.id}/act`)
      .set('Idempotency-Key', `m11-4c-${record.id}`)
      .send({ subject_kind: 'attendance_record', subject_ref: record.id, decision: 'approve' })
    expect(actRes.status, `supervisor approve on the new (client-OFF) chain — got ${actRes.status} (${actRes.text})`).toBe(
      200,
    )

    const { rows } = await ownerPool().query<{ current_station_id: string | null }>(
      'SELECT current_station_id FROM attendance_record WHERE id = $1',
      [record.id],
    )
    expect(rows[0]?.current_station_id).toBe(newHr.id)

    const { rows: itemRows } = await ownerPool().query<{ count: string }>(
      'SELECT count(*)::text AS count FROM client_approval WHERE attendance_record_id = $1',
      [record.id],
    )
    expect(itemRows[0]?.count, 'the new chain has no client_rep station — no item ever opens').toBe('0')
  })

  it('case 5a — a client_rep station naming a staff-realm role is 422 ValidationFailed on stations.1.role_id (gate.md M11 row: "is_external ⇔ external-realm role"; RED)', async () => {
    const roleSource = await seedChainFixture({
      n: 501,
      scopeRef: 'M11-CASE5A-ROLE-SOURCE',
      clientApprovalEnabled: true,
    })
    const staffRoleId = stationOf(roleSource, 'supervisor').roleId

    const { agent } = await app.asStaff()
    const res = await agent
      .post('/api/approval-chains')
      .set('Idempotency-Key', 'm11-5a')
      .send({
        scope_kind: 'department',
        scope_ref: 'M11-CASE5A-TARGET',
        name_ar: 'X',
        client_approval_enabled: true,
        valid_from: '2026-07-01',
        stations: [
          { sequence: 1, role_id: staffRoleId, station_kind: 'supervisor' },
          { sequence: 2, role_id: staffRoleId, station_kind: 'client_rep' },
        ],
      })
    expect(res.status, `client_rep naming a staff role — got ${res.status} (${res.text})`).toBe(422)
    const envelope = res.body as ErrorEnvelope
    expect(envelope.code).toBe('ValidationFailed')
    const fields = (envelope.details as { fields?: Array<{ path: string }> } | undefined)?.fields ?? []
    expect(fields.some((f) => f.path === 'stations.1.role_id'), JSON.stringify(fields)).toBe(true)
  })

  it('case 5b — a supervisor station naming external_client_rep is 422 ValidationFailed (realm mismatch, the mirror of 5a; RED)', async () => {
    const roleSource = await seedChainFixture({
      n: 502,
      scopeRef: 'M11-CASE5B-ROLE-SOURCE',
      clientApprovalEnabled: true,
    })
    const externalRoleId = stationOf(roleSource, 'client_rep').roleId

    const { agent } = await app.asStaff()
    const res = await agent
      .post('/api/approval-chains')
      .set('Idempotency-Key', 'm11-5b')
      .send({
        scope_kind: 'department',
        scope_ref: 'M11-CASE5B-TARGET',
        name_ar: 'X',
        client_approval_enabled: false,
        valid_from: '2026-07-01',
        stations: [{ sequence: 1, role_id: externalRoleId, station_kind: 'supervisor' }],
      })
    expect(res.status, `supervisor naming external_client_rep — got ${res.status} (${res.text})`).toBe(422)
    const envelope = res.body as ErrorEnvelope
    expect(envelope.code).toBe('ValidationFailed')
    const fields = (envelope.details as { fields?: Array<{ path: string }> } | undefined)?.fields ?? []
    expect(fields.some((f) => f.path === 'stations.0.role_id'), JSON.stringify(fields)).toBe(true)
  })

  it("case 6 — PUT .../stations/{sid} changes turnaround_sla_hours and escalates_to_role_id and writes audit_event(entity_type='approval_station', action='update') (spec §4; RED)", async () => {
    const org = await seedOrgFixture()
    const chain = await seedChainFixture({ n: 1, scopeRef: org.openDepartmentId, clientApprovalEnabled: false })
    const supervisorStation = stationOf(chain, 'supervisor')
    const newEscalateRoleId = stationOf(chain, 'hr').roleId

    const { agent } = await app.asStaff()
    const res = await agent
      .put(`/api/approval-chains/${chain.chainId}/stations/${supervisorStation.id}`)
      .set('Idempotency-Key', 'm11-6')
      .send({
        role_id: supervisorStation.roleId,
        allows_dual: false,
        rotating: false,
        turnaround_sla_hours: 6,
        escalates_to_role_id: newEscalateRoleId,
      })
    expect(res.status, `station update — got ${res.status} (${res.text})`).toBe(200)

    const { rows } = await ownerPool().query<{
      turnaround_sla_hours: number | null
      escalates_to_role_id: string | null
    }>('SELECT turnaround_sla_hours, escalates_to_role_id FROM approval_station WHERE id = $1', [
      supervisorStation.id,
    ])
    expect(rows[0]?.turnaround_sla_hours).toBe(6)
    expect(rows[0]?.escalates_to_role_id).toBe(newEscalateRoleId)

    const { rows: auditRows } = await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count FROM audit_event
         WHERE entity_type = 'approval_station' AND entity_id = $1 AND action = 'update'`,
      [supervisorStation.id],
    )
    expect(auditRows[0]?.count, "0004's action CHECK already admits 'update' — no new verb needed").not.toBe('0')
  })

  it('case 7a — GET /approval-chains/{id} is tenancy-scoped: asStaffOf(second) gets 404, never 403 (PD-191; RED)', async () => {
    const org = await seedOrgFixture()
    const chain = await seedChainFixture({ n: 1, scopeRef: org.openDepartmentId, clientApprovalEnabled: false })

    const control = await app.asStaff()
    const controlRes = await control.agent.get(`/api/approval-chains/${chain.chainId}`)
    expect(controlRes.status, 'route not registered yet — red for the right reason until P6-T03 lands').not.toBe(404)

    const { agent } = await app.asStaffOf(second.id)
    const probe = await agent.get(`/api/approval-chains/${chain.chainId}`)
    expect(probe.status, 'never 403 — a foreign-entity chain is a chain that does not exist').not.toBe(403)
    expect(probe.status).toBe(404)
  })

  it('case 7b — PUT /approval-chains/{id} (fork) is tenancy-scoped: asStaffOf(second) gets 404, never 403 (PD-191; RED)', async () => {
    const org = await seedOrgFixture()
    const chain = await seedChainFixture({ n: 1, scopeRef: org.openDepartmentId, clientApprovalEnabled: true })
    const payload = { client_approval_enabled: false, valid_from: '2026-08-01' }

    const control = await app.asStaff()
    const controlRes = await control.agent
      .put(`/api/approval-chains/${chain.chainId}`)
      .set('Idempotency-Key', 'm11-7b-control')
      .send(payload)
    expect(controlRes.status, 'route not registered yet — red for the right reason until P6-T03 lands').not.toBe(404)

    const { agent } = await app.asStaffOf(second.id)
    const probe = await agent
      .put(`/api/approval-chains/${chain.chainId}`)
      .set('Idempotency-Key', 'm11-7b-probe')
      .send(payload)
    expect(probe.status, 'never 403').not.toBe(403)
    expect(probe.status).toBe(404)
  })
})
