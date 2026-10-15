import { RULE_KIND_LABEL_AR, type RuleKind } from './kinds.js'
import { TARGETING_ATTR_LABEL_AR, type TargetingAttr } from './targeting.js'

/** Stable Arabic labels for rule fields and template parameters shown to users. */
export const RULE_FIELD_LABEL_AR = {
  targeting: 'الاستهداف',
  scope_level: 'مستوى النطاق',
  kind: 'نوع القاعدة',
  templateId: 'القالب',
  parameters: 'المعاملات',
  at: 'وقت الانصراف',
  ot_hours: 'ساعات الإضافي',
  from: 'من',
  to: 'إلى',
  date: 'التاريخ',
  hour_class: 'فئة الساعات',
  enabled: 'التفعيل',
  source: 'المصدر',
  standard_day_hours: 'ساعات اليوم القياسي',
  checkout_bands: 'شرائح وقت الانصراف',
  night_bands: 'شرائح الليل',
  regular_hours: 'ساعات الدوام المنتظم',
  calendar_base: 'أساس التقويم',
  date_overrides: 'استثناءات بالتاريخ',
  partial_hour_unit: 'وحدة الساعة الجزئية',
  time_parsing: 'طريقة قراءة الوقت',
  weekday_as_holiday: 'أيام الأسبوع المحسوبة عطلات',
  roster_mismatch_tolerance_hours: 'حد تعارض الروستر الشهري بالساعات',
} as const satisfies Record<
  | 'targeting'
  | 'scope_level'
  | 'kind'
  | 'templateId'
  | 'parameters'
  | 'at'
  | 'ot_hours'
  | 'from'
  | 'to'
  | 'date'
  | 'hour_class'
  | 'enabled'
  | 'source'
  | 'standard_day_hours'
  | 'checkout_bands'
  | 'night_bands'
  | 'date_overrides'
  | 'regular_hours'
  | 'calendar_base'
  | 'partial_hour_unit'
  | 'time_parsing'
  | 'weekday_as_holiday'
  | 'roster_mismatch_tolerance_hours',
  string
>

/** All parameter keys emitted by the closed template schemas. */
export const COMPLETENESS_PARAMETER_NAMES = [
  'enabled',
  'denominator',
  'numerator',
  'rounding_dp',
  'cap_percent',
  'source',
  'standard_day_hours',
  'checkout_bands',
  'weekday_as_holiday',
  'policy',
  'months_per_year',
  'wage_base',
  'accrue_after_ssc_enrolment',
  'year_basis',
  'enrolled_service_share',
  'lateness_grace_minutes',
  'discretion_ceiling_hours',
  'first_day_back_allowance_enabled',
  'duplicate_window_minutes',
  'noise_pair_minutes',
  'max_span_hours',
  'pairing_window_hours',
  'roster_mismatch_tolerance_hours',
  'bonus_multiplier',
  'fixed_hours_per_day',
  'denial_cutoff',
  'requires_continuity',
  'brackets',
  'applies',
  'method',
  'bracket_source',
  'accrual_window',
  'annual_tiers',
  'sick_tiers',
  'sick_carries_over',
  'cap_at_balance',
  'counts_toward_rest_week_by_type',
  'split',
  'bucket_source',
  'mode',
  'threshold_hours_per_period',
  'basic_denominator',
  'premium_denominator',
  'basic_hourly',
  'premium_flat_hourly',
  'flat_hourly',
  'ot_base_includes_allowances',
  'variant',
  'multiplier',
  'base_override',
  'salary',
  'denominator_hours_per_day',
  'premium_denominator_source',
  'premium_denominator_hours',
  'day_divisor',
  'rate_source',
  'fixed_site_rate',
  'ratio_numerator',
  'ratio_denominator',
  'days_param',
  'ot_rule_ref',
  'amount',
  'year_end_bonus_discretionary',
  'threshold_hours',
  'threshold_source',
  'daily_rate_source',
  'rule',
  'due_after_hours',
  'escalates_to_role',
  'blocks_close',
  'by_kind',
  'granularity',
  'applied_at',
  'min_qualifying_days',
  'weighting',
  'partial_week_handling',
  'nominal_day_hours',
  'strategy',
  'fallback',
  'min_distinct_days',
  'day_threshold',
  'first_month_threshold',
  'threshold_operator',
  'employee_rate',
  'employer_rate',
  'pot_source',
  // UX-001 (26 Sep QA run): `rules-fix.spec.ts` enumerates every parameter key
  // TEMPLATE_PARAMETER_SCHEMAS actually declares (deep, including array-item
  // properties) and fails if one is missing here — these sixteen were the gap.
  'bill_unworked',
  'condition_kind',
  'count_mode',
  'days',
  'evidence_required',
  'from_day',
  'from_year',
  'incomplete_day',
  'pay_percentage',
  'public_holiday',
  'rate',
  'sequence',
  'to_day',
  'to_year',
  'up_to',
  'work_class',
  // PD-673: grace_policy's shift-grouping tolerances (WS-C2) and ss_policy's counted entitled states (WS-X1).
  'shift_grouping_tolerance',
  'split_break_max',
  'counted_entitled_states',
] as const
export type CompletenessParameterName = (typeof COMPLETENESS_PARAMETER_NAMES)[number]

export const COMPLETENESS_PARAMETER_LABEL_AR = {
  enabled: 'التفعيل',
  denominator: 'المقام',
  numerator: 'البسط',
  rounding_dp: 'منازل التقريب',
  cap_percent: 'حد النسبة',
  source: 'المصدر',
  standard_day_hours: 'ساعات اليوم القياسي',
  checkout_bands: 'نطاقات تسجيل الخروج',
  weekday_as_holiday: 'أيام الأسبوع كعطلات',
  policy: 'السياسة',
  months_per_year: 'الأشهر في السنة',
  wage_base: 'أساس الأجر',
  accrue_after_ssc_enrolment: 'التراكم بعد التسجيل في الضمان',
  year_basis: 'أساس السنة',
  enrolled_service_share: 'حصة الخدمة المسجلة',
  lateness_grace_minutes: 'دقائق سماحية التأخر',
  discretion_ceiling_hours: 'حد الساعات التقديرية',
  first_day_back_allowance_enabled: 'بدل أول يوم عودة',
  duplicate_window_minutes: 'نافذة التكرار بالدقائق',
  noise_pair_minutes: 'دقائق زوج الضجيج',
  max_span_hours: 'الحد الأقصى للامتداد بالساعات',
  pairing_window_hours: 'نافذة الاقتران بالساعات',
  // PD-673 (WS-C2): the shift-grouping rule's two tolerances (study §16).
  shift_grouping_tolerance: 'سماحية ضم الفترة إلى وردية اليوم بالساعات',
  split_break_max: 'أقصى استراحة بين فترتي الوردية الواحدة بالساعات',
  roster_mismatch_tolerance_hours: 'حد تعارض الروستر الشهري بالساعات',
  bonus_multiplier: 'مضاعف البدل',
  fixed_hours_per_day: 'الساعات الثابتة في اليوم',
  denial_cutoff: 'حد الرفض',
  requires_continuity: 'يتطلب الاستمرارية',
  brackets: 'الشرائح',
  applies: 'ينطبق',
  method: 'الطريقة',
  bracket_source: 'مصدر الشرائح',
  accrual_window: 'نافذة الاستحقاق',
  annual_tiers: 'شرائح السنة',
  sick_tiers: 'شرائح المرض',
  sick_carries_over: 'ترحيل المرض',
  cap_at_balance: 'الحد عند الرصيد',
  counts_toward_rest_week_by_type: 'احتساب أنواع الإجازة في أسبوع الراحة',
  split: 'التقسيم',
  bucket_source: 'مصدر التصنيف',
  mode: 'النمط',
  threshold_hours_per_period: 'حد الساعات في الفترة',
  basic_denominator: 'مقام الأجر الأساسي',
  premium_denominator: 'مقام الأجر الإضافي',
  basic_hourly: 'الأجر الأساسي بالساعة',
  premium_flat_hourly: 'الأجر الإضافي الثابت بالساعة',
  flat_hourly: 'الأجر الثابت بالساعة',
  ot_base_includes_allowances: 'أساس الإضافي يشمل البدلات',
  variant: 'طريقة التسعير',
  multiplier: 'المضاعف',
  base_override: 'تجاوز الأساس',
  salary: 'الراتب',
  denominator_hours_per_day: 'ساعات المقام في اليوم',
  premium_denominator_source: 'مصدر مقام الإضافي',
  premium_denominator_hours: 'ساعات مقام الإضافي',
  day_divisor: 'قسمة اليوم',
  rate_source: 'مصدر المعدل',
  fixed_site_rate: 'معدل الموقع الثابت',
  ratio_numerator: 'بسط النسبة',
  ratio_denominator: 'مقام النسبة',
  days_param: 'معامل الأيام',
  ot_rule_ref: 'مرجع قاعدة الإضافي',
  amount: 'المبلغ',
  year_end_bonus_discretionary: 'مكافأة نهاية السنة تقديرية',
  threshold_hours: 'ساعات الحد',
  threshold_source: 'مصدر الحد',
  daily_rate_source: 'مصدر المعدل اليومي',
  rule: 'القاعدة',
  due_after_hours: 'الاستحقاق بعد ساعات',
  escalates_to_role: 'دور التصعيد',
  blocks_close: 'يحجب الإقفال',
  by_kind: 'حسب النوع',
  granularity: 'درجة التفصيل',
  applied_at: 'موضع التطبيق',
  min_qualifying_days: 'أدنى أيام الاستحقاق',
  weighting: 'الترجيح',
  partial_week_handling: 'معالجة الأسبوع الجزئي',
  nominal_day_hours: 'ساعات اليوم الاسمي',
  strategy: 'الاستراتيجية',
  fallback: 'البديل',
  min_distinct_days: 'أدنى أيام متميزة',
  day_threshold: 'حد الأيام',
  // PD-673 (WS-X1): which entitled non-attended days count as SS days (study §12.3).
  counted_entitled_states: 'الأيام المستحقة التي تُحسب في الضمان',
  first_month_threshold: 'حد الشهر الأول',
  threshold_operator: 'عامل المقارنة',
  employee_rate: 'معدل الموظف',
  employer_rate: 'معدل صاحب العمل',
  pot_source: 'مصدر الوعاء',
  bill_unworked: 'فوترة الساعات غير المشتغلة',
  condition_kind: 'نوع الشرط',
  count_mode: 'طريقة الاحتساب',
  days: 'عدد الأيام',
  evidence_required: 'يتطلب إثباتاً',
  from_day: 'من يوم',
  from_year: 'من سنة',
  incomplete_day: 'معالجة اليوم غير المكتمل',
  pay_percentage: 'نسبة الدفع',
  public_holiday: 'العطلة الرسمية',
  rate: 'المعدل',
  sequence: 'الترتيب',
  to_day: 'إلى يوم',
  to_year: 'إلى سنة',
  up_to: 'الحد الأعلى للشريحة',
  work_class: 'فئة العمل',
} as const satisfies Record<CompletenessParameterName, string>

/** A closed map for the technical rule fields that can reach `FieldError.path`. */
export function ruleFieldPathLabelAr(path: string): string {
  if (path.startsWith('parameters.')) {
    const parameter = path.slice('parameters.'.length).split('.')[0]
    const label = COMPLETENESS_PARAMETER_LABEL_AR[parameter as CompletenessParameterName]
    return label === undefined ? 'المعامل' : `المعامل «${label}»`
  }
  if (path.endsWith('.attr')) return 'سمة الاستهداف'
  const field = path.split('.')[0]
  return RULE_FIELD_LABEL_AR[field as keyof typeof RULE_FIELD_LABEL_AR] ?? 'حقل القاعدة'
}

export function targetingAttrLabelAr(attr: string): string {
  return TARGETING_ATTR_LABEL_AR[attr as TargetingAttr] ?? 'السمة المحددة'
}

export function ruleKindLabelAr(kind: RuleKind): string {
  return RULE_KIND_LABEL_AR[kind]
}
