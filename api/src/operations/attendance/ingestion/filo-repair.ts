import type { PunchEventRow } from '@tajwal/contracts'
import { BUSINESS_TIMEZONE, toBusinessDate } from '../../../platform/time.js'
import type { FiloRepairedPair, FiloRepairer, FiloRepairResult } from '../index.js'

/**
 * §2.3's night re-pairing — P3-T06. Ported verbatim, pair for pair, from the audited
 * `repair_nights()` in `verification-scripts/08-filo/filo_20260815.py:232-292`, the oracle
 * `filo-aug.json` was generated against and that `filo-verification-unit.spec.ts` / `c4-filo-
 * night-split.spec.ts` measure this file against.
 *
 * PURE AND SYNCHRONOUS (RULINGS.md T06 brief): no database, no `punch_pair`, no
 * `cleaning_action`. Both spec files call `repairer.repair(events)` with no `await` — a
 * `Promise` return would make `result.pairs` `undefined` and fail with a `TypeError` instead
 * of an assertion.
 *
 * THE RULE (spec.md:236): group by badge; an out-only event at business date D joins the
 * in-only event at D−1 for the SAME badge, ONLY when the in-event's Amman wall-clock is
 * LATER than the out-event's — that is what tells a genuine night shift (19:34 → 07:51) apart
 * from two cut-off day shifts that merely sit on adjacent calendar rows (out 16:53 Friday, in
 * 07:42 Saturday). `entry_date` is D−1 (BR-5) — the day the shift STARTED.
 *
 * NEVER EMITS `filo_row`: a both-sided sheet row is the IMPORTER's same-day pair (RULINGS.md
 * R-C), formed by P3-T05's `ingest()`, never by this file. The corpus's one `filo_row` is
 * TEJ465 (2026-08-14, 16:51→16:52, row 207) — c2-noise-pair.spec.ts's subject — and it never
 * reaches this function because both owned specs exclude row 207 before seeding.
 *
 * NOTHING IS DROPPED (§2.3, INV-10): every leftover check-in id comes back in
 * `unpaired_in_event_ids`, every leftover check-out id in `orphan_out_event_ids`.
 *
 * BUSINESS DATES COME FROM `toBusinessDate()`, NEVER FROM SLICING `punched_at`
 * (CONVENTIONS §3): the specs read `punched_at` back as `punched_at::text` from a session
 * whose TimeZone is UTC (`platform/db/pool.ts:43`), so a 19:34 Amman punch renders as
 * `'2026-08-14 16:34:00+00'`. Slicing the first ten characters is green on this corpus (it
 * has no punch before 03:00 Amman) and silently wrong for any real file that does.
 */

/** `'19:34'`-style clock, but as the Amman wall-clock minute-of-day of an instant. */
const clockFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: BUSINESS_TIMEZONE,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

function ammanClockMinutes(at: Date): number {
  const parts = clockFormatter.formatToParts(at)
  const hour = Number(parts.find((part) => part.type === 'hour')?.value)
  const minute = Number(parts.find((part) => part.type === 'minute')?.value)
  return hour * 60 + minute
}

const DATE_PARTS = /^(\d{4})-(\d{2})-(\d{2})$/

/** Plain calendar arithmetic on a `yyyy-MM-dd` string — never a timezone conversion. */
function dayBefore(date: string): string {
  const match = DATE_PARTS.exec(date)
  if (!match) throw new TypeError(`not a business date (expected yyyy-MM-dd): ${date}`)
  const [, year, month, day] = match
  const prev = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day) - 1))
  const yyyy = String(prev.getUTCFullYear()).padStart(4, '0')
  const mm = String(prev.getUTCMonth() + 1).padStart(2, '0')
  const dd = String(prev.getUTCDate()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd}`
}

type Located = {
  event: PunchEventRow
  /** The event's Asia/Amman business date. */
  date: string
  /** The event's Asia/Amman wall-clock minute-of-day — for the `in_clock > out_clock` guard only. */
  clockMinutes: number
}

export function repairFiloNights(events: readonly PunchEventRow[]): FiloRepairResult {
  const located: Located[] = events.map((event) => {
    const at = new Date(event.punched_at)
    return { event, date: toBusinessDate(at), clockMinutes: ammanClockMinutes(at) }
  })

  const byBadge = new Map<string, Located[]>()
  for (const item of located) {
    const list = byBadge.get(item.event.raw_badge)
    if (list) list.push(item)
    else byBadge.set(item.event.raw_badge, [item])
  }

  const used = new Set<string>()
  const pairs: FiloRepairedPair[] = []

  // Deterministic: badges in sorted order, events within a badge in date order — as the
  // Python does (`sorted(by_badge)`, `sorted(by_badge[badge], key=lambda x: x["date"])`).
  for (const badge of Array.from(byBadge.keys()).toSorted((a, b) => a < b ? -1 : a > b ? 1 : 0)) {
    const items = byBadge.get(badge)!.toSorted((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    // Keyed on check-in events ONLY, and as a LIST per date — never a single collapsed
    // `Map<date, item>`. A both-sided FILO row synthesises a check-in AND a check-out sharing
    // one business date; collapsing to one entry per date lets the check-out silently
    // overwrite the check-in the night-repair lookup needs, dropping a genuine night shift
    // into `unpaired_in_event_ids`/`orphan_out_event_ids` instead of pairing it (§2.3, INV-10:
    // a one-sided row is never dropped, and that guarantee cannot depend on this corpus
    // happening to have no same-date collision).
    const checkInsByDate = new Map<string, Located[]>()
    for (const item of items) {
      if (item.event.punch_state !== 'check_in') continue
      const list = checkInsByDate.get(item.date)
      if (list) list.push(item)
      else checkInsByDate.set(item.date, [item])
    }

    for (const item of items) {
      if (item.event.punch_state !== 'check_out' || used.has(item.event.id)) continue

      const candidates = checkInsByDate.get(dayBefore(item.date))
      const prev = candidates?.find(
        (candidate) =>
          !used.has(candidate.event.id) &&
          // THE RULE: the in-clock must be LATER than the out-clock — the shift crossed
          // midnight. Never dropped: implement it even though this corpus has no near-miss.
          candidate.clockMinutes > item.clockMinutes,
      )
      if (prev) {
        pairs.push({
          in_event_id: prev.event.id,
          out_event_id: item.event.id,
          // BR-5: the day the shift STARTED, D−1 — which is exactly the in-event's own
          // business date on a genuine night repair.
          entry_date: prev.date,
          // Exact instant difference in whole seconds. No rounding (FR-ATT-14).
          duration_seconds:
            (new Date(item.event.punched_at).getTime() - new Date(prev.event.punched_at).getTime()) / 1000,
          pairing_method: 'filo_night_repair',
        })
        used.add(prev.event.id)
        used.add(item.event.id)
      }
    }
  }

  const unpaired_in_event_ids: string[] = []
  const orphan_out_event_ids: string[] = []
  for (const item of located) {
    if (used.has(item.event.id)) continue
    if (item.event.punch_state === 'check_in') unpaired_in_event_ids.push(item.event.id)
    else orphan_out_event_ids.push(item.event.id)
  }

  return { pairs, unpaired_in_event_ids, orphan_out_event_ids }
}

export function createFiloNightRepairer(): FiloRepairer {
  return { repair: repairFiloNights }
}
