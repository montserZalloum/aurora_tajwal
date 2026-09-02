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
  code: 'MANUAL_ADJ',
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

async function reasonCodeCount(code: string): Promise<number> {
  const { rows } = await ownerPool().query<{ count: string }>(
    'SELECT count(*)::text AS count FROM reason_code WHERE code = $1',
    [code],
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

    expect(await reasonCodeCount(REASON_CODE.code), 'one key, one row').toBe(1)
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

    const conflicting = await postReasonCode(agent, KEY, { ...REASON_CODE, code: 'OTHER_ADJ' })
    expect(conflicting.status).toBe(422)
    expect((conflicting.body as ErrorEnvelope).code).toBe(
      DOMAIN_ERROR_CODES.IdempotencyKeyConflict,
    )

    // The status matters less than the absence. One key meaning two different
    // requests is a client bug; serving the first request's response would hide it,
    // and serving the second would double the side effect the key exists to prevent.
    expect(await reasonCodeCount('OTHER_ADJ')).toBe(0)
    expect(await reasonCodeCount(REASON_CODE.code)).toBe(1)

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

    const theirs = await postReasonCode(other.agent, KEY, { ...REASON_CODE, code: 'THEIR_ADJ' })
    expect(theirs.status, theirs.text).toBe(201)

    expect(await reasonCodeCount(REASON_CODE.code)).toBe(1)
    expect(await reasonCodeCount('THEIR_ADJ')).toBe(1)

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

    expect(await reasonCodeCount(REASON_CODE.code), 'one key, one row, always').toBe(1)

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
