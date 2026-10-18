import { appPool } from '../../../src/platform/db/pool.js'
import { leaveCorrectionReasonCodeId, payrollReasonCodeId } from './keys.js'
import { ensureReservedReasonsForExistingEntities } from '../../../src/kernel/audit/reserved-reasons.js'

/**
 * The `payroll` reason codes phase 5's own refusals require (phase-5 spec §6.1, §7.3).
 *
 * NONE OF THESE IS IN `packages/seed-data`'s `REASON_CODES` — that is the customer's own
 * list and its five domains are attendance/closure/invoice, not payroll. Every sensitive
 * phase-5 action demands a reason code (`payroll.period.reopen`, a blocker override, an
 * override, an advance write-off, a payment-file recall, the three negative-net
 * decisions), and `reason_code` is a closed vocabulary, so the codes ship here rather than
 * in the customer's catalogue.
 *
 * THE DOMAIN CHECK FINDING (reported, per the task's instruction). Migration 0004's
 * `reason_code` carries `domain TEXT NOT NULL` and `UNIQUE (domain, code)` with **no
 * CHECK on `domain`** — `domain` is deliberately open vocabulary (unlike `line_type`),
 * so `payroll` is admitted without widening anything. Had it been a CHECK, this seed would
 * have STOPPED rather than widened it.
 *
 * `RC-P04` is exported as `CORPUS_MANUAL_CELL_REASON`: the corpus harness applies every
 * hand-typed cell from a unit's exception table as an override carrying this code
 * (spec §6.4), so the constant is the one spelling of that string.
 */

export const CORPUS_MANUAL_CELL_REASON = 'RC-P04'

type SeedReasonCode = {
  code: string
  nameAr: string
  requiresNote: boolean
  requiresApproval: boolean
}

const PAYROLL_REASON_CODES: readonly SeedReasonCode[] = [
  // P-10: a «موقف» instruction parks a net in a visible suspense balance.
  { code: 'RC-P01', nameAr: 'تعليق صرف — موقف', requiresNote: true, requiresApproval: false },
  // §2.17: reopening a closed month supersedes the settlement; top permission + reason.
  { code: 'RC-P02', nameAr: 'إعادة فتح شهر مقفل', requiresNote: true, requiresApproval: true },
  // §2.9 / P-8: acknowledging a pot warning requires a reason.
  { code: 'RC-P03', nameAr: 'إقرار فارق وعاء الضمان', requiresNote: true, requiresApproval: false },
  // §6.4: the corpus harness's own code for a hand-typed cell applied as an override.
  {
    code: CORPUS_MANUAL_CELL_REASON,
    nameAr: 'خلية يدوية من ملف العميل',
    requiresNote: false,
    requiresApproval: false,
  },
  // Case H2: writing off an advance needs a reason and a SECOND approver.
  { code: 'RC-P05', nameAr: 'شطب سلفة', requiresNote: true, requiresApproval: true },
  // Runbook 4: recall after transmission.
  { code: 'RC-P06', nameAr: 'استدعاء ملف دفع', requiresNote: true, requiresApproval: true },
  // §2.17: waving a blocking item through the close (sensitive).
  { code: 'RC-P07', nameAr: 'تجاوز بند حاجب للإقفال', requiresNote: true, requiresApproval: true },
  // §2.19 / INV-12: the three reasoned decisions a negative net offers.
  { code: 'RC-P08', nameAr: 'صافي سالب — ترحيل', requiresNote: true, requiresApproval: true },
  { code: 'RC-P09', nameAr: 'صافي سالب — تتحمله الشركة', requiresNote: true, requiresApproval: true },
  { code: 'RC-P10', nameAr: 'صافي سالب — تعليق موثّق', requiresNote: true, requiresApproval: true },
  // §2.18: a manual override of a payslip line.
  { code: 'RC-P11', nameAr: 'تجاوز يدوي لسطر قسيمة', requiresNote: true, requiresApproval: true },
  // PD-542 · plan §E: the payroll-run refusal override is reasoned and requires approval.
  { code: 'RC-P12', nameAr: 'احتساب الرواتب رغم نقص تصنيف أيام الدوام', requiresNote: true, requiresApproval: true },
]

export async function loadPayrollReasonCodes(): Promise<void> {
  const pool = appPool()
  await ensureReservedReasonsForExistingEntities(pool)
  for (const reason of PAYROLL_REASON_CODES) {
    if (['RC-P08', 'RC-P09', 'RC-P10', 'RC-P12'].includes(reason.code)) continue
    const existingByName = await pool.query<{ id: string }>(
      `SELECT id FROM reason_code WHERE legal_entity_id = default_legal_entity_id()
        AND domain = 'payroll' AND retired_at IS NULL
        AND lower(btrim(name_ar)) = lower(btrim($1)) LIMIT 1`,
      [reason.nameAr],
    )
    if (existingByName.rows[0]) continue
    await pool.query(
      `INSERT INTO reason_code
         (id, legal_entity_id, domain, name_ar, requires_note, requires_approval)
       VALUES ($1, default_legal_entity_id(), 'payroll', $2, $3, $4)
       ON CONFLICT DO NOTHING`,
      [
        payrollReasonCodeId(reason.code),
        reason.nameAr,
        reason.requiresNote,
        reason.requiresApproval,
      ],
    )
  }
  const correctionReason = 'عمل الموظف خلال الإجازة'
  const correctionExists = await pool.query<{ id: string }>(
    `SELECT id FROM reason_code WHERE legal_entity_id = default_legal_entity_id()
      AND domain = 'leave_correction' AND retired_at IS NULL
      AND lower(btrim(name_ar)) = lower(btrim($1)) LIMIT 1`,
    [correctionReason],
  )
  if (!correctionExists.rows[0]) {
    await pool.query(
      `INSERT INTO reason_code
         (id, legal_entity_id, domain, name_ar, requires_note, requires_approval)
       VALUES ($1, default_legal_entity_id(), 'leave_correction', $2, true, true)
       ON CONFLICT DO NOTHING`,
      [leaveCorrectionReasonCodeId('employee_worked'), correctionReason],
    )
  }
}
