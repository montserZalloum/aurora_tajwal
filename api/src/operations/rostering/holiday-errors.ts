import { DOMAIN_ERROR_CODES, DomainError, type HolidayImpact } from '@tajwal/contracts'

/**
 * A-8's hard lock (PD-482): a holiday block whose date falls in a month already PAID for a
 * contract the block affects. 409, `details` = the block's `HolidayImpact`.
 *
 * The class lives HERE rather than in `packages/contracts` because the A-8 lane may not
 * edit the contracts package; the code itself is contracts' (`DOMAIN_ERROR_CODES.
 * HolidayInPaidPayroll`), which is what keeps the refusal spelled one way across the
 * codebase. The shape mirrors `PeriodClosed` beside it: a 409 whose message names what is
 * closed and whose remedy is فروقات / a reopen, never an edit.
 *
 * It is raised by `PUT /holidays/{id}`, `POST /holidays/{id}/archive` and `POST
 * /holidays/unconfirm` — never by `POST /holidays/confirm`, which cannot undo anything the
 * money was computed from. Paid payroll is the ONLY hard lock: rosters, classification and
 * unpaid payroll are warned about through `GET /holidays/{id}/impact` and then recomputed.
 */
export class HolidayInPaidPayroll extends DomainError {
  constructor(impact: HolidayImpact) {
    const months = impact.paid_period_refs.join('، ')
    super({
      code: DOMAIN_ERROR_CODES.HolidayInPaidPayroll,
      status: 409,
      messageAr:
        `العطلة دخلت في رواتب مدفوعة للأشهر ${months} — بعد الدفع المسار هو الفروقات أو إعادة ` +
        'فتح الفترة، لا تعديل التقويم',
      messageEn:
        `the holiday falls in paid payroll for ${months} (${impact.paid_payslip_count} settled ` +
        'payslip(s)); after payment the path is settlement components (فروقات) or a period ' +
        'reopen, never a calendar edit',
      details: impact as unknown as Record<string, unknown>,
    })
  }
}
