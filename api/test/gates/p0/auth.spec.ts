import { hash } from 'argon2'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  buildScopeContext,
  createAuthService,
  type Principal,
} from '../../../src/kernel/iam/index.js'
import { fixtureId, seedUser } from '../../fixtures/p0/index.js'
import { ownerPool } from '../../setup.js'

/**
 * Phase-0 exit gate, gate.md §2 row `api/test/gates/p0/auth.spec.ts`:
 * "login/logout/me; wrong password rate-limited; an `external` realm session cannot
 * satisfy a staff permission even with a staff role row inserted directly".
 *
 * Red until P0-T07.
 *
 * The last clause is the one that earns the file. Tajwal runs two realms on one
 * database (PRD §7.3): the staff who compute payroll, and the client
 * representatives and employees who read a portal. Every practical breach of a
 * system like this happens the same way — not by defeating the login, but by a
 * misconfiguration that quietly attaches an internal role to an external identity,
 * because roles are data and data gets edited. So the realm check is not one more
 * row in the authorisation matrix; it sits ABOVE the matrix and runs first.
 *
 * This spec therefore attempts the misconfiguration rather than assuming nobody
 * will make it: the staff role grant goes straight into `user_role` with the owner
 * connection, bypassing every service, every guard and every validation the API
 * has, and `can()` must still refuse. If it refuses, then there is no configuration
 * path — not the admin screen, not a seed, not a hand-run `INSERT` at three in the
 * morning — that gives a contractor's portal login a payroll permission.
 */

/** `rules.rule_set.activate` is `is_sensitive` in the catalogue (spec §2.8). */
const STAFF_PERMISSION = 'rules.rule_set.activate'
/** A portal permission an external identity is genuinely entitled to. */
const EXTERNAL_PERMISSION = 'portals.payslip.read'

const STAFF_ROLE = 'payroll_accountant'
const EXTERNAL_ROLE = 'external_client_rep'

const PASSWORD = 'correct-horse-battery-staple'
const DATE = '2026-05-15'

/**
 * Hashing with argon2 costs real time by design, so it happens once for the file
 * rather than once per test. `verify()` reads the parameters out of the encoded
 * hash, so whatever cost settings the implementation chooses, this credential
 * stays valid.
 */
let passwordHash = ''

type World = {
  staff: { id: string; login: string; roleIds: string[] }
  external: { id: string; login: string; roleIds: string[] }
  legalEntityId: string
}

async function defaultLegalEntityId(): Promise<string> {
  const { rows } = await ownerPool().query<{ id: string }>(
    "SELECT id FROM legal_entity WHERE code = 'TAJWAL'",
  )
  return rows[0]?.id ?? ''
}

/**
 * One staff account with the sensitive permission, one external account with a
 * portal permission. The two accounts get different fixture numbers because the
 * fixture builder derives its `user_role` and `data_scope` ids from the last four
 * characters of the account id.
 */
async function seedWorld(): Promise<World> {
  const legalEntityId = await defaultLegalEntityId()
  const staff = await seedUser({
    id: fixtureId('ACCTSTAFF', 1),
    realm: 'staff',
    login: 'payroll.accountant',
    passwordHash,
    roles: [{ code: STAFF_ROLE, permissions: [STAFF_PERMISSION] }],
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
  })
  const external = await seedUser({
    id: fixtureId('ACCTEXTERNAL', 2),
    realm: 'external',
    login: 'client.rep',
    passwordHash,
    roles: [{ code: EXTERNAL_ROLE, permissions: [EXTERNAL_PERMISSION] }],
  })
  return { staff, external, legalEntityId }
}

/**
 * The misconfiguration, performed. The owner connection is used deliberately: it is
 * the most privileged path into the database, so a refusal afterwards cannot be
 * explained by a missing grant or a service that validated the input.
 */
async function grantStaffRoleDirectly(world: World): Promise<void> {
  await ownerPool().query(
    `INSERT INTO user_role (id, user_account_id, role_id, granted_by, valid_from)
     VALUES ($1, $2, $3, 'direct-database-write', DATE '2020-01-01')`,
    [fixtureId('URSABOTAGE', 1), world.external.id, world.staff.roleIds[0]],
  )
}

async function auditEvents(action: string): Promise<Array<{ actorId: string | null; realm: string | null }>> {
  const { rows } = await ownerPool().query<{ actor_id: string | null; realm: string | null }>(
    'SELECT actor_id, realm FROM audit_event WHERE action = $1 ORDER BY at',
    [action],
  )
  return rows.map((r) => ({ actorId: r.actor_id, realm: r.realm }))
}

async function liveSessions(userAccountId: string): Promise<number> {
  const { rows } = await ownerPool().query<{ count: string }>(
    'SELECT count(*)::text AS count FROM session WHERE user_account_id = $1 AND revoked_at IS NULL',
    [userAccountId],
  )
  return Number(rows[0]?.count ?? '-1')
}

async function lockState(userAccountId: string): Promise<{ failed: number; locked: boolean }> {
  const { rows } = await ownerPool().query<{ failed_login_count: number; locked_until: Date | null }>(
    'SELECT failed_login_count, locked_until FROM user_account WHERE id = $1',
    [userAccountId],
  )
  return { failed: rows[0]?.failed_login_count ?? -1, locked: rows[0]?.locked_until != null }
}

describe('phase-0 gate · login, logout, me', () => {
  let world: World

  beforeAll(async () => {
    passwordHash = await hash(PASSWORD)
  })

  beforeEach(async () => {
    world = await seedWorld()
  })

  it('login opens a session row, and the row is the truth', async () => {
    // PD-3: the signed cookie carries session.id and nothing else. That is what makes
    // logout and forced revocation take effect now rather than whenever a token would
    // have expired — which matters on the day someone is dismissed.
    const auth = createAuthService()
    const session = await auth.login(
      { realm: 'staff', login: world.staff.login, password: PASSWORD },
      { ip: '10.0.0.7', userAgent: 'vitest' },
    )
    expect(session.userAccountId).toBe(world.staff.id)
    expect(session.realm).toBe('staff')
    expect(Date.parse(session.expiresAt)).toBeGreaterThan(Date.now())

    const { rows } = await ownerPool().query<{
      user_account_id: string
      realm: string
      revoked_at: Date | null
      ip: string | null
      // host(), not ip::text: an inet always casts WITH its masklen, so ip::text is
      // '10.0.0.7/32' and no implementation could ever satisfy the bare form.
    }>('SELECT user_account_id, realm, revoked_at, host(ip) AS ip FROM session WHERE id = $1', [
      session.id,
    ])
    expect(rows, 'the session must exist as a row, not only as a cookie').toHaveLength(1)
    expect(rows[0]?.user_account_id).toBe(world.staff.id)
    expect(rows[0]?.realm).toBe('staff')
    expect(rows[0]?.revoked_at).toBeNull()
    expect(rows[0]?.ip).toBe('10.0.0.7')
  })

  it('caps an external session at eight hours while retaining the staff default', async () => {
    // Phase-6 spec §7 and pentest-scope §4.1: the portal window is eight hours.
    const auth = createAuthService()
    for (const [realm, account, maxHours] of [
      ['external', world.external, 8],
      ['staff', world.staff, 12],
    ] as const) {
      const session = await auth.login({ realm, login: account.login, password: PASSWORD }, {})
      const { rows } = await ownerPool().query<{ created_at: Date; expires_at: Date }>(
        'SELECT created_at, expires_at FROM session WHERE id = $1', [session.id],
      )
      expect(rows).toHaveLength(1)
      const lifetimeMs = rows[0]!.expires_at.getTime() - rows[0]!.created_at.getTime()
      expect(lifetimeMs, `${realm} session lifetime`).toBeGreaterThan(0)
      expect(lifetimeMs, `${realm} session lifetime`).toBeLessThanOrEqual(maxHours * 3_600_000)
    }
  })

  it('me() answers with the realm, roles, permissions and scopes the session actually has', async () => {
    // The shell bootstraps from this: the sidebar, the status bar and every disabled
    // control are drawn from it. If it over-reports, the user sees screens they cannot
    // use and files a bug against the wrong thing.
    const auth = createAuthService()
    const session = await auth.login(
      { realm: 'staff', login: world.staff.login, password: PASSWORD },
      {},
    )
    const me = await auth.me(session.id)

    expect(me.user.id).toBe(world.staff.id)
    expect(me.user.login).toBe(world.staff.login)
    expect(me.realm).toBe('staff')
    expect(me.roles).toContain(STAFF_ROLE)
    expect(me.role_names_ar).toEqual([STAFF_ROLE])
    expect(me.permissions).toContain(STAFF_PERMISSION)
    expect(me.scopes).toContainEqual({ kind: 'legal_entity', ref: world.legalEntityId })
    expect(me.field_visibility, 'the field-visibility map is part of the bootstrap').toBeTypeOf(
      'object',
    )
  })

  it('logout revokes the session, and me() refuses to answer for it afterwards', async () => {
    const auth = createAuthService()
    const session = await auth.login(
      { realm: 'staff', login: world.staff.login, password: PASSWORD },
      {},
    )
    await auth.logout(session.id)

    const { rows } = await ownerPool().query<{ revoked_at: Date | null }>(
      'SELECT revoked_at FROM session WHERE id = $1',
      [session.id],
    )
    expect(rows[0]?.revoked_at, 'logout revokes the row rather than deleting it').not.toBeNull()

    // A revoked session is not a session. Asserted as an attempted violation, because
    // "the cookie is gone from the browser" is not a security property.
    await expect(auth.me(session.id)).rejects.toThrow()
  })

  it('audits the login and the logout with the realm on the event', async () => {
    const auth = createAuthService()
    const session = await auth.login(
      { realm: 'staff', login: world.staff.login, password: PASSWORD },
      {},
    )
    await auth.logout(session.id)

    expect(await auditEvents('login')).toEqual([{ actorId: world.staff.id, realm: 'staff' }])
    expect(await auditEvents('logout')).toEqual([{ actorId: world.staff.id, realm: 'staff' }])
  })

  it('refuses an external account offered at the staff door', async () => {
    // `user_account` is UNIQUE (realm, login), so the same login string can legitimately
    // exist in both realms. The realm is therefore part of the credential, not a hint.
    const auth = createAuthService()
    await expect(
      auth.login({ realm: 'staff', login: world.external.login, password: PASSWORD }, {}),
    ).rejects.toThrow()
    expect(await liveSessions(world.external.id)).toBe(0)
  })
})

describe('phase-0 gate · a wrong password is rate-limited', () => {
  let world: World

  beforeAll(async () => {
    passwordHash = await hash(PASSWORD)
  })

  beforeEach(async () => {
    world = await seedWorld()
  })

  it('counts and audits every failed attempt, and opens no session', async () => {
    const auth = createAuthService()
    for (let attempt = 0; attempt < 3; attempt++) {
      await expect(
        auth.login({ realm: 'staff', login: world.staff.login, password: 'not-the-password' }, {}),
      ).rejects.toThrow()
    }

    const state = await lockState(world.staff.id)
    expect(state.failed, 'the counter lives in Postgres — there is no Redis (PD-2)').toBe(3)
    expect(await liveSessions(world.staff.id)).toBe(0)

    const failures = await auditEvents('login_failed')
    expect(failures).toHaveLength(3)
    expect(failures.every((event) => event.realm === 'staff')).toBe(true)
  })

  it('makes guessing impossible within a bounded number of attempts, and the lock binds the correct password too', async () => {
    // No document fixes the threshold, so this test does not assert one — asserting a
    // number the implementer chose would be circular (CONVENTIONS §5). What it asserts
    // is the property that makes a rate limit a rate limit: that unlimited guessing is
    // not available, and that arriving at the right password mid-lockout does not end
    // the lockout. A limiter the correct password walks through is a limiter that only
    // slows down someone who is already going to fail.
    const auth = createAuthService()
    const CEILING = 25
    let lockedAfter = 0
    for (let attempt = 1; attempt <= CEILING; attempt++) {
      await expect(
        auth.login({ realm: 'staff', login: world.staff.login, password: 'not-the-password' }, {}),
      ).rejects.toThrow()
      if ((await lockState(world.staff.id)).locked) {
        lockedAfter = attempt
        break
      }
    }
    expect(lockedAfter, `no lock after ${CEILING} wrong passwords`).toBeGreaterThan(0)

    await expect(
      auth.login({ realm: 'staff', login: world.staff.login, password: PASSWORD }, {}),
    ).rejects.toThrow()
    expect(await liveSessions(world.staff.id)).toBe(0)
  })

  it('lets the account back in once the lock has passed, and forgets the failures', async () => {
    const auth = createAuthService()
    await expect(
      auth.login({ realm: 'staff', login: world.staff.login, password: 'not-the-password' }, {}),
    ).rejects.toThrow()

    // Moving the clock is not available here, so the lock is expired in the database
    // instead. The point of the test is that a lock is temporary and that a successful
    // login resets the counter — otherwise the account creeps towards a permanent
    // lockout over months and locks out a payroll accountant on run day.
    await ownerPool().query(
      "UPDATE user_account SET locked_until = now() - INTERVAL '1 hour' WHERE id = $1",
      [world.staff.id],
    )

    const session = await auth.login(
      { realm: 'staff', login: world.staff.login, password: PASSWORD },
      {},
    )
    expect(session.userAccountId).toBe(world.staff.id)

    const { rows } = await ownerPool().query<{
      failed_login_count: number
      locked_until: Date | null
      last_login_at: Date | null
    }>('SELECT failed_login_count, locked_until, last_login_at FROM user_account WHERE id = $1', [
      world.staff.id,
    ])
    expect(rows[0]?.failed_login_count).toBe(0)
    expect(rows[0]?.locked_until).toBeNull()
    expect(rows[0]?.last_login_at).not.toBeNull()
  })
})

describe('phase-0 gate · the external realm cannot reach a staff permission', () => {
  let world: World

  beforeAll(async () => {
    passwordHash = await hash(PASSWORD)
  })

  beforeEach(async () => {
    world = await seedWorld()
    await grantStaffRoleDirectly(world)
  })

  it('the sabotage is real — the staff role grant is in the database', async () => {
    // Without this the rest of the describe proves nothing: a refusal is unremarkable
    // if the grant never landed. So the premise is asserted first, and it asserts both
    // halves — the dated grant to the external account, and the role's link to the
    // sensitive permission.
    const { rows: grants } = await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count
         FROM user_role ur
         JOIN role r ON r.id = ur.role_id
        WHERE ur.user_account_id = $1 AND r.realm = 'staff'`,
      [world.external.id],
    )
    expect(grants[0]?.count, 'the external account holds a live staff role grant').toBe('1')

    const { rows: links } = await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count
         FROM role_permission rp
         JOIN permission p ON p.id = rp.permission_id
        WHERE rp.role_id = $1 AND p.code = $2`,
      [world.staff.roleIds[0], STAFF_PERMISSION],
    )
    expect(links[0]?.count, 'and that role really carries the payroll permission').toBe('1')
  })

  it('refuses the staff permission to the external session anyway', async () => {
    const auth = createAuthService()
    const session = await auth.login(
      { realm: 'external', login: world.external.login, password: PASSWORD },
      {},
    )
    const { principal } = await buildScopeContext(session.id, DATE)

    expect(principal.realm).toBe('external')
    expect(
      auth.can(principal, STAFF_PERMISSION),
      'a portal login must never satisfy a payroll permission',
    ).toBe(false)
  })

  it('refuses even a principal that carries the permission outright', async () => {
    // The sharper form of "realm check precedes role check". A Principal is data
    // assembled per request; if `can()` only consults `permissions`, then the whole
    // guarantee rests on whoever assembled it having filtered by realm — and one
    // future code path that forgets is enough. The realm gate belongs inside `can()`.
    const auth = createAuthService()
    const forged: Principal = {
      userAccountId: world.external.id,
      realm: 'external',
      roles: [STAFF_ROLE],
      permissions: [STAFF_PERMISSION, EXTERNAL_PERMISSION],
      legalEntityId: world.legalEntityId,
    }
    expect(auth.can(forged, STAFF_PERMISSION)).toBe(false)

    // The control that keeps the assertion above honest: the same permission string is
    // satisfiable, so the refusal is the realm and not a typo in the permission code.
    expect(auth.can({ ...forged, realm: 'staff' }, STAFF_PERMISSION)).toBe(true)
    // And the external realm is not simply refused everything — it holds its own.
    expect(auth.can(forged, EXTERNAL_PERMISSION)).toBe(true)
  })

  it('does not even advertise the staff permission to the external session', async () => {
    // `me()` drives the client's navigation. If it reports the permission, the portal
    // renders a payroll screen that fails on every call — which reads to the user as a
    // broken product rather than as a boundary, and to an attacker as a map.
    const auth = createAuthService()
    const session = await auth.login(
      { realm: 'external', login: world.external.login, password: PASSWORD },
      {},
    )
    const me = await auth.me(session.id)

    expect(me.realm).toBe('external')
    expect(me.permissions).not.toContain(STAFF_PERMISSION)
    expect(me.permissions).toContain(EXTERNAL_PERMISSION)
    expect(me.roles).not.toContain(STAFF_ROLE)
  })
})
