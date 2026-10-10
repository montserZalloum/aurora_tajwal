import { z } from 'zod'
import { pageQuerySchema } from './pagination.js'
import { instantString, RESOLUTION_ACTION_LABEL_AR } from './attendance/enums.js'
import { dateString, id } from './common.js'

export const overrideAuditListQuerySchema = z.strictObject({
  subject: z.string().min(1).optional(),
  ...pageQuerySchema.shape,
})
export type OverrideAuditListQuery = z.infer<typeof overrideAuditListQuerySchema>

export const reasonCodeListQuerySchema = z.strictObject({
  domain: z.string().min(1).optional(),
  ...pageQuerySchema.shape,
})
export type ReasonCodeListQuery = z.infer<typeof reasonCodeListQuerySchema>

export const reasonCodeResponseRowSchema = z.strictObject({
  id,
  domain: z.string().min(1),
  code: z.string().min(1),
  name_ar: z.string().min(1),
  name_en: z.string().nullable(),
  requires_note: z.boolean(),
  requires_approval: z.boolean(),
  created_at: instantString,
  retired_at: instantString.nullable(),
})
export const reasonCodeListResponseSchema = z.strictObject({
  rows: z.array(reasonCodeResponseRowSchema),
  total_row_count: z.int().nonnegative(),
  totals: z.record(z.string(), z.unknown()),
})
export type ReasonCodeListResponse = z.infer<typeof reasonCodeListResponseSchema>

/** Minimal picker projection for attendance correction editors. */
export const attendanceCorrectionReasonsResponseSchema = z.strictObject({
  rows: z.array(z.strictObject({ id, name_ar: z.string().min(1), requires_note: z.boolean() })),
})
export type AttendanceCorrectionReasonsResponse = z.infer<typeof attendanceCorrectionReasonsResponseSchema>

/** Actions that can be persisted in `audit_event.action`. */
export const AUDIT_ACTIONS = [
  'create',
  'update',
  'archive',
  'read',
  'login',
  'logout',
  'login_failed',
  'activate',
  'fork',
  'approve',
  'reject',
  'apply',
  'void',
  'export',
  'import',
  'merge',
  'suspend',
  'deactivate',
  'flip',
  /** A-8 (migration 0610, PD-482): a holiday BLOCK confirmed / unconfirmed by explicit act. */
  'confirm',
  'unconfirm',
  /**
   * Migration 0720 (RE-006, 26 Sep QA run): `run` is a completeness check or dry
   * run, `acknowledge` is a completeness-warning sign-off, `retire` withdraws a
   * draft/dry_run_ready rule set (RE-005), `rebase` replays a stale draft's own
   * edits onto the current active set (RE-013).
   */
  'run',
  'acknowledge',
  'retire',
  'rebase',
  /** Migration 1192 (PD-720 §3): a chain no approval used was removed with its stations. */
  'delete',
] as const
export type AuditAction = (typeof AUDIT_ACTIONS)[number]

/** Query keys accepted by the audit timeline. Dates are Amman business dates. */
export const auditListQuerySchema = z.strictObject({
  entity_type: z.string().min(1).optional(),
  entity_id: z.string().min(1).optional(),
  actor_id: z.string().min(1).optional(),
  action: z.enum(AUDIT_ACTIONS).optional(),
  include_reads: z.enum(['true', 'false']).optional().default('false').transform((value) => value === 'true'),
  from: dateString.optional(),
  to: dateString.optional(),
  order: z.enum(['asc', 'desc']).optional().default('desc'),
  ...pageQuerySchema.shape,
})
export type AuditListQuery = z.infer<typeof auditListQuerySchema>
export const AUDIT_ACTION_LABEL_AR = {
  create: 'إنشاء',
  update: 'تعديل',
  archive: 'أرشفة',
  read: 'قراءة',
  login: 'تسجيل الدخول',
  logout: 'تسجيل الخروج',
  login_failed: 'فشل تسجيل الدخول',
  activate: 'تفعيل',
  fork: 'تفريع',
  approve: 'اعتماد',
  reject: 'رفض',
  apply: 'تطبيق',
  void: 'إبطال',
  export: 'تصدير',
  import: 'استيراد',
  merge: 'دمج',
  suspend: 'تعليق',
  deactivate: 'تعطيل',
  flip: 'قلب الروستر',
  confirm: 'تأكيد',
  unconfirm: 'إلغاء تأكيد',
  run: 'تشغيل فحص',
  acknowledge: 'إقرار',
  retire: 'سحب',
  rebase: 'إعادة بناء',
  delete: 'حذف',
} as const satisfies Record<AuditAction, string>

/** The report explorer's searchable entity kinds (A-22; `review_queue_item` added 1 Oct
 *  so a T-7 decision's history opens from its own item). */
export const AUDIT_EXPLORER_KINDS = [
  'person',
  'employment_contract',
  'attendance_record',
  'payslip',
  'invoice',
  'user_account',
  'rule_set',
  'review_queue_item',
] as const
export type AuditExplorerKind = (typeof AUDIT_EXPLORER_KINDS)[number]

export const auditExplorerEntitiesQuerySchema = z.strictObject({
  type: z.enum(AUDIT_EXPLORER_KINDS),
  q: z.string().trim().min(1).optional(),
  ...pageQuerySchema.shape,
})
export type AuditExplorerEntitiesQuery = z.infer<typeof auditExplorerEntitiesQuerySchema>

export const auditExplorerEntitySchema = z.strictObject({
  type: z.enum(AUDIT_EXPLORER_KINDS),
  id,
  label_ar: z.string().min(1),
})
export type AuditExplorerEntity = z.infer<typeof auditExplorerEntitySchema>

export const auditExplorerEntitiesResponseSchema = z.strictObject({
  rows: z.array(auditExplorerEntitySchema),
  total_row_count: z.int().nonnegative(),
})
export type AuditExplorerEntitiesResponse = z.infer<typeof auditExplorerEntitiesResponseSchema>

/** Actors who have audit events in the caller's legal entity; ids are picker values only. */
export const auditExplorerActorSchema = z.strictObject({
  id,
  display_name: z.string().min(1),
})
export type AuditExplorerActor = z.infer<typeof auditExplorerActorSchema>

export const auditExplorerActorsResponseSchema = z.strictObject({
  rows: z.array(auditExplorerActorSchema),
  total_row_count: z.int().nonnegative(),
})
export type AuditExplorerActorsResponse = z.infer<typeof auditExplorerActorsResponseSchema>

export const auditExplorerEventSchema = z.strictObject({
  id,
  at: instantString,
  actor_id: id.nullable(),
  actor_display_name: z.string().nullable().optional(),
  actor_role: z.string().nullable(),
  realm: z.enum(['staff', 'external']).nullable(),
  ip: z.string().nullable().optional(),
  station: z.string().nullable().optional(),
  request_id: z.string().nullable().optional(),
  entity_type: z.string().min(1),
  entity_type_label_ar: z.string().min(1),
  entity_id: z.string().nullable(),
  action: z.enum(AUDIT_ACTIONS),
  before: z.record(z.string(), z.unknown()).nullable(),
  after: z.record(z.string(), z.unknown()).nullable(),
  reason: z.string().nullable(),
  reason_code_id: id.nullable(),
  /** W3-8: the reason code's Arabic label, resolved by the server, so RP-4 names the act. */
  reason_name_ar: z.string().nullable().optional(),
  /** What the act WAS when `action` is only the generic word the audit vocabulary admits —
   *  a T-7 queue action is stored as `update`; this names it «إقرار»/«تأجيل»/«تصعيد»/«إسناد».
   *  Computed by the server from before/after; null when `action` already says it. */
  action_detail_ar: z.string().nullable().optional(),
})
export type AuditExplorerEvent = z.infer<typeof auditExplorerEventSchema>

/**
 * The §4 list envelope: the explorer timeline carries the same (empty) `totals`
 * block every list response does, so a strict read of the wire is the contract.
 */
export const auditExplorerTimelineResponseSchema = z.strictObject({
  rows: z.array(auditExplorerEventSchema),
  total_row_count: z.int().nonnegative(),
  totals: z.record(z.string(), z.unknown()).default({}),
})
export type AuditExplorerTimelineResponse = z.infer<typeof auditExplorerTimelineResponseSchema>

/** Diff values are already projected for the caller; changed_fields names only visible changes. */
export const auditExplorerDiffResponseSchema = z.strictObject({
  event_id: id,
  changed_fields: z.array(z.string().min(1)),
  before: z.record(z.string(), z.unknown()),
  after: z.record(z.string(), z.unknown()),
})
export type AuditExplorerDiffResponse = z.infer<typeof auditExplorerDiffResponseSchema>

/** Entity values currently emitted by the API audit writers. */
export const AUDIT_ENTITY_TYPES = [
  'accounting_period',
  'approval_station',
  'attendance_record',
  'attendance_sheet',
  'timesheet_import',
  'client_roster_declaration',
  'close_policy',
  'commercial_contract',
  'daily_sheet',
  'delegation',
  'device',
  'device_alert_rule',
  'employment_contract',
  'identifier',
  'income_tax_bracket',
  'internal_transfer',
  'job_title_grade_rate',
  'merge_candidate',
  'midnight_ph_decision',
  'mobilization_batch',
  'onboarding_draft',
  'overtime_authorization',
  'override',
  'pay_cycle',
  'pay_cycle_participation',
  'payment_file',
  'payment_instruction',
  'report_run',
  'payroll_setting',
  'payslip_line',
  'person',
  'person_disbursement_profile',
  'person_document',
  'price_list',
  'review_queue_item',
  'role',
  'roster_pattern',
  'route',
  'rule',
  'rule_set',
  'settlement',
  'ss_assessment',
  'ss_wage_bound',
  'tag',
  'tag_membership',
  'travel_time_matrix',
  'unresolved_badge_sighting',
  'user_account',
] as const
export type AuditEntityType = (typeof AUDIT_ENTITY_TYPES)[number]
export const AUDIT_ENTITY_TYPE_LABEL_AR = {
  accounting_period: 'الفترة المحاسبية',
  approval_station: 'محطة الاعتماد',
  attendance_record: 'سجل الدوام',
  attendance_sheet: 'كشف الدوام',
  timesheet_import: 'استيراد كشف الدوام',
  client_roster_declaration: 'إقرار روستر العميل',
  close_policy: 'سياسة الإقفال',
  commercial_contract: 'العقد التجاري',
  daily_sheet: 'الكشف اليومي',
  delegation: 'التفويض',
  device: 'الجهاز',
  device_alert_rule: 'قاعدة تنبيه الجهاز',
  employment_contract: 'عقد العمل',
  identifier: 'المعرّف',
  income_tax_bracket: 'شريحة ضريبة الدخل',
  internal_transfer: 'التحويل الداخلي',
  job_title_grade_rate: 'معدل المسمى والدرجة',
  merge_candidate: 'مرشح الدمج',
  midnight_ph_decision: 'قرار منتصف الليل',
  mobilization_batch: 'دفعة الحشد',
  onboarding_draft: 'مسودة الموظف',
  overtime_authorization: 'تفويض العمل الإضافي',
  override: 'الاستثناء',
  pay_cycle: 'دورة الأجر',
  pay_cycle_participation: 'مشاركة دورة الأجر',
  payment_file: 'ملف الدفع',
  payment_instruction: 'تعليمة الدفع',
  report_run: 'تشغيل تقرير',
  payroll_setting: 'إعداد الرواتب',
  payslip_line: 'بند قسيمة الراتب',
  person: 'الشخص',
  person_disbursement_profile: 'ملف صرف الشخص',
  person_document: 'مستند الشخص',
  price_list: 'قائمة الأسعار',
  review_queue_item: 'بند طابور المراجعة',
  role: 'الدور',
  roster_pattern: 'نمط الروستر',
  route: 'المسار',
  rule: 'القاعدة',
  rule_set: 'مجموعة القواعد',
  settlement: 'التسوية',
  ss_assessment: 'تقييم الضمان الاجتماعي',
  ss_wage_bound: 'حد أجر الضمان',
  tag: 'الوسم',
  tag_membership: 'عضوية الوسم',
  travel_time_matrix: 'مصفوفة زمن التنقل',
  unresolved_badge_sighting: 'بلاغ بطاقة غير معروفة',
  user_account: 'حساب المستخدم',
} as const satisfies Record<AuditEntityType, string>

/** Runtime entity names are extensible in the audit table; unknown values stay safe. */
export function auditEntityLabelAr(entityType: string): string {
  return AUDIT_ENTITY_TYPE_LABEL_AR[entityType as AuditEntityType] ?? 'العنصر'
}

/**
 * Names a review-queue action from its audit before/after. `audit_event.action`'s CHECK has
 * no assign/defer/escalate/resolve word, so the queue records each as `update`; the status
 * and assignee change is what distinguishes them. Null when neither moved.
 */
export function queueAuditActionDetailAr(
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
): string | null {
  if (!after) return null
  const from = before?.['status']
  const to = after['status']
  if (to === 'resolved' && from !== 'resolved') {
    const kind = after['resolution_kind']
    return typeof kind === 'string' && Object.hasOwn(RESOLUTION_ACTION_LABEL_AR, kind)
      ? RESOLUTION_ACTION_LABEL_AR[kind as keyof typeof RESOLUTION_ACTION_LABEL_AR]
      : 'حل البند'
  }
  if (to === 'deferred' && from !== 'deferred') return 'تأجيل'
  if (to === 'escalated' && from !== 'escalated') return 'تصعيد'
  if (before && after['assigned_to'] !== before['assigned_to'] && after['assigned_to'] != null) return 'إسناد'
  return null
}
