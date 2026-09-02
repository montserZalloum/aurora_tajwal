import type { Agent } from 'supertest'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createAuditWriter } from '../../../src/kernel/audit/index.js'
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

/**
 * Phase-1 exit gate, `gate.md` §2 row `gates/p1/audited-reads.spec.ts` (PRD §7.3;
 * phase-1 spec §2.7):
 *
 *   "`GET /persons/{id}` by a `site_supervisor` writes `audit_event(action = read,
 *    entity_type = person)`; by the person's own account writes none; the E-1 list writes
 *    one event with the id set"
 *
 * ## Why reads are audited at all
 *
 * Almost nothing is audited on read, and person data is the exception on purpose. PRD
 * §7.3 puts it plainly: this is the surface that decides who may look at a man's national
 * ID, and the only control that survives a determined insider is the one that says
 * afterwards who looked. `audit_event` is partitioned from day one (migration 0007's own
 * comment) precisely because read events are expected to be the bulk of the table.
 *
 * ## The three clauses are three different mistakes
 *
 *   **A supervisor's read is recorded.** Without it the control does not exist.
 *   **A man reading his own file is not.** §2.7 exempts the subject himself (and
 *     `super_admin`). Logging it would fill the table with the one read nobody will ever
 *     investigate, and a log that is mostly noise is a log nobody opens — which is how the
 *     supervisor's read stops being visible too. The exemption is about the SUBJECT, not
 *     about the account: the same account reading somebody ELSE's file is audited, and
 *     that pair of assertions is what stops "audit only when the ids differ" being
 *     implemented as "audit nothing for this user".
 *   **A list is one event, not one per row.** E-1 lists 240 people. One event per row
 *     makes the day's log 240 entries long and the supervisor's single suspicious read
 *     unfindable inside it — a read trail that cannot be read is not a read trail.
 *
 * §2.7 extends the same rule to `/persons/{id}/contracts`, `/disbursement` and
 * `/documents`. Those routes belong to the contract and document lanes (P1-T06, P1-T10)
 * and are asserted with them; this file covers the two paths `gate.md` names, which are
 * the two P1-T05 owns.
 *
 * Red until P1-T05 wires `GET /persons` and `GET /persons/{id}` and audits them. The
 * `audit_event` writer itself is phase 0's and is live, so a failure here is the missing
 * READ PATH and never a missing spine.
 */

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

type ReadEvent = {
  actor_id: string | null
  realm: string | null
  entity_type: string
  entity_id: string | null
  action: string
  after: Record<string, unknown> | null
}

/** Every `read` event over `person`, oldest first. The whole trail, so counts are exact. */
async function readEvents(): Promise<ReadEvent[]> {
  const { rows } = await ownerPool().query<ReadEvent>(
    `SELECT actor_id, realm, entity_type, entity_id, action, after
       FROM audit_event
      WHERE action = 'read' AND entity_type = 'person'
      ORDER BY at, id`,
  )
  return rows
}

describe('§7.3 · a read of a person is a recorded act', () => {
  let app: TestApp
  let world: World
  let supervisor: Agent

  beforeEach(async () => {
    world = await seedWorld()
    app = await createTestApp()
    supervisor = await app.as(world.supervisorId)
  })

  afterEach(async () => {
    await app?.close()
  })

  it('writes audit_event(action = read, entity_type = person) naming file and reader', async () => {
    expect(await readEvents(), 'nothing is recorded before anything is read').toHaveLength(0)

    const response = await supervisor.get(`/api/persons/${world.subjectPersonId}`)
    expect(response.status, response.text).toBe(200)

    const events = await readEvents()
    expect(events).toHaveLength(1)
    expect(events[0]?.entity_type).toBe('person')
    expect(events[0]?.action).toBe('read')
    // The file that was opened, not the account that opened it: an event whose entity_id
    // is the actor answers «did he read anything» and never «who read HIS file».
    expect(events[0]?.entity_id).toBe(world.subjectPersonId)
    expect(events[0]?.actor_id).toBe(world.supervisorId)
    expect(events[0]?.realm).toBe('staff')
  })

  it('records one event per request, not one per session', async () => {
    // Two openings of the same file are two facts. A body that deduplicates — per session,
    // per day, per (actor, entity) — turns "he opened it eleven times that week" into "he
    // opened it", which is the sentence that stops being evidence.
    await supervisor.get(`/api/persons/${world.subjectPersonId}`)
    await supervisor.get(`/api/persons/${world.subjectPersonId}`)

    expect(await readEvents()).toHaveLength(2)
  })

  it('is queryable through the audit spine the A-13 screen reads', async () => {
    // The event has to land where anyone would look for it. `AuditWriter.query` is phase
    // 0's and is live today, so this asserts the read path writes into the same table with
    // the same entity naming — not into a second log of its own.
    await supervisor.get(`/api/persons/${world.subjectPersonId}`)

    const found = await createAuditWriter().query({
      entityType: 'person',
      entityId: world.subjectPersonId,
    })
    expect(found.total_row_count).toBe(1)
    expect(found.rows[0]?.action).toBe('read')
  })
})

describe('§7.3 · the subject reading his own file is not audited', () => {
  let app: TestApp
  let world: World

  beforeEach(async () => {
    world = await seedWorld()
    app = await createTestApp()
  })

  afterEach(async () => {
    await app?.close()
  })

  it('writes nothing when the account IS the person', async () => {
    const own = await app.as(world.ownAccountId)

    const response = await own.get(`/api/persons/${world.subjectPersonId}`)
    // Not audited is not the same as not allowed: he may read his own file, and the
    // exemption is about what the log is for, not about what he may see.
    expect(response.status, response.text).toBe(200)
    expect(await readEvents()).toHaveLength(0)
  })

  it('audits the SAME account reading somebody else', async () => {
    // The assertion that makes the one above safe. "Skip the audit when the reader is the
    // subject" and "skip the audit for this account" are one line apart in the
    // implementation and a whole control apart in effect.
    const own = await app.as(world.ownAccountId)

    await own.get(`/api/persons/${world.otherPersonId}`)

    const events = await readEvents()
    expect(events).toHaveLength(1)
    expect(events[0]?.entity_id).toBe(world.otherPersonId)
    expect(events[0]?.actor_id).toBe(world.ownAccountId)
  })

  it('writes nothing for super_admin', async () => {
    // §2.7's second exemption, stated in `PersonService.get`'s own docstring: "audited for
    // every actor who is not the person himself and not `super_admin`". The role that can
    // already read the whole estate would otherwise generate most of the table's rows and
    // drown the reads anybody would investigate.
    const root = await app.as(world.superAdminId)

    expect((await root.get(`/api/persons/${world.subjectPersonId}`)).status).toBe(200)
    expect(await readEvents()).toHaveLength(0)
  })
})

describe('E-1 · the list is ONE event carrying the ids it returned', () => {
  let app: TestApp
  let world: World
  let supervisor: Agent

  beforeEach(async () => {
    world = await seedWorld()
    app = await createTestApp()
    supervisor = await app.as(world.supervisorId)
  })

  afterEach(async () => {
    await app?.close()
  })

  it('writes exactly one event however many rows come back', async () => {
    const response = await supervisor.get('/api/persons')
    expect(response.status, response.text).toBe(200)
    const body = response.body as { rows: Array<{ id: string }>; total_row_count: number }
    expect(body.rows, 'the fixture must return more than one row, or this proves nothing')
      .toHaveLength(POPULATION)

    expect(await readEvents(), 'one event for a list of three').toHaveLength(1)
  })

  it('carries every returned id in `after`', async () => {
    // "One event per request with the id set in `after`" (§2.7). Without the ids the event
    // says only that somebody listed people, which is true of every session all day; with
    // them it answers the question actually asked afterwards — «whose records did this
    // account see?».
    //
    // Asserted by containment rather than against one key name: the shape of `after` is the
    // implementer's to choose, and the fact that must be in it is not.
    const response = await supervisor.get('/api/persons')
    expect(response.status, response.text).toBe(200)
    const body = response.body as { rows: Array<{ id: string }> }
    const returned = body.rows.map((row) => row.id)

    const events = await readEvents()
    expect(events).toHaveLength(1)
    expect(events[0]?.after, 'an event with no `after` names nobody').not.toBeNull()
    const recorded = JSON.stringify(events[0]?.after)
    for (const id of returned) {
      expect(recorded, `${id} was returned and must be in the event`).toContain(id)
    }
    expect(returned).toHaveLength(POPULATION)
  })

  it('records the page it actually returned, not the whole filtered set', async () => {
    // `total_row_count` spans the set and the event spans the PAGE, and they are different
    // facts: the count is what the screen shows, the event is what the person saw. An event
    // listing ids the response never returned is a log that accuses somebody of a read
    // they did not make.
    const response = await supervisor.get('/api/persons').query({ limit: 1 })
    expect(response.status, response.text).toBe(200)
    const body = response.body as { rows: Array<{ id: string }>; total_row_count: number }
    expect(body.rows).toHaveLength(1)
    expect(body.total_row_count).toBe(POPULATION)

    const events = await readEvents()
    expect(events).toHaveLength(1)
    const recorded = JSON.stringify(events[0]?.after)
    const shown = body.rows[0]?.id
    expect(shown).toBeDefined()
    expect(recorded).toContain(shown)
    for (const unseen of world.personIds.filter((id) => id !== shown)) {
      expect(recorded, 'an id the page did not return is not in the event').not.toContain(unseen)
    }
  })
})
