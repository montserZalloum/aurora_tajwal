import type { QueueRecheck } from '../../../operations/attendance/index.js'
import { stringOf } from './current-runs.js'

/**
 * `advance_recovery` (spec §2.12, case H2; `advances/recovery.service.ts`): a disbursed advance
 * whose holder vanished from payroll — opened by hand (`open`) or by `detect` after N closed
 * months with no payslip — flips the advance to `in_recovery` and raises this item. Subject
 * `{person_id, period}` (the month it was raised); `evidence.advance_id` names the advance.
 *
 * CLEARED when the recovery has run its course: the named advance's `recovery_status` is
 * `recovered` (the person re-entered a payroll, `closeRecoveriesOnReentry`) or `written_off`
 * (a two-signature write-off), AND the person holds no other advance in this entity whose
 * recovery is still open (`stage <> 'closed'`) or `in_recovery` — one item per person-month can
 * stand for a second advance opened the same month (the writer's open-subject conflict).
 *
 * An item with no `advance_id`, or naming an advance that is not there, stays open.
 */
export const advanceRecoveryRecheck: QueueRecheck = async (items, tx) => {
  const cleared: { id: string; note: string }[] = []
  for (const item of items) {
    const personId = stringOf(item.subject_ref.person_id) ?? item.person_id
    const advanceId = stringOf(item.evidence.advance_id)
    if (!personId || !advanceId) continue
    const { rows } = await tx.query<{
      recovery_status: string
      voucher_no: string | null
      still_open: number
    }>(
      `SELECT a.recovery_status, a.voucher_no,
              (SELECT count(*)::int
                 FROM advance o
                WHERE o.person_id = $2 AND o.legal_entity_id = $3
                  AND (o.recovery_status = 'in_recovery'
                       OR EXISTS (SELECT 1 FROM advance_recovery r
                                   WHERE r.advance_id = o.id AND r.stage <> 'closed'))) AS still_open
         FROM advance a
        WHERE a.id = $1 AND a.person_id = $2 AND a.legal_entity_id = $3`,
      [advanceId, personId, item.legal_entity_id],
    )
    const row = rows[0]
    if (!row || row.still_open > 0) continue
    if (row.recovery_status !== 'recovered' && row.recovery_status !== 'written_off') continue
    const outcome = row.recovery_status === 'recovered' ? 'استُردّت بعودة الموظف إلى الرواتب' : 'شُطبت بموافقة ثانية'
    cleared.push({
      id: item.id,
      note:
        `أُغلق استرداد السلفة${row.voucher_no ? ` (سند ${row.voucher_no})` : ''}: ${outcome}، ` +
        'ولا توجد للموظف سلفة أخرى قيد الاسترداد',
    })
  }
  return cleared
}
