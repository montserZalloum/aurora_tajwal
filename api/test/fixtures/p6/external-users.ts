import { createHmac } from 'node:crypto'
import type { Agent } from 'supertest'
import { allowedPermissions, fieldRowsFor } from '../../authz/matrix.js'
import { ownerPool } from '../../setup.js'
import type { TestApp } from '../../support/app.js'
import { fixtureId, seedFieldVisibility, seedSession, seedUser } from '../p0/index.js'
import { externalAgent, type ExternalRepFixture } from '../p1/index.js'
import {
  seedClientRepActor,
  seedStationActor,
  type ClientRepActorFixture,
  type StationActorFixture,
} from './actors.js'

/**
 * Task P6-T02-B fixtures — the client's OWN delegated admin (PD-454, spec §1.2, §2.9)
 * and the commercial-owner staff actor M5/M6/M7 notify. `fixtures/p6/actors.ts`
 * (landed 255426d) has `seedStationActor`/`seedClientRepActor`/`seedEmployeeActor` for
 * the roles it already needed; `external_client_admin` and "a `project_manager` scoped
 * to one client" are this task's own additions, so they land here rather than in that
 * file (the brief: touch nothing in the fixtures that already exist).
 *
 * `seedExternalAdminFixture` mirrors `fixtures/p1/index.ts`'s `seedExternalRepFixture`
 * almost line for line — same `user_account`/`external_user_link`/`data_scope`/session
 * shape — because that is the ONLY correct way to seed an external-realm account with a
 * real session (`api/test/support/app.ts`'s `as()` always opens a STAFF session, and the
 * realm law is checked on the session before roles are consulted). It cannot simply
 * CALL `seedExternalRepFixture`, which hard-codes `external_client_rep` — the whole
 * point of `external_client_admin` is that it is a DIFFERENT role with DIFFERENT
 * grants (PD-454: `portals.external_admin.invite/reverify/offboard`, not
 * `portals.client.act/.batch`).
 *
 * The cookie-signing helper is copied from `fixtures/p1/index.ts`'s own (unexported)
 * `externalSessionCookie` for the same reason that file states there: pnpm's strict
 * node_modules does not promise `cookie-signature` resolves from here, and
 * `session.guard.js` is imported lazily so a purely-database spec importing this file
 * does not drag the Nest graph in behind it.
 */

async function externalSessionCookie(sessionId: string): Promise<string> {
  const { SESSION_COOKIE, sessionSecret } = await import(
    '../../../src/platform/http/session.guard.js'
  )
  const signature = createHmac('sha256', sessionSecret())
    .update(sessionId)
    .digest('base64')
    .replace(/=+$/, '')
  return `${SESSION_COOKIE}=s:${sessionId}.${signature}`
}

export type SeedExternalAdminFixtureOptions = {
  n?: number
  clientId: string
  login?: string
  contactEmail?: string
}

export type ExternalAdminFixture = {
  userAccountId: string
  agent: Agent
  roleId: string
  clientId: string
}

/**
 * The client's own `external_client_admin` (spec §1.2, §2.9; PD-454): invites,
 * re-verifies and offboards reps of ITS OWN client through `portals.external_admin.*`
 * — it does not approve sheets (`portals.client.act`/`.batch` stay the rep's alone,
 * matrix.ts's own comment on those two codes).
 */
export async function seedExternalAdminFixture(
  app: TestApp,
  options: SeedExternalAdminFixtureOptions,
): Promise<ExternalAdminFixture> {
  const n = options.n ?? 1
  const userAccountId = fixtureId('XADM', n)
  const login = options.login ?? `client-admin-${n}`
  const clientId = options.clientId

  // `seedUser` (fixtures/p0/index.ts) derives a role's id from
  // `ROLE${code.replaceAll('_','').slice(0,10)}` — 'external_client_rep' and
  // 'external_client_admin' BOTH collapse to the same first-ten-characters prefix
  // ('externalcl'), so a test that seeds both roles (M5 §5/§6, M7 case 2a: an admin
  // AND a rep together) has `seedUser`'s own `INSERT ... ON CONFLICT (code) DO
  // NOTHING` collide on `role_pkey` instead — the SECOND role to be seeded computes
  // the SAME id as the first, under a DIFFERENT code, which is not what `ON CONFLICT
  // (code)` catches. Pre-inserting the row under a non-colliding id here means
  // `seedUser`'s later attempt finds the CODE already taken and skips, landing on
  // this id instead — worked around at the call site, since `fixtureId`'s collapse
  // and `seedUser`'s per-role id derivation are both landed, shared code.
  const adminRoleId = fixtureId('RLXADM', n)
  await ownerPool().query(
    `INSERT INTO role (id, code, name_ar, realm, is_system)
     VALUES ($1, 'external_client_admin', 'external_client_admin', 'external', true)
     ON CONFLICT (code) DO NOTHING`,
    [adminRoleId],
  )

  const seeded = await seedUser({
    id: userAccountId,
    login,
    realm: 'external',
    roles: [
      { code: 'external_client_admin', permissions: [...allowedPermissions('external_client_admin')] },
    ],
    scopes: [{ kind: 'client', ref: clientId }],
  })
  const roleId = seeded.roleIds[0]
  if (roleId === undefined) {
    throw new Error('seedExternalAdminFixture: seedUser returned no role id for external_client_admin')
  }

  // The realm law (§2.5/§2.9) lives on the invite path, not a CHECK (0105's own
  // reasoning) — this fixture sets the column the invite path would have set, the
  // same idiom `seedExternalRepFixture` (fixtures/p1/index.ts) uses.
  await ownerPool().query('UPDATE user_account SET client_id = $2 WHERE id = $1', [
    userAccountId,
    clientId,
  ])

  await seedFieldVisibility(
    fieldRowsFor('external_client_admin').map((row) => ({
      roleId,
      entity: row.entity,
      field: row.field,
      visibility: row.expect,
    })),
  )

  await ownerPool().query(
    `INSERT INTO external_user_link
       (user_account_id, client_id, contact_email, sponsor_contact, verified_at,
        reverify_due_at, reverify_interval_days, invited_by, invited_at)
     VALUES ($1, $2, $3, 'sponsor@client.example', now(), now() + interval '90 days', 90, 'seed', now())
     ON CONFLICT (user_account_id) DO NOTHING`,
    [userAccountId, clientId, options.contactEmail ?? `${login}@client.example`],
  )

  const sessionId = await seedSession(userAccountId, { realm: 'external' })
  const rep: ExternalRepFixture = {
    userAccountId,
    login,
    clientId,
    roleId,
    sessionId,
    cookie: await externalSessionCookie(sessionId),
    reverifyIntervalDays: 90,
  }
  const agent = await externalAgent(app, rep)
  return { userAccountId, agent, roleId, clientId }
}

export type SeedExternalRepOfOptions = {
  n?: number
  clientId: string
  scopes?: Array<{ kind: 'site' | 'department'; ref: string }>
  login?: string
}

/**
 * An ordinary `external_client_rep` of `clientId`, with extra scopes beyond the
 * client-wide one `seedExternalRepFixture` already writes — a thin rename of
 * `fixtures/p6/actors.ts`'s own `seedClientRepActor` (landed 255426d), kept here so
 * M5's cast list reads `seedExternalRepOf({...})` the way the brief names it, without
 * a second implementation of the same account shape.
 */
export async function seedExternalRepOf(
  app: TestApp,
  options: SeedExternalRepOfOptions,
): Promise<ClientRepActorFixture> {
  return seedClientRepActor(app, {
    n: options.n,
    clientId: options.clientId,
    scopes: options.scopes,
    login: options.login,
  })
}

export type SeedCommercialOwnerOptions = {
  clientId: string
  login?: string
}

/**
 * "The commercial owner" (spec §2.6, §2.9; the matrix's own comment on `iam.external.*`
 * and legacy client pending notices): a STAFF `project_manager` scoped to ONE client — the
 * role M6/M7's lapse/cascade notifications and M5's realm-first probe address. A thin
 * wrapper over `fixtures/p6/actors.ts`'s `seedStationActor` (landed 255426d) with
 * `roleCode: 'project_manager'` and a `client` scope rather than the department scope
 * every OTHER station actor in that file takes — `project_manager` holds no station by
 * itself (0601 seeds no `project_manager` station in `defaultStations()`), so this
 * builder scopes it to the CLIENT instead, the boundary the commercial-owner
 * notifications and `iam.external.*` are actually about.
 */
export async function seedCommercialOwner(
  app: TestApp,
  options: SeedCommercialOwnerOptions,
): Promise<StationActorFixture> {
  return seedStationActor(app, {
    roleCode: 'project_manager',
    scopes: [{ kind: 'client', ref: options.clientId }],
    login: options.login,
  })
}
