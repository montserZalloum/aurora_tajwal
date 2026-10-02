import { nextBusinessDate } from '../../../platform/time.js'
import { composeFromTo } from '../offline/offline-capture.js'
import type { SegmentInput } from '@tajwal/contracts'

/**
 * `segments/segment-compose.ts` — WS-D. ONE segment `HH:mm` → the Amman instants the server
 * writes, for every writer of a typed segment (POST `/attendance/manual`, PUT
 * `/{id}/segments`, T-6's typed side).
 *
 * IT WRAPS `composeFromTo` RATHER THAN REPEATING IT. PD-272's composer is the only place an
 * Asia/Amman instant is built, and `composeFromTo` already reads `out <= in` as «the next
 * day» — which is why EQUAL clocks come out as 86,400 s rather than 0, and why the 24 h form
 * needs no special case in the arithmetic at all. The schema carries the flag so a client has
 * to SAY «this is twenty-four hours» instead of the server guessing between a zero-length
 * claim and a full day (R1); once it has said so, the arithmetic is the ordinary one.
 *
 * WHAT THIS ADDS OVER THE BARE COMPOSER IS `starts_next_day`: the second half of a night
 * shift, whose clocks are smaller than the first half's. Composing `03:00 → 06:00` against
 * the roster day would put it BEFORE the `22:00` segment it follows, so the day offset is
 * applied here — to the IN, and the OUT follows the IN, which is what makes the pair eight
 * hours of one shift instead of an eleven-hour backwards jump.
 */
export type ComposedSegment = {
  /** The IN instant — what the grouping rule and the roster window are asked about. */
  inAt: string
  /** The OUT instant; one day after `inAt`'s calendar date for a night or 24 h segment. */
  outAt: string
  /** EXACT seconds, never rounded (FR-ATT-14 / `punch_pair_duration_is_exact`, 0300). */
  deviceSeconds: number
  /** The calendar date the IN lands on, before the roster grouping rule re-derives the day. */
  inDate: string
}

/**
 * Compose one segment against the contract-day the caller asked for.
 *
 * `starts_next_day` moves the day this one segment is resolved ON, not the day the record
 * lands on — the record's day is still the caller's `entry_date`, which is what keeps
 * `22:00 → 02:00` and its `03:00⁺¹ → 06:00` half on ONE row.
 */
export function composeSegmentInput(entryDate: string, segment: SegmentInput): ComposedSegment {
  const inDate = segment.starts_next_day === true ? nextBusinessDate(entryDate) : entryDate
  const composed = composeFromTo(inDate, segment.in_at, segment.out_at)
  return { inAt: composed.inAt, outAt: composed.outAt, deviceSeconds: composed.deviceSeconds, inDate }
}
