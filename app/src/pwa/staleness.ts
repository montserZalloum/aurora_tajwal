import { useEffect, useState } from 'react'
import type { SyncReferenceSliceResponse, SyncStatusResponse } from '@tajwal/contracts'

/**
 * THE ONE LOCAL DERIVATION THIS DESIGN PERMITS (`sync.ts:309-311`): «`stale` is the server's
 * verdict AT `generated_at`. As days pass with no network the tablet recomputes it from
 * `generated_at` + `staleness_window_days`». Everything else about freshness is the server's.
 *
 * HOW THE CLOCK IS READ. The tablet's clock is not evidence (`sync.ts:300-306`), so the age
 * is never `now - generated_at` on the device's clock. It is the server's own `age` at the
 * moment of the response (`SyncReferenceSliceResponse.age`, or the status response's slice
 * summary) PLUS the time elapsed on the device SINCE THAT RESPONSE WAS RECEIVED — the
 * `stored_at` of the cached row, or a query's `dataUpdatedAt`. The device clock supplies only
 * a duration, and an absolute drift of hours or days cancels out of a duration. The first
 * wiring of both screens anchored the verdict at `server_time` alone, which froze the age at
 * the last contact: a tablet ten days out showed «0 days» forever. This is the correction.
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
  'age' | 'staleness_window_days' | 'warning_at_days' | 'stale'
>

/** An instant the device received a response: an ISO string (`CachedSliceRow.stored_at`) or
 *  epoch milliseconds (TanStack's `dataUpdatedAt`). */
export type ReceivedAt = string | number

function toMs(at: ReceivedAt): number {
  return typeof at === 'number' ? at : new Date(at).getTime()
}

/**
 * @param slice       the server's age and verdict, as received
 * @param receivedAt  when THIS device received them (default: now — i.e. no elapsed time)
 * @param now         the device's clock (default: now); only the difference is used
 */
export function sliceVerdict(
  slice: SliceLike,
  receivedAt: ReceivedAt = Date.now(),
  now: Date = new Date(),
): StalenessVerdict {
  const received = toMs(receivedAt)
  const elapsedMs = Number.isNaN(received) ? 0 : Math.max(0, now.getTime() - received)
  const age_seconds = Math.max(0, slice.age.seconds) + Math.floor(elapsedMs / 1000)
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
export function statusVerdict(
  status: SyncStatusResponse,
  receivedAt: ReceivedAt = Date.now(),
  now: Date = new Date(),
): StalenessVerdict | null {
  const slice = status.latest_reference_slice
  if (!slice) return null
  return sliceVerdict(
    {
      age: slice.age,
      stale: slice.stale,
      staleness_window_days: status.staleness_window_days,
      warning_at_days: status.warning_at_days,
    },
    receivedAt,
    now,
  )
}

/**
 * The server's clock as this device best knows it: the `server_time` of a response plus what
 * elapsed here since that response was received. It is what T-10 uses for «today» — a tablet
 * whose clock is wrong by a day would otherwise file a sheet under the wrong date, and the
 * device supplies only a duration (see the file header).
 */
export function effectiveNow(serverTime: string, receivedAt: ReceivedAt, now: Date = new Date()): Date {
  const received = toMs(receivedAt)
  const server = new Date(serverTime).getTime()
  if (Number.isNaN(server)) return now
  const elapsedMs = Number.isNaN(received) ? 0 : Math.max(0, now.getTime() - received)
  return new Date(server + elapsedMs)
}

/** yyyy-MM-dd of an instant in Asia/Amman — business dates are Amman's (CONVENTIONS §3). */
export function ammanDate(instant: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Amman',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(instant)
}

/**
 * A clock for the screens: `now`, re-read every `intervalMs` so an open T-10/T-11 sees the
 * age cross the window while the tablet sits at the site. One `Date` per tick, never a
 * `Date.now()` per render (app/AGENTS.md).
 */
export function useNow(intervalMs = 60_000): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), intervalMs)
    return () => clearInterval(t)
  }, [intervalMs])
  return now
}
