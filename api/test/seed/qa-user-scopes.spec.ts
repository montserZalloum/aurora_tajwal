import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedQaUsers } from '../../db/seed/qa/users.js'
import { seedRoles, seedPermissions, seedRolePermissions, seedFieldVisibility } from '../../db/seed/access-control.js'
import { seedContractFixture, seedOrgFixture, seedPersonFixture } from '../fixtures/p1/index.js'
import { seedAccountingPeriodFixture, seedPayrollRunFixture } from '../fixtures/p5/index.js'
import { seedDraftRuleSet, seedUser } from '../fixtures/p0/index.js'
import { createTestApp, seedSecondLegalEntity, type TestApp, type SecondLegalEntity } from '../support/app.js'
import { seedRoutingWorld } from '../workflow/approval-routing/fixtures.js'
import { seedDailySheetFixture } from '../fixtures/p3/index.js'
import { seedChainFixture } from '../fixtures/p6/chains.js'
import { ownerPool } from '../setup.js'

async function catalog() {
  await seedRoles()
  await seedPermissions()
  await seedRolePermissions()
  await seedFieldVisibility()
}

function qaOrg(org: Awaited<ReturnType<typeof seedOrgFixture>>) {
  return { legalEntityId: org.legalEntityId, clientId: org.clientId, siteId: org.siteId, departmentId: org.openDepartmentId }
}

describe('G-29 QA persona seed uses production authorization', () => {
  let app: TestApp
  let second: SecondLegalEntity
  const priorPassword = process.env.QA_SEED_PASSWORD
  beforeAll(async () => { process.env.QA_SEED_PASSWORD = 'qa-scopes-spec-password'; app = await createTestApp(); second = await seedSecondLegalEntity() })
  afterAll(async () => {
    await app?.close()
    await second?.cleanup()
    if (priorPassword === undefined) delete process.env.QA_SEED_PASSWORD
    else process.env.QA_SEED_PASSWORD = priorPassword
  })

  it('HR reads T-2/E-2 inside its legal entity; another entity is hidden/refused', async () => {
    await catalog()
    const inside = await seedOrgFixture({ n: 1 })
    const outside = await seedOrgFixture({ n: 2, legalEntityId: second.id })
    const people = []
    for (const [index, org] of [inside, outside].entries()) {
      const person = await seedPersonFixture({ n: index + 1 })
      await ownerPool().query('UPDATE person SET legal_entity_id=$2 WHERE id=$1', [person.id, org.legalEntityId])
      const contract = await seedContractFixture({ n: index + 1, personId: person.id, siteId: org.siteId, departmentId: org.openDepartmentId })
      await ownerPool().query('UPDATE employment_contract SET legal_entity_id=$2 WHERE id=$1', [contract.id, org.legalEntityId])
      people.push(person)
    }
    const ids = await seedQaUsers(qaOrg(inside))
    expect(ids.hr).toBeTypeOf('string')
    const hr = await app.as(ids.hr!)
    const read = await hr.get(`/api/persons/${people[0]!.id}`)
    expect(read.status, read.text).toBe(200)
    const denied = await hr.get(`/api/persons/${people[1]!.id}`)
    expect([403, 404], denied.text).toContain(denied.status)
    const list = await hr.get('/api/persons')
    expect(list.status, list.text).toBe(200)
    expect(list.body.rows.map((row: { id: string }) => row.id)).toEqual([people[0]!.id])
    const daily = await hr.get(`/api/attendance/grid?department=${inside.openDepartmentId}&period=2026-09`)
    expect(daily.status, daily.text).toBe(200)
    expect(daily.body.groups).toHaveLength(1)
    const outsideDaily = await hr.get(`/api/attendance/grid?department=${outside.openDepartmentId}&period=2026-09`)
    expect(outsideDaily.status, outsideDaily.text).toBe(200)
    expect(outsideDaily.body.groups).toEqual([])
    const me = await hr.get('/api/auth/me')
    expect(me.body.roles).toEqual(['hr'])
    expect(me.body.permissions).not.toContain('attendance.punch.manage')
  })

  it('P-2 payroll persona reads its legal entity and gets an empty list/404 outside it', async () => {
    await catalog()
    const inside = await seedOrgFixture({ n: 1 })
    const outside = await seedOrgFixture({ n: 2, legalEntityId: second.id })
    const set = await seedDraftRuleSet()
    const runs = []
    for (const org of [inside, outside]) {
      const period = await seedAccountingPeriodFixture({ departmentId: org.openDepartmentId, yearMonth: org.legalEntityId === second.id ? '2026-10' : '2026-09' })
      const run = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'audit', ruleSetId: set.id })
      await ownerPool().query('UPDATE payroll_run SET legal_entity_id = $2 WHERE id = $1', [run.id, org.legalEntityId])
      runs.push(run)
    }
    const ids = await seedQaUsers(qaOrg(inside))
    expect(ids.payroll).toBeTypeOf('string')
    const payroll = await app.as(ids.payroll!)
    expect((await payroll.get(`/api/payroll/runs/${runs[0]!.id}`)).status).toBe(200)
    expect((await payroll.get(`/api/payroll/runs/${runs[1]!.id}`)).status).toBe(404)
    const visible = await payroll.get('/api/payroll/runs')
    expect(visible.status, visible.text).toBe(200)
    expect(visible.body.rows.map((row: { id: string }) => row.id)).toEqual([runs[0]!.id])
    const hidden = await payroll.get('/api/payroll/runs?period=2026-10')
    expect(hidden.status, hidden.text).toBe(200)
    expect(hidden.body.rows).toEqual([])
  })

  it('C-1 rep reads/approves its client and cannot read/act on a second client', async () => {
    await catalog()
    const own = await seedRoutingWorld(app, ['2026-09-01'], { n: 1, clientFinal: true })
    const otherOrg = await seedOrgFixture({ n: 2 })
    const otherChain = await seedChainFixture({ n: 2, scopeKind: 'client', scopeRef: otherOrg.clientId, clientApprovalEnabled: true,
      stations: [{ sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' }, { sequence: 2, stationKind: 'client_rep', roleCode: 'external_client_rep' }] })
    const otherSheet = await seedDailySheetFixture({ departmentId: otherOrg.openDepartmentId, siteId: otherOrg.siteId, sheetDate: '2026-09-01' })
    const sign = await own.preparer.agent.post(`/api/daily-sheets/${own.sheets[0]!.id}/sign`).send({ signed_by: null, note: null, route: [own.final.id] })
    expect(sign.status, sign.text).toBe(200)
    const ids = await seedQaUsers(qaOrg(own.org))
    expect(ids.client).toBeTypeOf('string')
    const rep = app.anonymous()
    const login = await rep.post('/api/auth/login').send({ login: 'QA-CLIENT', password: process.env.QA_SEED_PASSWORD, realm: 'external' })
    expect([200, 201], login.text).toContain(login.status)
    const read = await rep.get(`/api/portal/client/sheets/daily?department_id=${own.org.openDepartmentId}&date=2026-09-01`)
    expect(read.status, read.text).toBe(200)
    expect(read.body.sheets.map((row: { daily_sheet_id: string }) => row.daily_sheet_id)).toEqual([own.sheets[0]!.id])
    const denied = await rep.get(`/api/portal/client/sheets/daily?department_id=${otherOrg.openDepartmentId}&date=2026-09-01`)
    expect([403, 404], denied.text).toContain(denied.status)
    const foreignAct = await rep.post(`/api/approvals/${otherChain.stations[1]!.id}/act`).send({ subject_kind: 'daily_sheet', subject_ref: otherSheet.id, decision: 'approve', route: [] })
    expect([403, 404], foreignAct.text).toContain(foreignAct.status)
    const ownAct = await rep.post(`/api/approvals/${own.final.id}/act`).send({ subject_kind: 'daily_sheet', subject_ref: own.sheets[0]!.id, decision: 'approve', route: [] })
    expect(ownAct.status, ownAct.text).toBe(200)
  })

  it('reconciles only QA accounts and preserves unrelated users/permissions on rerun', async () => {
    await catalog()
    const first = await seedOrgFixture({ n: 1 })
    const next = await seedOrgFixture({ n: 2 })
    const unrelated = await seedUser({ login: 'existing-real-user', scopes: [{ kind: 'legal_entity', ref: first.legalEntityId }] })
    const baseline = await ownerPool().query('SELECT * FROM data_scope WHERE user_account_id=$1', [unrelated.id])
    const permissions = await ownerPool().query('SELECT count(*)::int AS n FROM role_permission')
    const ids = await seedQaUsers(qaOrg(first))
    expect(await seedQaUsers(qaOrg(first))).toEqual(ids)
    const changed = await seedQaUsers(qaOrg(next))
    expect(changed).toEqual(ids)
    const active = await ownerPool().query('SELECT scope_kind,scope_ref FROM data_scope WHERE user_account_id=$1 AND withdrawn_at IS NULL ORDER BY scope_kind', [ids.supervisor])
    expect(active.rows).toEqual([{ scope_kind: 'department', scope_ref: next.openDepartmentId }, { scope_kind: 'legal_entity', scope_ref: next.legalEntityId }])
    expect((await ownerPool().query('SELECT * FROM data_scope WHERE user_account_id=$1', [unrelated.id])).rows).toEqual(baseline.rows)
    expect((await ownerPool().query('SELECT count(*)::int AS n FROM role_permission')).rows).toEqual(permissions.rows)
  })

  it('refuses mismatched DB guards and mixed organization IDs before any writes', async () => {
    await catalog()
    const first = await seedOrgFixture({ n: 1 })
    const other = await seedOrgFixture({ n: 2 })
    const prior = process.env.QA_EXPECTED_DB
    try {
      process.env.QA_EXPECTED_DB = 'tajwal_fresh'
      await expect(seedQaUsers(qaOrg(first))).rejects.toThrow('dedicated')
    } finally {
      if (prior === undefined) delete process.env.QA_EXPECTED_DB
      else process.env.QA_EXPECTED_DB = prior
    }
    await expect(seedQaUsers({ ...qaOrg(first), siteId: other.siteId })).rejects.toThrow('hierarchy')
    expect((await ownerPool().query("SELECT id FROM user_account WHERE created_by='qa-seed'")).rows).toEqual([])
  })

})
