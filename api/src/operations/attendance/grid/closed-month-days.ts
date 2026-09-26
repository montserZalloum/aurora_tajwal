import { appPool } from '../../../platform/db/pool.js'

/**
 * E2E-015 — the COLUMN lock (`locked_days`) T-1 and T-4 read. A day is locked when its
 * month is `closed` in the department's `accounting_period`, the same fact
 * `createAccountingPeriodLock` (money/payroll/close/lock.ts) answers per contract-day for
 * the classifier. The lock is monthly, so the answer is every day of the month or none.
 *
 * With several departments (T-4: a person on contracts in more than one), the columns lock
 * only when EVERY department's month is closed — a column shared with an open contract is
 * not frozen. No department at all locks nothing.
 */
export async function closedMonthDays(
  departmentIds: readonly (string | null)[],
  period: string,
  daysInMonth: number,
): Promise<number[]> {
  const ids = [...new Set(departmentIds.filter((id): id is string => id !== null))]
  if (ids.length === 0) return []
  const { rows } = await appPool().query<{ closed: string }>(
    `SELECT count(DISTINCT department_id)::text AS closed
       FROM accounting_period
      WHERE department_id = ANY($1::text[]) AND year_month = $2 AND status = 'closed'`,
    [ids, period],
  )
  if (Number(rows[0]?.closed ?? 0) < ids.length) return []
  return Array.from({ length: daysInMonth }, (_, i) => i + 1)
}
