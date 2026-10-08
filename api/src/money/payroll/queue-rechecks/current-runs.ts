import type { Tx } from '../../../platform/db/tx.js'

/**
 * The payroll runs a re-check reads as «what the system pays NOW» for one person-month.
 *
 * A person's month can be priced in several run SLOTS — one per (accounting period, pay
 * cycle): accounting periods are department-grain, so a man with contracts in two
 * departments has two. In each slot the CURRENT run is payroll's own choice (the billing read
 * `payslip-line.reads.ts` uses the same order): payment before post_audit before audit, then
 * the highest sequence — among FINISHED runs (`completed`/`halted`/`frozen`; a halted run is a
 * finished run, PD-406) that carry a slip of the person for the month.
 *
 * `measurable` is false — and a re-check must then leave its item open — when the person has
 * no slip for the month in any run, or when any of the slots has a run still `queued` /
 * `running`: the figure about to replace the current one is not known yet.
 */
export type CurrentPersonMonthRuns = {
  measurable: boolean
  runIds: string[]
}

const VERSION_PRIORITY = `CASE r.version_kind WHEN 'payment' THEN 3 WHEN 'post_audit' THEN 2 ELSE 1 END`

export async function currentRunsForPersonMonth(
  tx: Pick<Tx, 'query'>,
  legalEntityId: string,
  personId: string,
  period: string,
): Promise<CurrentPersonMonthRuns> {
  const { rows } = await tx.query<{ run_id: string | null; in_flight: boolean }>(
    `WITH slots AS (
       SELECT DISTINCT r.accounting_period_id, r.pay_cycle_id
         FROM payslip p
         JOIN payroll_run r ON r.id = p.payroll_run_id
        WHERE p.person_id = $1 AND trim(p.period_ref) = $2 AND r.legal_entity_id = $3
     )
     SELECT (SELECT r.id
               FROM payroll_run r
              WHERE r.accounting_period_id IS NOT DISTINCT FROM s.accounting_period_id
                AND r.pay_cycle_id IS NOT DISTINCT FROM s.pay_cycle_id
                AND r.legal_entity_id = $3
                AND r.status IN ('completed', 'halted', 'frozen')
                AND EXISTS (SELECT 1 FROM payslip p
                             WHERE p.payroll_run_id = r.id AND p.person_id = $1
                               AND trim(p.period_ref) = $2)
              ORDER BY ${VERSION_PRIORITY} DESC, r.sequence DESC, r.id DESC
              LIMIT 1) AS run_id,
            EXISTS (SELECT 1 FROM payroll_run r
                     WHERE r.accounting_period_id IS NOT DISTINCT FROM s.accounting_period_id
                       AND r.pay_cycle_id IS NOT DISTINCT FROM s.pay_cycle_id
                       AND r.legal_entity_id = $3
                       AND r.status IN ('queued', 'running')) AS in_flight
       FROM slots s`,
    [personId, period, legalEntityId],
  )
  const runIds = rows.flatMap((row) => (row.run_id ? [row.run_id] : []))
  const measurable = rows.length > 0 && runIds.length === rows.length && !rows.some((row) => row.in_flight)
  return { measurable, runIds }
}

/** A `subject_ref` / column string, or null. */
export function stringOf(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

export function isPeriod(value: string | null): value is string {
  return value !== null && /^\d{4}-(0[1-9]|1[0-2])$/.test(value)
}
