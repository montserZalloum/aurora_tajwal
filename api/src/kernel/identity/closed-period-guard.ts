import { PeriodClosed } from '@tajwal/contracts'
import type { Tx } from '../../platform/db/tx.js'

/**
 * E2E-013: dated identity writes cannot change the meaning of a closed pay month.
 * Otherwise frozen pay and a later date-keyed read (or punch replay) disagree.
 * After close the path is فروقات. The changed days are half-open `[from, to)`;
 * `to = null` is open-ended, and the earliest overlapping closed month names the 409.
 */
export async function assertNoClosedPeriodOver(
  tx: Tx,
  departmentIds: readonly (string | null)[],
  from: string,
  to: string | null,
): Promise<void> {
  const ids = [...new Set(departmentIds.filter((id): id is string => id !== null))]
  if (ids.length === 0) return
  const { rows } = await tx.query<{ id: string; year_month: string; status: string }>(
    `SELECT id, trim(year_month) AS year_month, status
       FROM accounting_period
      WHERE department_id = ANY($1::text[])
        AND status = 'closed'
        AND year_month >= to_char($2::date, 'YYYY-MM')
        AND ($3::date IS NULL OR to_date(year_month, 'YYYY-MM') < $3::date)
      ORDER BY year_month
      LIMIT 1`,
    [ids, from, to],
  )
  const closed = rows[0]
  if (closed) {
    throw new PeriodClosed({ periodId: closed.id, yearMonth: closed.year_month, status: closed.status })
  }
}
