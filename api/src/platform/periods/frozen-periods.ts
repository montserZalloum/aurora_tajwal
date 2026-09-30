import { PeriodClosed, PeriodProposed } from '@tajwal/contracts'
import type { Tx } from '../db/tx.js'

/**
 * Classification freshness (30 Sep 2026) — the ONE question every writer of an attendance or
 * classification input asks before it changes a month: is any affected department-month
 * FROZEN?
 *
 *   - `closed`   — frozen forever; the path is فروقات (PD-565, `PeriodClosed`).
 *   - `proposed` — frozen until the close proposal is withdrawn (`PeriodProposed`). The
 *                  refusal never withdraws it; the operator does.
 *   - `open` / `reopened` / no row — live; classification may refresh automatically.
 *
 * Accounting periods are per DEPARTMENT (0502), so a scope names the contracts or the
 * departments it touches and the date range. The first frozen month wins, `proposed` before
 * `closed` within the same month so the operator is told the step they can actually take.
 */
export type FrozenPeriod = {
  id: string
  departmentId: string
  yearMonth: string
  status: 'proposed' | 'closed'
}

export type FrozenPeriodScope = {
  /** Employment contracts whose department's periods are checked. */
  contractIds?: readonly string[]
  /** Departments checked directly (e.g. a department-month request). */
  departmentIds?: readonly string[]
  /** First affected date, `yyyy-MM-dd`, inclusive. */
  from: string
  /** Last affected date, `yyyy-MM-dd`, inclusive; `null` = open-ended. */
  to: string | null
}

/** Every frozen department-month the scope touches, ordered by month then proposed-first. */
export async function findFrozenPeriods(tx: Tx, scope: FrozenPeriodScope): Promise<FrozenPeriod[]> {
  const contractIds = [...new Set(scope.contractIds ?? [])]
  const departmentIds = [...new Set(scope.departmentIds ?? [])]
  if (contractIds.length === 0 && departmentIds.length === 0) return []
  const { rows } = await tx.query<{
    id: string
    department_id: string
    year_month: string
    status: 'proposed' | 'closed'
    status_priority: number
  }>(
    `SELECT DISTINCT ap.id, ap.department_id, trim(ap.year_month) AS year_month, ap.status,
            CASE ap.status WHEN 'proposed' THEN 0 ELSE 1 END AS status_priority
       FROM accounting_period ap
      WHERE ap.status IN ('proposed', 'closed')
        AND (ap.department_id = ANY($1::text[])
             OR ap.department_id IN (SELECT ec.department_id FROM employment_contract ec
                                      WHERE ec.id = ANY($2::text[])))
        AND trim(ap.year_month) >= to_char($3::date, 'YYYY-MM')
        AND ($4::date IS NULL OR trim(ap.year_month) <= to_char($4::date, 'YYYY-MM'))
      ORDER BY 3, status_priority, ap.department_id`,
    [departmentIds, contractIds, scope.from, scope.to],
  )
  return rows.map((row) => ({
    id: row.id,
    departmentId: row.department_id,
    yearMonth: row.year_month,
    status: row.status,
  }))
}

/** The refusal for one frozen month — `PeriodProposed` or `PeriodClosed`, both 409. */
export function frozenPeriodError(period: FrozenPeriod): PeriodProposed | PeriodClosed {
  return period.status === 'proposed'
    ? new PeriodProposed({ periodId: period.id, yearMonth: period.yearMonth })
    : new PeriodClosed({ periodId: period.id, yearMonth: period.yearMonth, status: 'closed' })
}

/** Refuse when the scope touches any proposed or closed department-month. */
export async function assertNoFrozenPeriod(tx: Tx, scope: FrozenPeriodScope): Promise<void> {
  const [first] = await findFrozenPeriods(tx, scope)
  if (first) throw frozenPeriodError(first)
}
