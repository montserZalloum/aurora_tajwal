import type { ApprovalStationRow } from '@tajwal/contracts'

/**
 * Pure sequence helpers for workflow stations.
 *
 * `allowedNext` is the P1 daily-sheet router: every attendance station holds the sheet,
 * and the final configured sequence—not a station kind—completes the chain.
 */

function bySequence(stations: readonly ApprovalStationRow[]): ApprovalStationRow[] {
  return stations.toSorted((a, b) => a.sequence - b.sequence)
}

/**
 * PD-652 (F-4): the destinations a sender may choose from a holding station.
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
