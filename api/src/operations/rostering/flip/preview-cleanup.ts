import pg from 'pg'
import { dbConfig } from '../../../platform/db/config.js'

/**
 * Owner-role maintenance, following report-run stale-row recovery. INV-10 denies
 * the application role DELETE and forbids SECURITY DEFINER functions. The one-day
 * grace preserves expired previews briefly for investigation; a confirmed flip's
 * consumed preview remains permanent evidence.
 */

export async function pruneExpiredFlipPreviews(): Promise<number> {
  const owner = new pg.Client({ connectionString: dbConfig().ownerUrl })
  await owner.connect()
  try {
    const result = await owner.query(
      `DELETE FROM flip_preview
        WHERE expires_at < now() - interval '1 day'
          AND consumed_at IS NULL
          AND consumed_by_flip_event_id IS NULL`,
    )
    return result.rowCount ?? 0
  } finally {
    await owner.end()
  }
}

let timer: ReturnType<typeof setInterval> | null = null
let running: Promise<void> = Promise.resolve()

function enqueue(): void {
  // Serialise boot and hourly runs. A second API process may race this DELETE,
  // but PostgreSQL applies the predicate once to each row.
  running = running.then(pruneExpiredFlipPreviews).then(
    () => undefined,
    (error: unknown) => {
      // eslint-disable-next-line no-console
      console.error('flip preview cleanup failed', error)
    },
  )
}

/** Follow the roster-mismatch sweep: once at boot, then hourly. */
export function startFlipPreviewCleanup(): void {
  if (process.env.FLIP_PREVIEW_CLEANUP_DISABLED === '1' || timer) return
  timer = setInterval(enqueue, 3_600_000)
  timer.unref()
  enqueue()
}
