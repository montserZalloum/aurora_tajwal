/**
 * The rule kinds (PRD §4.3, extended by the phase-0 spec §1.2).
 *
 * A kind is what the completeness check iterates over. PRD §3.2.8 puts it plainly:
 * *a parameter that is not a kind is invisible to it*. That is why income_tax, eos
 * and classification_source are kinds here even though the PRD's list did not name
 * them — a tax bracket set nobody notices is missing is a payroll run that halts in
 * production instead of in a report.
 *
 * Phase 0 registers a template with a parameter schema and defaults for EVERY kind.
 * Only `pay_model.monthly` has a real evaluator; every other implementation_key
 * resolves to NotImplementedTemplate, which the completeness check treats as present
 * (its parameters can still be validated) and the dry run reports as skipped.
 */

export const RULE_KINDS = [
  'pay_model',
  'rest_proration',
  'ph_multiplier',
  'rest_day_multiplier',
  'holiday_allowance',
  'ot_rule',
  'ot_authorization',
  'rounding',
  'allowance_proration',
  'ss_policy',
  'ss_allocation',
  'leave_policy',
  'qualifying_day',
  'grace_policy',
  'transition_day',
  'midnight_ph',
  'billing_recognition',
  'billing_ot',
  'fingerprint_exempt_policy',
  'queue_sla',
  'correction_policy',
  'income_tax',
  'eos',
  'classification_source',
  // The attendance-policy review (24 Sep 2026): measurement only, never money.
  'lateness_policy',
  'absence_policy',
] as const

export type RuleKind = (typeof RULE_KINDS)[number]

/** The Arabic name shown for a rule kind on authoring and completeness surfaces. */
export const RULE_KIND_LABEL_AR = {
  pay_model: 'نموذج الأجر',
  rest_proration: 'تحاصص الراحة',
  ph_multiplier: 'مضاعف العطل الرسمية',
  rest_day_multiplier: 'مضاعف يوم الراحة',
  holiday_allowance: 'بدل العطلة',
  ot_rule: 'قاعدة العمل الإضافي',
  ot_authorization: 'تفويض العمل الإضافي',
  rounding: 'التقريب',
  allowance_proration: 'تحاصص البدلات',
  ss_policy: 'سياسة الضمان الاجتماعي',
  ss_allocation: 'توزيع اشتراك الضمان',
  leave_policy: 'سياسة الإجازات',
  qualifying_day: 'يوم الاستحقاق',
  grace_policy: 'سياسة السماحية',
  transition_day: 'يوم الانتقال',
  midnight_ph: 'عطلة تمتد بعد منتصف الليل',
  billing_recognition: 'احتساب الفوترة',
  billing_ot: 'فوترة العمل الإضافي',
  fingerprint_exempt_policy: 'إعفاء البصمة',
  queue_sla: 'مدة الطابور',
  correction_policy: 'سياسة التصحيح',
  income_tax: 'ضريبة الدخل',
  eos: 'مكافأة نهاية الخدمة',
  classification_source: 'مصدر التصنيف',
  lateness_policy: 'سياسة التأخير',
  absence_policy: 'سياسة الغياب',
} as const satisfies Record<RuleKind, string>

/** The phase that ships each kind's evaluator. Phase 0 registers all of their schemas. */
export const KIND_IMPLEMENTED_IN: Record<RuleKind, number> = {
  pay_model: 0, // pay_model.monthly only; the other five variants land in phase 5
  transition_day: 2,
  rounding: 3,
  grace_policy: 3,
  ot_authorization: 3,
  queue_sla: 3,
  ph_multiplier: 4,
  rest_day_multiplier: 4,
  midnight_ph: 4,
  ot_rule: 4,
  qualifying_day: 4,
  rest_proration: 5,
  holiday_allowance: 5,
  allowance_proration: 5,
  ss_policy: 5,
  ss_allocation: 5,
  leave_policy: 5,
  fingerprint_exempt_policy: 5,
  income_tax: 5,
  eos: 5,
  billing_recognition: 7,
  billing_ot: 7,
  correction_policy: 7,
  classification_source: 7, // the abstraction lands in phase 4; the other sources in 7
  // Post-phase-7 attendance-policy work: evaluated by the attendance day-facts read, a
  // phase-3 surface (the T-4 month), so they are filed with the phase-3 attendance kinds.
  lateness_policy: 3,
  absence_policy: 3,
}

/** The one evaluator phase 0 implements (spec §2.6). */
export const P0_IMPLEMENTED_TEMPLATE = 'pay_model.monthly'

/** What a template with no evaluator yet resolves to. */
export const NOT_IMPLEMENTED_TEMPLATE = 'NotImplementedTemplate'

/**
 * The `pay_model` kind's six codes (phase-5 spec §2.3/§3, PD-359) — re-exported here
 * so a caller that only knows about kinds can enumerate the pay-model codes without
 * reaching into the templates directory.
 */
export { PAY_MODEL_CODES, type PayModelCode } from './templates/pay_model.js'
