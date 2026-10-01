import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { allowedPermissions, fieldRowsFor, type RoleCode } from '../../authz/matrix.js'
import { fixtureId, seedFieldVisibility, seedUser } from '../../fixtures/p0/index.js'
import {
  defaultLegalEntityId,
  seedContractFixture,
  seedOrgFixture,
  seedPersonFixture,
  type OrgFixture,
} from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/** PD-620 supersedes the phase-1 read-audit gate: person list and detail reads leave no audit_event. */

// ------------------------------------------------------------------ the world

/** Three people, so the list has something to count and something to name. */
const POPULATION = 3

type World = {
  org: OrgFixture
  /** The man whose file is read. Also the person `ownAccount` belongs to. */
  subjectPersonId: string
  otherPersonId: string
  personIds: string[]
  supervisorId: string
  /** A `user_account` with `person_id` = the subject: the man himself, logged in. */
  ownAccountId: string
  superAdminId: string
}

/**
 * A staff account holding one role's real matrix permissions and its field-visibility rows.
 *
 * Not `app.asStaff()`: that grants every permission in the catalogue, which can never
 * prove an authorisation or a projection. The explicit `n` keeps the account ids — and so
 * the session ids `seedSession` derives from their last four characters — distinct.
 */
async function seedActor(login: string, role: RoleCode, n: number): Promise<string> {
  const seeded = await seedUser({
    id: fixtureId(`USER${login.replaceAll(/[^0-9A-Za-z]/g, '').slice(0, 8)}`, n),
    login,
    realm: 'staff',
    roles: [{ code: role, permissions: [...allowedPermissions(role)] }],
    scopes: [{ kind: 'legal_entity', ref: await defaultLegalEntityId() }],
  })
  const roleId = seeded.roleIds[0]
  if (!roleId) throw new Error(`no role id seeded for ${role}`)
  await seedFieldVisibility(
    fieldRowsFor(role).map((row) => ({
      roleId,
      entity: row.entity,
      field: row.field,
      visibility: row.expect,
    })),
  )
  return seeded.id
}

/** Seeded per TEST: `api/test/setup.ts` truncates in a `beforeEach`, not a `beforeAll`. */
async function seedWorld(): Promise<World> {
  const org = await seedOrgFixture()
  const personIds: string[] = []
  for (let n = 1; n <= POPULATION; n += 1) {
    const person = await seedPersonFixture({
      n,
      nationalId: `9940000${String(n).padStart(3, '0')}`,
    })
    await seedContractFixture({
      id: fixtureId('EMPCR', n),
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      isPrimary: true,
    })
    personIds.push(person.id)
  }

  const subjectPersonId = personIds[0]
  const otherPersonId = personIds[1]
  if (!subjectPersonId || !otherPersonId) throw new Error('the fixture seeded too few persons')

  const supervisorId = await seedActor('supervisor-reads', 'site_supervisor', 3)
  const ownAccountId = await seedActor('own-account', 'site_supervisor', 4)
  const superAdminId = await seedActor('root-reads', 'super_admin', 5)

  // The man himself, logged in. `user_account.person_id` gained its foreign key in
  // migration 0105, which is what makes "is this reader the subject?" a join and not a
  // convention.
  await ownerPool().query('UPDATE user_account SET person_id = $2 WHERE id = $1', [
    ownAccountId,
    subjectPersonId,
  ])

  return {
    org,
    subjectPersonId,
    otherPersonId,
    personIds,
    supervisorId,
    ownAccountId,
    superAdminId,
  }
}

type ReadEvent = { id: string }

async function readEvents(): Promise<ReadEvent[]> {
  const { rows } = await ownerPool().query<ReadEvent>(
    `SELECT id FROM audit_event WHERE action = 'read' AND entity_type = 'person'`,
  )
  return rows
}

describe('PD-620 · person reads do not write audit events', () => {
  let app: TestApp
  let world: World

  beforeEach(async () => {
    world = await seedWorld()
    app = await createTestApp()
  })

  afterEach(async () => {
    await app?.close()
  })

  it('a supervisor opening a person file twice writes no read audit', async () => {
    const supervisor = await app.as(world.supervisorId)
    expect(await readEvents()).toHaveLength(0)
    expect((await supervisor.get(`/api/persons/${world.subjectPersonId}`)).status).toBe(200)
    expect((await supervisor.get(`/api/persons/${world.subjectPersonId}`)).status).toBe(200)
    expect(await readEvents()).toHaveLength(0)
  })

  it('the subject, another-person reader, and super admin leave no read audit', async () => {
    const own = await app.as(world.ownAccountId)
    const root = await app.as(world.superAdminId)
    expect((await own.get(`/api/persons/${world.subjectPersonId}`)).status).toBe(200)
    expect((await own.get(`/api/persons/${world.otherPersonId}`)).status).toBe(200)
    expect((await root.get(`/api/persons/${world.subjectPersonId}`)).status).toBe(200)
    expect(await readEvents()).toHaveLength(0)
  })

  it('full and paged person lists return rows without a read audit', async () => {
    const supervisor = await app.as(world.supervisorId)
    const full = await supervisor.get('/api/persons')
    expect(full.status, full.text).toBe(200)
    expect(full.body.rows).toHaveLength(POPULATION)
    const page = await supervisor.get('/api/persons').query({ limit: 1 })
    expect(page.status, page.text).toBe(200)
    expect(page.body.rows).toHaveLength(1)
    expect(page.body.total_row_count).toBe(POPULATION)
    expect(await readEvents()).toHaveLength(0)
  })

  it('contracts, allowances, onboarding and merge reads write no audit event', async () => {
    const { agent } = await app.asStaff()
    const contractId = fixtureId('EMPCR', 1)
    const nameResult = await ownerPool().query<{ name_ar: string }>(
      'SELECT name_ar FROM person WHERE id = $1', [world.subjectPersonId],
    )
    const nameAr = nameResult.rows[0]?.name_ar
    expect(nameAr).toBeDefined()

    expect((await agent.get(`/api/persons/${world.subjectPersonId}/contracts`)).status).toBe(200)
    expect((await agent.get(`/api/contracts/${contractId}/allowances`)).status).toBe(200)
    expect((await agent.get('/api/onboarding/candidates').query({ name_ar: nameAr })).status).toBe(200)
    expect((await agent.get('/api/identity/merge-candidates')).status).toBe(200)
    expect((await agent.post('/api/persons/merge/preview').send({
      a: world.subjectPersonId,
      b: world.otherPersonId,
      survivor: world.subjectPersonId,
    })).status).toBe(200)

    const { rows } = await ownerPool().query<{ id: string }>(
      "SELECT id FROM audit_event WHERE action = 'read'",
    )
    expect(rows).toHaveLength(0)
  })
})
