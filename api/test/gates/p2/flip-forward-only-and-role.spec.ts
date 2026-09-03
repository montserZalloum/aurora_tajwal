import { DOMAIN_ERROR_CODES } from '@tajwal/contracts'
import type { Agent, Response } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { today } from '../../../src/platform/time.js'
import {
  allowedPermissions,
  rolesAllowed,
  SENSITIVE_PERMISSIONS,
  type PermissionCode,
  type RoleCode,
} from '../../authz/matrix.js'
import { fixtureId, seedUser } from '../../fixtures/p0/index.js'
import { defaultLegalEntityId } from '../../fixtures/p1/index.js'
import {
  seedAssignmentFixture,
  seedContractFixture,
  seedOrgFixture,
  seedPatternFixture,
  seedPersonFixture,
  seedShiftTypesFixture,
  type DaySpec,
} from '../../fixtures/p2/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * Phase-2 exit gate, `gate.md` §2 row `gates/p2/flip-forward-only-and-role.spec.ts`:
 *
 *   "`effective_from < today` (Asia/Amman) → 409 `BackdatedFlip`; an actor without the
 *    configured flip role → 403; the role is read from configuration (changing it in the
 *    seed changes the outcome)"
 *
 * Two refusals, and they guard the same property from opposite sides: «قلب الروستر» is a
 * decision somebody with the authority made ON A DAY, and both halves of that sentence
 * have to be true before anything is written.
 *
 * **Forward-only, from the edit day.** FR-ROS-6 is forward-only because a flip cannot be
 * undone by editing anything — the correction is another flip. A backdated one rewrites
 * months that have already been approved, invoiced and paid, and the mechanism for
 * changing those exists and is called an override, precisely so the change is visible as
 * a decision rather than as a roster that was always like that (`errors.ts`,
 * `BackdatedFlip`). "Today" is therefore a business date and not an instant: a flip
 * decided at 23:30 in Amman is a DIFFERENT DAY from one decided at 23:30 UTC, so the
 * boundary is `api/src/platform/time.ts`'s `today()` — imported here rather than
 * rebuilt, because a `new Date()` in a spec is the same defect as a `new Date()` in a
 * service and would let this file agree with a wrong implementation.
 *
 * **The authority is configured, not compiled.** Spec §2.3 writes the requirement into
 * the pseudocode itself — «require actor has role = flip authority # project_manager by
 * default — a CONFIGURED role, not hard-coded» — and §3 puts the flip authority beside
 * special-period values and holiday recognition as «data and configuration, not rules».
 * The mechanism is ordinary: the service checks the permission `rostering.flip.confirm`,
 * and the permission grid (`api/test/authz/matrix.ts`, which the seed writes into
 * `role_permission`) is the configuration. So the load-bearing half of this file is not
 * the 403 — a hard-coded `if (role === 'project_manager')` throws that too. It is the
 * three legs below: the SAME request refused, then accepted, then refused again, with
 * nothing between them but one row of `role_permission` moving in and out. A hard-coded
 * check passes the first leg and fails the second.
 *
 * The refusals are asserted with their footprint, never on their status alone. A flip
 * that answered 409 after closing the segment, or 403 after writing the transition day,
 * would be worse than one that succeeded: the roster would have moved and the actor would
 * have been told it did not. `expectNothingWritten()` is called after every refusal here,
 * and the accepted flip in §1 is the positive control that keeps it from being a test of
 * an endpoint that does not exist.
 *
 * Red until P2-T10 (the flip service and `POST /flips`). Today every request here answers
 * 404, so each case fails on its status assertion — never on its footprint, which is the
 * shape a failure should have while the feature is missing.
 */

// ------------------------------------------------------------------- the clock

/**
 * Today in Asia/Amman, read ONCE at module load through the same function the service
 * reads, so every leg of every case posts the same day. A run that crossed midnight in
 * Amman between this line and a request would make the world and the server disagree —
 * and that is the same one clock, not two, which is the point of there being only one.
 */
const TODAY = today()

/** The boundary: the last day that is refused. `today` itself is not. */
const YESTERDAY = plusDays(TODAY, -1)

/** Far enough back that the refusal cannot be read as an off-by-one at the boundary. */
const A_MONTH_BACK = plusDays(TODAY, -30)

/** `2026-07-01` + 5 → `2026-07-06`. Calendar arithmetic on a day, never on an instant. */
function plusDays(date: string, days: number): string {
  const at = new Date(`${date}T00:00:00Z`)
  at.setUTCDate(at.getUTCDate() + days)
  return at.toISOString().slice(0, 10)
}

// ------------------------------------------------------------------- the world

/**
 * The world is anchored on today rather than on a corpus month, because the property
 * under test is a comparison AGAINST today: a fixed 2026-06 world would stop exercising
 * the boundary the moment the calendar passed it, and would then pass forever.
 */
const WORLD_FROM = plusDays(TODAY, -45)
const WORLD_DAYS = 91

/**
 * The ids the world is built on, spelled out here because the three legs of §2 must post
 * the IDENTICAL request. `fixtureId` derives them, so this is a statement of fact that
 * `seedWorld()` asserts rather than a wish.
 */
const CONTRACT_ID = fixtureId('EMPC', 1)
const MORNING_PATTERN_ID = fixtureId('PTRN', 1)
const EVENING_PATTERN_ID = fixtureId('PTRN', 2)

const REASON = 'قلب الروستر من الصباحي إلى المسائي بطلب العميل'

const FLIP_CONFIRM: PermissionCode = 'rostering.flip.confirm'
const FLIP_PREVIEW: PermissionCode = 'rostering.flip.preview'

/**
 * THE request — one body, posted by every actor in every leg. Only `effective_from`
 * varies, and only in §1, where it is the subject.
 */
function flipRequest(effectiveFrom: string): Record<string, unknown> {
  return {
    scope_kind: 'contract',
    scope_ref: CONTRACT_ID,
    effective_from: effectiveFrom,
    new_pattern_id: EVENING_PATTERN_ID,
    transition_day_rule: 'split_at_handover',
    reason: REASON,
  }
}

const FLIP_TODAY = flipRequest(TODAY)

/** Ninety-one twelve-hour days on one shift type — a pattern to leave and one to arrive at. */
function twelveHourDays(shiftTypeId: string): DaySpec[] {
  return Array.from({ length: WORLD_DAYS }, (_, index) => ({
    date: plusDays(WORLD_FROM, index),
    day_kind: 'work',
    seconds: 12 * 3600,
    shift_type_id: shiftTypeId,
  }))
}

type World = { siteId: string; departmentId: string | null; contractId: string; personId: string }

/**
 * One man, one open-ended segment on the morning pattern, one evening pattern to flip him
 * onto. The morning shift hands over at 12:00 and the evening one at 18:00, which is on
 * its own window edge — the transition day's arithmetic belongs to `transition-rules` and
 * `g4`, and nothing here asserts a number for it.
 */
async function seedWorld(): Promise<World> {
  const org = await seedOrgFixture()
  const shifts = await seedShiftTypesFixture()

  const morning = await seedPatternFixture({
    id: MORNING_PATTERN_ID,
    code: 'FLIP-AM',
    nameAr: 'صباحي — النمط الخارج',
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    periodKind: 'date_range',
    days: twelveHourDays(shifts.morningId),
  })
  const evening = await seedPatternFixture({
    id: EVENING_PATTERN_ID,
    code: 'FLIP-PM',
    nameAr: 'مسائي — النمط الداخل',
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    periodKind: 'date_range',
    days: twelveHourDays(shifts.eveningId),
  })

  // The person and the contract start with the world, not on the fixture's 2026-01-01:
  // every date here moves with `today()`, and a contract that began after the segment it
  // holds is a world no assertion about it would mean anything in.
  const person = await seedPersonFixture({ n: 1, hireDate: WORLD_FROM })
  const contract = await seedContractFixture({
    n: 1,
    personId: person.id,
    effectiveFrom: WORLD_FROM,
  })
  await seedAssignmentFixture({
    employmentContractId: contract.id,
    rosterPatternId: morning.id,
    validFrom: WORLD_FROM,
  })

  // The floor under `FLIP_TODAY`: the body above names these ids literally, so a change
  // to a fixture default must fail HERE and not as an unexplained 404 three cases later.
  expect(
    [contract.id, morning.id, evening.id],
    'the request bodies name these ids literally; the fixtures must derive the same ones',
  ).toEqual([CONTRACT_ID, MORNING_PATTERN_ID, EVENING_PATTERN_ID])

  return {
    siteId: org.siteId,
    departmentId: contract.departmentId,
    contractId: contract.id,
    personId: person.id,
  }
}

// ------------------------------------------------------------------- the actors

/**
 * An account holding ONE role and exactly that role's matrix permissions.
 *
 * Never `app.asStaff()` in this file: it grants every permission in the catalogue, so it
 * could not be refused anything and a 403 it never received would prove nothing. `n`
 * differs per actor because `seedSession` derives its id from the last four characters of
 * the account id, and two accounts ending the same way would collide on the session row.
 */
async function seedActor(role: RoleCode, n: number): Promise<{ id: string; roleId: string }> {
  const seeded = await seedUser({
    id: fixtureId(`ACT${role.replaceAll('_', '').slice(0, 8)}`, n),
    login: `p2-flip-${role}-${n}`,
    realm: 'staff',
    roles: [{ code: role, permissions: [...allowedPermissions(role)] }],
    scopes: [{ kind: 'legal_entity', ref: await defaultLegalEntityId() }],
  })
  const roleId = seeded.roleIds[0]
  if (!roleId) throw new Error(`seedActor: no role row seeded for ${role}`)
  return { id: seeded.id, roleId }
}

/**
 * Moves one cell of the permission grid, by hand, the way the seed writes it.
 *
 * `matrix.ts` is the configuration and `pnpm db:seed` writes `role_permission` from it;
 * this is that same row, written inside a test that truncates between cases. The
 * `permission` row has to be ensured first because `seedUser` only inserts the codes a
 * role is ALLOWED, and the whole point of `site_manager` here is that this code is not
 * one of them.
 */
async function grantToRole(roleId: string, code: PermissionCode): Promise<void> {
  const [module = '', entity = '', action = ''] = code.split('.')
  await ownerPool().query(
    `INSERT INTO permission (id, code, module, entity, action, is_sensitive)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (code) DO NOTHING`,
    [
      fixtureId('PERMFCNF', 1),
      code,
      module,
      entity,
      action,
      // Read from the matrix, exactly as the p0 fixture reads it: `is_sensitive` decides
      // whether the reason is demanded, and guessing it here would quietly disarm §3.
      SENSITIVE_PERMISSIONS.includes(code as (typeof SENSITIVE_PERMISSIONS)[number]),
    ],
  )
  const granted = await ownerPool().query(
    `INSERT INTO role_permission (role_id, permission_id)
     SELECT $1, id FROM permission WHERE code = $2
     ON CONFLICT DO NOTHING`,
    [roleId, code],
  )
  expect(granted.rowCount, `${code} must actually land in the grid for ${roleId}`).toBe(1)
}

/** And takes it away again. Revoking a grant IS a deleted row: the grid is not dated. */
async function revokeFromRole(roleId: string, code: PermissionCode): Promise<void> {
  const removed = await ownerPool().query(
    `DELETE FROM role_permission rp
       USING permission p
      WHERE p.id = rp.permission_id AND rp.role_id = $1 AND p.code = $2`,
    [roleId, code],
  )
  expect(removed.rowCount, `${code} must actually leave the grid for ${roleId}`).toBe(1)
}

// ---------------------------------------------------------------- the requests

function previewFlip(agent: Agent, body: Record<string, unknown>): Promise<Response> {
  return agent.post('/api/flips').query({ preview: true }).send(body)
}

function confirmFlip(agent: Agent, previewId: string, reason: string): Promise<Response> {
  return agent.post('/api/flips').send({ preview_id: previewId, reason })
}

type Envelope = { code: string; message_en?: string; details?: Record<string, unknown> }

function refusalOf(response: Response, status: number): Envelope {
  expect(response.status, response.text).toBe(status)
  return response.body as Envelope
}

/**
 * Accepted, whatever 2xx the route chooses. The property under test is that the flip was
 * NOT refused; pinning 200 against 201 here would make this file fail over a decorator.
 */
function acceptedBody(response: Response): Record<string, unknown> {
  expect(response.status, response.text).toBeGreaterThanOrEqual(200)
  expect(response.status, response.text).toBeLessThan(300)
  return response.body as Record<string, unknown>
}

/** The preview's id, and the evidence that a preview actually came back. */
function previewIdOf(response: Response): string {
  const body = acceptedBody(response)
  const previewId = body['preview_id']
  expect(
    typeof previewId === 'string' && previewId !== '',
    `a preview must carry the id confirm posts back — got ${JSON.stringify(body).slice(0, 200)}`,
  ).toBe(true)
  return String(previewId)
}

async function countOf(sql: string, values: unknown[] = []): Promise<number> {
  const { rows } = await ownerPool().query<{ count: string }>(sql, values)
  return Number(rows[0]?.count ?? '0')
}

type SegmentRow = { roster_pattern_id: string; valid_from: string; valid_to: string | null }

async function segmentsOf(contractId: string): Promise<SegmentRow[]> {
  const { rows } = await ownerPool().query<SegmentRow>(
    `SELECT roster_pattern_id, valid_from::text AS valid_from, valid_to::text AS valid_to
       FROM pattern_assignment
      WHERE employment_contract_id = $1
      ORDER BY valid_from`,
    [contractId],
  )
  return rows
}

/**
 * A refused flip that wrote half of itself is worse than one that failed: the roster has
 * moved and the actor has been told it did not. So every refusal in this file is followed
 * by all three tables, not by a count of one of them.
 */
async function expectNothingWritten(where: string): Promise<void> {
  expect(
    await segmentsOf(CONTRACT_ID),
    `${where}: the man is still on the pattern he was on, on one open-ended segment`,
  ).toEqual([{ roster_pattern_id: MORNING_PATTERN_ID, valid_from: WORLD_FROM, valid_to: null }])

  expect(
    await countOf('SELECT count(*)::text AS count FROM transition_day_override'),
    `${where}: a transition day is the flip's own fact and a refused flip has none`,
  ).toBe(0)

  expect(
    await countOf('SELECT count(*)::text AS count FROM flip_event'),
    `${where}: the event records a decision that was taken, and none was`,
  ).toBe(0)
}

// --------------------------------------------------------------------- the app

let app: TestApp

beforeAll(async () => {
  app = await createTestApp()
})

afterAll(async () => {
  await app?.close()
})

// ============================================================ §1 · forward-only

describe('POST /flips · forward-only from the edit day, in Asia/Amman', () => {
  let agent: Agent

  beforeEach(async () => {
    await seedWorld()
    // The shipped default authority (`matrix.ts`: project_manager is the A on
    // `rostering.flip.confirm`). Authorisation is not this section's subject, so the actor
    // holds the flip — but through the real grid, not through `asStaff()`'s everything.
    const actor = await seedActor('project_manager', 1)
    agent = await app.as(actor.id)
  })

  it('reads today in Amman, where 23:30 is a different day from 23:30 UTC', () => {
    // Not a restatement of `db-platform.spec.ts`'s timezone case: that one asserts the
    // formatter, this one asserts that the FLIP's boundary is the business day and not the
    // instant. Both times below are the same wall clock in different zones, and the day
    // they fall on differs — which is the whole reason the comparison is not `new Date()`.
    expect(
      today(new Date('2026-06-14T20:30:00Z')),
      '23:30 in Amman is still the 14th — a flip decided then is decided on the 14th',
    ).toBe('2026-06-14')
    expect(
      today(new Date('2026-06-14T23:30:00Z')),
      '23:30 UTC is already the 15th in Amman — the same wall clock, the next business day',
    ).toBe('2026-06-15')
  })

  it.each([
    ['yesterday', YESTERDAY],
    ['a month back', A_MONTH_BACK],
  ])('refuses effective_from %s with 409 BackdatedFlip and writes nothing', async (label, effectiveFrom) => {
    const refusal = refusalOf(await previewFlip(agent, flipRequest(effectiveFrom)), 409)

    expect(
      refusal.code,
      'the day is Amman’s, not the host’s or the database session’s: a flip decided at ' +
        '23:30 in Amman is a different day from one decided at 23:30 UTC, which is why ' +
        '`today()` is the one place the clock is read for a date (platform/time.ts)',
    ).toBe(DOMAIN_ERROR_CODES.BackdatedFlip)

    await expectNothingWritten(`a flip effective ${label}`)
  })

  it('accepts effective_from = today — forward-only is from the edit day, not from tomorrow', async () => {
    // FR-ROS-6 is «from the edit day». A boundary implemented as `from_date > today`
    // refuses the one flip an operator actually makes — the one he makes this morning,
    // effective this morning — and pushes every same-day correction into a backdated
    // flip tomorrow, which is the thing forward-only exists to prevent.
    const previewId = previewIdOf(await previewFlip(agent, FLIP_TODAY))

    // The positive control for every `expectNothingWritten()` in this file: a permitted,
    // dated-today flip DOES write, so "nothing was written" is a fact about the refusal
    // and not about a route that answers 404 to everyone. The numbers on the transition
    // day belong to `transition-rules` and `g4`; what is asserted here is that one exists.
    const confirmed = acceptedBody(await confirmFlip(agent, previewId, REASON))
    expect(typeof confirmed['id'], 'confirm returns the flip_event it recorded').toBe('string')

    expect(
      await segmentsOf(CONTRACT_ID),
      'the outgoing segment closes AT the effective day (exclusive) and the incoming one ' +
        'opens on it — one day belongs to exactly one segment (PRD-INV-3)',
    ).toEqual([
      { roster_pattern_id: MORNING_PATTERN_ID, valid_from: WORLD_FROM, valid_to: TODAY },
      { roster_pattern_id: EVENING_PATTERN_ID, valid_from: TODAY, valid_to: null },
    ])

    expect(
      await countOf(
        `SELECT count(*)::text AS count FROM transition_day_override
          WHERE employment_contract_id = $1 AND date = $2::date`,
        [CONTRACT_ID, TODAY],
      ),
      'the day the roster turned over is stored as a fact, once (FR-ROS-6b)',
    ).toBe(1)

    const { rows } = await ownerPool().query<{ effective_from: string; authorised_role: string }>(
      `SELECT effective_from::text AS effective_from, authorised_role FROM flip_event`,
    )
    expect(rows.map((row) => row.effective_from), 'one event, effective today').toEqual([TODAY])
    expect(
      rows[0]?.authorised_role,
      'the event records WHICH authority allowed it — the shipped default here, and the ' +
        'reason the same column reads `site_manager` in §2 once the grid says so',
    ).toBe('project_manager')
  })
})

// =================================================== §2 · the configured authority

describe('POST /flips · the flip authority is configuration, not code', () => {
  let agent: Agent
  let roleId: string

  beforeEach(async () => {
    await seedWorld()
    // `site_manager` is the split this section needs and the matrix already draws it:
    // allowed to preview, denied the confirm. Seeded through `allowedPermissions()` so the
    // account holds the role's REAL grid and nothing else — an account assembled by hand
    // would prove only that the hand was right.
    const actor = await seedActor('site_manager', 2)
    roleId = actor.roleId
    agent = await app.as(actor.id)
  })

  it('rests on a matrix that really does split preview from confirm', () => {
    // The floor. Every case below is a statement about `site_manager`, and if the grid
    // ever granted it the confirm the three legs would still pass — refused, accepted,
    // refused — while asserting nothing at all about configuration.
    expect(
      allowedPermissions('site_manager'),
      'a site manager may look at what a flip would do',
    ).toContain(FLIP_PREVIEW)
    expect(
      allowedPermissions('site_manager'),
      'and may not take the decision — which is what this file needs him not to have',
    ).not.toContain(FLIP_CONFIRM)
    expect(
      rolesAllowed(FLIP_CONFIRM),
      'project_manager is the SHIPPED DEFAULT authority, not a hard-coded one (spec §2.3)',
    ).toContain('project_manager')
  })

  it('lets him preview and refuses the confirm with 403 naming rostering.flip.confirm', async () => {
    // Splitting preview from confirm is the whole reason «قلب الروستر» can become a
    // non-event (matrix.ts): the people who have to live with the flip see it first, and
    // seeing it costs nothing because the preview writes nothing.
    const previewId = previewIdOf(await previewFlip(agent, FLIP_TODAY))

    const refusal = refusalOf(await confirmFlip(agent, previewId, REASON), 403)
    expect(
      refusal.code,
      'the session is valid and this principal may not do this — 403, never 401 (PD-34)',
    ).toBe(DOMAIN_ERROR_CODES.PermissionDenied)
    expect(
      (refusal.details?.['required'] ?? []) as string[],
      'the refusal names the code that was missing, so the answer to «why not me?» is the ' +
        'grid cell somebody can go and change',
    ).toContain(FLIP_CONFIRM)

    await expectNothingWritten('a confirm by an actor without the flip authority')
  })

  it('accepts the SAME confirm once the grid grants rostering.flip.confirm to site_manager', async () => {
    // The half that makes the role «configured». One row of `role_permission` — the row
    // `pnpm db:seed` writes from `matrix.ts` — moves, and the identical request by the
    // identical role is now allowed. Nothing else changed: no deploy, no branch, no code.
    //
    // The session is opened AFTER the grant (this test's own `beforeEach` seeded the
    // account, `app.as()` opened the session, and the grid moves between them on the next
    // request) — `SessionGuard` rebuilds the principal from `role_permission` on every
    // request, so the grant is live immediately and a stale-cache pass is impossible.
    await grantToRole(roleId, FLIP_CONFIRM)

    const previewId = previewIdOf(await previewFlip(agent, FLIP_TODAY))
    acceptedBody(await confirmFlip(agent, previewId, REASON))

    expect(
      await segmentsOf(CONTRACT_ID),
      'the flip a site manager was refused a moment ago has now happened, in full',
    ).toEqual([
      { roster_pattern_id: MORNING_PATTERN_ID, valid_from: WORLD_FROM, valid_to: TODAY },
      { roster_pattern_id: EVENING_PATTERN_ID, valid_from: TODAY, valid_to: null },
    ])

    const { rows } = await ownerPool().query<{ authorised_role: string }>(
      'SELECT authorised_role FROM flip_event',
    )
    expect(
      rows.map((row) => row.authorised_role),
      'and the event says which authority allowed it — `site_manager`, which is only true ' +
        'because a row of the grid says so. The service reads the permission; the grid is ' +
        'the configuration (spec §2.3, §3)',
    ).toEqual(['site_manager'])
  })

  it('refuses it again when the grant is revoked — one row of the grid decides', async () => {
    // The other direction, and it is not symmetry for its own sake: a check that reads
    // configuration ONCE at boot passes the grant leg and fails this one, and so does a
    // grid the service consults only when the permission is absent from a cache.
    await grantToRole(roleId, FLIP_CONFIRM)
    const previewId = previewIdOf(await previewFlip(agent, FLIP_TODAY))
    await revokeFromRole(roleId, FLIP_CONFIRM)

    const refusal = refusalOf(await confirmFlip(agent, previewId, REASON), 403)
    expect(
      refusal.code,
      'the authority is read where it lives, at the moment the decision is taken',
    ).toBe(DOMAIN_ERROR_CODES.PermissionDenied)
    expect((refusal.details?.['required'] ?? []) as string[]).toContain(FLIP_CONFIRM)

    await expectNothingWritten('a confirm after the flip authority was revoked')
  })
})

// ====================================================== §3 · «سبب» means a reason

describe('POST /flips · a sensitive confirm demands a reason worth reading', () => {
  let agent: Agent

  beforeEach(async () => {
    await seedWorld()
    const actor = await seedActor('project_manager', 1)
    agent = await app.as(actor.id)
  })

  it('counts the confirm as sensitive in the first place', () => {
    // The floor under both cases below. Confirming a flip closes one segment and opens
    // another for everybody in scope, writes a transition day both projections then read
    // FIRST, and re-opens every approved day it touched — and it cannot be undone by
    // editing anything (matrix.ts's own note on this code).
    expect(
      SENSITIVE_PERMISSIONS,
      'a change of that shape with no reason recorded is one nobody can explain in the ' +
        'month it lands in',
    ).toContain(FLIP_CONFIRM)
  })

  it.each([
    ['a whitespace', '   '],
    ['an empty', ''],
  ])('refuses %s reason with 422 ReasonRequired and writes nothing', async (label, reason) => {
    const previewId = previewIdOf(await previewFlip(agent, FLIP_TODAY))

    const refusal = refusalOf(await confirmFlip(agent, previewId, reason), 422)
    expect(
      refusal.code,
      'PD-44 settled this once for the whole system: a sensitive action refused for want ' +
        'of a reason is `ReasonRequired`, never `ValidationFailed` — the client renders ' +
        '`code`, and «type a reason» is a remedy only one of the two names. A blank field ' +
        'must therefore reach the service, not die in a schema that answers something else',
    ).toBe(DOMAIN_ERROR_CODES.ReasonRequired)

    await expectNothingWritten(`a confirm with ${label} reason`)
  })
})
