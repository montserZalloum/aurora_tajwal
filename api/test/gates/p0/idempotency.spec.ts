import { DOMAIN_ERROR_CODES, type ErrorEnvelope } from '@tajwal/contracts'
import type { Agent, Response } from 'supertest'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * Phase-0 exit gate, `gate.md` §2 row `api/test/gates/p0/idempotency.spec.ts`:
 * "same key + same body → same response, one side effect; same key + different body
 * → 422". Red until P0-T10 builds `api/src/platform/http/*`.
 *
 * Why this is a gate and not a nicety. Offline replay (`POST /api/sync/outbox`,
 * phase 3) rests on it entirely. A field supervisor's tablet that has been out of
 * coverage for a week re-sends the week when it reconnects — and re-sends it more
 * than once, because that is what a retry on a timeout, a background sync and a
 * second tab all do. If the key does not hold, the week is captured twice, the men
 * are paid twice, and the correction becomes a hand adjustment of exactly the kind
 * the exceptions ledger exists to abolish.
 *
 * The `in_flight` claim in `api/db/migrations/0008_platform.sql` is the half that
 * gets forgotten. Storing the response AFTER the handler has run deduplicates a
 * SEQUENTIAL replay and does nothing whatsoever for two replays that are in the air
 * at the same time — which is the ordinary shape of a phone retrying on a timeout on
 * a bad link. So the last scenario here fires four at once.
 *
 * The endpoint driven is `POST /api/reason-codes` (spec §4). Any mutating endpoint
 * would do; this one was chosen because its side effect is one countable row, its
 * body is small enough to vary meaningfully, and creating a reason code is not a
 * sensitive action, so the mandatory-reason rule (spec §2.7) cannot confuse a 422
 * about the key with a 422 about the payload.
 */

/** One client-generated key, ULID-shaped as `app/src/api/client.ts` will generate them. */
const KEY = '01JAHDEMPTNCYKEYGATE000001'

const REASON_CODE = {
  domain: 'payroll',
  name_ar: 'تعديل يدوي',
  requires_note: true,
}

/** The stored claim, as migration 0008 shapes it. */
type StoredKey = {
  key: string
  actor_id: string
  method: string
  path: string
  request_hash: string
  response_status: number | null
  response_body: unknown
  state: string
  created_at: Date
  completed_at: Date | null
}

async function postReasonCode(
  agent: Agent,
  key: string,
  body: Record<string, unknown>,
): Promise<Response> {
  return await agent.post('/api/reason-codes').set('Idempotency-Key', key).send(body)
}

async function reasonCodeCount(nameAr: string): Promise<number> {
  const { rows } = await ownerPool().query<{ count: string }>(
    'SELECT count(*)::text AS count FROM reason_code WHERE name_ar = $1',
    [nameAr],
  )
  return Number(rows[0]?.count ?? '0')
}

async function storedKeys(key: string): Promise<StoredKey[]> {
  const { rows } = await ownerPool().query<StoredKey>(
    `SELECT key, actor_id, method, path, request_hash, response_status, response_body,
            state, created_at, completed_at
       FROM idempotency_key
      WHERE key = $1
      ORDER BY actor_id`,
    [key],
  )
  return rows
}

describe('phase-0 gate · Idempotency-Key', () => {
  let app!: TestApp
  let agent!: Agent
  let actorId!: string

  beforeEach(async () => {
    app = await createTestApp()
    const staff = await app.asStaff()
    agent = staff.agent
    actorId = staff.userAccountId
  })

  afterEach(async () => {
    await app?.close()
  })

  it('replays the stored response and leaves exactly one side effect', async () => {
    const first = await postReasonCode(agent, KEY, REASON_CODE)
    expect(first.status, first.text).toBe(201)

    const replay = await postReasonCode(agent, KEY, REASON_CODE)

    // The same response, not merely another successful one. A tablet whose first
    // attempt timed out never saw the id it created; the replay is its only chance to
    // learn what it made, so an equivalent-but-different response is a failure.
    expect(replay.status).toBe(first.status)
    expect(replay.body).toEqual(first.body)

    expect(await reasonCodeCount(REASON_CODE.name_ar), 'one key, one row').toBe(1)
  })

  it('claims the key against the actor and stores the response on it', async () => {
    const first = await postReasonCode(agent, KEY, REASON_CODE)
    expect(first.status, first.text).toBe(201)

    const stored = await storedKeys(KEY)
    expect(stored, 'the key must be recorded, not merely honoured in memory').toHaveLength(1)
    expect(stored[0]?.actor_id).toBe(actorId)
    expect(stored[0]?.method).toBe('POST')
    expect(stored[0]?.path).toBe('/api/reason-codes')
    expect(stored[0]?.state).toBe('complete')
    expect(stored[0]?.response_status).toBe(201)
    expect(stored[0]?.response_body).toEqual(first.body)
    // The hash is what makes the "different body" case detectable at all.
    expect(stored[0]?.request_hash.length ?? 0).toBeGreaterThan(0)
    expect(stored[0]?.completed_at).not.toBeNull()

    await postReasonCode(agent, KEY, REASON_CODE)
    const after = await storedKeys(KEY)
    expect(after, 'a replay adds no claim').toHaveLength(1)
    // If created_at moved, the row was rewritten — meaning the handler ran again and
    // the second response merely happened to look like the first.
    expect(after[0]?.created_at).toEqual(stored[0]?.created_at)
  })

  it('rejects the same key carrying a different body, and creates nothing', async () => {
    const first = await postReasonCode(agent, KEY, REASON_CODE)
    expect(first.status, first.text).toBe(201)

    const conflictingName = 'سبب مختلف'
    const conflicting = await postReasonCode(agent, KEY, { ...REASON_CODE, name_ar: conflictingName })
    expect(conflicting.status).toBe(422)
    const envelope = conflicting.body as ErrorEnvelope
    expect(envelope.code).toBe(
      DOMAIN_ERROR_CODES.IdempotencyKeyConflict,
    )
    expect(envelope.message_ar).toBe('مفتاح الطلب التقني استُخدم سابقاً بجسم طلب مختلف')
    expect(envelope.message_ar).not.toContain(KEY)
    expect(envelope.details).toMatchObject({ key: KEY })

    // The status matters less than the absence. One key meaning two different
    // requests is a client bug; serving the first request's response would hide it,
    // and serving the second would double the side effect the key exists to prevent.
    expect(await reasonCodeCount(conflictingName)).toBe(0)
    expect(await reasonCodeCount(REASON_CODE.name_ar)).toBe(1)

    const stored = await storedKeys(KEY)
    expect(stored, 'the conflict must not overwrite the claim').toHaveLength(1)
    expect(stored[0]?.response_status).toBe(201)
  })

  it('scopes the key to the actor, so two devices cannot swallow each other', async () => {
    // Keys are generated on the client (`app/src/api/client.ts`), which means two
    // tablets can produce the same one after a reinstall or a clock reset. The
    // primary key in migration 0008 is (key, actor_id) for exactly this reason: one
    // supervisor's replay window must never be able to discard another's captures.
    const other = await app.asStaff({ login: 'second-supervisor' })

    const mine = await postReasonCode(agent, KEY, REASON_CODE)
    expect(mine.status, mine.text).toBe(201)

    const theirsName = 'سبب الجهاز الثاني'
    const theirs = await postReasonCode(other.agent, KEY, { ...REASON_CODE, name_ar: theirsName })
    expect(theirs.status, theirs.text).toBe(201)

    expect(await reasonCodeCount(REASON_CODE.name_ar)).toBe(1)
    expect(await reasonCodeCount(theirsName)).toBe(1)

    const stored = await storedKeys(KEY)
    expect(stored).toHaveLength(2)
    expect(new Set(stored.map((row) => row.actor_id)).size).toBe(2)
  })

  it('does not execute twice when four replays are in the air at once', async () => {
    // The `in_flight` claim of migration 0008, stated as the failure it prevents:
    // a store written only after the handler returns deduplicates nothing while the
    // handler is still running, and a flaky link is precisely when a client retries.
    const attempts = await Promise.all(
      Array.from({ length: 4 }, () => postReasonCode(agent, KEY, REASON_CODE)),
    )

    expect(await reasonCodeCount(REASON_CODE.name_ar), 'one key, one row, always').toBe(1)

    const stored = await storedKeys(KEY)
    expect(stored).toHaveLength(1)
    expect(stored[0]?.state).toBe('complete')

    for (const attempt of attempts) {
      // Migration 0008's column comment: the loser waits for, or reads, the stored
      // response. Either path ends with the winner's answer — never with a 500 from a
      // unique-violation that leaked out of the claim.
      expect(attempt.status, attempt.text).toBeLessThan(500)
      expect(attempt.status).toBe(attempts[0]?.status)
      expect(attempt.body).toEqual(attempts[0]?.body)
    }
  })
})

// ============ the failing handler, which nothing above ever runs (P2-FIX-01)

/**
 * `release()` — the interceptor's error path — had never been executed by a test.
 *
 * Every case above is a success path or a key conflict, and a key conflict is raised
 * BEFORE the handler runs, so the `catchError` branch that calls `release()` was
 * unreachable from this file. It is reachable from production on the first domain error
 * any caller hits while sending an `Idempotency-Key`.
 *
 * What it did there: `release()` issued `DELETE FROM idempotency_key`, the application role
 * has no DELETE grant on any table (INV-10, deliberately blanket), so the DELETE itself
 * threw — and because the rejection replaced the original error, the caller received a 500
 * `permission denied for table idempotency_key` in place of the 4xx the handler actually
 * raised. A control that is present, never exercised, and wrong in the direction that hides
 * the cause.
 *
 * Found by P2-T10's lane, which could not edit the platform and routed around it in its own
 * controller instead — the workaround is removed with this fix.
 */
describe('phase-0 gate · Idempotency-Key, when the handler fails', () => {
  let app!: TestApp
  let agent!: Agent

  beforeEach(async () => {
    app = await createTestApp()
    agent = (await app.asStaff()).agent
  })

  afterEach(async () => {
    await app?.close()
  })

  it("returns the handler's own error, not the release path's", async () => {
    const code = `REL-${Date.now().toString(36).toUpperCase()}`
    const body = { domain: 'payroll', name_ar: `سبب تجريبي ${code}` }

    const first = await postReasonCode(agent, `key-rel-1-${code}`, body)
    expect(first.status, first.text).toBe(201)

    // A DIFFERENT key, so the interceptor claims it, runs the handler, and the handler
    // fails on the duplicate. That is the only route to `release()`.
    const second = await postReasonCode(agent, `key-rel-2-${code}`, body)
    const envelope = second.body as ErrorEnvelope

    // The property under test is WHOSE error comes back, not which status it carries.
    // `POST /reason-codes` not translating its own unique violation into a domain 409 is a
    // separate, pre-existing gap in that controller — this case is about the interceptor
    // replacing whatever the handler raised with a permission error of its own.
    expect(
      envelope.message_en,
      'the caller is owed the handler\'s failure, not the interceptor\'s bookkeeping',
    ).toContain('reason name')
    expect(
      envelope.message_en,
      'and never `permission denied for table idempotency_key` — release() must not speak',
    ).not.toContain('idempotency_key')
  })

  it('leaves the key re-usable after the failure, which is what releasing it is for', async () => {
    const code = `RETRY-${Date.now().toString(36).toUpperCase()}`
    const key = `key-retry-${code}`
    const taken = `${code}-TAKEN`

    expect(
      (await postReasonCode(agent, `${key}-seed`, { domain: 'payroll', name_ar: `سبب ${taken}` }))
        .status,
    ).toBe(201)

    // The body VALIDATES, so the handler runs and fails inside it — the only route to
    // `release()`. (That this particular controller answers an untranslated unique
    // violation with a 500 is a separate, pre-existing gap; it is not this case's subject.)
    await postReasonCode(agent, key, { domain: 'payroll', name_ar: `سبب ${taken}` })

    const afterFailure = await storedKeys(key)
    expect(
      afterFailure[0]?.state,
      'the claim is RELEASED, not left in_flight — a stuck claim makes every retry wait on ' +
        'waitForComplete and then time out, and it is not deleted because the app role has ' +
        'no DELETE grant anywhere (INV-10, migration 0206)',
    ).toBe('released')

    // The SAME key, now with a body that works: a released claim lets the genuine retry
    // through, and it is the retry that produces the row.
    const retryName = `سبب تجريبي ${code}`
    const retried = await postReasonCode(agent, key, { domain: 'payroll', name_ar: retryName })
    expect(retried.status, retried.text).toBe(201)
    expect(await reasonCodeCount(retryName), 'and the retry created exactly one').toBe(1)
  })
})
