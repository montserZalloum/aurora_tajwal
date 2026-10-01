import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  approvalChainEditorOptionsSchema,
  approvalDayPathQuerySchema,
  approvalDayPathResponseSchema,
  approvalInboxFilterOptionsSchema,
  approvalInboxResponseSchema,
  clientChainCoverageQuerySchema,
  clientChainCoverageResponseSchema,
  clientSheetResponseSchema,
  clientWorkflowReasonsResponseSchema,
  dailySheetApprovalResponseSchema,
  historyResponseSchema,
  unsignedSheetDaysQuerySchema,
  unsignedSheetDaysResponseSchema,
  workflowReasonCodesResponseSchema,
  attendanceCorrectionReasonsResponseSchema,
} from '@tajwal/contracts'
import { seedReasonCode, seedUser } from '../../fixtures/p0/index.js'
import { seedStationActor } from '../../fixtures/p6/index.js'
import { seedChainFixture } from '../../fixtures/p6/chains.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, seedSecondLegalEntity, type SecondLegalEntity, type TestApp } from '../../support/app.js'
import { configureRoutingChain, seedRoutingWorld } from './fixtures.js'

describe('P5a · approval-routing UI reads', () => {
  let app: TestApp
  let second: SecondLegalEntity | undefined

  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app?.close(); await second?.cleanup() })

  it('serves A-14 client and role pickers plus clients whose chain is no longer current', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-30'], { clientFinal: true })
    await ownerPool().query("UPDATE approval_chain SET valid_to = DATE '2026-09-30' WHERE id = $1", [world.chain.chainId])
    const reader = await seedStationActor(app, {
      roleCode: 'hr',
      scopes: [{ kind: 'legal_entity', ref: world.org.legalEntityId }],
      permissions: ['workflow.approval_chain.read'],
    })

    const optionsResponse = await reader.agent.get('/api/approval-chains/editor-options')
    expect(optionsResponse.status, optionsResponse.text).toBe(200)
    const options = approvalChainEditorOptionsSchema.parse(optionsResponse.body)
    expect(options.clients).toContainEqual(expect.objectContaining({ id: world.org.clientId }))
    expect(options.roles).toEqual(expect.arrayContaining([
      expect.objectContaining({ realm: 'staff' }),
      expect.objectContaining({ realm: 'external' }),
    ]))

    const query = clientChainCoverageQuerySchema.parse({ ending_within_days: 365 })
    const coverageResponse = await reader.agent.get(`/api/approval-chains/coverage?ending_within_days=${query.ending_within_days}`)
    expect(coverageResponse.status, coverageResponse.text).toBe(200)
    const coverage = clientChainCoverageResponseSchema.parse(coverageResponse.body)
    expect(coverage.rows).toContainEqual(expect.objectContaining({
      client_id: world.org.clientId,
      reason: 'missing',
      chain_id: null,
    }))
  })

  it('serves internal and external workflow reasons, excluding retired rows', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-30'], { clientFinal: true })
    const activeReason = await seedReasonCode({ domain: 'workflow', code: 'P5A_RETURN_REASON', requiresNote: true })
    const retiredReason = await seedReasonCode({ domain: 'workflow', code: 'P5A_RETIRED_REASON' })
    await ownerPool().query('UPDATE reason_code SET name_ar = $2 WHERE id = $1', [activeReason, 'استكمال ساعات العامل'])
    await ownerPool().query('UPDATE reason_code SET retired_at = now() WHERE id = $1', [retiredReason])

    const internal = await world.preparer.agent.get('/api/approvals/workflow-reasons')
    expect(internal.status, internal.text).toBe(200)
    expect(workflowReasonCodesResponseSchema.parse(internal.body).rows).toContainEqual({
      id: activeReason,
      name_ar: 'استكمال ساعات العامل',
      requires_note: true,
    })
    expect(internal.body.rows).not.toEqual(expect.arrayContaining([expect.objectContaining({ id: retiredReason })]))

    const external = await world.approver.agent.get('/api/portal/client/workflow-reasons')
    expect(external.status, external.text).toBe(200)
    expect(clientWorkflowReasonsResponseSchema.parse(external.body).rows).toContainEqual({
      id: activeReason,
      name_ar: 'استكمال ساعات العامل',
      requires_note: true,
    })
    expect(external.body.rows).not.toEqual(expect.arrayContaining([expect.objectContaining({ id: retiredReason })]))
  })

  it('serves scoped T-16 filters and the inbox/detail projections with server display names and totals', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-30'])
    const sheet = world.sheets[0]!
    const sign = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null,
      note: null,
      route: [world.final.id],
    })
    expect(sign.status, sign.text).toBe(200)

    const filters = await world.approver.agent.get('/api/approvals/inbox/filter-options')
    expect(filters.status, filters.text).toBe(200)
    const filterOptions = approvalInboxFilterOptionsSchema.parse(filters.body)
    expect(filterOptions.clients).toContainEqual(expect.objectContaining({ id: world.org.clientId }))
    expect(filterOptions.sites).toContainEqual(expect.objectContaining({ id: world.org.siteId, client_id: world.org.clientId }))
    expect(filterOptions.departments).toContainEqual(expect.objectContaining({ id: world.org.openDepartmentId, site_id: world.org.siteId }))
    expect(filterOptions.stations).toContainEqual(expect.objectContaining({ id: world.final.id, name_ar: expect.any(String) }))

    const inbox = await world.approver.agent.get(
      `/api/approvals/inbox?station_id=${world.final.id}&department_id=${world.org.openDepartmentId}&page=1&limit=25`,
    )
    expect(inbox.status, inbox.text).toBe(200)
    const inboxBody = approvalInboxResponseSchema.parse(inbox.body)
    expect(inboxBody.total_row_count).toBe(1)
    expect(inboxBody.rows[0]).toMatchObject({
      daily_sheet_id: sheet.id,
      client_name_ar: expect.any(String),
      site_name_ar: expect.any(String),
      department_name_ar: expect.any(String),
      submitted_by_name_ar: expect.any(String),
      worker_count: 1,
      payable_seconds: 28_800,
    })

    const detail = await world.approver.agent.get(`/api/daily-sheets/${sheet.id}/approval`)
    expect(detail.status, detail.text).toBe(200)
    const detailBody = dailySheetApprovalResponseSchema.parse(detail.body)
    expect(detailBody).toMatchObject({
      daily_sheet_id: sheet.id,
      client_name_ar: expect.any(String),
      site_name_ar: expect.any(String),
      department_name_ar: expect.any(String),
      submitted_by_name_ar: expect.any(String),
      worker_count: 1,
      payable_seconds: 28_800,
      current_station_id: world.final.id,
    })
    expect(detailBody.route_options).toContainEqual(expect.objectContaining({
      from_station_id: world.origin.id,
      destinations: [expect.objectContaining({ station_id: world.final.id, eligible_for_carry_through: true })],
    }))

    const history = await world.approver.agent.get(`/api/approvals/daily_sheet/${sheet.id}/history?page=1&limit=100`)
    expect(history.status, history.text).toBe(200)
    expect(historyResponseSchema.parse(history.body).rows.some((row) => row.actor_display_name.length > 0)).toBe(true)
  })

  it('counts only recent department dates without a signed sheet, using the requested range', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-25', '2026-09-28', '2026-09-30'])
    const query = unsignedSheetDaysQuerySchema.parse({ department_id: world.org.openDepartmentId, through_date: '2026-09-30' })
    const path = `/api/daily-sheets/unsigned-days?department_id=${query.department_id}&through_date=${query.through_date}`

    const before = await world.preparer.agent.get(path)
    expect(before.status, before.text).toBe(200)
    expect(unsignedSheetDaysResponseSchema.parse(before.body)).toEqual({
      department_id: world.org.openDepartmentId,
      date_from: '2026-09-24',
      date_to: '2026-09-30',
      count: 3,
    })

    const signed = await world.preparer.agent.post(`/api/daily-sheets/${world.sheets[0]!.id}/sign`).send({
      signed_by: null,
      note: null,
      route: [world.final.id],
    })
    expect(signed.status, signed.text).toBe(200)
    const after = await world.preparer.agent.get(path)
    expect(after.status, after.text).toBe(200)
    expect(unsignedSheetDaysResponseSchema.parse(after.body).count).toBe(2)
  })

  it('serves the T-4 approval path projection only for a scoped department and requested date', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-30'])
    const sheet = world.sheets[0]!
    const signed = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({ signed_by: null, note: null, route: [world.final.id] })
    expect(signed.status, signed.text).toBe(200)
    const query = approvalDayPathQuerySchema.parse({ department_id: world.org.openDepartmentId, date: sheet.entryDate })
    const url = `/api/approvals/day-path?department_id=${query.department_id}&date=${query.date}`
    const response = await world.preparer.agent.get(url)
    expect(response.status, response.text).toBe(200)
    const body = approvalDayPathResponseSchema.parse(response.body)
    expect(body.sheet).toMatchObject({ daily_sheet_id: sheet.id, current_station_id: world.final.id })
    expect(body.sheet?.path.length).toBeGreaterThan(0)

    const noSheet = await world.preparer.agent.get(`/api/approvals/day-path?department_id=${query.department_id}&date=2026-09-29`)
    expect(noSheet.status, noSheet.text).toBe(200)
    expect(approvalDayPathResponseSchema.parse(noSheet.body)).toEqual({ sheet: null })

    const noPermission = await seedStationActor(app, {
      roleCode: 'data_entry', scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
    })
    expect((await noPermission.agent.get(url)).status).toBe(403)

    await ownerPool().query('UPDATE data_scope SET withdrawn_at = now() WHERE user_account_id = $1', [world.preparer.userAccountId])
    expect((await world.preparer.agent.get(url)).status).toBe(404)

    second = await seedSecondLegalEntity()
    const foreign = await app.asStaffOf(second.id)
    expect((await foreign.agent.get(url)).status).toBe(404)
  })

  it('serves only live attendance-correction reasons to adjustment-capable callers', async () => {
    const world = await seedRoutingWorld(app)
    const correct = await seedReasonCode({ domain: 'attendance_correction', code: 'P5A_LIVE_CORRECTION', requiresNote: true })
    const retired = await seedReasonCode({ domain: 'attendance_correction', code: 'P5A_OLD_CORRECTION' })
    const wrongDomain = await seedReasonCode({ domain: 'workflow', code: 'P5A_NOT_CORRECTION' })
    await ownerPool().query('UPDATE reason_code SET name_ar = $2 WHERE id = $1', [correct, 'تصحيح ساعات العامل'])
    await ownerPool().query('UPDATE reason_code SET retired_at = now() WHERE id = $1', [retired])

    const response = await world.preparer.agent.get('/api/attendance/correction-reasons')
    expect(response.status, response.text).toBe(200)
    const reasons = attendanceCorrectionReasonsResponseSchema.parse(response.body)
    expect(reasons.rows).toContainEqual({ id: correct, name_ar: 'تصحيح ساعات العامل', requires_note: true })
    expect(reasons.rows).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ id: retired }),
      expect.objectContaining({ id: wrongDomain }),
    ]))

    const reader = await seedStationActor(app, {
      roleCode: 'data_entry',
      scopes: [{ kind: 'legal_entity', ref: world.org.legalEntityId }],
    })
    const refused = await reader.agent.get('/api/attendance/correction-reasons')
    expect(refused.status).toBe(403)
    expect(refused.body.code).toBe('PermissionDenied')
  })

  it('returns 403 for each approval-routing UI read when the caller lacks its permission', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-30'], { clientFinal: true })
    const sheet = world.sheets[0]!
    const reader = await seedStationActor(app, {
      roleCode: 'data_entry',
      scopes: [{ kind: 'legal_entity', ref: world.org.legalEntityId }],
    })
    const denied = await Promise.all([
      reader.agent.get('/api/approval-chains/editor-options'),
      reader.agent.post('/api/approval-chains/preview').send({}),
      reader.agent.get('/api/approval-chains/coverage?ending_within_days=30'),
      reader.agent.get('/api/approvals/workflow-reasons'),
      reader.agent.get('/api/approvals/inbox/filter-options'),
      reader.agent.get(`/api/approvals/inbox?station_id=${world.final.id}&department_id=${world.org.openDepartmentId}&date_from=${sheet.entryDate}&date_to=${sheet.entryDate}&page=1&limit=25`),
      reader.agent.get(`/api/daily-sheets/${sheet.id}/approval`),
      reader.agent.get(`/api/approvals/daily_sheet/${sheet.id}/history?page=1&limit=25`),
      reader.agent.get(`/api/daily-sheets/unsigned-days?department_id=${world.org.openDepartmentId}&through_date=${sheet.entryDate}`),
      reader.agent.get('/api/attendance/correction-reasons'),
      reader.agent.get('/api/portal/client/workflow-reasons'),
      reader.agent.get(`/api/portal/client/departments`),
      reader.agent.get(`/api/portal/client/sheets/daily?department_id=${world.org.openDepartmentId}&date=${sheet.entryDate}`),
      reader.agent.get(`/api/portal/client/sheets/monthly?department_id=${world.org.openDepartmentId}&period=2026-09`),
    ])
    expect(denied.map((response) => response.status)).toEqual(Array.from({ length: denied.length }, () => 403))
    expect(denied.every((response) => response.body.code === 'PermissionDenied')).toBe(true)
  })

  it('excludes out-of-scope and withdrawn departments from filters and unsigned-day counts', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-30'])
    const reader = await seedStationActor(app, {
      roleCode: 'site_supervisor',
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
      permissions: ['workflow.approval.read', 'attendance.attendance_record.manage'],
    })
    const filters = approvalInboxFilterOptionsSchema.parse((await reader.agent.get('/api/approvals/inbox/filter-options')).body)
    expect(filters.departments.map((row) => row.id)).toEqual([world.org.openDepartmentId])
    expect(filters.departments.some((row) => row.id === world.org.closedDepartmentId)).toBe(false)

    const outOfScope = await reader.agent.get(`/api/daily-sheets/unsigned-days?department_id=${world.org.closedDepartmentId}&through_date=2026-09-30`)
    expect(outOfScope.status, outOfScope.text).toBe(403)
    expect(outOfScope.body.code).toBe('PermissionDenied')

    await ownerPool().query('UPDATE data_scope SET withdrawn_at = now() WHERE user_account_id = $1', [reader.userAccountId])
    const afterWithdrawal = approvalInboxFilterOptionsSchema.parse((await reader.agent.get('/api/approvals/inbox/filter-options')).body)
    expect(afterWithdrawal.departments).toEqual([])
    const withdrawnScope = await reader.agent.get(`/api/daily-sheets/unsigned-days?department_id=${world.org.openDepartmentId}&through_date=2026-09-30`)
    expect(withdrawnScope.status, withdrawnScope.text).toBe(403)
    expect(withdrawnScope.body.code).toBe('PermissionDenied')
  })

  it('keeps new by-parameter reads at 404 and scoped lists empty across legal entities', async () => {
    second = await seedSecondLegalEntity()
    const world = await seedRoutingWorld(app, ['2026-09-30'])
    const foreign = await app.asStaffOf(second.id)
    const filters = approvalInboxFilterOptionsSchema.parse((await foreign.agent.get('/api/approvals/inbox/filter-options')).body)
    expect(filters).toEqual({ clients: [], sites: [], departments: [], stations: [] })
    const coverage = clientChainCoverageResponseSchema.parse((await foreign.agent.get('/api/approval-chains/coverage?ending_within_days=30')).body)
    expect(coverage.rows).toEqual([])
    const byForeignDepartment = await foreign.agent.get(`/api/daily-sheets/unsigned-days?department_id=${world.org.openDepartmentId}&through_date=2026-09-30`)
    expect(byForeignDepartment.status, byForeignDepartment.text).toBe(404)
    const byForeignSheet = await foreign.agent.get(`/api/daily-sheets/${world.sheets[0]!.id}/approval`)
    expect(byForeignSheet.status, byForeignSheet.text).toBe(404)
  })

  it('projects the unsigned detail and missing-chain branches from the sheet read', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-30'])
    const sheet = world.sheets[0]!
    const available = dailySheetApprovalResponseSchema.parse((await world.preparer.agent.get(`/api/daily-sheets/${sheet.id}/approval`)).body)
    expect(available).toMatchObject({ state: 'unsigned', chain_status: 'available', action_station_id: null })
    expect(available.allowed_next.length).toBeGreaterThan(0)

    await ownerPool().query('UPDATE approval_chain SET valid_to = DATE \'2026-02-01\' WHERE id = $1', [world.chain.chainId])
    const missing = dailySheetApprovalResponseSchema.parse((await world.preparer.agent.get(`/api/daily-sheets/${sheet.id}/approval`)).body)
    expect(missing).toMatchObject({ state: 'no_chain', chain_status: 'missing', chain_id: null, chain_stations: [], allowed_next: [] })
  })

  it('returns group action station and edit authority separately from the current station after a rejection', async () => {
    const world = await seedRoutingWorld(app)
    const chain = await configureRoutingChain(world, 8702, [
      { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor', required: true },
      { sequence: 2, stationKind: 'supervisor', roleCode: 'department_head', required: true },
      { sequence: 3, stationKind: 'custom', roleCode: 'project_manager', required: false },
      { sequence: 4, stationKind: 'custom', roleCode: 'hr', required: true },
    ])
    const [origin, supervisor, carried, final] = chain.stations
    if (!origin || !supervisor || !carried || !final) throw new Error('P5a group-return chain fixture is incomplete')
    const sender = await seedUser({
      roles: [
        { code: 'department_head', permissions: ['workflow.approval.act'] },
        { code: 'project_manager', permissions: ['workflow.approval.act'] },
      ],
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
    })
    const actingUser = await app.as(sender.id)
    const groupReader = await seedStationActor(app, {
      roleCode: 'department_head',
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
      permissions: ['workflow.approval.read'],
    })
    const ineligibleReader = await seedStationActor(app, {
      roleCode: 'internal_auditor',
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
      permissions: ['workflow.approval.read'],
    })
    const finalApprover = await seedStationActor(app, {
      roleCode: 'hr',
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
      permissions: ['workflow.approval.reject'],
    })
    const reasonCodeId = await seedReasonCode({ domain: 'workflow', code: 'P5A_GROUP_RETURN' })
    const sheet = world.sheets[0]!
    const signed = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({ signed_by: null, note: null, route: [supervisor.id] })
    expect(signed.status, signed.text).toBe(200)
    const carry = await actingUser.post(`/api/approvals/${supervisor.id}/act`).send({ subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [carried.id, final.id] })
    expect(carry.status, carry.text).toBe(200)
    const returned = await finalApprover.agent.post(`/api/approvals/daily_sheet/${sheet.id}/reject`).send({ station_id: final.id, reason_code_id: reasonCodeId, note: null })
    expect(returned.status, returned.text).toBe(200)

    const [eligibleRead, ineligibleRead] = await Promise.all([
      groupReader.agent.get(`/api/daily-sheets/${sheet.id}/approval`),
      ineligibleReader.agent.get(`/api/daily-sheets/${sheet.id}/approval`),
    ])
    const eligible = dailySheetApprovalResponseSchema.parse(eligibleRead.body)
    const ineligible = dailySheetApprovalResponseSchema.parse(ineligibleRead.body)
    expect(eligible).toMatchObject({ state: 'returned', current_station_id: carried.id, action_station_id: supervisor.id, can_edit_returned: true })
    expect(ineligible).toMatchObject({ state: 'returned', current_station_id: carried.id, action_station_id: null, can_edit_returned: false })
    expect(eligible.current_station_id).not.toBe(eligible.action_station_id)
    expect(eligible.allowed_next[0]?.id).toBe(carried.id)
    const history = historyResponseSchema.parse((await groupReader.agent.get(`/api/approvals/daily_sheet/${sheet.id}/history?page=1&limit=25`)).body)
    expect(history.rows).toContainEqual(expect.objectContaining({ decision: 'reject', reason_ar: expect.any(String) }))
  })

  it('returns the live dual-approval progress and client-rep carry-through eligibility', async () => {
    const dualWorld = await seedRoutingWorld(app)
    const dualChain = await configureRoutingChain(dualWorld, 8703, [
      { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor', required: true },
      { sequence: 2, stationKind: 'supervisor', roleCode: 'department_head', required: true, allowsDual: true },
      { sequence: 3, stationKind: 'custom', roleCode: 'hr', required: true },
    ])
    const dual = dualChain.stations[1]!
    const dualFinal = dualChain.stations[2]!
    const secondApprover = await seedStationActor(app, {
      roleCode: 'department_head', scopes: [{ kind: 'department', ref: dualWorld.org.openDepartmentId }], permissions: ['workflow.approval.read', 'workflow.approval.act'],
    })
    const sheet = dualWorld.sheets[0]!
    const signed = await dualWorld.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({ signed_by: null, note: null, route: [dual.id] })
    expect(signed.status, signed.text).toBe(200)
    const first = await dualWorld.approver.agent.post(`/api/approvals/${dual.id}/act`).send({ subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [] })
    expect(first.status, first.text).toBe(200)
    const dualRead = dailySheetApprovalResponseSchema.parse((await secondApprover.agent.get(`/api/daily-sheets/${sheet.id}/approval`)).body)
    expect(dualRead.dual_progress).toEqual({ required: 2, received: 1 })
    expect(dualRead.action_station_id).toBe(dual.id)
    expect(dualRead.allowed_next[0]?.id).toBe(dualFinal.id)

    const clientWorld = await seedRoutingWorld(app, ['2026-09-30'], { clientFinal: true, n: 2 })
    await ownerPool().query('UPDATE approval_chain SET valid_to = DATE \'2026-08-01\' WHERE id = $1', [clientWorld.chain.chainId])
    const clientChain = await seedChainFixture({
      n: 8704,
      scopeKind: 'client',
      scopeRef: clientWorld.org.clientId,
      clientApprovalEnabled: true,
      validFrom: '2026-08-02',
      stations: [
        { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor', required: true },
        { sequence: 2, stationKind: 'client_rep', roleCode: 'external_client_rep', required: true, allowsDual: true },
        { sequence: 3, stationKind: 'client_rep', roleCode: 'external_client_rep', required: true },
      ],
    })
    const clientSheet = clientWorld.sheets[0]!
    const clientSign = await clientWorld.preparer.agent.post(`/api/daily-sheets/${clientSheet.id}/sign`).send({ signed_by: null, note: null, route: [clientChain.stations[1]!.id] })
    expect(clientSign.status, clientSign.text).toBe(200)
    const firstClientApproval = await clientWorld.approver.agent.post(`/api/approvals/${clientChain.stations[1]!.id}/act`).send({
      subject_kind: 'daily_sheet', subject_ref: clientSheet.id, decision: 'approve', route: [],
    })
    expect(firstClientApproval.status, firstClientApproval.text).toBe(200)
    const portal = clientSheetResponseSchema.parse((await clientWorld.approver.agent.get(`/api/portal/client/sheets/daily?department_id=${clientWorld.org.openDepartmentId}&date=${clientSheet.entryDate}`)).body)
    expect(portal.sheets[0]?.dual_progress).toEqual({ required: 2, received: 1 })
    expect(portal.sheets[0]?.route_options).toContainEqual(expect.objectContaining({
      from_station_id: clientChain.stations[1]!.id,
      destinations: [expect.objectContaining({ station_id: clientChain.stations[2]!.id, eligible_for_carry_through: true })],
    }))
  })

  it('notifies each receiving station once with its internal or portal sheet link', async () => {
    const internal = await seedRoutingWorld(app)
    const route = await configureRoutingChain(internal, 8705, [
      { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor', required: true },
      { sequence: 2, stationKind: 'supervisor', roleCode: 'department_head', required: true },
      { sequence: 3, stationKind: 'custom', roleCode: 'hr', required: true },
    ])
    const firstStation = route.stations[1]!
    const finalStation = route.stations[2]!
    const finalRecipient = await seedStationActor(app, {
      roleCode: 'hr', scopes: [{ kind: 'department', ref: internal.org.openDepartmentId }], permissions: ['workflow.approval.act', 'workflow.approval.reject'],
    })
    const sheet = internal.sheets[0]!
    const sign = await internal.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({ signed_by: null, note: null, route: [firstStation.id] })
    expect(sign.status, sign.text).toBe(200)
    const carry = await internal.approver.agent.post(`/api/approvals/${firstStation.id}/act`).send({ subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [finalStation.id] })
    expect(carry.status, carry.text).toBe(200)
    const reasonCodeId = await seedReasonCode({ domain: 'workflow', code: 'P5A_ARRIVAL_RETURN' })
    const rejection = await finalRecipient.agent.post(`/api/approvals/daily_sheet/${sheet.id}/reject`).send({ station_id: finalStation.id, reason_code_id: reasonCodeId, note: null })
    expect(rejection.status, rejection.text).toBe(200)
    const resubmitted = await internal.approver.agent.post(`/api/approvals/${firstStation.id}/act`).send({ subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [finalStation.id] })
    expect(resubmitted.status, resubmitted.text).toBe(200)
    const { rows: internalNotices } = await ownerPool().query<{ recipient_user_id: string; link: string | null; dedupe_key: string; source_ref: { instance_id: string; step_ordinal: number; station_id: string } }>(
      `SELECT recipient_user_id, link, dedupe_key, source_ref FROM notification
        WHERE entity_type = 'daily_sheet' AND entity_id = $1 AND kind = 'approval_arrived' ORDER BY source_ref->>'step_ordinal'`,
      [sheet.id],
    )
    expect(internalNotices).toHaveLength(3)
    expect(internalNotices.map((notice) => notice.recipient_user_id)).toEqual([internal.approver.userAccountId, finalRecipient.userAccountId, finalRecipient.userAccountId])
    expect(internalNotices.map((notice) => notice.link)).toEqual([
      `/attendance/approval-inbox?sheet_id=${sheet.id}`,
      `/attendance/approval-inbox?sheet_id=${sheet.id}`,
      `/attendance/approval-inbox?sheet_id=${sheet.id}`,
    ])
    expect(internalNotices.every((notice) => notice.dedupe_key === `approval-arrived:${notice.source_ref.instance_id}:${notice.source_ref.step_ordinal}:${notice.recipient_user_id}`)).toBe(true)
    expect(new Set(internalNotices.map((notice) => notice.dedupe_key)).size).toBe(3)
    expect(internalNotices.map((notice) => notice.source_ref.station_id)).toEqual([firstStation.id, finalStation.id, finalStation.id])
    const { rows: returnedNotices } = await ownerPool().query<{ recipient_user_id: string; kind: string; link: string | null }>(
      `SELECT recipient_user_id, kind, link FROM notification WHERE entity_type = 'daily_sheet' AND entity_id = $1 AND kind = 'rejection'`,
      [sheet.id],
    )
    expect(returnedNotices).toEqual([expect.objectContaining({ recipient_user_id: internal.approver.userAccountId, kind: 'rejection', link: `/attendance/approval-inbox?sheet_id=${sheet.id}` })])

    const client = await seedRoutingWorld(app, ['2026-09-30'], { clientFinal: true, n: 2 })
    const clientSheet = client.sheets[0]!
    const clientSign = await client.preparer.agent.post(`/api/daily-sheets/${clientSheet.id}/sign`).send({ signed_by: null, note: null, route: [client.final.id] })
    expect(clientSign.status, clientSign.text).toBe(200)
    const { rows: clientNotices } = await ownerPool().query<{ recipient_user_id: string; link: string | null; kind: string }>(
      `SELECT recipient_user_id, link, kind FROM notification WHERE entity_type = 'daily_sheet' AND entity_id = $1 AND kind = 'approval_arrived'`,
      [clientSheet.id],
    )
    expect(clientNotices).toEqual([expect.objectContaining({
      recipient_user_id: client.approver.userAccountId,
      kind: 'approval_arrived',
      link: `/portal/client-daily?department_id=${client.org.openDepartmentId}&date=${clientSheet.entryDate}`,
    })])
  })

  it('writes per-station client batch receipts only when requested and reports server counts', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-30'], { clientFinal: true })
    const sheet = world.sheets[0]!
    const sign = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null,
      note: null,
      route: [world.final.id],
    })
    expect(sign.status, sign.text).toBe(200)
    const url = `/api/portal/client/sheets/daily?department_id=${world.org.openDepartmentId}&date=${sheet.entryDate}`

    const plain = await world.approver.agent.get(url)
    expect(plain.status, plain.text).toBe(200)
    const plainBody = clientSheetResponseSchema.parse(plain.body)
    expect(plainBody.pending_count).toBe(1)
    expect(plainBody.batch_options).toEqual([expect.objectContaining({
      station_id: world.final.id,
      pending_count: 1,
      flagged_count: 0,
      expected_count: 1,
      view_receipt_id: null,
    })])

    const withReceipt = await world.approver.agent.get(`${url}&with_receipt=true`)
    expect(withReceipt.status, withReceipt.text).toBe(200)
    const receiptBody = clientSheetResponseSchema.parse(withReceipt.body)
    const option = receiptBody.batch_options.find((row) => row.station_id === world.final.id)
    expect(option).toMatchObject({ pending_count: 1, flagged_count: 0, expected_count: 1 })
    expect(option?.view_receipt_id).toEqual(expect.any(String))
    expect(receiptBody.view_receipt_id).toBe(option?.view_receipt_id)
    const { rows: storedReceipts } = await ownerPool().query<{
      station_id: string
      actor_id: string
      subject_count: number
      scope_ref: { department_id: string; date_from: string; date_to: string }
    }>(
      'SELECT station_id, actor_id, subject_count, scope_ref FROM station_view_receipt WHERE id = $1',
      [option?.view_receipt_id],
    )
    expect(storedReceipts[0]).toMatchObject({
      station_id: world.final.id,
      actor_id: world.approver.userAccountId,
      subject_count: 1,
      scope_ref: { department_id: world.org.openDepartmentId, date_from: sheet.entryDate, date_to: sheet.entryDate },
    })
  })
})
