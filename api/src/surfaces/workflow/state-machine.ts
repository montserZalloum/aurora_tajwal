import type { ApprovalStationRow } from '@tajwal/contracts'

/**
 * Pure sequence helpers for workflow stations.
 *
 * `allowedNext` is the P1 daily-sheet router: every attendance station holds the sheet,
 * and the final configured sequence—not a station kind—completes the chain. The holding
 * station helpers below remain for the legacy per-record path while its phase-4 edit
 * subscriptions and phase-2 readers are migrated; they retain that older client-item
 * distinction and are not used by daily-sheet routing.
 */

function bySequence(stations: readonly ApprovalStationRow[]): ApprovalStationRow[] {
  return stations.toSorted((a, b) => a.sequence - b.sequence)
}

/**
 * Legacy per-record helper: next station with `holds_subject` after `current`.
 * The P1 daily-sheet engine does not use this helper; it routes by `allowedNext` and
 * completes at the chain's final sequence.
 */
export function nextHoldingStation(
  stations: readonly ApprovalStationRow[],
  current: ApprovalStationRow,
): ApprovalStationRow | null {
  return bySequence(stations).find((s) => s.sequence > current.sequence && s.holds_subject) ?? null
}

/** Legacy per-record helper: previous sequence number used by its one-station rejection. */
export function previousStation(
  stations: readonly ApprovalStationRow[],
  current: ApprovalStationRow,
): ApprovalStationRow | null {
  return bySequence(stations).find((s) => s.sequence === current.sequence - 1) ?? null
}

/** Legacy per-record helper: previous station holding the record. P1 rejection uses path groups. */
export function previousHoldingStation(
  stations: readonly ApprovalStationRow[],
  current: ApprovalStationRow,
): ApprovalStationRow | null {
  const before = bySequence(stations).filter((s) => s.sequence < current.sequence && s.holds_subject)
  return before.at(-1) ?? null
}

/** Legacy per-record terminal rule. P1 daily-sheet completion is sequence-based. */
export function isTerminal(station: ApprovalStationRow): boolean {
  return station.station_kind === 'payroll_intake'
}

/**
 * PD-633 (F-4): the destinations a sender may choose from a holding station.
 * Every forward station is available until the first required station, inclusive.
 * The preparer is the required origin; the last station is validated as required
 * when a chain is saved.
 */
export function allowedNext(
  stations: readonly ApprovalStationRow[],
  current: ApprovalStationRow,
): ApprovalStationRow[] {
  const ordered = bySequence(stations).filter((station) => station.sequence > current.sequence)
  const allowed: ApprovalStationRow[] = []
  for (const station of ordered) {
    allowed.push(station)
    if (station.required ?? true) break
  }
  return allowed
}
