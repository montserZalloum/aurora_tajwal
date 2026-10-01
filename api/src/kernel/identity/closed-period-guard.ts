import { assertNoFrozenPeriod } from '../../platform/periods/frozen-periods.js'
import type { Tx } from '../../platform/db/tx.js'

/**
 * Classification freshness (30 Sep 2026): dated identity writes cannot change an
 * accounting period that is proposed or closed. The shared helper preserves the existing
 * PeriodClosed details for closed months and reports PeriodProposed until the proposal is
 * withdrawn. `to = null` is open-ended.
 */
export async function assertNoClosedPeriodOver(
  tx: Tx,
  departmentIds: readonly (string | null)[],
  from: string,
  to: string | null,
): Promise<void> {
  const ids = [...new Set(departmentIds.filter((id): id is string => id !== null))]
  if (ids.length === 0) return
  // This identity guard owns half-open `[from, to)` windows. The shared helper accepts an
  // inclusive end, so an exclusive month-start must not pull the following month in.
  const inclusiveTo = to === null ? null : previousCalendarDay(to)
  if (inclusiveTo !== null && inclusiveTo < from) return
  await assertNoFrozenPeriod(tx, { departmentIds: ids, from, to: inclusiveTo })
}

function previousCalendarDay(value: string): string {
  const [year, month, day] = value.split('-').map(Number)
  return new Date(Date.UTC(year!, month! - 1, day! - 1)).toISOString().slice(0, 10)
}
