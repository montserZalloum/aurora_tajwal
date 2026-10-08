import { Money } from '@tajwal/contracts'
import type { QueueRecheck } from '../../../operations/attendance/index.js'
import { currentRunsForPersonMonth, isPeriod, stringOf } from './current-runs.js'

/**
 * `negative_net` (INV-12, `run/compute.ts` `evaluateFinalPersonNets` → `raiseNegativeNet`):
 * a person's summed net for a month below zero. Subject `{person_id, period}`.
 *
 * CLEARED only when BOTH hold:
 *   1. Every current run slot of the person-month (`current-runs.ts`) carries the person's
 *      slips with a summed net ≥ 0, and NONE of them is halted — a re-run (corrected
 *      attendance, wage, deduction) priced the month non-negative. A halted slip of any
 *      reason is a placeholder written with net 0 (`persistHaltedSlip`: a ticket, a missing
 *      bracket, an evaluator error), so its zero measured nothing.
 *   2. Nothing about a BR-9e decision is in flight for the person-month: no override still
 *      proposed or approved for `{person_id, period_ref}`, no decision `applied` (an applied
 *      carry / absorb / suspension makes the net 0 BY ITSELF, so a zero then proves nothing),
 *      and no `open` suspension.
 *
 * Anything else — no slip, a run still computing, an unreadable subject — stays open.
 */
export const negativeNetRecheck: QueueRecheck = async (items, tx) => {
  const cleared: { id: string; note: string }[] = []
  for (const item of items) {
    const personId = stringOf(item.subject_ref.person_id) ?? item.person_id
    const period = stringOf(item.subject_ref.period)
    if (!personId || !isPeriod(period)) continue

    const { rows: flight } = await tx.query<{ in_flight: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM "override" o
                       WHERE o.status IN ('proposed', 'approved')
                         AND o.subject_ref->>'person_id' = $1
                         AND o.subject_ref->>'period_ref' = $2)
           OR EXISTS (SELECT 1 FROM payroll_negative_net_decision d
                       WHERE d.person_id = $1 AND trim(d.period_ref) = $2 AND d.status = 'applied')
           OR EXISTS (SELECT 1 FROM payroll_negative_net_suspension s
                       WHERE s.person_id = $1 AND trim(s.period_ref) = $2 AND s.status = 'open')
              AS in_flight`,
      [personId, period],
    )
    if (flight[0]?.in_flight !== false) continue

    const current = await currentRunsForPersonMonth(tx, item.legal_entity_id, personId, period)
    if (!current.measurable) continue
    const { rows } = await tx.query<{ run_id: string; net: string; blocked: boolean }>(
      `SELECT p.payroll_run_id AS run_id, SUM(p.net)::text AS net,
              bool_or(p.status = 'halted' OR p.halt_reason IS NOT NULL) AS blocked
         FROM payslip p
        WHERE p.payroll_run_id = ANY($1::text[]) AND p.person_id = $2 AND trim(p.period_ref) = $3
        GROUP BY p.payroll_run_id`,
      [current.runIds, personId, period],
    )
    if (rows.length !== current.runIds.length) continue
    if (rows.some((row) => row.blocked || Money.of(row.net, 4).isNegative())) continue

    const total = Money.sum(rows.map((row) => Money.of(row.net, 4)), 4)
    cleared.push({
      id: item.id,
      note:
        `أُعيد احتساب رواتب ${period}: صافي الموظف في التشغيل الحالي ${total.toString()} ` +
        `(غير سالب) عبر ${rows.length} تشغيل، ولا يوجد قرار أو تعليق أو تجاوز معلّق للصافي السالب`,
    })
  }
  return cleared
}
