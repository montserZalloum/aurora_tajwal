import { DOMAIN_ERROR_CODES, DomainError } from '@tajwal/contracts'
import type { Tx } from '../../../platform/db/tx.js'

/**
 * PD-629 — money never lands in a locked month. The ONE lock predicate shared by the two
 * payment entry points: payroll-run `start` (a free-date cycle's run) and settlement
 * `settle`.
 *
 * The lock boundary is the SETTLEMENT-BOOKING month: a settlement's `period_ref`, which for
 * a free-date cycle is its END month (PD-441). A 13 Apr → 17 May cycle is refused only when
 * May is `proposed`/`closed` for one of the departments involved (PD-400: a period is
 * (department, month)); April's state is irrelevant. `reopened` and `open` are NOT locked.
 *
 * The close's own steps never reach this: `approveClose` only FREEZES the payment run
 * (`PayrollRunService.freeze`), which neither starts a run nor settles.
 */

/** The statuses that lock a booking month. `reopened` is deliberately absent. */
export const BOOKING_MONTH_LOCKED_STATUSES = ['proposed', 'closed'] as const

export function isBookingMonthLocked(status: string): boolean {
  return (BOOKING_MONTH_LOCKED_STATUSES as readonly string[]).includes(status)
}

const STATUS_AR: Record<string, string> = { proposed: 'مقترح للإغلاق', closed: 'مغلق' }

/**
 * Refuses (409 `BookingMonthLocked`) when `yearMonth`'s accounting_period is proposed/closed
 * for any of `departmentIds` in the legal entity. A department with no period row for the
 * month is open (PD-400: the row is created on first run).
 */
export async function assertBookingMonthOpen(
  tx: Tx,
  args: {
    legalEntityId: string
    yearMonth: string
    departmentIds: readonly string[]
    action: 'start' | 'settle'
  },
): Promise<void> {
  if (args.departmentIds.length === 0) return
  const { rows } = await tx.query<{ id: string; department_id: string; status: string }>(
    `SELECT id, department_id, status
       FROM accounting_period
      WHERE legal_entity_id = $1
        AND year_month = $2
        AND department_id = ANY ($3::text[])
        AND status = ANY ($4::text[])
      ORDER BY department_id`,
    [args.legalEntityId, args.yearMonth, [...args.departmentIds], [...BOOKING_MONTH_LOCKED_STATUSES]],
  )
  if (rows.length === 0) return
  const state = rows.some((row) => row.status === 'closed') ? STATUS_AR['closed'] : STATUS_AR['proposed']
  const verb = args.action === 'start' ? 'بدء تشغيل دفع' : 'تسوية الدفع'
  throw new DomainError({
    code: DOMAIN_ERROR_CODES.BookingMonthLocked,
    status: 409,
    messageAr:
      `شهر ${args.yearMonth} ${state} — لا يمكن ${verb} يُسجَّل في هذا الشهر. ` +
      `أعد فتح فترة شهر ${args.yearMonth} أو اسحب اقتراح إغلاقها أولاً.`,
    messageEn:
      `the settlement-booking month ${args.yearMonth} is ${rows.map((r) => r.status).join('/')} ` +
      `for ${rows.length} department(s); payment ${args.action} refused (PD-629)`,
    details: {
      year_month: args.yearMonth,
      periods: rows.map((row) => ({ period_id: row.id, department_id: row.department_id, status: row.status })),
    },
  })
}
