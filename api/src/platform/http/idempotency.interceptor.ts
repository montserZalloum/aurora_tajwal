import { createHash } from 'node:crypto'
import {
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common'
import { HTTP_CODE_METADATA } from '@nestjs/common/constants.js'
import { Reflector } from '@nestjs/core'
import { DOMAIN_ERROR_CODES, DomainError } from '@tajwal/contracts'
import { catchError, from, map, of, switchMap, type Observable } from 'rxjs'
import { appPool } from '../db/pool.js'
import type { HttpRequest } from './http-request.js'

/**
 * CONVENTIONS §4: every mutating endpoint accepts `Idempotency-Key`. Same key +
 * same body returns the STORED response and produces ONE side effect; same key
 * + different body is 422; two CONCURRENT replays must not both execute — the
 * `state = 'in_flight'` claim in migration 0008 exists for exactly that last
 * one. Phase 3's offline replay (`POST /api/sync/outbox`) rests on this
 * entirely: a field supervisor's phone re-sending a week of captures on a bad
 * link must not double the week.
 *
 * How the winner/loser race is decided WITHOUT ever letting a loser run the
 * handler: `INSERT ... ON CONFLICT (key, actor_id) DO NOTHING`. Postgres
 * serialises concurrent inserts on the same primary key, so exactly one caller
 * gets a returned row — the winner, who proceeds to `next.handle()` and, once
 * it resolves, stamps the row `complete` with the real response. Every loser
 * gets zero rows back, reads the row that IS there, and either replays it (already
 * complete) or polls until it is (still in_flight) — it never calls the handler.
 *
 * Why the status code needs no bookkeeping of its own on replay: Nest computes
 * the HTTP status from the ROUTE's metadata (`@HttpCode()`, else 201 for POST /
 * 200 otherwise) in `RouterExecutionContext`, independently of what this
 * interceptor returns — so emitting the stored body through the SAME route
 * reproduces the SAME status automatically, on every replay, without this file
 * touching `res.status()` at all. What IS computed here, the same way Nest
 * computes it, is the status persisted into `idempotency_key.response_status` —
 * that column has no other source of truth.
 */

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

type StoredKeyRow = {
  response_status: number | null
  response_body: unknown
  request_hash: string
  state: 'in_flight' | 'complete' | 'released'
}

/** Key-sorted JSON so two structurally-equal bodies hash identically. */
function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  const entries = Object.keys(value)
    .toSorted()
    .map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`)
  return `{${entries.join(',')}}`
}

function hashOf(body: unknown): string {
  return createHash('sha256').update(canonical(body ?? null)).digest('hex')
}

async function fetchRow(key: string, actorId: string): Promise<StoredKeyRow | undefined> {
  const { rows } = await appPool().query<StoredKeyRow>(
    'SELECT response_status, response_body, request_hash, state FROM idempotency_key WHERE key = $1 AND actor_id = $2',
    [key, actorId],
  )
  return rows[0]
}

type ClaimArgs = {
  key: string
  actorId: string
  method: string
  path: string
  hash: string
  traceId: string
}

/** Wins the claim (returns `'won'`) or hands back whatever row is already there. */
async function claim(args: ClaimArgs): Promise<'won' | StoredKeyRow> {
  const { rows } = await appPool().query<{ key: string }>(
    `INSERT INTO idempotency_key (key, actor_id, method, path, request_hash, trace_id, state)
     VALUES ($1, $2, $3, $4, $5, $6, 'in_flight')
     ON CONFLICT (key, actor_id) DO NOTHING
     RETURNING key`,
    [args.key, args.actorId, args.method, args.path, args.hash, args.traceId],
  )
  if (rows.length > 0) return 'won'

  const existing = await fetchRow(args.key, args.actorId)
  // The conflict just proved a row exists; a missing read here is a lost race
  // against a same-tick write rather than a real absence.
  if (!existing) return claim(args)

  // A RELEASED row is a claim whose handler threw: the key is free again, and the
  // caller in front of us is the genuine retry it was released for. Take it over in
  // one statement, guarded on the state we read, so two retries racing produce one
  // winner and one ordinary conflict rather than two handlers running (P2-FIX-01).
  if (existing.state === 'released') {
    const { rows: taken } = await appPool().query<{ key: string }>(
      `UPDATE idempotency_key
          SET state = 'in_flight', method = $3, path = $4, request_hash = $5,
              trace_id = $6, response_status = NULL, response_body = NULL,
              completed_at = NULL, created_at = now()
        WHERE key = $1 AND actor_id = $2 AND state = 'released'
        RETURNING key`,
      [args.key, args.actorId, args.method, args.path, args.hash, args.traceId],
    )
    if (taken.length > 0) return 'won'
    const afterRace = await fetchRow(args.key, args.actorId)
    return afterRace ?? claim(args)
  }

  return existing
}

/** Polls the claimed row until the winner marks it complete. */
async function waitForComplete(key: string, actorId: string, timeoutMs = 20_000): Promise<StoredKeyRow> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const row = await fetchRow(key, actorId)
    if (row?.state === 'complete') return row
    if (Date.now() >= deadline) {
      throw new Error(
        `idempotency key "${key}" for actor ${actorId} did not complete before the wait timed out`,
      )
    }
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

async function markComplete(key: string, actorId: string, status: number, body: unknown): Promise<void> {
  await appPool().query(
    `UPDATE idempotency_key
        SET response_status = $3, response_body = $4::jsonb, state = 'complete', completed_at = now()
      WHERE key = $1 AND actor_id = $2`,
    [key, actorId, status, JSON.stringify(body ?? null)],
  )
}

/**
 * The winner's handler failed: the claim is released so a genuine retry is not stuck.
 *
 * A STATE, never a DELETE (migration 0206, P2-FIX-01). This function used to issue
 * `DELETE FROM idempotency_key`, which the application role has no grant for anywhere
 * (INV-10) — so the delete threw, its rejection REPLACED the handler's own error, and every
 * domain refusal raised under an `Idempotency-Key` reached the caller as
 * `500 permission denied for table idempotency_key`. It had never run in a test: phase 0's
 * suite covers the success path and the key conflict, and a key conflict is raised before
 * the handler runs.
 *
 * It is also `void` on purpose. Releasing the claim is bookkeeping; the caller is owed the
 * error the HANDLER raised, and a failure to tidy up must never become the answer they get.
 */
async function release(key: string, actorId: string): Promise<void> {
  try {
    await appPool().query(
      "UPDATE idempotency_key SET state = 'released' WHERE key = $1 AND actor_id = $2 AND state = 'in_flight'",
      [key, actorId],
    )
  } catch {
    // Swallowed deliberately — see above. The claim stays `in_flight` and expires on its
    // own rather than standing in front of the error the caller actually needs to read.
  }
}

function conflictError(key: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.IdempotencyKeyConflict,
    status: 422,
    messageAr: `مفتاح Idempotency-Key "${key}" استُخدم سابقاً بجسم طلب مختلف`,
    messageEn: `Idempotency-Key "${key}" was already used with a different request body`,
    details: { key },
  })
}

@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<HttpRequest>()
    const method = (req.method ?? 'GET').toUpperCase()
    if (SAFE_METHODS.has(method)) return next.handle()

    const header = req.headers['idempotency-key']
    const key = typeof header === 'string' ? header : Array.isArray(header) ? header[0] : undefined
    // The header is ACCEPTED, not mandated (CONVENTIONS §4 says "accepts"): a
    // caller that sends none gets ordinary, non-deduplicated behaviour.
    if (!key) return next.handle()

    const actorId = req.scopeContext?.principal.userAccountId
    // Every mutating route sits behind SessionGuard, so this is unreachable in
    // practice; falling through rather than throwing keeps this interceptor
    // from ever being the reason an otherwise-public write 500s.
    if (!actorId) return next.handle()

    const path = (req.originalUrl ?? '').split('?')[0] ?? ''
    const hash = hashOf(req.body)
    const traceId = req.traceId

    return from(claim({ key, actorId, method, path, hash, traceId })).pipe(
      switchMap((result) => {
        if (result === 'won') {
          const explicitStatus = this.reflector.get<number>(HTTP_CODE_METADATA, context.getHandler())
          const status = explicitStatus ?? (method === 'POST' ? 201 : 200)
          return next.handle().pipe(
            switchMap((body) =>
              // Persist BEFORE emitting downstream: Nest writes the HTTP
              // response as soon as this observable's value reaches it, and a
              // test asserting the stored row immediately after the awaited
              // HTTP call must never race the write that produces it.
              from(markComplete(key, actorId, status, body)).pipe(map(() => body)),
            ),
            catchError((error: unknown) =>
              from(release(key, actorId).then(() => Promise.reject(error))),
            ),
          )
        }

        if (result.request_hash !== hash) {
          throw conflictError(key)
        }
        if (result.state === 'complete') {
          return of(result.response_body)
        }
        return from(waitForComplete(key, actorId)).pipe(map((row) => row.response_body))
      }),
    )
  }
}
