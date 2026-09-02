import type { RuleKind, ScopeName, TargetingAttr, TargetingOp } from '@tajwal/contracts'

/**
 * Arabic vocabulary for A-10 — display strings only. Every VALUE these key off
 * (`TargetingAttr`, `TargetingOp`, `RuleKind`, `ScopeName`) is a closed set from
 * `@tajwal/contracts`; nothing here adds or removes a member of any of those sets,
 * it only names them for the screen.
 */
export const ATTR_LABEL_AR: Record<TargetingAttr, string> = {
  legal_entity: 'الكيان القانوني',
  client: 'العميل',
  commercial_contract: 'العقد التجاري',
  site: 'الموقع',
  department: 'القسم',
  contract_type: 'نوع العقد',
  attendance_type: 'نوع الدوام',
  job_title: 'المسمى الوظيفي',
  grade: 'الدرجة',
  nationality: 'الجنسية',
  fingerprint_exempt: 'معفى من البصمة',
  tag: 'التاغ',
  date_range: 'المدى الزمني',
  person: 'شخص محدد',
}

export const OP_LABEL_AR: Record<TargetingOp, string> = {
  eq: 'يساوي',
  in: 'ضمن قائمة',
  not_in: 'ليس ضمن',
  between: 'بين',
  has: 'يملك',
  lacks: 'لا يملك',
}

/** `ScopeName` → the word third meeting §4.2 and the prototype already use. */
export const SCOPE_LABEL_AR: Record<ScopeName, string> = {
  system: 'نظام',
  client: 'عميل',
  commercial_contract: 'عقد تجاري',
  site: 'موقع',
  department: 'قسم',
  period: 'فترة',
  person: 'شخص',
  record: 'سجل',
}

export const KIND_LABEL_AR: Record<RuleKind, string> = {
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
}
