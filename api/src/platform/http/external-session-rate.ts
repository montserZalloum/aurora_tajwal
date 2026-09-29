import { HttpException } from '@nestjs/common'
import { appPool } from '../db/pool.js'
import type { HttpResponse } from './http-request.js'

/** A small, configurable per-session guard behind the edge's per-IP budget.
 * PD-2 keeps the count in Postgres: atomic upserts serialize concurrent calls. */
export async function enforceExternalSessionRate(sessionId: string, res: HttpResponse): Promise<void> {
  const limit = Number(process.env.EXTERNAL_SESSION_RATE_LIMIT ?? 120)
  const windowSeconds = Number(process.env.EXTERNAL_SESSION_RATE_WINDOW_SECONDS ?? 60)
  // PostgreSQL stores hits as int4; leave one value for the over-limit marker.
  if (!Number.isInteger(limit) || limit < 1 || limit > 2_147_483_646 ||
      !Number.isInteger(windowSeconds) || windowSeconds < 1 || windowSeconds > 2_147_483_647) {
    throw new Error('external session rate configuration must fit positive PostgreSQL integers')
  }

  const { rows } = await appPool().query<{ hits: number; window_started_at: Date }>(
    `INSERT INTO external_session_rate_bucket AS bucket (session_id, window_started_at, hits)
     VALUES ($1, now(), 1)
     ON CONFLICT (session_id) DO UPDATE SET
       window_started_at = CASE
         WHEN bucket.window_started_at <= now() - make_interval(secs => $2::int) THEN now()
         ELSE bucket.window_started_at END,
       hits = CASE
         WHEN bucket.window_started_at <= now() - make_interval(secs => $2::int) THEN 1
         ELSE LEAST(bucket.hits, $3::int) + 1 END
     RETURNING hits, window_started_at`,
    [sessionId, windowSeconds, limit],
  )
  const bucket = rows[0]!
  if (bucket.hits <= limit) return

  const retryAfter = Math.max(1, Math.ceil((bucket.window_started_at.getTime() + windowSeconds * 1000 - Date.now()) / 1000))
  res.setHeader('Retry-After', String(retryAfter))
  throw new HttpException('external session request limit exceeded', 429)
}
