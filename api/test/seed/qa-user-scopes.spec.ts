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

  it('QA seeding ensures product reason vocabularies and is idempotent on rerun', async () => {
    await catalog()
    const org = await seedOrgFixture({ n: 91 })
    const { rows: databaseRows } = await ownerPool().query<{ name: string }>('SELECT current_database() AS name')
    const priorExpectedDb = process.env.QA_EXPECTED_DB
    const priorPassword = process.env.QA_SEED_PASSWORD
    process.env.QA_EXPECTED_DB = databaseRows[0]!.name
    process.env.QA_SEED_PASSWORD = 'qa-reason-vocabulary-spec-password'
    const manifest = { ...qaOrg(org), prefix: 'QA-GF-MISC-REASON-CODES' }
    const readVocabulary = async () => {
      const { rows } = await ownerPool().query<{ domain: string; name_ar: string }>(
        `SELECT domain, name_ar FROM reason_code
          WHERE legal_entity_id = default_legal_entity_id()
            AND ((domain = 'identity_merge' AND name_ar = 'ملفان لشخص واحد — نفس الرقم الوطني')
              OR (domain = 'payroll' AND name_ar = 'إعادة فتح شهر مقفل')
              OR (domain = 'workflow' AND name_ar = 'الساعات لا تطابق كشف الموقع')
              OR (domain = 'close' AND name_ar = 'إعادة فتح شهر مقفل'))
          ORDER BY domain, name_ar`,
      )
      return rows
    }
    const readOtherProductVocabularies = async () => {
      const { rows: base } = await ownerPool().query<{ id: string; name_ar: string }>(
        `SELECT id, name_ar FROM reason_code
          WHERE legal_entity_id = default_legal_entity_id() AND domain = 'attendance_correction'
          ORDER BY id`,
      )
      const { rows: reserved } = await ownerPool().query<{ system_key: string }>(
        `SELECT system_key FROM reason_code
          WHERE legal_entity_id = default_legal_entity_id() AND system_key LIKE 'migration.%'
          ORDER BY system_key`,
      )
      return { base, reserved }
    }
    try {
      const first = await seedQaUsers(manifest)
      const afterFirst = await readVocabulary()
      const otherAfterFirst = await readOtherProductVocabularies()
      const second = await seedQaUsers(manifest)
      const afterSecond = await readVocabulary()
      const otherAfterSecond = await readOtherProductVocabularies()
      expect(afterFirst).toEqual([
        { domain: 'close', name_ar: 'إعادة فتح شهر مقفل' },
        { domain: 'identity_merge', name_ar: 'ملفان لشخص واحد — نفس الرقم الوطني' },
        { domain: 'payroll', name_ar: 'إعادة فتح شهر مقفل' },
        { domain: 'workflow', name_ar: 'الساعات لا تطابق كشف الموقع' },
      ])
      expect(otherAfterFirst.base.length).toBeGreaterThan(0)
      expect(otherAfterFirst.reserved).toContainEqual({ system_key: 'migration.opening_post' })
      expect(second).toEqual(first)
      expect(afterSecond).toEqual(afterFirst)
      expect(otherAfterSecond).toEqual(otherAfterFirst)
    } finally {
      if (priorExpectedDb === undefined) delete process.env.QA_EXPECTED_DB
      else process.env.QA_EXPECTED_DB = priorExpectedDb
      if (priorPassword === undefined) delete process.env.QA_SEED_PASSWORD
      else process.env.QA_SEED_PASSWORD = priorPassword
    }
  })

  it('keeps the composite department-only by default and explicitly opts into entity scope for dual-access QA', async () => {
    await catalog()
    const org = await seedOrgFixture({ n: 1 })
    const otherDepartment = await seedRoutingWorld(app, ['2026-09-10'], { n: 2 })
    expect(otherDepartment.org.legalEntityId).toBe(org.legalEntityId)
    expect(otherDepartment.org.openDepartmentId).not.toBe(org.openDepartmentId)
    const prefix = 'QA-G29-COMPOSITE'

    await expect(seedQaUsers({ ...qaOrg(org), prefix: 'QA-G29-INVALID', compositeEntityScope: true }))
      .rejects.toThrow('requires the hr_site_supervisor composite persona')

    const ids = await seedQaUsers({ ...qaOrg(org), prefix, compositePersonas: ['hr_site_supervisor', 'department_head'] })

    expect(Object.keys(ids).sort()).toEqual(['client', 'department_head', 'hr', 'hr_supervisor', 'payroll', 'supervisor'])
    const compositeId = ids.hr_supervisor!
    const headId = ids.department_head!
    const auth = await (await app.as(compositeId)).get('/api/auth/me')
    expect(auth.status, auth.text).toBe(200)
    expect([...auth.body.roles].sort()).toEqual(['hr', 'site_supervisor'])
    expect(auth.body.permissions).toContain('attendance.attendance_record.manage')
    expect(auth.body.permissions).toContain('attendance.punch.manage')
    expect(auth.body.permissions).not.toContain('iam.users.grant_role')
    const entityOnlyHrRead = await (await app.as(ids.hr!)).get(`/api/persons/${otherDepartment.person.id}`)
    expect(entityOnlyHrRead.status, entityOnlyHrRead.text).toBe(200)
    const strictCrossDepartmentRead = await (await app.as(compositeId)).get(`/api/persons/${otherDepartment.person.id}`)
    expect([403, 404], strictCrossDepartmentRead.text).toContain(strictCrossDepartmentRead.status)

    const roles = await ownerPool().query<{ code: string }>(
      `SELECT r.code FROM user_role ur JOIN role r ON r.id=ur.role_id
       WHERE ur.user_account_id=$1 AND ur.withdrawn_at IS NULL ORDER BY r.code`, [compositeId],
    )
    expect(roles.rows).toEqual([{ code: 'hr' }, { code: 'site_supervisor' }])
    const scopes = await ownerPool().query<{ scope_kind: string; scope_ref: string }>(
      'SELECT scope_kind,scope_ref FROM data_scope WHERE user_account_id=$1 AND withdrawn_at IS NULL ORDER BY scope_kind', [compositeId],
    )
    expect(scopes.rows).toEqual([{ scope_kind: 'department', scope_ref: org.openDepartmentId }])

    const entityScopedIds = await seedQaUsers({
      ...qaOrg(org), prefix,
      compositePersonas: ['hr_site_supervisor', 'department_head'],
      compositeEntityScope: true,
    })
    expect(entityScopedIds).toEqual(ids)
    const entityScopedAuth = await (await app.as(compositeId)).get('/api/auth/me')
    expect(entityScopedAuth.status, entityScopedAuth.text).toBe(200)
    expect(entityScopedAuth.body.scopes).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'legal_entity', ref: org.legalEntityId }),
      expect.objectContaining({ kind: 'department', ref: org.openDepartmentId }),
    ]))
    const entityScopeRows = await ownerPool().query<{ scope_kind: string; scope_ref: string }>(
      'SELECT scope_kind,scope_ref FROM data_scope WHERE user_account_id=$1 AND withdrawn_at IS NULL ORDER BY scope_kind', [compositeId],
    )
    expect(entityScopeRows.rows).toEqual([
      { scope_kind: 'department', scope_ref: org.openDepartmentId },
      { scope_kind: 'legal_entity', scope_ref: org.legalEntityId },
    ])
    const crossDepartmentRead = await (await app.as(compositeId)).get(`/api/persons/${otherDepartment.person.id}`)
    // Person reads intersect the entity bound with contract-level grants. The
    // entity scope does not erase this composite's department-level person filter.
    expect([403, 404], crossDepartmentRead.text).toContain(crossDepartmentRead.status)

    // Generic approval authorization accepts any matching scope dimension. This
    // demonstrates that the opt-in entity grant also reaches an in-entity station
    // outside the selected department; it is not a read-only grant.
    const crossDepartmentSign = await (await app.as(compositeId))
      .post(`/api/daily-sheets/${otherDepartment.sheets[0]!.id}/sign`)
      .send({ signed_by: null, note: null, route: [otherDepartment.final.id] })
    expect(crossDepartmentSign.status, crossDepartmentSign.text).toBe(200)
    expect(crossDepartmentSign.body.supervisor_signed_by).toBe(compositeId)

    const optInHeadScopes = await ownerPool().query<{ scope_kind: string; scope_ref: string }>(
      'SELECT scope_kind,scope_ref FROM data_scope WHERE user_account_id=$1 AND withdrawn_at IS NULL ORDER BY scope_kind', [headId],
    )
    expect(optInHeadScopes.rows).toEqual([{ scope_kind: 'department', scope_ref: org.openDepartmentId }])
    const headAuth = await (await app.as(headId)).get('/api/auth/me')
    expect(headAuth.status, headAuth.text).toBe(200)
    expect(headAuth.body.roles).toEqual(['department_head'])
    expect(headAuth.body.permissions).toContain('attendance.attendance_record.manage')
    expect(headAuth.body.permissions).toContain('workflow.approval.act')
    expect(headAuth.body.permissions).not.toContain('iam.users.grant_role')
    const headRoles = await ownerPool().query<{ code: string }>(
      `SELECT r.code FROM user_role ur JOIN role r ON r.id=ur.role_id
       WHERE ur.user_account_id=$1 AND ur.withdrawn_at IS NULL ORDER BY r.code`, [headId],
    )
    expect(headRoles.rows).toEqual([{ code: 'department_head' }])
    const headScopes = await ownerPool().query<{ scope_kind: string; scope_ref: string }>(
      'SELECT scope_kind,scope_ref FROM data_scope WHERE user_account_id=$1 AND withdrawn_at IS NULL ORDER BY scope_kind', [headId],
    )
    expect(headScopes.rows).toEqual([
      { scope_kind: 'department', scope_ref: org.openDepartmentId },
    ])

    const defaults = await seedQaUsers({ ...qaOrg(org), prefix })
    expect(defaults).toEqual({ hr: ids.hr, payroll: ids.payroll, supervisor: ids.supervisor, client: ids.client })
    const retired = await ownerPool().query<{ status: string; deactivation_reason: string }>(
      'SELECT status,deactivation_reason FROM user_account WHERE id = ANY($1::text[]) ORDER BY id', [[compositeId, headId]],
    )
    expect(retired.rows).toHaveLength(2)
    expect(retired.rows.every((row) => row.status === 'deactivated' && row.deactivation_reason === 'Optional QA composite persona omitted from seed manifest')).toBe(true)
    for (const accountId of [compositeId, headId]) {
      expect((await ownerPool().query('SELECT id FROM user_role WHERE user_account_id=$1 AND withdrawn_at IS NULL', [accountId])).rows).toEqual([])
      expect((await ownerPool().query('SELECT id FROM data_scope WHERE user_account_id=$1 AND withdrawn_at IS NULL', [accountId])).rows).toEqual([])
      expect((await ownerPool().query('SELECT id FROM session WHERE user_account_id=$1 AND revoked_at IS NULL', [accountId])).rows).toEqual([])
    }

    const restored = await seedQaUsers({ ...qaOrg(org), prefix, compositePersonas: ['hr_site_supervisor', 'department_head'] })
    expect(restored.hr_supervisor).toBe(compositeId)
    expect(restored.department_head).toBe(headId)
    const active = await ownerPool().query<{ status: string; deactivated_at: string | null; deactivation_reason: string | null }>(
      'SELECT status,deactivated_at,deactivation_reason FROM user_account WHERE id=$1', [compositeId],
    )
    expect(active.rows).toEqual([{ status: 'active', deactivated_at: null, deactivation_reason: null }])
    expect((await ownerPool().query('SELECT id FROM user_role WHERE user_account_id=$1 AND withdrawn_at IS NULL', [compositeId])).rows).toHaveLength(2)
    expect((await ownerPool().query('SELECT id FROM user_role WHERE user_account_id=$1 AND withdrawn_at IS NULL', [headId])).rows).toHaveLength(1)
    const restoredScopes = await ownerPool().query<{ scope_kind: string; scope_ref: string }>(
      'SELECT scope_kind,scope_ref FROM data_scope WHERE user_account_id=$1 AND withdrawn_at IS NULL ORDER BY scope_kind', [compositeId],
    )
    expect(restoredScopes.rows).toEqual([{ scope_kind: 'department', scope_ref: org.openDepartmentId }])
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
