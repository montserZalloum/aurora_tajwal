import type {
  MigrationControlTotalRow,
  OpeningBalanceBatchRow,
  OpeningBalancePlanRow,
  OpeningBalanceRequiredControlKey,
} from '@tajwal/contracts'
import { ApiError } from '../../../api/client'

/**
 * E-9's Arabic vocabulary and the one place an `ApiError` becomes Arabic (phase-8
 * spec §5). The server already sends `message_ar` on every domain error; this map
 * exists for the codes the screen can turn into a more specific instruction than
 * the generic envelope (R-8's فروقات pointer, A-6's reset, four-eyes).
 */

export const KIND_AR: Record<OpeningBalancePlanRow['kind'], string> = {
  advance_plan: 'خطط السلف',
  withheld_unvouchered: 'سلم لم توزع',
  suspense: 'الأمانات',
  leave_balance: 'أرصدة الإجازات',
  ss_registered_wage: 'أجر الضمان المسجّل',
  hire_date: 'تاريخ التعيين',
  in_flight_transfer: 'التحويلات قيد الحركة',
  open_review_item: 'بنود المراجعة المفتوحة',
}

/** The order the cards and the post-confirm list read in (spec §5). */
export const KIND_ORDER: OpeningBalancePlanRow['kind'][] = [
  'advance_plan', 'withheld_unvouchered', 'suspense', 'leave_balance',
  'ss_registered_wage', 'hire_date', 'in_flight_transfer', 'open_review_item',
]

export const PLAN_STATUS_AR: Record<OpeningBalancePlanRow['status'], string> = {
  entered: 'مُدخلة',
  verified: 'متحقَّق منها',
  posted: 'مُرحَّلة',
  void: 'ملغاة',
}

export const BATCH_STATUS_AR: Record<OpeningBalanceBatchRow['status'], string> = {
  open: 'مفتوحة',
  entering: 'قيد الإدخال',
  reconciling: 'قيد المطابقة',
  reconciled: 'مطابقة',
  posted: 'مُرحَّلة',
  void: 'ملغاة',
}

/** Only `posted` locks the batch read-only (A-6); the rest are still editable. */
export const isBatchLocked = (batch: OpeningBalanceBatchRow | undefined, justPosted = false): boolean =>
  justPosted || batch?.status === 'posted'

export const CONTROL_UNIT_AR: Record<MigrationControlTotalRow['unit'], string> = {
  money: 'دينار',
  days: 'يوم',
  count: 'عدد',
}

export const CONTROL_STATUS_AR: Record<MigrationControlTotalRow['status'], string> = {
  pending: 'بانتظار المطابقة',
  match: 'مطابق',
  mismatch: 'فرق',
  explained: 'مُفسَّر',
}

export const CHANNEL_AR: Record<NonNullable<OpeningBalancePlanRow['disbursed_channel']>, string> = {
  bank: 'حوالة بنكية',
  cash: 'نقداً',
  exchange_house: 'بيت صرافة',
  wallet: 'محفظة إلكترونية',
}

export const MIGRATION_KIND_AR: Record<string, string> = {
  'MIG-PERSONAL-RATE': 'سعر شخصي',
  'MIG-SS-POT': 'وعاء ضمان بقرار',
  'MIG-HOLD': 'إيقاف صرف',
  'MIG-EXEMPT': 'قائمة إعفاء',
  'MIG-INFLIGHT': 'نقل قيد الحركة',
  'MIG-UNEXPLAINED': 'بلا سبب موثّق',
  'MIG-CONTROL-EXPLAINED': 'فسر فرق مطابقة',
  'MIG-OPENING-POST': 'ترحيل رصيد افتتاحي',
}

export const OVERRIDE_STATUS_AR: Record<string, string> = {
  proposed: 'بانتظار الاعتماد',
  approved: 'معتمد',
  applied: 'مُطبَّق',
  rejected: 'مرفوض',
  void: 'ملغى',
}

/** The personal-rate rule kinds (contracts `rest_day_multiplier` …) as the operator reads them. */
export const RULE_KIND_AR: Record<string, string> = {
  rest_day_multiplier: 'معامل يوم الراحة',
  ph_multiplier: 'معامل العطلة الرسمية',
  ot_rule: 'قاعدة الإضافي',
  holiday_allowance: 'علاوة العطلة',
}

/**
 * The paste fields the SERVER accepts and the units each accepts — a mirror of
 * `api/src/surfaces/migration/paste/mapping.ts`'s `FIELD_UNITS`. The dialog offers no
 * field outside this list and no free-text unit, so a mapping the server would 422
 * cannot be built in the first place (W3-10/W3-11).
 */
export const PASTE_FIELDS: { field: string; labelAr: string; units: string[] }[] = [
  { field: 'job_number', labelAr: 'رقم الوظيفة', units: ['identifier'] },
  { field: 'person_name', labelAr: 'الاسم', units: ['text'] },
  { field: 'employment_contract_id', labelAr: 'رقم العقد', units: ['identifier'] },
  { field: 'source_ref', labelAr: 'المرجع (ملف/ورقة/خلية)', units: ['text'] },
  { field: 'note', labelAr: 'ملاحظة', units: ['text'] },
  { field: 'amount', labelAr: 'المبلغ', units: ['JOD'] },
  { field: 'days', labelAr: 'الأيام', units: ['days'] },
  { field: 'voucher_no', labelAr: 'رقم السند', units: ['text'] },
  { field: 'voucher_date', labelAr: 'تاريخ السند', units: ['date'] },
  { field: 'disbursed_channel', labelAr: 'قناة الصرف', units: ['code'] },
  { field: 'installments_total', labelAr: 'عدد الأقساط', units: ['count'] },
  { field: 'installments_posted', labelAr: 'الأقساط المرحّلة', units: ['count'] },
  { field: 'installments_scheduled', labelAr: 'الأقساط المجدولة', units: ['count'] },
  { field: 'hold_reason_code_id', labelAr: 'رمز سبب الإيقاف', units: ['identifier'] },
  { field: 'held_since', labelAr: 'موقوف منذ', units: ['date'] },
  { field: 'leave_type_id', labelAr: 'نوع الإجازة', units: ['identifier'] },
  { field: 'contract_year_anchor', labelAr: 'مرساة السنة التعاقدية', units: ['date'] },
  { field: 'expires_on', labelAr: 'ينتهي في', units: ['date'] },
  { field: 'ss_enrolled', labelAr: 'مشترك بالضمان', units: ['boolean'] },
  { field: 'ss_number', labelAr: 'رقم الضمان', units: ['text'] },
  { field: 'ss_enrolled_from', labelAr: 'مشترك منذ', units: ['date'] },
  { field: 'hire_date', labelAr: 'تاريخ التعيين', units: ['date'] },
  { field: 'transfer_from_ref', labelAr: 'التحويل من', units: ['json'] },
  { field: 'transfer_to_ref', labelAr: 'التحويل إلى', units: ['json'] },
  { field: 'transfer_kind', labelAr: 'نوع التحويل', units: ['code'] },
  { field: 'transfer_seconds', labelAr: 'مدة التحويل', units: ['hours', 'seconds'] },
  { field: 'review_kind', labelAr: 'نوع المراجعة', units: ['code'] },
  { field: 'review_subject_ref', labelAr: 'موضوع المراجعة', units: ['json'] },
  { field: 'computed_value', labelAr: 'القيمة المحتسبة', units: ['JOD'] },
  { field: 'applied_value', labelAr: 'القيمة المطبَّقة', units: ['JOD'] },
]

export const PASTE_UNIT_AR: Record<string, string> = {
  identifier: 'معرّف',
  text: 'نص',
  money: 'دينار',
  JOD: 'دينار',
  days: 'أيام',
  date: 'تاريخ',
  code: 'رمز',
  count: 'عدد',
  boolean: 'نعم/لا',
  hours: 'ساعات',
  seconds: 'ثوانٍ',
  json: 'بنية',
}

/** The stable finding codes the paste service emits (W3-10) → Arabic. */
export const PASTE_CODE_AR: Record<string, string> = {
  PASTE_JOB_NUMBER_REQUIRED: 'رقم الوظيفة إلزامي — لا يُطابق الموظف بالاسم.',
  PASTE_JOB_NUMBER_UNRESOLVED: 'رقم الوظيفة لا يطابق موظفاً فعّالاً.',
  PASTE_PERSON_ABSORBED: 'الموظف مدموج في موظف آخر — استخدم رقم الوظيفة الباقي.',
  PASTE_NAME_MISMATCH: 'الاسم لا يطابق رقم الوظيفة — تم الاعتماد على الرقم الوظيفي.',
  PASTE_FIELD_REQUIRED: 'حقل إلزامي لهذا النوع بلا عمود مربوط.',
  PASTE_INSTALLMENTS_TOTAL_REQUIRED: 'اربط عدد الأقساط الكلي أو المجدولة صراحةً.',
  PASTE_INSTALLMENTS_SUM: 'مجموع الأقساط لا يساوي المبلغ.',
  PASTE_DUPLICATE: 'الصف مكرر مع صف آخر في نفس الورقة.',
  PASTE_SOURCE_REF_REQUIRED: 'المرجع (ملف/ورقة/خلية) إلزامي لكل صف.',
  PASTE_STALE_CONTROL_BLOCK: 'تاريخ ورقة الضبط يسبق تاريخ القطع.',
  PASTE_ASOF_MISMATCH: 'تاريخ الأساس في الورقة لا يطابق تاريخ قطع الدفعة.',
  PASTE_DATE_AFTER_CUTOVER: 'التاريخ يقع بعد تاريخ القطع.',
  PASTE_UNICODE_CONTROL: 'الصف يحتوي محارف تنسيق مخفية غير مسموح بها.',
  PASTE_PERSONAL_RATE: 'السعر الشخصي ليس رصيداً افتتاحياً — مساره سجل التجاوزات.',
  PASTE_CONTROL_ANCHOR: 'بنود الضبط مسارها لوحة ضبط الدفعة، لا اللصق.',
  PASTE_AMOUNT_UNIT_MISMATCH: 'وحدة مبلغ الصف لا تطابق وحدة عمود المبلغ.',
  PASTE_PARSE_ERROR: 'تعذّر قراءة الخلية — تحقق من صيغتها.',
  PASTE_PARSE_WARNING: 'قراءة الخلية تحتاج انتباهاً.',
  PASTE_ERROR: 'صف غير صالح لا يُطبَّق.',
  PASTE_WARNING: 'تنبيه على الصف.',
}

/** The Arabic for a finding: the stable code when present, else the server's own message.
 *  `params.cell` is kept in the text — the operator needs the sheet cell the finding is about
 *  (L8), and it is the one datum the server's code cannot carry in its Arabic sentence. */
export function pasteFindingAr(
  finding: { code: string; params?: Record<string, unknown> } | undefined,
  message: string,
): string {
  if (!finding) return message
  const base = PASTE_CODE_AR[finding.code] ?? PASTE_CODE_AR.PASTE_ERROR
  const cell = typeof finding.params?.cell === 'string' ? finding.params.cell : null
  return cell ? `${base} (${cell})` : base
}

/** The decimal a plan carries for display, with the unit that belongs to its kind. */
export function planMeasure(plan: OpeningBalancePlanRow): { value: string | null; unit: string } {
  if (plan.kind === 'leave_balance') return { value: plan.days, unit: 'يوم' }
  if (plan.kind === 'in_flight_transfer') {
    return plan.transfer_seconds != null
      ? { value: String(plan.transfer_seconds), unit: 'ثانية' }
      : { value: plan.amount, unit: 'دينار' }
  }
  return { value: plan.amount, unit: 'دينار' }
}

/**
 * The Arabic an operator reads when the server refuses. `details.keys` from
 * `ReconciliationIncomplete` are named by the server's own `required_keys` label when the
 * key has no stored control row yet (the server's reconciliation read carries every required
 * key's Arabic label), falling back to a stored row's label. A `plan:<ULID>` names its kind
 * and count; the bare `reconciliation_not_complete` key is a sentence, not a key name.
 */
export function migrationErrorAr(
  error: unknown,
  controlByKey?: Map<string, MigrationControlTotalRow>,
  requiredKeys?: readonly OpeningBalanceRequiredControlKey[],
): string {
  if (!(error instanceof ApiError)) return 'تعذّر إتمام الإجراء'
  const server = error.messageAr || error.messageEn || 'تعذّر إتمام الإجراء'
  switch (error.code) {
    case 'ReconciliationIncomplete': {
      const keys = Array.isArray(error.details.keys) ? (error.details.keys as unknown[]) : []
      const requiredLabelByKey = new Map((requiredKeys ?? []).map((entry) => [entry.key, entry.label_ar]))
      // A key `plan:<ULID>` is an unverified plan (`opening-balance.service.ts:1929`); a raw
      // ULID is never shown (copy law). The ruling allows naming the kind, or stating the
      // count — the count is what the operator acts on: verify every edited plan first.
      const planCount = keys.filter((key) => String(key).startsWith('plan:')).length
      const named = keys
        .filter((key) => !String(key).startsWith('plan:') && String(key) !== 'reconciliation_not_complete')
        .map((key) => controlByKey?.get(String(key))?.label_ar ?? requiredLabelByKey.get(String(key)) ?? String(key))
        .filter(Boolean)
      const parts = [...named]
      if (planCount > 0) parts.push(`خطة غير محققة (${planCount})`)
      // The batch is not `reconciled` yet (all keys may already match): the operator has a
      // single step to take, so the message says it instead of listing a key.
      if (keys.some((key) => String(key) === 'reconciliation_not_complete') && parts.length === 0) {
        return 'لم تكتمل المطابقة بعد — نفّذ «مطابقة» على الدفعة ثم أعد الترحيل.'
      }
      return parts.length
        ? `لا يمكن الترحيل قبل مطابقة: ${parts.join('، ')}. صحّح الأرقام أو فسّر الفارق بسبب موثّق.`
        : server
    }
    case 'OpeningBalanceAfterClose':
      return 'الفترة المحاسبية مقفلة — أضف القيد من مسار الفروقات أو بتجاوز معتمد لهذه الفترة.'
    case 'OpeningBatchPosted':
      return 'الدفعة مُرحَّلة ومقفلة — لا يمكن تعديل الأرصدة الافتتاحية بعد الترحيل.'
    case 'PasteDiffAlreadyApplied':
      return 'طُبّق هذا الفرق مسبقاً — أعد إنشاء المعاينة للحصول على فرق جديد.'
    case 'InstallmentsDoNotSum':
      return 'مجموع الأقساط لا يساوي مبلغ السلفة تماماً.'
    case 'OpeningLeaveDoesNotCarry':
      return 'نوع الإجازة لا يسمح بالترحيل — لا يمكن فتح رصيد افتتاحي له.'
    case 'InFlightSourceBeforeCutover':
      return 'مصدر التحويل يسبق تاريخ القطع — سجّله من مسار الفروقات أو كبند مراجعة.'
    case 'SameActor':
      return 'لا يمكن لمن أَدخل الخطة أن يتحقق منها — يلزم مستخدم آخر.'
    default:
      return server
  }
}
