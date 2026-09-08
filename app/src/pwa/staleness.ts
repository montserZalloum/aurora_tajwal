import type { SyncReferenceSliceResponse, SyncStatusResponse } from '@tajwal/contracts'

/**
 * THE ONE LOCAL DERIVATION THIS DESIGN PERMITS (`sync.ts:309-311`): «`stale` is the server's
 * verdict AT `generated_at`. As days pass with no network the tablet recomputes it from
 * `generated_at` + `staleness_window_days`». Everything else about freshness is the server's.
 *
 * Pins, sourced:
 *   · stale ⇔ age > window — spec.md:417 «when the slice is OLDER THAN `staleness_window_days`»;
 *     the server's own verdict in `t11.spec.tsx`'s fixture reads the same way (`age_days >
 *     staleness_window_days`). A slice exactly `window` days old is NOT stale.
 *   · warning ⇔ age ≥ warning_at_days and not yet stale — `sync.ts:80-86` («when the warning
 *     STARTS»), `sync.ts:331-333`.
 *   · the server's `stale: true` is never overturned locally: a verdict the server reached at
 *     `generated_at` cannot become false by the tablet's clock running slow.
 *   · age in whole days is `floor(seconds / 86_400)` — integer seconds like every duration
 *     (CONVENTIONS §3), and a slice 6 days 23 hours old is «6 days», on the fresh side of a
 *     7-day window, exactly as the server's `age_days` would say.
 */

export type StalenessVerdict = {
  age_seconds: number
  age_days: number
  stale: boolean
  /** Approaching the window while not yet past it — T-11's amber, T-11's refresh offer. */
  warning: boolean
  staleness_window_days: number
  warning_at_days: number
}

type SliceLike = Pick<
  SyncReferenceSliceResponse,
  'generated_at' | 'staleness_window_days' | 'warning_at_days' | 'stale'
>

export function sliceVerdict(slice: SliceLike, now: Date = new Date()): StalenessVerdict {
  const generated = new Date(slice.generated_at).getTime()
  const elapsedMs = Math.max(0, now.getTime() - generated)
  const age_seconds = Math.floor(elapsedMs / 1000)
  const age_days = Math.floor(age_seconds / 86_400)
  const stale = slice.stale || age_days > slice.staleness_window_days
  const warning = !stale && age_days >= slice.warning_at_days
  return {
    age_seconds,
    age_days,
    stale,
    warning,
    staleness_window_days: slice.staleness_window_days,
    warning_at_days: slice.warning_at_days,
  }
}

/** The same verdict from `GET /sync/status`'s own slice summary, which carries the window on
 *  the response rather than on the slice. Null slice = the server has issued none. */
export function statusVerdict(status: SyncStatusResponse, now: Date = new Date()): StalenessVerdict | null {
  const slice = status.latest_reference_slice
  if (!slice) return null
  return sliceVerdict(
    {
      generated_at: slice.generated_at,
      stale: slice.stale,
      staleness_window_days: status.staleness_window_days,
      warning_at_days: status.warning_at_days,
    },
    now,
  )
}
