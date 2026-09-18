import type { Agent } from 'supertest'
import { allowedPermissions, type RoleCode } from '../../authz/matrix.js'
import { ownerPool } from '../../setup.js'
import type { TestApp } from '../../support/app.js'
import { fixtureId, seedUser } from '../p0/index.js'
import { externalAgent, seedExternalRepFixture } from '../p1/index.js'

/**
 * Phase-6 actor fixtures — the accounts every M spec drives a request as (spec
 * §1.2, §2.8, §2.9, §2.10; DECISIONS.md PD-454). Every station role's grants
 * come from `authz/matrix.ts`'s `allowedPermissions()` — the matrix is the
 * single source (PD-454's own reasoning) — so a spec never asserts against
 * permissions a fixture invented.
 */

export type SeedStationActorOptions = {
  roleCode: RoleCode
  scopes: Array<{ kind: string; ref: string }>
  /** Additional codes ON TOP OF `allowedPermissions(roleCode)` — a spec probing a permission the role does not hold by default. */
  permissions?: string[]
  login?: string
}

export type StationActorFixture = {
  userAccountId: string
  agent: Agent
  roleId: string
}

/**
 * A STAFF account holding EXACTLY `roleCode` — the matrix's own grants for
 * that role, plus any extra codes named — with the given `data_scope` rows and
 * a staff session (`seedUser` + `app.as()`, which opens the session and forges
 * its cookie the same way every other `asStaff*` helper in
 * `support/app.ts` does).
 */
export async function seedStationActor(
  app: TestApp,
  options: SeedStationActorOptions,
): Promise<StationActorFixture> {
  const grants = [...new Set([...allowedPermissions(options.roleCode), ...(options.permissions ?? [])])]
  const { id, roleIds } = await seedUser({
    login: options.login,
    realm: 'staff',
    roles: [{ code: options.roleCode, permissions: grants }],
    scopes: options.scopes,
  })
  const roleId = roleIds[0]
  if (roleId === undefined) {
    throw new Error(`seedStationActor: seedUser returned no role id for role ${options.roleCode}`)
  }
  const agent = await app.as(id)
  return { userAccountId: id, agent, roleId }
}

export type SeedClientRepActorOptions = {
  n?: number
  clientId: string
  /**
   * Extra `data_scope` rows beyond the `{kind: 'client', ref: clientId}` row
   * `seedExternalRepFixture` (fixtures/p1) already writes — that builder takes
   * no `scopes` option of its own (its `SeedExternalRepOptions` has none), so
   * these are inserted directly here, additively, never replacing the client
   * scope.
   */
  scopes?: Array<{ kind: 'site' | 'department'; ref: string }>
  login?: string
}

export type ClientRepActorFixture = {
  userAccountId: string
  agent: Agent
  roleId: string
}

/** An EXTERNAL `external_client_rep` account via `seedExternalRepFixture` + `externalAgent` (spec §2.9). */
export async function seedClientRepActor(
  app: TestApp,
  options: SeedClientRepActorOptions,
): Promise<ClientRepActorFixture> {
  const rep = await seedExternalRepFixture({ n: options.n, clientId: options.clientId, login: options.login })
  for (const [index, scope] of (options.scopes ?? []).entries()) {
    await ownerPool().query(
      `INSERT INTO data_scope (id, user_account_id, scope_kind, scope_ref, granted_by, valid_from)
       VALUES ($1, $2, $3, $4, 'seed', DATE '2020-01-01')`,
      [fixtureId(`DSX${rep.userAccountId.slice(-4)}`, index + 1), rep.userAccountId, scope.kind, scope.ref],
    )
  }
  const agent = await externalAgent(app, rep)
  return { userAccountId: rep.userAccountId, agent, roleId: rep.roleId }
}

export type SeedEmployeeActorOptions = {
  personId: string
  login?: string
}

export type EmployeeActorFixture = {
  userAccountId: string
  agent: Agent
  roleId: string
}

/**
 * A STAFF account holding `employee_self_service` (S-1's own role, spec
 * §2.10) bound to `personId`.
 *
 * **`person` is NOT an accepted `data_scope.scope_kind`** — `0005_iam.sql`'s
 * CHECK is `scope_kind IN ('legal_entity','client','site','department',
 * 'work_package')`, confirmed against the landed migration, not assumed. The
 * brief this fixture was written from anticipated exactly this and named the
 * fallback: `user_account.person_id` DOES exist (`0105_iam_completion.sql`'s
 * `user_account_person_fk`), so this builder sets THAT column directly — the
 * same post-`seedUser` `UPDATE` idiom `seedExternalRepFixture`
 * (`fixtures/p1/index.ts`) uses for `user_account.client_id` — and writes NO
 * `data_scope` row of kind `person`. This account therefore carries an EMPTY
 * `scopes` array; whether P6-T10's `person_id = me` predicate needs it to also
 * hold an ordinary scope (e.g. `legal_entity`) so a `ScopeContext`-consuming
 * query does not throw `MissingScopeContext` is OPEN — reported in P6-T02a's
 * structured output, not decided here.
 */
export async function seedEmployeeActor(
  app: TestApp,
  options: SeedEmployeeActorOptions,
): Promise<EmployeeActorFixture> {
  const grants = allowedPermissions('employee_self_service')
  const { id, roleIds } = await seedUser({
    login: options.login,
    realm: 'staff',
    roles: [{ code: 'employee_self_service', permissions: grants }],
    scopes: [],
  })
  const roleId = roleIds[0]
  if (roleId === undefined) {
    throw new Error('seedEmployeeActor: seedUser returned no role id for employee_self_service')
  }
  await ownerPool().query('UPDATE user_account SET person_id = $2 WHERE id = $1', [id, options.personId])
  const agent = await app.as(id)
  return { userAccountId: id, agent, roleId }
}
