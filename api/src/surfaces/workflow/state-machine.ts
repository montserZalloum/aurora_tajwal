import type { ApprovalStationRow } from '@tajwal/contracts'

/**
 * The subject state machine's SEQUENCE arithmetic (spec §2.1–§2.4), pure and
 * unit-testable — no DB, no transaction, no actor. Every function below takes
 * a chain's stations (any order) and answers a question purely from
 * `sequence`/`holds_subject`/`station_kind`. `chain.service.ts`/
 * `approval.service.ts` load the stations and call these; the DB write, the
 * client-item open/reopen and the notification are THEIR job, not this file's.
 *
 * The distinction that matters throughout (spec §2.4, FR-WFL-4): a `client_rep`
 * station never holds the subject (`holds_subject = false`), so "the next/
 * previous station in sequence" and "the next/previous station that actually
 * HOLDS the subject" are two different answers. `to_station_id` on an
 * `approval_action` row is the former (§2.4's "the recorded step is the client
 * station, sequence − 1"); the subject's `current_station_id` is always the
 * latter.
 */

function bySequence(stations: readonly ApprovalStationRow[]): ApprovalStationRow[] {
  return stations.toSorted((a, b) => a.sequence - b.sequence)
}

/**
 * The next HOLDING station strictly after `current` in `sequence` order —
 * skipping over a non-holding `client_rep` station in between. `null` when
 * `current` is the last holding station (`payroll_intake`, terminal — spec
 * §2.2: "approved when s is payroll_intake").
 */
export function nextHoldingStation(
  stations: readonly ApprovalStationRow[],
  current: ApprovalStationRow,
): ApprovalStationRow | null {
  return bySequence(stations).find((s) => s.sequence > current.sequence && s.holds_subject) ?? null
}

/**
 * The station at `sequence − 1`, exactly — spec §2.2/§2.4's "one station
 * back", the value `approval_action.to_station_id` records on a rejection.
 * MAY be a non-holding `client_rep` station (spec §2.4 ¶4: "the recorded STEP
 * is the client station, even though the holding landing is the supervisor").
 * `null` when `current` is the first station (nothing before it — the subject
 * returns to `captured`).
 */
export function previousStation(
  stations: readonly ApprovalStationRow[],
  current: ApprovalStationRow,
): ApprovalStationRow | null {
  return bySequence(stations).find((s) => s.sequence === current.sequence - 1) ?? null
}

/**
 * The previous HOLDING station, walking back past any non-holding station in
 * between — where a rejection actually LANDS the subject (`current_station_id`).
 * `null` when nothing holding precedes `current` (the subject returns to
 * `captured`, `current_station_id = NULL` — spec §2.2).
 */
export function previousHoldingStation(
  stations: readonly ApprovalStationRow[],
  current: ApprovalStationRow,
): ApprovalStationRow | null {
  const before = bySequence(stations).filter((s) => s.sequence < current.sequence && s.holds_subject)
  return before.at(-1) ?? null
}

/** `payroll_intake` is the one terminal `station_kind` (spec §2.1, §2.2, §2.4). */
export function isTerminal(station: ApprovalStationRow): boolean {
  return station.station_kind === 'payroll_intake'
}
