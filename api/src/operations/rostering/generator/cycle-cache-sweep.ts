import { withTransaction } from '../../../platform/db/tx.js'
import { drainRefreshQueue } from '../projections/drain.js'
import { ensureCycleCoverage } from './cycle-cache.js'

/**
 * 0735 — keeps every cycle-backed assignment cached out to the rolling horizon
 * (`cacheHorizon`): at boot (which also fills whatever the migration's backfill could not,
 * because only the snapshots' own days were copied there) and once a day after, so an
 * open-ended assignment never runs off the end of its cache.
 */
let sweepTimer: NodeJS.Timeout | undefined
let running: Promise<void> = Promise.resolve()

function sweepDisabled(): boolean {
  return process.env.ROSTER_CYCLE_SWEEP_DISABLED === '1'
}

/** One sweep, on its own transaction. Returns the number of days written. */
export async function sweepCycleCoverage(): Promise<number> {
  return withTransaction(async (tx) => {
    const written = await ensureCycleCoverage(tx)
    if (written > 0) await drainRefreshQueue(tx)
    return written
  })
}

function schedule(): void {
  running = running
    .then(() => sweepCycleCoverage())
    .then(
      () => undefined,
      (error: unknown) => {
        // eslint-disable-next-line no-console
        console.error('roster cycle cache sweep failed', error)
      },
    )
}

/** Boot sweep plus the daily one, once per process (`RosteringGeneratorModule`). */
export function startCycleCoverageSweep(): void {
  if (sweepDisabled() || sweepTimer) return
  const intervalMs = Number(process.env.ROSTER_CYCLE_SWEEP_MS ?? 86_400_000)
  if (Number.isFinite(intervalMs) && intervalMs > 0) {
    sweepTimer = setInterval(schedule, intervalMs)
    sweepTimer.unref()
  }
  schedule()
}
