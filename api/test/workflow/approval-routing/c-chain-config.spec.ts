import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { DomainError } from '@tajwal/contracts'
import { createChainService } from '../../../src/surfaces/workflow/index.js'
import { fixtureId, seedReasonCode } from '../../fixtures/p0/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { seedStationActor } from '../../fixtures/p6/index.js'
import { seedChainFixture } from '../../fixtures/p6/chains.js'
import { configureRoutingChain, seedRoutingWorld } from './fixtures.js'

describe('C · dated client chain configuration and resolution', () => {
  let app: TestApp

  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app?.close() })

  it('a department chain covers its own department when the client has no chain (PD-720)', async () => {
    const world = await seedRoutingWorld(app)
    const sheet = world.sheets[0]!
    await ownerPool().query('DELETE FROM approval_station WHERE chain_id = $1', [world.chain.chainId])
    await ownerPool().query('DELETE FROM approval_chain WHERE id = $1', [world.chain.chainId])
    const department = await seedChainFixture({
      n: 7701,
      scopeKind: 'department',
      scopeRef: world.org.openDepartmentId,
      clientApprovalEnabled: false,
      stations: [
        { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' },
        { sequence: 2, stationKind: 'custom', roleCode: 'department_head' },
      ],
    })

    const response = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null,
      note: null,
      route: [department.stations[1]!.id],
    })
    expect(response.status, response.text).toBe(200)
    const { rows } = await ownerPool().query<{ chain_id: string }>(
      'SELECT chain_id FROM approval_instance WHERE daily_sheet_id = $1',
      [sheet.id],
    )
    expect(rows).toEqual([{ chain_id: department.chainId }])
  })

  it('refuses a scope kind outside the attendance levels with a field error', async () => {
    const world = await seedRoutingWorld(app)
    let thrown: unknown
    try {
      await createChainService().create({
        // PD-720: only client, site and department chains exist; the service refuses the rest.
        scope_kind: 'legal_entity' as never,
        scope_ref: world.org.legalEntityId,
        name_ar: 'سلسلة قسم غير صالحة',
        valid_from: '2026-01-01',
        stations: [
          {
            sequence: 1,
            role_id: world.origin.roleId,
            station_kind: 'preparer',
            required: true,
            allows_dual: false,
            rotating: false,
            turnaround_sla_hours: 24,
            escalates_to_role_id: null,
          },
          {
            sequence: 2,
            role_id: world.final.roleId,
            station_kind: 'custom',
            required: true,
            allows_dual: false,
            rotating: false,
            turnaround_sla_hours: 24,
            escalates_to_role_id: null,
          },
        ],
      }, {
        actorId: world.preparer.userAccountId,
        actorRole: 'site_supervisor',
        realm: 'staff',
        requestId: 'j-chain-config-test',
        legalEntityId: world.org.legalEntityId,
      })
    } catch (error) {
      thrown = error
    }
    expect(thrown).toBeInstanceOf(DomainError)
    const error = thrown as DomainError
    expect(error.code).toBe('ValidationFailed')
    expect((error.details?.['fields'] as Array<{ path: string }>).some((field) => field.path === 'scope_kind')).toBe(true)
  })

  it('rejects a missing preparer and an optional final station with field paths', async () => {
    const world = await seedRoutingWorld(app)
    let thrown: unknown
    try {
      await createChainService().create({
        scope_kind: 'client',
        scope_ref: world.org.clientId,
        name_ar: 'سلسلة غير صالحة',
        valid_from: '2027-01-01',
        stations: [
          {
            sequence: 1,
            role_id: world.final.roleId,
            station_kind: 'custom',
            required: true,
            allows_dual: false,
            rotating: false,
            turnaround_sla_hours: 24,
            escalates_to_role_id: null,
          },
          {
            sequence: 2,
            role_id: world.final.roleId,
            station_kind: 'custom',
            required: false,
            allows_dual: false,
            rotating: false,
            turnaround_sla_hours: 24,
            escalates_to_role_id: null,
          },
        ],
      }, {
        actorId: world.preparer.userAccountId,
        actorRole: 'site_supervisor',
        realm: 'staff',
        requestId: 'c-chain-invalid-shape',
        legalEntityId: world.org.legalEntityId,
      })
    } catch (error) {
      thrown = error
    }
    expect(thrown).toBeInstanceOf(DomainError)
    const error = thrown as DomainError
    expect(error.code).toBe('ValidationFailed')
    const paths = (error.details?.['fields'] as Array<{ path: string }>).map((field) => field.path)
    expect(paths).toContain('stations.0.station_kind')
    expect(paths).toContain('stations.1.required')
  })

  it('rejects an external preparer and overlapping client dates with field-level 422 errors', async () => {
    const externalWorld = await seedRoutingWorld(app, ['2026-09-01'], { clientFinal: true })
    let externalThrown: unknown
    try {
      await createChainService().create({
        scope_kind: 'client',
        scope_ref: externalWorld.org.clientId,
        name_ar: 'مُعِدّ خارجي غير صالح',
        valid_from: '2027-01-01',
        stations: [
          {
            sequence: 1,
            role_id: externalWorld.final.roleId,
            station_kind: 'preparer',
            required: true,
            allows_dual: false,
            rotating: false,
            turnaround_sla_hours: 24,
            escalates_to_role_id: null,
          },
          {
            sequence: 2,
            role_id: externalWorld.origin.roleId,
            station_kind: 'custom',
            required: true,
            allows_dual: false,
            rotating: false,
            turnaround_sla_hours: 24,
            escalates_to_role_id: null,
          },
        ],
      }, {
        actorId: externalWorld.preparer.userAccountId,
        actorRole: 'site_supervisor',
        realm: 'staff',
        requestId: 'c-chain-external-preparer',
        legalEntityId: externalWorld.org.legalEntityId,
      })
    } catch (error) {
      externalThrown = error
    }
    expect(externalThrown).toBeInstanceOf(DomainError)
    const externalError = externalThrown as DomainError
    expect(externalError.status).toBe(422)
    expect((externalError.details?.['fields'] as Array<{ path: string; code: string }>).some(
      (field) => field.path === 'stations.0.role_id' && field.code === 'realm_mismatch',
    )).toBe(true)

    const overlapWorld = await seedRoutingWorld(app, ['2026-09-02'], { n: 7703 })
    let overlapThrown: unknown
    try {
      await createChainService().create({
        scope_kind: 'client',
        scope_ref: overlapWorld.org.clientId,
        name_ar: 'سلسلة متداخلة',
        valid_from: '2026-01-01',
        stations: [
          {
            sequence: 1,
            role_id: overlapWorld.origin.roleId,
            station_kind: 'preparer',
            required: true,
            allows_dual: false,
            rotating: false,
            turnaround_sla_hours: 24,
            escalates_to_role_id: null,
          },
          {
            sequence: 2,
            role_id: overlapWorld.final.roleId,
            station_kind: 'custom',
            required: true,
            allows_dual: false,
            rotating: false,
            turnaround_sla_hours: 24,
            escalates_to_role_id: null,
          },
        ],
      }, {
        actorId: overlapWorld.preparer.userAccountId,
        actorRole: 'site_supervisor',
        realm: 'staff',
        requestId: 'c-chain-overlap',
        legalEntityId: overlapWorld.org.legalEntityId,
      })
    } catch (error) {
      overlapThrown = error
    }
    expect(overlapThrown).toBeInstanceOf(DomainError)
    const overlapError = overlapThrown as DomainError
    expect(overlapError.status).toBe(422)
    expect((overlapError.details?.['fields'] as Array<{ path: string; code: string }>).some(
      (field) => field.path === 'valid_from' && field.code === 'overlap',
    )).toBe(true)
    expect(overlapError.details?.['standing_chain_id']).toBe(overlapWorld.chain.chainId)
  })

  it('keeps approval_chain_no_overlap as a database exclusion for client scope', async () => {
    const world = await seedRoutingWorld(app)
    await expect(ownerPool().query(
      `INSERT INTO approval_chain
         (id, legal_entity_id, scope_kind, scope_ref, name_ar, valid_from, valid_to)
       VALUES ($1, $2, 'client', $3, 'سلسلة عميل متداخلة', DATE '2026-06-01', NULL)`,
      [fixtureId('CHOVERLAP', 7705), world.org.legalEntityId, world.org.clientId],
    )).rejects.toMatchObject({ code: '23P01', constraint: 'approval_chain_no_overlap' })
  })

  it('revalidates preparer role eligibility on station edits and audits an SLA PUT', async () => {
    const world = await seedRoutingWorld(app)
    const chainAdmin = await seedStationActor(app, {
      roleCode: 'hr',
      scopes: [],
      permissions: ['workflow.approval_chain.update'],
    })
    const payrollActor = await seedStationActor(app, {
      roleCode: 'payroll_accountant',
      scopes: [],
    })
    const invalidPreparer = await chainAdmin.agent.put(
      `/api/approval-chains/${world.chain.chainId}/stations/${world.origin.id}`,
    ).send({
      role_id: payrollActor.roleId,
      allows_dual: false,
      rotating: false,
      turnaround_sla_hours: 24,
      escalates_to_role_id: null,
    })
    expect(invalidPreparer.status, invalidPreparer.text).toBe(422)
    expect(invalidPreparer.body.code).toBe('ValidationFailed')
    expect(invalidPreparer.body.details.fields).toContainEqual(expect.objectContaining({
      path: 'stations.0.role_id',
      code: 'preparer_cannot_sign',
    }))

    const updated = await chainAdmin.agent.put(
      `/api/approval-chains/${world.chain.chainId}/stations/${world.final.id}`,
    ).send({
      role_id: world.final.roleId,
      allows_dual: false,
      rotating: false,
      turnaround_sla_hours: 36,
      escalates_to_role_id: null,
    })
    expect(updated.status, updated.text).toBe(200)
    expect(updated.body.turnaround_sla_hours).toBe(36)
    const { rows: auditRows } = await ownerPool().query<{ action: string; entity_id: string; after: { turnaround_sla_hours?: number } }>(
      `SELECT action, entity_id, after FROM audit_event
        WHERE entity_type = 'approval_station' AND entity_id = $1 AND actor_id = $2
        ORDER BY at DESC, id DESC LIMIT 1`,
      [world.final.id, chainAdmin.userAccountId],
    )
    expect(auditRows[0]).toMatchObject({
      action: 'update',
      entity_id: world.final.id,
      after: { turnaround_sla_hours: 36 },
    })
  })

  it('C2 · returns field errors over HTTP for a staff-role client_rep station', async () => {
    const world = await seedRoutingWorld(app)
    const chainAdmin = await seedStationActor(app, {
      roleCode: 'hr',
      scopes: [],
      permissions: ['workflow.approval_chain.update'],
    })
    const response = await chainAdmin.agent.post('/api/approval-chains').send({
      scope_kind: 'client',
      scope_ref: world.org.clientId,
      name_ar: 'سلسلة بمحطة عميل بدور داخلي',
      valid_from: '2027-01-01',
      stations: [
        {
          sequence: 1,
          role_id: world.origin.roleId,
          station_kind: 'preparer',
          required: true,
          allows_dual: false,
          rotating: false,
          turnaround_sla_hours: 24,
          escalates_to_role_id: null,
        },
        {
          sequence: 2,
          role_id: world.origin.roleId,
          station_kind: 'client_rep',
          required: true,
          allows_dual: false,
          rotating: false,
          turnaround_sla_hours: 24,
          escalates_to_role_id: null,
        },
      ],
    })
    expect(response.status, response.text).toBe(422)
    expect(response.body.code).toBe('ValidationFailed')
    expect(response.body.details.fields).toContainEqual(expect.objectContaining({
      path: 'stations.1.role_id',
      code: 'realm_mismatch',
    }))
  })

  it('C6 · rejects on the pinned predecessor after forking a version with a changed required station', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-30', '2026-10-01'])
    const predecessor = await configureRoutingChain(world, 7704, [
      { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor', required: true },
      { sequence: 2, stationKind: 'supervisor', roleCode: 'department_head', required: true },
      { sequence: 3, stationKind: 'custom', roleCode: 'hr', required: true },
    ])
    const oldMiddle = predecessor.stations[1]!
    const oldSheet = world.sheets[0]!
    const signedOld = await world.preparer.agent.post(`/api/daily-sheets/${oldSheet.id}/sign`).send({
      signed_by: null, note: null, route: [oldMiddle.id],
    })
    expect(signedOld.status, signedOld.text).toBe(200)

    const forked = await createChainService().fork(predecessor.chainId, {
      valid_from: '2026-10-01',
      reason: 'تغيير ضوابط الاعتماد للاختبار',
      stations: [
        {
          sequence: 1, role_id: predecessor.stations[0]!.roleId, station_kind: 'preparer', required: true,
          allows_dual: false, rotating: false, turnaround_sla_hours: 24, escalates_to_role_id: null,
        },
        {
          sequence: 2, role_id: predecessor.stations[0]!.roleId, station_kind: 'supervisor', required: false,
          allows_dual: false, rotating: false, turnaround_sla_hours: 24, escalates_to_role_id: null,
        },
        {
          sequence: 3, role_id: predecessor.stations[1]!.roleId, station_kind: 'custom', required: true,
          allows_dual: false, rotating: false, turnaround_sla_hours: 24, escalates_to_role_id: null,
        },
      ],
    }, {
      actorId: world.preparer.userAccountId,
      actorRole: 'site_supervisor',
      realm: 'staff',
      requestId: 'c-chain-pinned-reject',
      legalEntityId: world.org.legalEntityId,
    })
    expect(forked.stations[1]?.required).toBe(false)

    const reasonCodeId = await seedReasonCode({ domain: 'workflow', code: 'ROUTING_PINNED_REJECT' })
    const rejectOld = await world.approver.agent.post(`/api/approvals/daily_sheet/${oldSheet.id}/reject`).send({
      station_id: oldMiddle.id, reason_code_id: reasonCodeId, note: null,
    })
    expect(rejectOld.status, rejectOld.text).toBe(200)
    expect(rejectOld.body.moved_to_station?.id).toBe(predecessor.stations[0]!.id)
    const { rows: oldInstance } = await ownerPool().query<{ chain_id: string; state: string; current_station_id: string | null }>(
      'SELECT chain_id, state, current_station_id FROM approval_instance WHERE daily_sheet_id = $1',
      [oldSheet.id],
    )
    expect(oldInstance[0]).toEqual({
      chain_id: predecessor.chainId,
      state: 'returned',
      current_station_id: predecessor.stations[0]!.id,
    })

    const newSheet = world.sheets[1]!
    const signedNew = await world.preparer.agent.post(`/api/daily-sheets/${newSheet.id}/sign`).send({
      signed_by: null,
      note: null,
      route: [forked.stations[1]!.id, forked.stations[2]!.id],
    })
    expect(signedNew.status, signedNew.text).toBe(200)
    const { rows: newInstance } = await ownerPool().query<{ chain_id: string; current_station_id: string | null }>(
      'SELECT chain_id, current_station_id FROM approval_instance WHERE daily_sheet_id = $1',
      [newSheet.id],
    )
    expect(newInstance[0]).toEqual({ chain_id: forked.id, current_station_id: forked.stations[2]!.id })
  })

  it('pins in-flight work to the old version while new sheets use a fork; save returns the single-person warning', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-01', '2026-10-02'])
    const firstSheet = world.sheets[0]!
    const signedOld = await world.preparer.agent.post(`/api/daily-sheets/${firstSheet.id}/sign`).send({
      signed_by: null,
      note: null,
      route: [world.final.id],
    })
    expect(signedOld.status, signedOld.text).toBe(200)

    const forked = await createChainService().fork(world.chain.chainId, {
      valid_from: '2026-10-01',
      reason: 'تغيير دور المحطة للاختبار',
      stations: [
        {
          sequence: 1,
          role_id: world.origin.roleId,
          station_kind: 'preparer',
          required: true,
          allows_dual: false,
          rotating: false,
          turnaround_sla_hours: 24,
          escalates_to_role_id: null,
        },
        {
          sequence: 2,
          role_id: world.origin.roleId,
          station_kind: 'custom',
          required: true,
          allows_dual: false,
          rotating: false,
          turnaround_sla_hours: 24,
          escalates_to_role_id: null,
        },
      ],
    }, {
      actorId: world.preparer.userAccountId,
      actorRole: 'site_supervisor',
      realm: 'staff',
      requestId: 'c-chain-fork',
      legalEntityId: world.org.legalEntityId,
    })
    expect(forked.warnings).toContain('single_person_chain')

    const { rows: oldInstance } = await ownerPool().query<{ chain_id: string; current_station_id: string | null }>(
      'SELECT chain_id, current_station_id FROM approval_instance WHERE daily_sheet_id = $1',
      [firstSheet.id],
    )
    expect(oldInstance[0]).toEqual({ chain_id: world.chain.chainId, current_station_id: world.final.id })
    const oldApprove = await world.approver.agent.post(`/api/approvals/${world.final.id}/act`).send({
      subject_kind: 'daily_sheet', subject_ref: firstSheet.id, decision: 'approve', route: [],
    })
    expect(oldApprove.status, oldApprove.text).toBe(200)

    const secondSheet = world.sheets[1]!
    const signedNew = await world.preparer.agent.post(`/api/daily-sheets/${secondSheet.id}/sign`).send({
      signed_by: null,
      note: null,
      route: [forked.stations[1]!.id],
    })
    expect(signedNew.status, signedNew.text).toBe(200)
    const { rows: newInstance } = await ownerPool().query<{ chain_id: string; state: string }>(
      'SELECT chain_id, state FROM approval_instance WHERE daily_sheet_id = $1',
      [secondSheet.id],
    )
    expect(newInstance[0]).toEqual({ chain_id: forked.id, state: 'completed' })
  })

  it('a department override governs its own department and leaves the other on the client chain', async () => {
    const first = await seedRoutingWorld(app)
    const second = await seedRoutingWorld(app, ['2026-09-01'], { n: 2 })
    const override = await seedChainFixture({
      n: 7702,
      scopeKind: 'department',
      scopeRef: first.org.openDepartmentId,
      clientApprovalEnabled: false,
      stations: [
        { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' },
        { sequence: 2, stationKind: 'custom', roleCode: 'department_head' },
      ],
    })
    const firstSign = await first.preparer.agent.post(`/api/daily-sheets/${first.sheets[0]!.id}/sign`).send({
      signed_by: null, note: null, route: [override.stations[1]!.id],
    })
    const secondSign = await second.preparer.agent.post(`/api/daily-sheets/${second.sheets[0]!.id}/sign`).send({
      signed_by: null, note: null, route: [second.final.id],
    })
    expect(firstSign.status, firstSign.text).toBe(200)
    expect(secondSign.status, secondSign.text).toBe(200)
    const { rows } = await ownerPool().query<{ daily_sheet_id: string; chain_id: string }>(
      `SELECT daily_sheet_id, chain_id FROM approval_instance
        WHERE daily_sheet_id = ANY($1::text[]) ORDER BY daily_sheet_id`,
      [[first.sheets[0]!.id, second.sheets[0]!.id]],
    )
    expect(rows).toHaveLength(2)
    expect(rows.find((row) => row.daily_sheet_id === first.sheets[0]!.id)?.chain_id).toBe(override.chainId)
    expect(rows.find((row) => row.daily_sheet_id === second.sheets[0]!.id)?.chain_id).toBe(second.chain.chainId)
  })

  it('shows clients whose chain ended through the approval-chain coverage endpoint', async () => {
    const world = await seedRoutingWorld(app, ['2026-08-31', '2026-09-02'])
    await ownerPool().query("UPDATE approval_chain SET valid_to = DATE '2026-09-01' WHERE id = $1", [world.chain.chainId])
    const signedOldDate = await world.preparer.agent.post(`/api/daily-sheets/${world.sheets[0]!.id}/sign`).send({
      signed_by: null, note: null, route: [world.final.id],
    })
    expect(signedOldDate.status, signedOldDate.text).toBe(200)
    const noChain = await world.preparer.agent.post(`/api/daily-sheets/${world.sheets[1]!.id}/sign`).send({
      signed_by: null, note: null, route: [world.final.id],
    })
    expect(noChain.status).toBe(409)
    expect(noChain.body.code).toBe('ApprovalChainMissing')

    const chainReader = await seedStationActor(app, {
      roleCode: 'site_supervisor',
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
      permissions: ['workflow.approval_chain.read'],
    })
    const coverage = await chainReader.agent.get('/api/approval-chains/coverage?ending_within_days=30')
    expect(coverage.status, coverage.text).toBe(200)
    expect(coverage.body.rows).toContainEqual(expect.objectContaining({ client_id: world.org.clientId, reason: 'missing' }))
  })
})
