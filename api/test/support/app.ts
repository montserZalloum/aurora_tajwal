import { createHash, createHmac } from 'node:crypto'
import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import supertest, { type Agent } from 'supertest'
import { ulid } from 'ulid'
import { AppModule } from '../../src/app.module.js'
import { configureApp } from '../../src/platform/http/bootstrap.js'
import { SESSION_COOKIE, sessionSecret } from '../../src/platform/http/session.guard.js'
import { PERMISSIONS } from '../authz/matrix.js'
import { fixtureId, seedSession, seedUser } from '../fixtures/p0/index.js'
import { ensureReservedReasons } from '../../src/kernel/audit/reserved-reasons.js'
import { ownerPool } from '../setup.js'

/**
 * The HTTP harness the platform gate specs run against — declared here,
 * deliberately unimplemented, until P0-T10 builds `api/src/platform/http/*`.
 *
 * `idempotency.spec.ts`, `envelope.spec.ts` and `pagination-row-count.spec.ts`
 * describe conventions (CONVENTIONS.md §4) that only exist once a request has been
 * through the real interceptor chain. Standing up a hand-rolled Express app in the
 * specs would prove that the hand-rolled app behaves, which is not the property the
 * gate is about, and would let the tested wiring drift away from the wiring that
 * ships. So the specs call this, and it throws until the platform exists.
 *
 * What P0-T10 must make `createTestApp()` return:
 *
 *   - A Nest application built from `AppModule` with EVERY platform interceptor,
 *     filter and pipe installed exactly as `api/src/main.ts` installs them: the
 *     global `/api` prefix, request-id and trace-id propagation, the idempotency
 *     interceptor, the error-envelope exception filter, the validation pipe and the
 *     pagination/totals serialiser. Installing a subset here is how a convention
 *     stays green in the gate and absent in production.
 *   - An initialised app (`await nest.init()`) whose HTTP server is LISTENING on an
 *     ephemeral loopback port before any agent is handed out (P1-FIX-nn, 18 Sep 2026). It
 *     used to hold no port and let supertest bind `nest.getHttpServer()` itself — but
 *     supertest's `Test` calls `server.listen(0)` when it finds no address and
 *     `server.close()` when ITS request ends, so two requests in flight on one server
 *     (`Promise.all([agent.put(…), agent.patch(…)])`, `a09-hand-rate-override.spec.ts`)
 *     had the first response close the server under the second: `read ECONNRESET`, the
 *     a09 baseline every gate since 13 Sep carried. A server that already listens is one
 *     supertest never opens or closes, so concurrent requests are safe and the app's own
 *     `close()` remains the only thing that stops it.
 *   - Agents that carry a real session cookie. Every convention under test lives
 *     behind the auth guard, and a 401 arriving in the middle of an idempotency
 *     assertion tells nobody anything useful.
 *
 * The app must talk to the same `tajwal_test` database `api/test/setup.ts` migrates
 * and truncates, so a spec can seed through `ownerPool()` and read the result back
 * over HTTP.
 */
export type TestApp = {
  /** The initialised application, for the occasional assertion about wiring itself. */
  readonly nest: INestApplication

  /**
   * An agent with no session. Used to prove that a failure raised BEFORE the handler
   * — an unauthenticated request, a route that does not exist — still comes back in
   * the one error envelope rather than in whatever shape the framework defaults to.
   */
  anonymous(): Agent

  /**
   * Seeds a staff-realm account holding every permission in the P0 catalogue and an
   * unrestricted legal-entity data scope, opens a session for it, and returns an
   * agent carrying the session cookie together with the account id.
   *
   * Fully permitted on purpose: these three specs are about the platform, not about
   * authorisation — `api/test/authz/matrix*.spec.ts` owns that — and a 403 must never
   * be able to masquerade as a platform failure. Called twice it returns two
   * DIFFERENT accounts, which is what the idempotency actor-scoping test needs.
   */
  asStaff(options?: { login?: string }): Promise<{ agent: Agent; userAccountId: string }>

  /**
   * `asStaff()`, but in a DIFFERENT legal entity — the fixture P3-T29's tenancy probes
   * (PD-191, ORCHESTRATION §2.5 A) need and nothing in the tree could write before now.
   *
   * Sets BOTH sources of "the caller's entity", because the landed routes are split
   * between them and a fixture that set only one would make half the probes pass for
   * free:
   *   · `user_account.legal_entity_id` → `ScopeContext.principal.legalEntityId`
   *     (kernel/iam/index.ts:235, :265, :356) — what the four queue actions scope on
   *     (queue-support.ts:61-71, queue.service.ts:370).
   *   · a `data_scope` row of kind `legal_entity` → `ScopeContext.scopes` — what
   *     `scoped()` filters on, i.e. punches, imports and sync.
   *
   * Holds the SAME `[...PERMISSIONS]` role `asStaff()` grants, on purpose: roles are
   * not entity-scoped, and a probe that got 403 would be measuring the permission
   * guard, not tenancy (PD-164) — a 403 must never wear a 404's clothes.
   */
  asStaffOf(
    legalEntityId: string,
    options?: { login?: string },
  ): Promise<{ agent: Agent; userAccountId: string }>

  /**
   * `asStaff()` on the DEFAULT entity, but holding ONLY the permission codes named — the
   * helper P3-FAL-C3b-04 (PD-266) and P3-FIX-07 (PD-211) need: a per-row-class re-check
   * («both codes for a mixed diff») cannot be proved by an account that holds every code,
   * and `paste-diff-applies-nothing.spec.ts:420-422` says in writing that `asStaff()` is
   * fully permitted on purpose (PD-164). A 403 from this account is the permission layer
   * speaking, which is the one thing this helper exists to let a spec assert.
   *
   * The role is minted per distinct code SET (its code carries a digest of the sorted
   * codes), never the shared `FULL_ACCESS_ROLE`: `seedUser` inserts `role` with
   * `ON CONFLICT (code) DO NOTHING` and attaches permissions additively, so reusing one role
   * code across two subsets would silently widen the first into the union.
   */
  asStaffWith(
    permissionCodes: readonly string[],
    options?: { login?: string },
  ): Promise<{ agent: Agent; userAccountId: string }>

  /**
   * An agent for an account the spec seeded itself (through `seedUser`, say). A
   * session row is opened for the account directly; the password path is not
   * exercised, because that is `auth.spec.ts`'s subject and not this one's.
   */
  as(userAccountId: string): Promise<Agent>

  /** Shuts the application down. Safe to call on a half-built app. */
  close(): Promise<void>
}

/** `cookie-signature`'s algorithm (`val + '.' + hmac-sha256(val).base64`, unpadded), replicated
 * directly with `node:crypto` rather than imported: `cookie-signature` is a transitive dependency
 * of `cookie-parser` and pnpm's strict node_modules does not promise it is resolvable from here. */
function signSessionCookie(sessionId: string): string {
  const signature = createHmac('sha256', sessionSecret()).update(sessionId).digest('base64').replace(/=+$/, '')
  return `s:${sessionId}.${signature}`
}

const AGENT_VERBS = ['get', 'post', 'put', 'patch', 'delete'] as const

/**
 * Forces the signed session cookie onto every request the agent makes.
 * supertest's own cookie jar only ever learns a cookie from a `Set-Cookie`
 * response, and there is no login round trip here — the session row is
 * seeded directly (`seedSession`) and its cookie forged to match, which is
 * sound exactly because PD-3 makes the ROW the truth: a signature-valid cookie
 * naming a row that exists is indistinguishable from one a real login issued.
 */
function withSessionCookie(agent: Agent, sessionId: string): Agent {
  const cookie = `${SESSION_COOKIE}=${signSessionCookie(sessionId)}`
  for (const verb of AGENT_VERBS) {
    const original = agent[verb].bind(agent)
    agent[verb] = (url: string) => original(url).set('Cookie', cookie)
  }
  return agent
}

/** Every `asStaff()` call needs a fresh, unique login (`user_account` is UNIQUE (realm, login)). */
let staffSequence = 0

async function defaultLegalEntityId(): Promise<string> {
  const { rows } = await ownerPool().query<{ id: string }>(
    'SELECT id FROM legal_entity WHERE is_default = true LIMIT 1',
  )
  const id = rows[0]?.id
  if (!id) throw new Error('no default legal_entity row — has migration 0003 run?')
  return id
}

/** The role every `asStaff()` account holds — see the doc comment above: fully permitted, on purpose. */
const FULL_ACCESS_ROLE = 'p0_t10_full_access'

export async function createTestApp(): Promise<TestApp> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
  const nest = moduleRef.createNestApplication()
  // The SAME chain api/src/main.ts installs (api/src/platform/http/bootstrap.ts)
  // — the guard, the interceptor and the filter are wired via AppModule's own
  // APP_GUARD/APP_INTERCEPTOR/APP_FILTER providers, so both callers get them
  // from the same module graph without repeating the registration here.
  configureApp(nest)
  await nest.init()
  const server = nest.getHttpServer() as import('node:http').Server
  // Listen once, here, so supertest never calls `listen(0)`/`close()` per request (see the
  // header). Port 0 = ephemeral; loopback only. `nest.close()` closes this server.
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject)
      resolve()
    })
  })

  async function as(userAccountId: string): Promise<Agent> {
    const sessionId = await seedSession(userAccountId, { realm: 'staff' })
    return withSessionCookie(supertest.agent(server), sessionId)
  }

  return {
    nest,

    anonymous(): Agent {
      return supertest.agent(server)
    },

    async asStaff(options?: { login?: string }): Promise<{ agent: Agent; userAccountId: string }> {
      staffSequence += 1
      const login = options?.login ?? `p0-t10-staff-${staffSequence}-${ulid()}`
      const legalEntityId = await defaultLegalEntityId()
      const { id } = await seedUser({
        // seedUser() defaults `id` to the SAME fixed fixtureId('USER', 1) when
        // none is given — fine for a single-account spec, but asStaff() must
        // hand back a fresh account on every call (its own doc comment: called
        // twice, two DIFFERENT accounts), so a unique id is required here.
        id: ulid(),
        login,
        realm: 'staff',
        roles: [{ code: FULL_ACCESS_ROLE, permissions: [...PERMISSIONS] }],
        scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
      })
      return { agent: await as(id), userAccountId: id }
    },

    async asStaffOf(
      legalEntityId: string,
      options?: { login?: string },
    ): Promise<{ agent: Agent; userAccountId: string }> {
      staffSequence += 1
      const login = options?.login ?? `p3-t29-staff-${staffSequence}-${ulid()}`
      const { id } = await seedUser({
        // Never the shared default id — see asStaff()'s own note above.
        id: ulid(),
        login,
        realm: 'staff',
        roles: [{ code: FULL_ACCESS_ROLE, permissions: [...PERMISSIONS] }],
        scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
      })
      // `seedUser` does not name `user_account.legal_entity_id` (fixtures/p0/index.ts:297-311),
      // so the row took `DEFAULT default_legal_entity_id()` — the FIRST entity. Moved here,
      // through the owner pool, because widening `SeedUserOptions` would touch a fixture
      // three phases of specs already build against.
      const updated = await ownerPool().query('UPDATE user_account SET legal_entity_id = $2 WHERE id = $1', [
        id,
        legalEntityId,
      ])
      if (updated.rowCount !== 1) {
        throw new Error(
          `asStaffOf: UPDATE user_account SET legal_entity_id matched ${updated.rowCount} rows for ` +
            `id ${id}, expected exactly 1 — the account seedUser() just inserted is missing`,
        )
      }
      return { agent: await as(id), userAccountId: id }
    },

    async asStaffWith(
      permissionCodes: readonly string[],
      options?: { login?: string },
    ): Promise<{ agent: Agent; userAccountId: string }> {
      staffSequence += 1
      const login = options?.login ?? `p3-fal-subset-${staffSequence}-${ulid()}`
      const codes = [...new Set(permissionCodes)].toSorted()
      for (const code of codes) {
        if (!(PERMISSIONS as readonly string[]).includes(code)) {
          throw new Error(`asStaffWith: ${code} is not in api/test/authz/matrix.ts's PERMISSIONS`)
        }
      }
      // The digest LEADS the role code: `seedUser` derives the role's id from the first ten
      // non-underscore characters of the code (fixtures/p0/index.ts:314), so two subsets
      // whose codes shared a prefix would collide on the primary key, not on `code`.
      const digest = createHash('sha256').update(codes.join('|')).digest('hex').slice(0, 10)
      const legalEntityId = await defaultLegalEntityId()
      const { id } = await seedUser({
        id: ulid(),
        login,
        realm: 'staff',
        roles: [{ code: `${digest}_subset`, permissions: codes }],
        scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
      })
      return { agent: await as(id), userAccountId: id }
    },

    as,

    async close(): Promise<void> {
      try {
        await nest.close()
      } catch {
        // Safe to call on a half-built app: nothing was ever listening.
      }
    },
  }
}

/** NEVER 'SECOND' — `api/test/platform/db-platform.spec.ts:52-57` owns that string, inserting
 *  it as a bogus second `is_default` row to assert `legal_entity_one_default` refuses it. */
export const SECOND_LEGAL_ENTITY_CODE = 'TAJWAL-2'

export type SecondLegalEntity = {
  /** `legal_entity.id`. Deterministic, so a re-run reuses the row rather than adding one. */
  id: string
  /** `legal_entity.code`. */
  code: string
  /** true when THIS call inserted the row; false when it was already there. */
  created: boolean
  /**
   * Deletes the row — and, FIRST, every row that would otherwise block that DELETE with a
   * foreign-key violation. Owner-privileged (the app role has no DELETE — INV-10).
   *
   * SELF-SUFFICIENT ON PURPOSE — DOES NOT RELY ON TEST ORDER. `truncateAll()` runs in a
   * `beforeEach` (setup.ts:128-131), so it clears every business table BETWEEN tests, but
   * `afterAll` runs AFTER the LAST test in this file and BEFORE the next FILE's first
   * `beforeEach` — there is no truncation in between. Whatever the last test created against
   * this entity (a probe session's `user_account`/`session`/`data_scope`/`user_role`, or a
   * positive-write probe's own `client`/`site`/`department`/`reason_code`/
   * `overtime_authorization`) is still live when `cleanup()` runs, and every one of those
   * tables carries `legal_entity_id REFERENCES legal_entity(id)` with no `ON DELETE` action
   * (0005_iam.sql:23 for `user_account`; 0101_org.sql for `client`/`site`/`department`;
   * 0004_audit.sql for `reason_code`; 0303_overtime_authorization.sql for
   * `overtime_authorization`) — a bare `DELETE FROM legal_entity` would 23503 on whichever of
   * them happened to survive from the file's own LAST `it()`. FK order below: dependents of
   * `user_account` first, then `user_account` itself; `overtime_authorization` before the
   * `department`/`site`/`client` chain it references, and `reason_code` (no further
   * dependents of its own); the `legal_entity` row last. `stored_object` (the authorisation
   * document) is NOT included: `ObjectStore.put()` never binds a legal entity, so that row's
   * own `legal_entity_id` took the column DEFAULT (the FIRST entity) regardless of which
   * entity the `overtime_authorization` row that names it belongs to — it never references
   * THIS entity and so never blocks deleting it.
   *
   * `legal_entity` is also the one table `truncateAll()` never empties at all
   * (api/test/setup.ts:57), so a second row left behind LEAKS into every file that runs
   * after this one regardless of the FK question above. Two landed specs assert the table
   * holds exactly one row — `api/test/gates/p0/seed-idempotent.spec.ts:145-155` and
   * `api/test/platform/db-platform.spec.ts:66-69` — and would fail on the leak, not on
   * anything they are actually testing.
   */
  cleanup(): Promise<void>
}

/** A second `legal_entity` row — everything the tenancy probes (P3-T29, PD-191) need and
 *  nothing more: `data_scope.scope_ref` carries no foreign key, so a scope naming this entity
 *  needs no site, department, person, contract or device seeded inside it (appendix §2.2). */
export async function seedSecondLegalEntity(): Promise<SecondLegalEntity> {
  const id = fixtureId('LE2')
  const { rowCount } = await ownerPool().query(
    `INSERT INTO legal_entity (id, code, name_ar, name_en, is_default)
     VALUES ($1, $2, 'الكيان الثاني', 'Second Entity', false)
     ON CONFLICT (code) DO NOTHING`,
    [id, SECOND_LEGAL_ENTITY_CODE],
  )
  const { rows } = await ownerPool().query<{ id: string; code: string }>(
    'SELECT id, code FROM legal_entity WHERE code = $1',
    [SECOND_LEGAL_ENTITY_CODE],
  )
  const row = rows[0]
  if (!row) throw new Error('seedSecondLegalEntity: insert-then-read-back found no row')
  await ensureReservedReasons(ownerPool(), row.id)
  return {
    id: row.id,
    code: row.code,
    created: rowCount === 1,
    async cleanup(): Promise<void> {
      const pool = ownerPool()
      const entityId = row.id

      // W1-4: AuditWriter now stamps the actor's real entity, so synthetic events
      // written by these second-entity actors must be removed before that entity.
      await pool.query('DELETE FROM audit_event WHERE legal_entity_id = $1', [entityId])

      // Dependents of `user_account` first (session/user_role/data_scope), then the
      // accounts themselves — see the type's own doc comment for why this cannot rely on
      // truncateAll() having already run.
      await pool.query(
        'DELETE FROM session WHERE user_account_id IN (SELECT id FROM user_account WHERE legal_entity_id = $1)',
        [entityId],
      )
      await pool.query(
        'DELETE FROM user_role WHERE user_account_id IN (SELECT id FROM user_account WHERE legal_entity_id = $1)',
        [entityId],
      )
      await pool.query(
        'DELETE FROM data_scope WHERE user_account_id IN (SELECT id FROM user_account WHERE legal_entity_id = $1)',
        [entityId],
      )
      await pool.query('DELETE FROM user_account WHERE legal_entity_id = $1', [entityId])

      // A positive-write probe's own world (P3-T29 review, M4): `overtime_authorization`
      // before the `department`/`site`/`client` chain it references; `reason_code` has no
      // dependents of its own.
      await pool.query('DELETE FROM overtime_authorization WHERE legal_entity_id = $1', [entityId])
      // A tablet re-homed into the second entity (`sync-enrolment.spec.ts` CASE 3): its slices
      // and receipts first (both reference the device), then the device row.
      await pool.query('DELETE FROM sync_outbox_receipt WHERE device_client_id IN (SELECT id FROM sync_device_client WHERE legal_entity_id = $1)', [entityId])
      await pool.query('DELETE FROM sync_reference_slice WHERE legal_entity_id = $1 OR issued_to IN (SELECT id FROM sync_device_client WHERE legal_entity_id = $1)', [entityId])
      await pool.query('DELETE FROM sync_device_client WHERE legal_entity_id = $1', [entityId])
      await pool.query('DELETE FROM department WHERE legal_entity_id = $1', [entityId])
      await pool.query('DELETE FROM site WHERE legal_entity_id = $1', [entityId])
      await pool.query('DELETE FROM client WHERE legal_entity_id = $1', [entityId])
      await pool.query(
        `DELETE FROM suspense_balance
          WHERE legal_entity_id = $1
             OR reason_code_id IN (SELECT id FROM reason_code WHERE legal_entity_id = $1)`,
        [entityId],
      )
      await pool.query('DELETE FROM reason_code WHERE legal_entity_id = $1', [entityId])

      await pool.query('DELETE FROM legal_entity WHERE id = $1', [entityId])
    },
  }
}
