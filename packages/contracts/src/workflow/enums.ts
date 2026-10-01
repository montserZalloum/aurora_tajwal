import { z } from 'zod'

/**
 * Every closed vocabulary phase 6 (approval chains, delegation behaviour, close policy,
 * notifications, portals) uses, in one file, written ONCE — the same convention
 * `attendance/enums.ts` opens with, for the same reason: eight route modules and a
 * dozen screens read the same words, and a second copy of `station_kind` is a second
 * chance to write `'clientrep'`.
 *
 * Each list is the exact set its 06xx migration's `CHECK (col IN (…))` allows
 * (CONVENTIONS §3). `api/db/migrations/06*.sql` land in the concurrent P6-T01a lane;
 * this file mirrors the DDL described in that lane's own brief (`scratchpad/briefs/
 * P6-T01a.md`, its "Change" section) rather than the live files where the two disagree
 * on timing, and says so at each spot it matters.
 */

// ──────────────────────────────────────────────────────── approval chains

/** `approval_chain.scope_kind` (0601). Resolution picks the MOST SPECIFIC match
 *  (department > work_package > site > client > legal_entity) valid on the subject's
 *  entry_date — spec §2.1. */
export const CHAIN_SCOPE_KINDS = [
  'legal_entity',
  'client',
  'site',
  'department',
  'work_package',
] as const
export type ChainScopeKind = (typeof CHAIN_SCOPE_KINDS)[number]

/**
 * `approval_station.station_kind` (0601). Tells the engine which station is "the
 * client" (FR-WFL-4) and which is terminal (`payroll_intake`). `custom` covers a
 * station a client's own chain needs that fits none of the other four — spec §1.1.
 */
export const STATION_KINDS = ['preparer', 'supervisor', 'client_rep', 'hr', 'payroll_intake', 'custom'] as const
export type StationKind = (typeof STATION_KINDS)[number]

/**
 * `approval_station.gates` (0601, a `TEXT[]` CHECK `gates <@ ARRAY[…]`). What
 * downstream reads the station's approval for: a `client_rep` station gates the
 * invoice only, an internal station gates payroll (and the invoice) — spec §1.1.
 */
export const STATION_GATES = ['payroll', 'invoice'] as const
export type StationGate = (typeof STATION_GATES)[number]
export const STATION_GATE_LABEL_AR = {
  payroll: 'الرواتب',
  invoice: 'الفاتورة',
} as const satisfies Record<StationGate, string>

// ──────────────────────────────────────────────────────────── the action

/** `approval_action.subject_kind` (0601). The four things a chain or a payroll
 *  object can be the subject of — spec §1.1, §2.3. */
export const APPROVAL_SUBJECT_KINDS = [
  'attendance_record',
  'daily_sheet',
  'accounting_period',
  'leave_request',
  'advance',
] as const
export type ApprovalSubjectKind = (typeof APPROVAL_SUBJECT_KINDS)[number]
export const APPROVAL_SUBJECT_KIND_LABEL_AR = {
  attendance_record: 'سجل حضور',
  daily_sheet: 'كشف يومي',
  accounting_period: 'فترة محاسبية',
  leave_request: 'طلب إجازة',
  advance: 'سلفة',
} as const satisfies Record<ApprovalSubjectKind, string>

/** `approval_action.decision` (0601). `reopen`/`propose`/`withdraw` cover the payroll
 *  object's own lifecycle (spec §2.3, §2.7); `approve`/`reject` cover a station. */
export const APPROVAL_DECISIONS = ['approve', 'reject', 'reopen', 'propose', 'withdraw', 'submit'] as const
export type ApprovalDecision = (typeof APPROVAL_DECISIONS)[number]
export const APPROVAL_DECISION_LABEL_AR = {
  approve: 'اعتماد',
  reject: 'رفض',
  reopen: 'إعادة فتح',
  propose: 'اقتراح',
  withdraw: 'سحب',
  submit: 'إرسال للاعتماد',
} as const satisfies Record<ApprovalDecision, string>

// ─────────────────────────────────────────────────────── the client track

/** `client_approval.state` (0601). `not_required` is the row's own answer to "does
 *  this record even have a client item" — the chain has no `client_approval_enabled`
 *  station, so nothing opens (spec §1.1, §2.4). */
export const CLIENT_APPROVAL_STATES = [
  'pending',
  'approved',
  'rejected',
  'reopened',
  'not_required',
] as const
export type ClientApprovalState = (typeof CLIENT_APPROVAL_STATES)[number]

// ─────────────────────────────────────────────────────────── notifications

/**
 * `notification.kind` (0606, 0613). The original FIFTEEN plus PD-542's
 * `classification_missing` notification:
 * own order — in-system notifications are the ONLY channel (§4.11 rules out email),
 * so this list is the whole surface N-1 and the escalation/lifecycle jobs speak.
 */
export const NOTIFICATION_KINDS = [
  'assignment',
  'escalation',
  'rejection',
  'close_state_change',
  'device_silent',
  'sla_breach',
  'reverification_due',
  'reverification_lapsed',
  'delegation_started',
  'delegation_ended',
  'client_approval_pending',
  'batch_completed',
  'close_target_alert',
  'invitation',
  /** PD-464: a commercial contract's expiry suspended its reps — to the commercial owner. */
  'contract_expired',
  /** PD-542: a department-month classification gap opened a close-blocking item. */
  'classification_missing',
  /** Phase 8: a requested report has completed or failed. */
  'report_ready',
  /** PD-658: an in-chain attendance sheet changed after submission. */
  'approval_changed',
  /** A daily sheet has reached a new approval station (P5a). */
  'approval_arrived',
] as const
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number]

/** The closed entity vocabulary carried by a notification row. */
export const NOTIFICATION_ENTITY_TYPES = [
  'approval_station',
  'attendance_record',
  'daily_sheet',
  'accounting_period',
  'device',
  'user_account',
  'delegation',
  'client_approval',
  'approval_batch',
  'commercial_contract',
  'review_queue_item',
  'leave_request',
  'advance',
  'report_run',
] as const
export type NotificationEntityType = (typeof NOTIFICATION_ENTITY_TYPES)[number]
export const NOTIFICATION_ENTITY_TYPE_LABEL_AR = {
  approval_station: 'محطة الاعتماد',
  attendance_record: 'سجل الدوام',
  daily_sheet: 'كشف يومي',
  accounting_period: 'الفترة المحاسبية',
  device: 'الجهاز',
  user_account: 'حساب المستخدم',
  delegation: 'التفويض',
  client_approval: 'اعتماد العميل',
  approval_batch: 'دفعة الاعتماد',
  commercial_contract: 'العقد التجاري',
  review_queue_item: 'بند طابور المراجعة',
  leave_request: 'طلب الإجازة',
  advance: 'السلفة',
  report_run: 'تشغيل تقرير',
} as const satisfies Record<NotificationEntityType, string>

/** `notification.severity` (0606). */
export const NOTIFICATION_SEVERITIES = ['info', 'warning', 'critical'] as const
export type NotificationSeverity = (typeof NOTIFICATION_SEVERITIES)[number]

// ───────────────────────────────────────────────────────────── the flags

/**
 * `approval_subject_flag.flag` (0607) plus PD-457's sixth. The first five are
 * ACTOR-INDEPENDENT and come out of the SQL view (spec §2.5); `edited_since_last_view`
 * is actor-dependent (an `audit_event` after THIS actor's latest `station_view_receipt`
 * for the scope) and is ANDed in by the batch/queue SERVICE, never the view — PD-457.
 * Both halves share this one vocabulary because the queue row and the button's count
 * both need to say "why flagged" in one word, whichever half decided it.
 */
export const SUBJECT_FLAGS = [
  'out_of_roster',
  'unauthorised_overtime',
  'over_16h',
  'open_queue_item',
  'prior_rejection',
  'edited_since_last_view',
] as const
export type SubjectFlag = (typeof SUBJECT_FLAGS)[number]

/** The Arabic reason string each flag carries on a queue/batch row (spec §2.5). Not a
 *  stored value — `approval_subject_flag.reason_ar` computes it the same way in SQL;
 *  this is the one place the wire and the view are asked to agree on the wording. */
export const SUBJECT_FLAG_REASON_AR: Record<SubjectFlag, string> = {
  out_of_roster: 'خارج الجدول',
  unauthorised_overtime: 'عمل إضافي غير مصرَّح',
  over_16h: 'أكثر من 16 ساعة',
  open_queue_item: 'بند تحت التحقق',
  prior_rejection: 'رفض سابق',
  edited_since_last_view: 'تم التعديل منذ آخر عرض',
}

// ─────────────────────────────────────────────────── external lifecycle

/** `external_user_link.offboarded_side` (0604, PD-451). Either side may end an
 *  external account's access — spec §2.9. */
export const OFFBOARDED_SIDES = ['tajwal', 'client'] as const
export type OffboardedSide = (typeof OFFBOARDED_SIDES)[number]
export const OFFBOARDED_SIDE_LABEL_AR = {
  tajwal: 'تجوال',
  client: 'العميل',
} as const satisfies Record<OffboardedSide, string>

// ──────────────────────────────────────────────────────────── zod wrappers

export const chainScopeKind = z.enum(CHAIN_SCOPE_KINDS)
export const stationKind = z.enum(STATION_KINDS)
export const stationGate = z.enum(STATION_GATES)
export const approvalSubjectKind = z.enum(APPROVAL_SUBJECT_KINDS)
export const approvalDecision = z.enum(APPROVAL_DECISIONS)
export const clientApprovalState = z.enum(CLIENT_APPROVAL_STATES)
export const notificationKind = z.enum(NOTIFICATION_KINDS)
export const notificationEntityType = z.enum(NOTIFICATION_ENTITY_TYPES)
export const notificationSeverity = z.enum(NOTIFICATION_SEVERITIES)
export const subjectFlag = z.enum(SUBJECT_FLAGS)
export const offboardedSide = z.enum(OFFBOARDED_SIDES)
