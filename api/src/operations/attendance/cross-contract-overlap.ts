/**
 * PD-661's physical-time arithmetic. This module has no database or money dependency so the
 * classifier and repair-only queue action use exactly the same strict interval boundary.
 */

export type AttendanceInterval = {
  in_at: string | Date
  out_at: string | Date
}

export type ContractIntervalInput = {
  employment_contract_id: string
  intervals: readonly AttendanceInterval[]
}

export type PersonDayContractIntervalInput = ContractIntervalInput & {
  entry_date: string
}

export type CrossContractIntervalSummary = {
  intervalUnionSeconds: number
  overlapSeconds: number
  hasPositiveCrossContractOverlap: boolean
}

export type CrossDateOverlapSummary = {
  /** Whole seconds of cross-entry-date overlap involving this subject day. */
  overlapSeconds: number
  /** The other entry dates and contracts participating in an overlap with this day. */
  counterparts: Array<{ entry_date: string; employment_contract_id: string }>
}

type MillisecondInterval = { start: number; end: number }

function epoch(value: string | Date): number {
  const result = value instanceof Date ? value.getTime() : Date.parse(value)
  if (!Number.isFinite(result)) throw new Error(`invalid attendance interval timestamp: ${String(value)}`)
  return result
}

function mergeIntervals(intervals: readonly MillisecondInterval[]): MillisecondInterval[] {
  const sorted = intervals
    .filter((interval) => interval.end > interval.start)
    .toSorted((a, b) => a.start - b.start || a.end - b.end)
  const merged: MillisecondInterval[] = []
  for (const interval of sorted) {
    const last = merged.at(-1)
    if (!last || interval.start > last.end) {
      merged.push({ ...interval })
    } else if (interval.end > last.end) {
      last.end = interval.end
    }
  }
  return merged
}

function milliseconds(intervals: readonly MillisecondInterval[]): number {
  return intervals.reduce((sum, interval) => sum + interval.end - interval.start, 0)
}

/**
 * Contract intervals are unioned within each contract first. Person union then removes time
 * shared by separate contracts; sum(contract unions) - person union is the duplicated physical
 * time. Strict inequalities make touching endpoints contribute zero overlap.
 */
export function summarizeCrossContractIntervals(
  inputs: readonly ContractIntervalInput[],
): CrossContractIntervalSummary {
  const byContract = new Map<string, MillisecondInterval[]>()
  for (const input of inputs) {
    const existing = byContract.get(input.employment_contract_id) ?? []
    for (const interval of input.intervals) {
      const start = epoch(interval.in_at)
      const end = epoch(interval.out_at)
      if (end > start) existing.push({ start, end })
    }
    byContract.set(input.employment_contract_id, existing)
  }

  const contractUnions = [...byContract.entries()].map(([employment_contract_id, intervals]) => ({
    employment_contract_id,
    intervals: mergeIntervals(intervals),
  }))
  const personUnion = mergeIntervals(contractUnions.flatMap((contract) => contract.intervals))
  const summedContractMilliseconds = contractUnions.reduce(
    (sum, contract) => sum + milliseconds(contract.intervals),
    0,
  )
  const unionMilliseconds = milliseconds(personUnion)
  let hasPositiveCrossContractOverlap = false
  for (let left = 0; left < contractUnions.length; left += 1) {
    for (let right = left + 1; right < contractUnions.length; right += 1) {
      for (const a of contractUnions[left]!.intervals) {
        for (const b of contractUnions[right]!.intervals) {
          if (a.start < b.end && b.start < a.end) {
            hasPositiveCrossContractOverlap = true
            break
          }
        }
        if (hasPositiveCrossContractOverlap) break
      }
      if (hasPositiveCrossContractOverlap) break
    }
    if (hasPositiveCrossContractOverlap) break
  }

  const seconds = (value: number) => {
    // The domain stores whole seconds. Fractions are discarded consistently for both
    // detection and the stored overlap value, so a 900 ms collision cannot open a blocker
    // whose evidence claims zero seconds.
    const result = Math.floor(value / 1000)
    if (!Number.isSafeInteger(result) || result < 0) {
      throw new Error(`person-day interval seconds are invalid: ${result}`)
    }
    return result
  }
  const overlapSeconds = seconds(Math.max(0, summedContractMilliseconds - unionMilliseconds))
  return {
    intervalUnionSeconds: seconds(unionMilliseconds),
    overlapSeconds,
    hasPositiveCrossContractOverlap: overlapSeconds > 0,
  }
}

/**
 * Find timed overlap between different contracts attributed to adjacent entry dates.
 * Each contract/date's intervals are unioned first, then an event sweep counts a positive
 * overlap only when at least two distinct contracts and at least two entry dates are active.
 * Whole-second precision matches the queue's stored evidence; touching endpoints remain clean.
 */
export function summarizeCrossDateContractIntervals(
  inputs: readonly PersonDayContractIntervalInput[],
): Map<string, CrossDateOverlapSummary> {
  const byContractAndDate = new Map<string, {
    entry_date: string
    employment_contract_id: string
    intervals: MillisecondInterval[]
  }>()
  for (const input of inputs) {
    const key = `${input.entry_date}|${input.employment_contract_id}`
    const existing = byContractAndDate.get(key) ?? {
      entry_date: input.entry_date,
      employment_contract_id: input.employment_contract_id,
      intervals: [],
    }
    for (const interval of input.intervals) {
      const start = epoch(interval.in_at)
      const end = epoch(interval.out_at)
      if (end > start) existing.intervals.push({ start, end })
    }
    byContractAndDate.set(key, existing)
  }

  const events = [...byContractAndDate.values()].flatMap((input) =>
    mergeIntervals(input.intervals).flatMap((interval) => [
      { at: interval.start, delta: 1, ...input },
      { at: interval.end, delta: -1, ...input },
    ]),
  ).toSorted((a, b) => a.at - b.at || a.delta - b.delta)
  const active = new Map<string, { entry_date: string; employment_contract_id: string; count: number }>()
  const overlapMilliseconds = new Map<string, number>()
  const counterparts = new Map<string, Map<string, { entry_date: string; employment_contract_id: string }>>()
  let previousAt: number | null = null

  for (const event of events) {
    if (previousAt !== null && event.at > previousAt) {
      const activeEntries = [...active.values()].filter((entry) => entry.count > 0)
      const activeDates = new Set(activeEntries.map((entry) => entry.entry_date))
      if (activeDates.size > 1) {
        const duration = event.at - previousAt
        for (const day of activeDates) {
          const dayEntries = activeEntries.filter((entry) => entry.entry_date === day)
          const otherEntries = activeEntries.filter((entry) =>
            areAdjacentEntryDates(day, entry.entry_date) && entry.entry_date !== day,
          )
          const dayContracts = new Set(dayEntries.map((entry) => entry.employment_contract_id))
          const matches = otherEntries.filter((entry) =>
            [...dayContracts].some((contractId) => contractId !== entry.employment_contract_id),
          )
          if (matches.length === 0) continue
          overlapMilliseconds.set(day, (overlapMilliseconds.get(day) ?? 0) + duration)
          const dayCounterparts = counterparts.get(day) ?? new Map()
          for (const match of matches) {
            dayCounterparts.set(`${match.entry_date}|${match.employment_contract_id}`, {
              entry_date: match.entry_date,
              employment_contract_id: match.employment_contract_id,
            })
          }
          counterparts.set(day, dayCounterparts)
        }
      }
    }

    const key = `${event.entry_date}|${event.employment_contract_id}`
    const current = active.get(key)
    const count = (current?.count ?? 0) + event.delta
    if (count <= 0) active.delete(key)
    else active.set(key, {
      entry_date: event.entry_date,
      employment_contract_id: event.employment_contract_id,
      count,
    })
    previousAt = event.at
  }

  const result = new Map<string, CrossDateOverlapSummary>()
  for (const [entryDate, millisecondsValue] of overlapMilliseconds) {
    const overlapSeconds = Math.floor(millisecondsValue / 1000)
    if (overlapSeconds === 0) continue
    result.set(entryDate, {
      overlapSeconds,
      counterparts: [...(counterparts.get(entryDate)?.values() ?? [])],
    })
  }
  return result
}

function areAdjacentEntryDates(left: string, right: string): boolean {
  const leftMs = Date.parse(`${left}T00:00:00.000Z`)
  const rightMs = Date.parse(`${right}T00:00:00.000Z`)
  return Math.abs(leftMs - rightMs) === 24 * 60 * 60 * 1000
}
