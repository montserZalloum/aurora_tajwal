import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { Agent, Response } from 'supertest'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createPersonService } from '../../../src/kernel/identity/index.js'
import {
  buildScopeContext,
  createAuthService,
  MASKED_VALUE,
  type Principal,
  type ScopeContext,
} from '../../../src/kernel/iam/index.js'
import { today } from '../../../src/platform/time.js'
import { allowedPermissions, fieldRowsFor, PERMISSIONS } from '../../authz/matrix.js'
import { fixtureId, seedFieldVisibility, seedUser } from '../../fixtures/p0/index.js'
import {
  defaultLegalEntityId,
  externalAgent,
  seedContractFixture,
  seedExternalRepFixture,
  seedOrgFixture,
  seedPersonFixture,
  type ExternalRepFixture,
  type OrgFixture,
  type PersonFixture,
} from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * Phase-1 exit gate, `gate.md` §2 row `gates/p1/scoped-external-rep.spec.ts` (PRD §7.3):
 *
 *   "an external rep with scope `client = CL-02` gets only CL-02 persons from
 *    `GET /persons`, `total_row_count` computed within scope, `person.national_id` hidden
 *    (not masked), and a read event per request; the same rep cannot call any staff
 *    endpoint even after a staff `user_role` row is inserted directly"
 *
 * PRD §8.5 names this exact surface: "the surface that decides whether a client rep can
 * see another client's national IDs", and records that v1.0 "listed the controls without
 * a single test behind any of them". This file is that test, and it is four independent
 * mechanisms stacked, each of which fails safe on its own:
 *
 *   the REALM decides which permission codes are reachable at all (`can()`, phase 0);
 *   the DATA SCOPE decides which rows (`scoped()`, and the count that follows it);
 *   FIELD VISIBILITY decides which columns (`project()`, server-side);
 *   the AUDIT records that the read happened.
 *
 * ## Two traps this file is written around
 *
 * **The count.** A scoped list whose `total_row_count` is the estate's is a leak with a
 * number on it — the rep learns how many people Tajwal employs elsewhere. So the fixture
 * deliberately seeds persons OUTSIDE the rep's client and asserts the two counts DIFFER.
 * A count taken over a population that is entirely in scope proves nothing at all.
 *
 * **Hidden is not masked (PD-26).** A masked field comes back as the bullet string with
 * its name in `_masked`; a hidden field's KEY IS ABSENT and it is named nowhere, because
 * a null — or a `_masked` entry — would still confirm that Tajwal holds a national id for
 * this man. Both are asserted here, side by side, on the same person: the supervisor sees
 * «•••», the rep does not see the key.
 *
 * ## The permission that authorises the rep is `portals.person.read` (PD-34)
 *
 * `EXTERNAL_PERMISSION_MODULES` in `src/kernel/iam/index.ts` is `{ 'portals' }` and
 * `permissionRealm()` derives a code's realm from its MODULE, so `identity.person.read`
 * can never be satisfied by an external session however the matrix is written. `GET
 * /persons` therefore accepts either code. The last describe block pins that law directly,
 * and it is GREEN today — phase 0 landed `can()`. It is here because the gate row's last
 * clause is only meaningful if the reason it holds is the realm and not the grid.
 *
 * Red until P1-T05 (`createPersonService`) and P1-T09 (the permission guard on the staff
 * endpoints). The `it`s that are green today say so in their own comments.
 */

// ------------------------------------------------------------------ the world
//
// Golden counts, stated here rather than measured: a count the implementation computed is
// not evidence about the implementation.

/** Persons holding a live contract at the rep's own client. */
const IN_SCOPE_PERSONS = 3

/** Persons at ANOTHER client entirely. The rep must not see them, or count them. */
const OUT_OF_SCOPE_PERSONS = 2

/**
 * One person with no contract anywhere. He is in nobody's client scope and still in the
 * estate: FR-EMP-8 creates the person first and the contract second, so a list that only
 * shows people who hold one makes every newly approved onboarding record vanish until HR
 * gets round to the contract. He widens the gap between the two counts by one.
 */
const UNASSIGNED_PERSONS = 1

/** What a staff account with a legal-entity scope sees. */
const ESTATE_PERSONS = IN_SCOPE_PERSONS + OUT_OF_SCOPE_PERSONS + UNASSIGNED_PERSONS

/**
 * One seeded man as the job-number cases need him: his id AND the master job number the
 * fixture gave him, carried together so a case that asks for the SAME man by both keys
 * cannot silently drift onto two different people.
 *
 * `PersonFixture.masterJobNumber` is `string | null` because FR-EMP-8 withholds the
 * number from a DRAFT person until HR approves him. Nobody in this world is a draft, so a
 * null here is a broken fixture rather than a case to handle, and it fails loudly instead
 * of reaching the route as the literal text `null`.
 */
type Man = { id: string; jobNumber: string }

function manOf(person: PersonFixture | undefined): Man {
  if (!person?.masterJobNumber) throw new Error('seedWorld seeded a person with no job number')
  return { id: person.id, jobNumber: person.masterJobNumber }
}

type World = {
  repOrg: OrgFixture
  otherOrg: OrgFixture
  rep: ExternalRepFixture
  inScopePersonIds: string[]
  outOfScopePersonIds: string[]
  /** One man on each side of the boundary, by both of his keys. */
  inScopeMan: Man
  outOfScopeMan: Man
  unassignedPersonId: string
}

/**
 * Two clients, six people, one rep scoped to the first client.
 *
 * Seeded inside `beforeEach` because truncation is per TEST (`api/test/setup.ts`): a
 * `beforeAll` world is gone before the first `it` runs.
 */
async function seedWorld(): Promise<World> {
  const repOrg = await seedOrgFixture({ n: 1 })
  const otherOrg = await seedOrgFixture({ n: 2 })

  const inScope: PersonFixture[] = []
  for (let n = 1; n <= IN_SCOPE_PERSONS; n += 1) {
    const person = await seedPersonFixture({
      n,
      nationalId: `9910000${String(n).padStart(3, '0')}`,
    })
    await seedContractFixture({
      id: fixtureId('EMPCA', n),
      personId: person.id,
      siteId: repOrg.siteId,
      departmentId: repOrg.openDepartmentId,
      isPrimary: true,
    })
    inScope.push(person)
  }

  const outOfScope: PersonFixture[] = []
  for (let n = 1; n <= OUT_OF_SCOPE_PERSONS; n += 1) {
    const person = await seedPersonFixture({
      n: 20 + n,
      nationalId: `9920000${String(n).padStart(3, '0')}`,
    })
    await seedContractFixture({
      id: fixtureId('EMPCB', n),
      personId: person.id,
      siteId: otherOrg.siteId,
      departmentId: otherOrg.openDepartmentId,
      isPrimary: true,
    })
    outOfScope.push(person)
  }

  const unassigned = await seedPersonFixture({ n: 40, nationalId: '9930000001' })
  const rep = await seedExternalRepFixture({ clientId: repOrg.clientId })

  return {
    repOrg,
    otherOrg,
    rep,
    inScopePersonIds: inScope.map((person) => person.id),
    outOfScopePersonIds: outOfScope.map((person) => person.id),
    inScopeMan: manOf(inScope[0]),
    outOfScopeMan: manOf(outOfScope[0]),
    unassignedPersonId: unassigned.id,
  }
}

type ListBody = { rows: Array<{ id: string }>; total_row_count: number; totals: unknown }

function listOf(response: Response): ListBody {
  expect(response.status, response.text).toBe(200)
  const body = response.body as Record<string, unknown>
  expect(Object.keys(body)).toEqual(
    expect.arrayContaining(['rows', 'total_row_count', 'totals']),
  )
  return body as unknown as ListBody
}

async function countOf(sql: string, values: unknown[] = []): Promise<number> {
  const { rows } = await ownerPool().query<{ count: string }>(sql, values)
  return Number(rows[0]?.count ?? '0')
}

/** `audit_event(action = read, entity_type = person)` — the §2.7 read trail. */
async function personReadEvents(): Promise<number> {
  return countOf(
    `SELECT count(*)::text AS count FROM audit_event
      WHERE action = 'read' AND entity_type = 'person'`,
  )
}

/** The rep's own ScopeContext, built the way the session guard builds it. */
async function scopeOf(rep: ExternalRepFixture): Promise<ScopeContext> {
  return buildScopeContext(rep.sessionId, today())
}

/**
 * A staff account holding a role's real matrix permissions and its field-visibility rows.
 *
 * `asStaff()` would be wrong here: it grants EVERY permission in the catalogue and could
 * never prove a projection, and its field visibility is empty — which `project()` reads as
 * `visible` (PD-25). The `n` is explicit because `seedSession` derives its id from the last
 * four characters of the account id, and the external rep's account already ends `0001`.
 */
async function seedStaffWithRole(
  login: string,
  role: 'site_supervisor',
  n: number,
): Promise<{ id: string }> {
  const seeded = await seedUser({
    id: fixtureId(`USER${role.replaceAll('_', '').slice(0, 8)}`, n),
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
  return { id: seeded.id }
}

// ------------------------------------------------------ the rows the rep may see

describe('§7.3 · a rep scoped to one client sees that client and nothing else', () => {
  let app: TestApp
  let world: World
  let repAgent: Agent
  let staffAgent: Agent

  beforeEach(async () => {
    world = await seedWorld()
    app = await createTestApp()
    repAgent = await externalAgent(app, world.rep)
    staffAgent = (await app.asStaff()).agent
  })

  afterEach(async () => {
    await app?.close()
  })

  it('returns exactly its own client’s persons over HTTP', async () => {
    // Over HTTP and not only through the service: the failure this project has already
    // shipped twice is a correct service behind no route (see `auth.controller.ts`'s own
    // header). A rep whose scoping works in a unit test and whose endpoint is unwired is
    // a rep who sees nothing, or everything.
    const body = listOf(await repAgent.get('/api/persons'))

    expect(body.rows.map((row) => row.id).toSorted()).toEqual(world.inScopePersonIds.toSorted())
    for (const outsider of world.outOfScopePersonIds) {
      expect(body.rows.map((row) => row.id)).not.toContain(outsider)
    }
    expect(body.rows.map((row) => row.id)).not.toContain(world.unassignedPersonId)
  })

  it('counts within the scope, not over the estate', async () => {
    // INV-9 with a boundary on it. The page is deliberately smaller than the scoped set,
    // so a body that counts the PAGE and a body that counts the ESTATE both fail, and
    // they fail differently: 2 versus 6.
    const scoped = listOf(await repAgent.get('/api/persons').query({ limit: 2 }))
    expect(scoped.rows).toHaveLength(2)
    expect(scoped.total_row_count, 'the whole scoped set, not the page').toBe(IN_SCOPE_PERSONS)

    // The control that makes the assertion above mean something: the same query by a
    // staff account with a legal-entity scope counts the estate. If these two numbers
    // were equal the fixture would be proving nothing.
    const estate = listOf(await staffAgent.get('/api/persons').query({ limit: 2 }))
    expect(estate.total_row_count).toBe(ESTATE_PERSONS)
    expect(scoped.total_row_count).toBeLessThan(estate.total_row_count)
  })

  it('scopes the single-person read the same way', async () => {
    // A list that is scoped and a `GET /persons/{id}` that is not is the same leak with
    // one more click in front of it.
    //
    // The positive half is asserted FIRST and deliberately: without it this case passes
    // today, and would pass forever, because a route that does not exist refuses every id
    // — including the ones the rep is entitled to.
    const insider = world.inScopePersonIds[0]
    const outsider = world.outOfScopePersonIds[0]
    expect(insider).toBeDefined()
    expect(outsider).toBeDefined()

    const own = await repAgent.get(`/api/persons/${insider}`)
    expect(own.status, own.text).toBe(200)

    const other = await repAgent.get(`/api/persons/${outsider}`)
    expect([403, 404], `status was ${other.status}`).toContain(other.status)
  })

  it('scopes the master-job-number lookup the same way — the number is on the client’s paperwork', async () => {
    // The case above with the click TAKEN AWAY (P1-FIX-05). `GET /persons/{id}` read
    // through `readScopedPersonRowOrThrow` and `GET /persons/by-job-number/{n}` read
    // through the UNSCOPED `readPersonRowOrThrow`, so one account got a 404 from the id
    // route and the other client’s man — name, hire_date, phone, ss_number, notes — out of
    // the job-number route. A person id is a ULID nobody guesses. A master job number is
    // five digits printed on the client’s own paperwork and typed into F3 all day, so the
    // lookup that was trivial to reach was the one that was not scoped, which is the worst
    // way round it could have been. `readScopedPersonRow`’s own doc had already written
    // down the rule this broke: «a scoped list in front of an unscoped GET /persons/{id}
    // is the same leak with one more click before it».
    //
    // REVERTING is one line in `person.service.ts`’s `byJobNumber`: drop the
    // `readScopedPersonRowOrThrow` re-read of the terminal row and project the unscoped
    // `row` the merge walk is already holding. The WALK must stay unscoped — a redirect
    // has to be followable, or a merge inside one site makes the survivor unreachable from
    // another (`merge.spec.ts`) — so it is the SPLIT between an unscoped walk and a scoped
    // answer that is the fix, and the split is what this case pins.
    const { inScopeMan, outOfScopeMan } = world

    // The control, stated first and deliberately, for the reason the id case states its
    // positive half first: a handler that refuses everything, or a job number that was
    // never seeded, refuses the rep for a reason that has nothing to do with scope. The
    // estate-scoped staff account asks for the SAME url and gets the man back, so the url
    // is right, the number is real, and the lookup is wired to something.
    const staffLookup = await staffAgent.get(
      `/api/persons/by-job-number/${outOfScopeMan.jobNumber}`,
    )
    expect(staffLookup.status, staffLookup.text).toBe(200)
    expect((staffLookup.body as { id: string }).id).toBe(outOfScopeMan.id)

    // Refused over HTTP, and refused the way the id route refuses him: a status that tells
    // him nothing, and — the half that matters — a body with no FILE in it. Not «no id in
    // the body»: what the unscoped read handed over was the man’s name, his hire date, his
    // phone, his SS number and the notes somebody wrote about him, and a refusal that
    // carries any one of those is not a refusal.
    const byId = await repAgent.get(`/api/persons/${outOfScopeMan.id}`)
    const byNumber = await repAgent.get(`/api/persons/by-job-number/${outOfScopeMan.jobNumber}`)
    for (const [route, response] of [
      ['id', byId],
      ['job number', byNumber],
    ] as const) {
      expect([403, 404], `the ${route} route answered ${response.status}`).toContain(
        response.status,
      )
      const body = response.body as Record<string, unknown>
      for (const field of ['name_ar', 'hire_date', 'phone', 'ss_number', 'notes']) {
        expect(Object.keys(body), `the ${route} route returned ${field}`).not.toContain(field)
      }
    }

    // Now the half that fails when the fix is reverted — and the reason it cannot be the
    // HTTP half today. `by-job-number` declares only `identity.person.read`
    // (`person.controller.ts`), and an external session can never satisfy an `identity.*`
    // code however the grid is written (PD-34), so both refusals above are the PERMISSION
    // GUARD’s and this rep never reaches the scope predicate at all. A case that stopped
    // there would be the exact shape this repo has already shipped: a control that is
    // present, green and dead. The HTTP half is written anyway, because that guard is one
    // decorator and the argument for widening it is inside the defect itself — the number
    // is on the client’s paperwork, the rep is the man holding the paperwork — and on the
    // day somebody adds `portals.person.read` to that route, those four assertions are
    // what notice whether the scope predicate was underneath it.
    //
    // So the law is pinned at the layer that owns it, with the rep’s OWN ScopeContext, the
    // same way `it('the service says the same thing when called directly')` below pins the
    // list rather than trusting the route to keep saying it.
    const persons = createPersonService()
    const ctx = await scopeOf(world.rep)

    // «does not exist» and not merely «some error»: `notFound()` in the controller turns
    // exactly that phrase into the 404 the caller must get, so a refusal worded any other
    // way is a 500 — which is itself an answer, and the answer is «he is there».
    await expect(persons.byJobNumber(outOfScopeMan.jobNumber, ctx)).rejects.toThrow(
      /does not exist/,
    )

    // And the half that stops the case being satisfied by breaking the lookup instead of
    // scoping it: the rep’s OWN client’s man still comes back by number. «Refused» above
    // therefore means «not yours» and not «`byJobNumber` throws».
    const own = await persons.byJobNumber(inScopeMan.jobNumber, ctx)
    expect(own.id, 'the rep’s own client’s man, by the number on the paperwork').toBe(
      inScopeMan.id,
    )
    expect(own.master_job_number).toBe(inScopeMan.jobNumber)
  })

  it('the service says the same thing when called directly', async () => {
    // The same law at the layer that owns it, so a failure here names the missing service
    // rather than a missing route. `scoped()` throws `MissingScopeContext` rather than
    // returning everything when a context is absent, which is the other half of the
    // fail-closed design (kernel/iam/index.ts).
    const persons = createPersonService()
    const result = await persons.list({ limit: 50, offset: 0 }, await scopeOf(world.rep))

    expect(result.rows.map((row) => row.id).toSorted()).toEqual(world.inScopePersonIds.toSorted())
    expect(result.total_row_count).toBe(IN_SCOPE_PERSONS)
  })

  it('cannot widen itself by naming another client in the query', async () => {
    // `PersonListQuery.scope` narrows INSIDE the caller's granted scopes and never widens
    // them: `scoped()` still appends the mandatory predicate from the ScopeContext, so the
    // two predicates AND together. A rep naming another client's id gets no rows — not
    // that client's people, and not an error that tells him whether the id exists.
    const persons = createPersonService()
    const result = await persons.list(
      { scope: { kind: 'client', ref: world.otherOrg.clientId }, limit: 50, offset: 0 },
      await scopeOf(world.rep),
    )

    expect(result.rows).toHaveLength(0)
    expect(result.total_row_count).toBe(0)
  })
})

// ------------------------------------------------- hidden is not masked (PD-26)

describe('§7.3 · person.national_id is HIDDEN from the rep, not masked', () => {
  let app: TestApp
  let world: World
  let repAgent: Agent

  beforeEach(async () => {
    world = await seedWorld()
    app = await createTestApp()
    repAgent = await externalAgent(app, world.rep)
  })

  afterEach(async () => {
    await app?.close()
  })

  it('omits the KEY entirely — no value, no null, no _masked entry', async () => {
    const personId = world.inScopePersonIds[0]
    expect(personId).toBeDefined()

    const response = await repAgent.get(`/api/persons/${personId}`)
    expect(response.status, response.text).toBe(200)
    const body = response.body as Record<string, unknown>

    // The whole of PD-26 in three lines. `'national_id' in body` is the assertion — not
    // `body.national_id === undefined`, which a serialiser that emits `"national_id":
    // null` would also satisfy while telling the rep that Tajwal holds one.
    expect(Object.keys(body)).not.toContain('national_id')
    expect('national_id' in body).toBe(false)
    const masked = (body['_masked'] ?? {}) as Record<string, unknown>
    const namedAsMasked = Object.keys(masked)
    expect(namedAsMasked, 'a hidden field is named nowhere, not even as masked').not.toContain(
      'national_id',
    )

    // The non-sensitive half of the row still comes back: this is a projection, not a
    // refusal, and a rep who cannot see a name cannot approve a sheet.
    expect(body['id']).toBe(personId)
    expect(typeof body['name_ar']).toBe('string')
  })

  it('hides every phase-1 sensitive person field the matrix marks hidden', async () => {
    // Generated from the matrix rather than listed here, so a field added to
    // SENSITIVE_FIELDS without a decision for the external realm fails this test instead
    // of shipping visible (`project()` fails OPEN — PD-25).
    const personId = world.inScopePersonIds[0]
    const hidden = fieldRowsFor('external_client_rep')
      .filter((row) => row.entity === 'person' && row.expect === 'hidden')
      .map((row) => row.field)
    expect(hidden.length, 'the matrix must hide something from a client rep').toBeGreaterThan(0)

    const response = await repAgent.get(`/api/persons/${personId}`)
    // Asserted before the keys are inspected: an absent route returns a body with none of
    // these fields in it, and a case that cannot tell that apart from a projection is a
    // case that goes green on nothing at all.
    expect(response.status, response.text).toBe(200)
    const body = response.body as Record<string, unknown>
    for (const field of hidden) {
      expect(Object.keys(body), `${field} must be absent for a client rep`).not.toContain(field)
    }
  })

  it('a site supervisor sees the SAME field masked — the contrast is the point', async () => {
    // masked and hidden are not two words for one thing. The supervisor learns that a
    // national id is on file (an incomplete identity record is a defect he has to catch)
    // and never learns the digits; the client's rep does not learn that the field exists.
    // If an implementation collapses the two, one of these two `it`s fails.
    const personId = world.inScopePersonIds[0]
    const supervisor = await seedStaffWithRole('supervisor-mask', 'site_supervisor', 7)
    const supervisorAgent = await app.as(supervisor.id)

    const response = await supervisorAgent.get(`/api/persons/${personId}`)
    expect(response.status, response.text).toBe(200)
    const body = response.body as Record<string, unknown>

    expect(body['national_id']).toBe(MASKED_VALUE)
    const maskedMap = (body['_masked'] ?? {}) as Record<string, unknown>
    expect(maskedMap['national_id'], 'the client can tell «masked for you» from «absent»').toBe(
      true,
    )
  })
})

// ----------------------------------------------------------- one event per read

describe('§7.3 · a read event per request', () => {
  let app: TestApp
  let world: World
  let repAgent: Agent

  beforeEach(async () => {
    world = await seedWorld()
    app = await createTestApp()
    repAgent = await externalAgent(app, world.rep)
  })

  afterEach(async () => {
    await app?.close()
  })

  it('writes exactly one event for a list of three people', async () => {
    // Per REQUEST, not per row (§2.7). A list of people is a read of person data however
    // many rows it happens to return, and one event per row makes the log unreadable
    // exactly where somebody is trying to read it.
    expect(await personReadEvents()).toBe(0)

    await repAgent.get('/api/persons')
    expect(await personReadEvents()).toBe(1)

    await repAgent.get('/api/persons')
    expect(await personReadEvents(), 'one per request, so two requests are two').toBe(2)
  })

  it('records the realm and the actor, so the log answers «who»', async () => {
    await repAgent.get('/api/persons')

    const { rows } = await ownerPool().query<{ actor_id: string | null; realm: string | null }>(
      `SELECT actor_id, realm FROM audit_event
        WHERE action = 'read' AND entity_type = 'person' ORDER BY at DESC, id DESC LIMIT 1`,
    )
    expect(rows[0]?.actor_id).toBe(world.rep.userAccountId)
    // The realm is on the row because "a client rep read this file" and "an employee read
    // this file" are different sentences, and the audit screen has to be able to tell them
    // apart without a join.
    expect(rows[0]?.realm).toBe('external')
  })
})

// ------------------------------------------------- the realm precedes the roles

describe('§7.3 · the realm law runs before roles are consulted', () => {
  let app: TestApp
  let world: World
  let repAgent: Agent

  beforeEach(async () => {
    world = await seedWorld()
    app = await createTestApp()
    repAgent = await externalAgent(app, world.rep)

    // The gate row's own scenario: a staff role granted to the external account DIRECTLY,
    // bypassing every service that would have refused it. This is what "a client rep can
    // never be granted a staff scope by configuration error" (PRD §7.3) has to survive —
    // and configuration error includes somebody with psql.
    await ownerPool().query(
      `INSERT INTO role (id, code, name_ar, realm, is_system)
       VALUES ($1, 'hr', 'الموارد البشرية', 'staff', true)
       ON CONFLICT (code) DO NOTHING`,
      [fixtureId('ROLEHR', 1)],
    )
    await ownerPool().query(
      `INSERT INTO user_role (id, user_account_id, role_id, granted_by, valid_from)
       SELECT $1, $2, id, 'gate-sql', DATE '2020-01-01' FROM role WHERE code = 'hr'`,
      [fixtureId('URXREPHR', 1), world.rep.userAccountId],
    )
  })

  afterEach(async () => {
    await app?.close()
  })

  it('never loads the staff role onto the external session', async () => {
    // GREEN today (phase 0's `contextFromSession` filters grants by `r.realm = session
    // realm`). It is asserted here because it is the FIRST of the two gates: the grant is
    // not merely unusable, it is not loaded, so `GET /auth/me` cannot advertise it to a UI
    // that would then render an HR menu the server will refuse.
    const me = (await repAgent.get('/api/auth/me')).body as {
      realm: string
      roles: string[]
      permissions: string[]
    }

    expect(me.realm).toBe('external')
    expect(me.roles).not.toContain('hr')
    expect(me.permissions).toContain('portals.person.read')
    expect(me.permissions, 'no staff code may be advertised').not.toContain('identity.person.read')
  })

  it('refuses a staff endpoint with the staff grant in place', async () => {
    // 403 and not 401: the session is perfectly valid, and it is the AUTHORISATION that
    // fails. A 401 here would send an honest client into a login loop it can never win.
    const response = await repAgent.get('/api/users')
    expect(response.status, `GET /api/users answered ${response.status}`).toBe(403)
  })

  it('still serves the portal read the rep is actually entitled to', async () => {
    // The other half: a realm law that refuses everything is not a control, it is an
    // outage. `GET /persons` accepts `portals.person.read` (PD-34) and the rep holds it.
    expect((await repAgent.get('/api/persons')).status).toBe(200)
  })
})

// --------------------------------------------- portals.person.read, not identity.*

describe('§7.3 · an identity.* code can never be satisfied by an external session', () => {
  /**
   * A principal assembled BY HAND, holding every permission in the catalogue. `can()`
   * applies the realm gate on its own — not only in the loader — because a `Principal` is
   * data, and one future code path that builds one without filtering by realm would
   * otherwise hand a portal login the payroll surface.
   */
  function handBuilt(realm: 'staff' | 'external'): Principal {
    return {
      userAccountId: fixtureId('PRNC', 1),
      realm,
      roles: ['hr', 'super_admin', 'external_client_rep'],
      permissions: [...PERMISSIONS],
      legalEntityId: fixtureId('LEGL', 1),
    }
  }

  it('answers false for identity.person.read and true for portals.person.read', () => {
    // GREEN today. This is the mechanism the gate row's last clause rests on, and stating
    // it as behaviour rather than as a comment is what stops the deny row in the matrix
    // from passing for an unrelated reason.
    const auth = createAuthService()

    expect(auth.can(handBuilt('external'), 'identity.person.read')).toBe(false)
    expect(auth.can(handBuilt('external'), 'portals.person.read')).toBe(true)
    // …and symmetrically: a staff session cannot hold the portal code either. The realm
    // partition is a partition, not a ceiling.
    expect(auth.can(handBuilt('staff'), 'identity.person.read')).toBe(true)
    expect(auth.can(handBuilt('staff'), 'portals.person.read')).toBe(false)
  })

  it('reaches exactly the portals module and no other, for every code in the catalogue', () => {
    // The property behind the two examples. It bites the day somebody adds
    // `money.payslip.read` to `external_client_rep`'s row in the matrix, or adds a module
    // to EXTERNAL_PERMISSION_MODULES to make one screen work.
    const auth = createAuthService()
    const external = handBuilt('external')
    const reachable = PERMISSIONS.filter((code) => auth.can(external, code))

    expect(reachable.every((code) => code.startsWith('portals.'))).toBe(true)
    expect(reachable).toEqual(PERMISSIONS.filter((code) => code.startsWith('portals.')))
  })

  it('derives the realm from the code MODULE, in one place', () => {
    // A source scan, and it is the only honest way to assert "in one place": the set and
    // the derivation are module-private, so no behavioural test can distinguish "derived
    // from the module" from "hard-coded for the two codes this suite happens to use".
    //
    // It fails if EXTERNAL_PERMISSION_MODULES gains a member, if the derivation stops
    // splitting on '.', or if the realm check is moved out of `can()` and back into the
    // loader — each of which is a change somebody should have to argue for.
    const source = readFileSync(
      fileURLToPath(new URL('../../../src/kernel/iam/index.ts', import.meta.url)),
      'utf8',
    )

    expect(source).toMatch(
      /EXTERNAL_PERMISSION_MODULES\s*:\s*ReadonlySet<string>\s*=\s*new Set\(\['portals'\]\)/,
    )
    expect(source).toMatch(
      /function permissionRealm\(code: string\): Realm \{[\s\S]*?code\.split\('\.'\)/,
    )
    // The realm check inside `can()`, before the grant check. PRD §7.3 fixes the order,
    // and the order is the whole guarantee.
    const realmBeforeGrant = new RegExp(
      [
        'can\\(principal: Principal, permission: string\\): boolean \\{',
        '[\\s\\S]*?if \\(permissionRealm\\(permission\\) !== principal\\.realm\\) return false',
        '[\\s\\S]*?principal\\.permissions\\.includes\\(permission\\)',
      ].join(''),
    )
    expect(source).toMatch(realmBeforeGrant)
  })
})
