import type { PayslipHaltReason, PayslipLineType, PayslipStatus } from '@tajwal/contracts'
import type { PayslipLineWire } from '../../../api/payroll'

/**
 * P-4's payroll vocabulary, shared by `../P04Payslip.tsx` and `./Overrides.tsx`:
 * the Arabic label per `payslip.status`, `payslip.halt_reason` and
 * `payslip_line.line_type`, plus the earning/deduction line-type sets
 * `groupSlipLines` buckets a slip's lines with. Display maps over the DDL's
 * CHECK lists (spec §1.2, §2.1) — the strings are the screen's own labels and
 * never change independently of the contract.
 */

/** `payslip.status` (spec §1.2) — a closed vocabulary, so a new member is a typecheck error. */
export const PAYSLIP_STATUS_AR: Record<PayslipStatus, string> = {
  computed: 'محسوبة',
  halted: 'محجوبة',
  approved: 'معتمدة',
  settled: 'مُسوّاة',
  held: 'موقوفة للصرف',
  suspended: 'معلّقة بقرار موثّق',
}

/** `PAYSLIP_HALT_REASONS` (spec §2.1) — the operator-facing sentence per reason. */
export const PAYSLIP_HALT_REASON_AR: Record<PayslipHaltReason, string> = {
  negative_net: 'صافي سالب — محجوب هيكلياً',
  // PD-673 §15.4: تعارض بين الحضور المعتمد وبصمة الجهاز. The slip is halted for the PERSON,
  // not the run — one conflict must never stop a whole department the way the PD-661 gate
  // would, and it carries no override.
  segment_conflict: 'تعارض بين الحضور المعتمد وبصمة الجهاز — الكشوف موقوفة حتى الحسم',
  sick_leave_attendance_conflict:
    'تعارض الحضور مع الإجازة المدفوعة — إذا كان الحضور غير صحيح، فخفّض ساعات الأجر من شبكة الدوام الشهرية مع تسجيل السبب؛ وإذا كان الموظف قد عمل فعلاً، فصحّح الإجازة المعتمدة من شاشة «طلبات الإجازات والأرصدة» ← «تصحيح إجازة معتمدة» (يتطلب موافقة مستخدم ثانٍ)',
  continuity: 'خرق استمرارية التصنيف',
  no_rule: 'قاعدة احتساب مفقودة',
  ambiguous_rule: 'قاعدة احتساب ملتبسة',
  tax_brackets_empty: 'شرائح الضريبة مفقودة',
  roster_exceeds_nominal: 'الساعات تتجاوز الاسمي',
  ss_reservation_pending: 'حجز اشتراك الضمان معلَّق',
  denominator_inversion: 'انقلاب مقام القسط',
  ss_pot_missing: 'وعاء الضمان مفقود',
  override_unmatched: 'تجاوز لم يعد ينطبق',
  negative_net_suspended: 'معلّق بقرار موثّق',
  required_seconds_zero: 'مقام المطلوب صفر لعقد الشفتات',
  pay_model_error: 'تعذّر احتساب نموذج أجر العقد',
}

/** `payslip_line.line_type` (spec §1.2) — 22 values, the screen's own labels. */
export const PAYSLIP_LINE_TYPE_AR: Record<PayslipLineType, string> = {
  basic: 'الأجر الأساسي',
  rest_entitlement: 'استحقاق يوم الراحة',
  holiday_allowance: 'بدل العطلة الرسمية',
  overtime: 'العمل الإضافي',
  rest_day_work: 'العمل في يوم الراحة',
  holiday_work: 'العمل في العطلة',
  allowance_general: 'بدل عام',
  allowance_personal: 'بدل شخصي',
  allowance_purpose: 'بدل غايات',
  bonus: 'مكافأة',
  leave_pay: 'أجر إجازة',
  difference_positive: 'فرق موجب',
  difference_negative: 'فرق سالب',
  advance_repayment: 'قسط سلفة',
  penalty: 'غرامة',
  ss_employee: 'الضمان الاجتماعي — حصة العامل',
  ss_employer_display: 'الضمان الاجتماعي — حصة صاحب العمل',
  income_tax: 'ضريبة الدخل',
  eos_accrual: 'استحقاق نهاية الخدمة',
  settlement_component: 'بند تسوية',
  transfer_in: 'نقل وارد',
  transfer_out: 'نقل صادر',
  negative_net_carry: 'ترحيل صافٍ سالب',
  employer_absorbed: 'تتحمله الشركة',
  carried_negative_net: 'مُرحَّل من شهر سابق',
}

export const EARNING_TYPES = new Set<PayslipLineType>([
  'basic', 'rest_entitlement', 'holiday_allowance', 'overtime', 'rest_day_work',
  'holiday_work', 'allowance_general', 'allowance_personal', 'allowance_purpose',
  'bonus', 'leave_pay', 'difference_positive', 'transfer_in', 'negative_net_carry', 'employer_absorbed',
])

export const DEDUCTION_TYPES = new Set<PayslipLineType>([
  'difference_negative', 'advance_repayment', 'penalty', 'ss_employee',
  'income_tax', 'eos_accrual', 'transfer_out', 'carried_negative_net',
])

/**
 * Buckets a slip's lines into the five groups `SlipCards` renders, with the same
 * predicates and the same in-group order as the inline filters it replaced.
 * `ss_employee` and `advance_repayment` are DEDUCTION_TYPES members but render in
 * their own sections, so they are excluded from `otherDeductions`. Settlement
 * components are signed: positive amounts render with earnings, negative amounts
 * with other deductions. Pure — reads only `lines`.
 */
export function groupSlipLines(lines: PayslipLineWire[]): {
  earn: PayslipLineWire[]
  ssEmployee: PayslipLineWire[]
  ssEmployer: PayslipLineWire[]
  advances: PayslipLineWire[]
  otherDeductions: PayslipLineWire[]
} {
  const earn = lines.filter((l) =>
    EARNING_TYPES.has(l.line_type) ||
    (l.line_type === 'settlement_component' && !l.amount.startsWith('-')),
  )
  const ssEmployee = lines.filter((l) => l.line_type === 'ss_employee')
  const ssEmployer = lines.filter((l) => l.line_type === 'ss_employer_display')
  const advances = lines.filter((l) => l.line_type === 'advance_repayment')
  const otherDeductions = lines.filter(
    (l) => (DEDUCTION_TYPES.has(l.line_type) && l.line_type !== 'ss_employee' && l.line_type !== 'advance_repayment') ||
      (l.line_type === 'settlement_component' && l.amount.startsWith('-')),
  )
  return { earn, ssEmployee, ssEmployer, advances, otherDeductions }
}
