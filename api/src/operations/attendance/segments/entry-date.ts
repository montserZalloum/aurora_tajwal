import type pg from 'pg'
import { boundaryDayWindow } from '@tajwal/contracts'
import { appPool } from '../../../platform/db/pool.js'
import { currentTx } from '../../../platform/db/tx.js'
import { rosterShiftWindowsFor } from '../cleaning/roster-window.js'
import {
  groupSegmentEntryDate,
  type PreviousSegment,
  type ShiftGrouping,
  type ShiftGroupingParameters,
  type ShiftGroupingWindowLookup,
} from './shift-grouping.js'

/** The request's transaction when one is open, the app pool otherwise — the same helper
 *  `cleaning/roster-window.ts` reads, so a write path inside a transaction sees its OWN
 *  uncommitted segments when rule 2 looks for the previous one. */
function queryable(): Pick<pg.Pool, 'query'> {
  return currentTx() ?? appPool()
}

/**
 * `segments/entry-date.ts` — the ONE place a write path asks «which roster day does this
 * segment belong to».
 *
 * `shift-grouping.ts` is deliberately a pure leaf: it takes its roster as an injected lookup so
 * the pairing state machine — which batch-loads windows once and must never touch the database
 * — can call it. The write paths (T-6 and manual capture) are the opposite: one segment, one
 * database round trip. This module is the adapter between the two, so §16's rule stays ONE
 * function that pairing, T-6 and manual capture all share, and none of the three re-derives
 * the day on its own.
 *
 * THE ROSTER COMES FROM `rostering_shift_windows()`, NOT from `pattern_day`. That function
 * resolves the day-level override layer first — an approved coverage exception's own window
 * (a 24-hour cover is 06:00 → 06:00), then the flip's transition day — and only then the
 * covering segment's shift. A helper that read `pattern_day` directly would put an override
 * day's segment on the ORIGINAL shift's day, which is the same blind spot `shiftWindowFor`
 * had before §16 (see `records/payable.service`'s grace).
 *
 * `previous` (rule 2) is read from the person's own last effective segment. It is loaded
 * lazily — only for a segment no roster window claimed — because on a rostered night the
 * window answers first and the query would be pure waste.
 */
export async function entryDateForSegment(input: {
  inAt: string
  personId: string | null
  parameters?: ShiftGroupingParameters
}): Promise<ShiftGrouping> {
  if (!input.personId) {
    // No resolved owner means no roster and no previous segment: rule 3 alone decides, which
    // is the same answer a person with an empty roster gets.
    return groupSegmentEntryDate({ inAt: input.inAt, personId: null, parameters: input.parameters })
  }
  // The window may belong to the IN's own day or to the day before (a shift running past
  // midnight owns the small hours after it), so BOTH are loaded — rule 1 tries them in that
  // fixed order.
  const byPerson = await rosterShiftWindowsFor([input.personId], dayBefore(input.inAt), ownDate(input.inAt))
  const windows: ShiftGroupingWindowLookup = (personId, entryDate) =>
    byPerson.get(personId)?.get(entryDate) ?? null

  const quickPass = groupSegmentEntryDate({
    inAt: input.inAt,
    personId: input.personId,
    windows,
    previous: null,
    parameters: input.parameters,
  })
  if (quickPass.basis !== 'own_in_date') return quickPass

  // Rule 1 did not claim it. Only now is the person's last effective segment worth a read.
  const previous = await previousEffectiveSegment(input.personId, input.inAt)
  if (!previous) return quickPass
  return groupSegmentEntryDate({
    inAt: input.inAt,
    personId: input.personId,
    windows,
    previous,
    parameters: input.parameters,
  })
}

/** The segment immediately BEFORE `inAt` on this person's stream — rule 2's «previous». */
async function previousEffectiveSegment(
  personId: string,
  inAt: string,
): Promise<PreviousSegment | null> {
  const { rows } = await queryable().query<{ entry_date: string; out_at: string }>(
    `SELECT pp.entry_date::text AS entry_date, pp.out_at::text AS out_at
       FROM punch_pair pp
      WHERE pp.person_id = $1
        AND pp.employment_contract_id IS NOT NULL
        AND pp.superseded_by_pair_id IS NULL
        AND pp.held_by_item_id IS NULL
        AND pp.in_at IS NOT NULL AND pp.out_at IS NOT NULL
        AND pp.in_at < $2::timestamptz
      ORDER BY pp.in_at DESC
      LIMIT 1`,
    [personId, inAt],
  )
  const row = rows[0]
  return row ? { entryDate: row.entry_date, outAt: row.out_at } : null
}

function ownDate(inAt: string): string {
  return ammanDate(inAt)
}

function ammanDate(instant: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Amman', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date(instant))
}

function dayBefore(inAt: string): string {
  return new Date(Date.parse(`${ownDate(inAt)}T00:00:00.000Z`) - 86_400_000).toISOString().slice(0, 10)
}

/**
 * Whether the roster window covering this person/day explains a LONG span — the §16
 * 24-hour-shift answer to `over_20h_span` and `over_16h_person_day`.
 *
 * A window is a 24-hour window when its own length is 24 h, which reads two ways: start and
 * end at the same wall clock with `crosses_midnight` (a plain 24-hour shift), or a genuine
 * 06:00 → 06:00 coverage window. Anything narrower is not, and the long-span checks stay armed
 * over it. `null` when no window covers the day — the caller then keeps the plain rule, because
 * «no roster» is not evidence of a 24-hour shift.
 */
export async function hasFullDayWindowFor(
  personId: string,
  date: string,
): Promise<{ hours: number } | null> {
  const byPerson = await rosterShiftWindowsFor([personId], date, date)
  const window = byPerson.get(personId)?.get(date)
  if (!window) return null
  const startMinutes = minutesOfDay(window.windowStart)
  const endMinutes = minutesOfDay(window.windowEnd)
  if (startMinutes === null || endMinutes === null) return null
  const lengthMinutes = endMinutes <= startMinutes ? endMinutes + 1440 - startMinutes : endMinutes - startMinutes
  return { hours: lengthMinutes / 60 }
}

function minutesOfDay(clock: string): number | null {
  const parts = clock.split(':')
  if (parts.length < 2) return null
  const hours = Number(parts[0])
  const minutes = Number(parts[1])
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return null
  return hours * 60 + minutes
}

/** The window `records/shift-window.ts` measures lateness and grace against. Structurally the
 *  same `ShiftWindow`, so `instantIsLateWithinGrace` is unchanged by where the window came from. */
export type ResolvedShiftWindow = {
  windowStart: string
  windowEnd: string
  crossesMidnight: boolean
}

/**
 * The OVERRIDE-AWARE window for one (person, contract, date) — item 5.
 *
 * `shiftWindowFor` reads `pattern_assignment` → `pattern_day` → `shift_type`, which is BLIND to
 * the day-level override layer. On a day an approved coverage exception or a flip transition
 * moved the shift, it hands back the ORIGINAL window, and grace is then measured against hours
 * the person was not actually rostered to work. This reads `rostering_shift_windows()`
 * instead — the same precedence the projection walk and therefore classification use: the
 * coverage exception's own window first, the transition day second, the covering segment's
 * shift otherwise.
 *
 * BOUNDARY HALVES COME FROM THE SAME `pattern_day` ROW `grid/suggested-segments.ts` uses, via
 * `boundaryDayWindow` — WS-A's logic, not a second opinion: on a `boundary_split` day
 * (`day_kind = 'boundary_split'`) the WHOLE shift window is wrong, because the shift was
 * divided between two crews and only this person's half was theirs. A split day with NO
 * `boundary_role` yields no window at all rather than the whole shift — the same refusal
 * `suggested-segments.ts` makes, and the same reason: guessing hands a supervisor hours that
 * belonged to the other crew.
 *
 * A coverage-exception row names its own window with no `pattern_day` behind it, so the role
 * join is LEFT and an absent role there means «not described by a pattern row», not «split».
 */
export async function overrideAwareShiftWindowFor(
  personId: string,
  employmentContractId: string,
  date: string,
): Promise<ResolvedShiftWindow | undefined> {
  const { rows } = await queryable().query<{
    window_start: string
    window_end: string
    crosses_midnight: boolean
    handover_moment: string | null
    boundary_role: 'incoming' | 'outgoing' | 'both' | null
  }>(
    `SELECT to_char(w.window_start, 'HH24:MI') AS window_start,
            to_char(w.window_end,   'HH24:MI') AS window_end,
            w.crosses_midnight,
            to_char(st.handover_moment, 'HH24:MI') AS handover_moment,
            pd.boundary_role
       FROM rostering_shift_windows(ARRAY[$1]::text[], $2::date, $2::date) w
       LEFT JOIN LATERAL (
         SELECT pa.roster_pattern_id
           FROM pattern_assignment pa
          WHERE pa.employment_contract_id = w.employment_contract_id
            AND pa.person_id = w.person_id
            AND w.date >= pa.valid_from
            AND (pa.valid_to IS NULL OR w.date < pa.valid_to)
          ORDER BY pa.valid_from DESC, pa.id
          LIMIT 1
       ) pa ON true
       LEFT JOIN pattern_day pd
              ON pd.roster_pattern_id = pa.roster_pattern_id
             AND pd.date = w.date
       LEFT JOIN shift_type st ON st.id = pd.shift_type_id
      WHERE w.employment_contract_id = $3
      ORDER BY w.source, w.employment_contract_id
      LIMIT 1`,
    [personId, date, employmentContractId],
  )
  const row = rows[0]
  if (!row) return undefined
  // A `boundary_split` day carries a `pattern_day.boundary_role`; that role IS the signal, and
  // the whole shift window is wrong for it (the shift was divided between two crews). No role
  // with a row behind it means the day is not a split, so the whole window stands.
  if (row.boundary_role !== null) {
    const half = boundaryDayWindow(
      { window_start: row.window_start, window_end: row.window_end, handover_moment: row.handover_moment },
      row.boundary_role === 'both' ? null : row.boundary_role,
    )
    return { windowStart: half.start, windowEnd: half.end, crossesMidnight: row.crosses_midnight }
  }
  return { windowStart: row.window_start, windowEnd: row.window_end, crossesMidnight: row.crosses_midnight }
}
