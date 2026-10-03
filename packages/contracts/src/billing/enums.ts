import { z } from 'zod'
import type { QueueKind } from '../attendance/enums.js'
import { CLASSIFICATION_SOURCES } from '../classification/source.js'
// REUSED, never redeclared. `HOUR_CLASSES` is phase 1's A-4 price-list matrix axis
// (`org.ts:99`) and the DDL's `billing_line.hour_class` CHECK lists exactly the same six
// values; declaring a second `HOUR_CLASSES` here would collide in the root barrel the way
// `payroll/enums.ts:55` documents for `PAYSLIP_HOUR_CLASSES`. Billing adds only the ONE
// Arabic label table spec §5 asks for (`HOUR_CLASS_LABEL_AR`).
import { CORRECTION_POLICIES, HOUR_CLASSES, type HourClass } from '../org.js'

/**
 * The closed vocabularies of the billing module (phase-7 spec §1, §2; migrations
 * 0701–0708). Every enum-like column is a `TEXT + CHECK (col IN (…))` (CONVENTIONS §3),
 * so each surfaces here as an `as const` array whose members are EXACTLY the migration's
 * CHECK members IN THE MIGRATION'S ORDER, plus a derived type and a Zod enum.
 *
 * WHERE A MIGRATION AND SPEC §1 DIFFER, THE MIGRATION WINS (they were reviewed twice):
 *   · `billing_line.status` is {draft, held, invoiced, void} — `credited`/`superseded`
 *     are the INVOICE's statuses, never a line's (R-5).
 *   · `classification_source` on a line carries `none` (0703:82-83); the three sources
 *     themselves are the classification module's (reused, never redeclared).
 *
 * REUSE, NOT DUPLICATION. Where a vocabulary already exists in the package it is
 * imported: `HOUR_CLASSES`/`HourClass` (org.ts), `CLASSIFICATION_SOURCES`
 * (classification/source.ts), `CORRECTION_POLICIES` (org.ts). Billing-specific Arabic
 * label maps stay beside their closed vocabularies (R-37).
 */

// ------------------------------------------------------------------- hour classes

/**
 * `billing_line.hour_class` (0703:76-78) and `invoice_line`/`credit_note_line`'s nullable
 * copy. The members ARE phase 1's `HOUR_CLASSES` (`org.ts:99`) — same six values, same
 * order — so the Zod enum is derived from that one declaration rather than a second copy.
 */
export const hourClass = z.enum(HOUR_CLASSES)

/** Spec §5: the six API hour classes mapped to Arabic labels in ONE table. */
export const HOUR_CLASS_LABEL_AR = {
  regular: 'أساسي',
  overtime: 'إضافي',
  overtime_holiday: 'إضافي على عطلة',
  rest_pay: 'بدل راحة',
  holiday_unworked: 'عطلة غير مشتغلة',
  non_labor: 'غير عمالة',
} as const satisfies Record<HourClass, string>

// ------------------------------------------------------------------ line vocabulary

/** `billing_line.source_kind` (0703:54-56), migration order. 1155 adds `roster_required`. */
export const SOURCE_KINDS = [
  'attendance',
  'rest_pay',
  'holiday_unworked',
  'lump_sum',
  'non_labor',
  'adjustment',
  // PD-673 R13: a fixed-pay exempt contract's charge at the roster's «المطلوب». Beside
  // `rest_pay`/`holiday_unworked` (a day entitlement) and not `attendance` (a measurement
  // of what happened) — it is neither, and saying so in the kind is the point.
  'roster_required',
] as const
export type SourceKind = (typeof SOURCE_KINDS)[number]
export const sourceKind = z.enum(SOURCE_KINDS)
export const SOURCE_KIND_LABEL_AR = {
  attendance: 'حضور',
  rest_pay: 'بدل راحة',
  holiday_unworked: 'عطلة غير مشتغلة',
  lump_sum: 'مقطوع',
  non_labor: 'غير عمالة',
  adjustment: 'تسوية',
  roster_required: 'حسب الساعات المطلوبة في الروستر — ليست حضورًا فعليًا',
} as const satisfies Record<SourceKind, string>

/** `billing_line.status` (0703:132-133): R-5 — credited/superseded are NOT line statuses. */
export const BILLING_LINE_STATUSES = ['draft', 'held', 'invoiced', 'void'] as const
export type BillingLineStatus = (typeof BILLING_LINE_STATUSES)[number]
export const billingLineStatus = z.enum(BILLING_LINE_STATUSES)
export const BILLING_LINE_STATUS_LABEL_AR = {
  draft: 'مسوّدة',
  held: 'محتجزة',
  invoiced: 'مفوترة',
  void: 'ملغاة',
} as const satisfies Record<BillingLineStatus, string>

/** `billing_line.hold_reason` (0703:122-124), migration order (R-2, R-3, R-4). */
export const HOLD_REASONS = [
  'unauthorised_overtime',
  'no_rate',
  'midnight_choice_pending',
  'no_punch_times',
  'roster_unassigned',
  // PD-673 §15.4 — an open segment_conflict on this person holds the record's lines.
  // The line KEEPS its rate and amount (`billing_line_no_rate_has_no_money` ties a
  // null rate/amount to `no_rate` alone): visible money that is not moving.
  'segment_conflict',
] as const
export type HoldReason = (typeof HOLD_REASONS)[number]
export const holdReason = z.enum(HOLD_REASONS)
export const HOLD_REASON_LABEL_AR = {
  unauthorised_overtime: 'إضافي غير مفوَّض',
  no_rate: 'بدون سعر',
  midnight_choice_pending: 'قرار منتصف الليل معلّق',
  no_punch_times: 'بدون أوقات دخول وخروج',
  roster_unassigned: 'روستر غير مُسند',
  segment_conflict: 'تعارض بين الحضور المعتمد وبصمة الجهاز',
} as const satisfies Record<HoldReason, string>

/** `billing_line.rate_source` (0703:100-102): which §2.2 precedence step produced the rate. */
export const RATE_SOURCES = [
  'person',
  'contract_rate',
  'department',
  'price_list',
  'non_labor_item',
  'none',
] as const
export type RateSource = (typeof RATE_SOURCES)[number]
export const rateSource = z.enum(RATE_SOURCES)
export const RATE_SOURCE_LABEL_AR = {
  person: 'سعر شخصي',
  contract_rate: 'سعر العقد',
  department: 'سعر القسم',
  price_list: 'قائمة الأسعار',
  non_labor_item: 'بند غير عمالة',
  none: 'بدون',
} as const satisfies Record<RateSource, string>

/** `billing_line.uom` / `invoice_line.uom` / `credit_note_line.uom` (0703:93). */
export const UOMS = ['hour', 'month', 'unit'] as const
export type Uom = (typeof UOMS)[number]
export const uom = z.enum(UOMS)
export const UOM_LABEL_AR = {
  hour: 'ساعة',
  month: 'شهر',
  unit: 'وحدة',
} as const satisfies Record<Uom, string>

/**
 * `billing_classification.source_code` is the classification module's key (0702:50-52);
 * `billing_line.classification_source` (0703:82-83) widens it with `none` for a line
 * whose hours did not come from a classification (rest_pay, lump_sum, non_labor,
 * adjustment) and, since PD-673 R13 (1155), with `roster_required` for a fixed-pay
 * exempt contract's charge at the roster's «المطلوب». The classification source values are
 * REUSED, never redeclared; the two billing-only values are the ones this module owns.
 */
export const BILLING_CLASSIFICATION_SOURCES = [
  ...CLASSIFICATION_SOURCES,
  'none',
  'roster_required',
] as const
export type BillingClassificationSource = (typeof BILLING_CLASSIFICATION_SOURCES)[number]
export const billingClassificationSource = z.enum(BILLING_CLASSIFICATION_SOURCES)
export const BILLING_CLASSIFICATION_SOURCE_LABEL_AR = {
  roster_comparison: 'مقارنة جدول الدوام',
  checkout_threshold: 'شرائح وقت الانصراف',
  calendar: 'تقويم العطل',
  none: 'غير مرتبط بتصنيف',
  roster_required: 'الساعات المطلوبة في الروستر',
} as const satisfies Record<BillingClassificationSource, string>

/**
 * PD-673 R13 «Line provenance» (1155): what a line's quantity is a measurement OF.
 *
 * `actual_attendance` is every line that existed before this enum and the default of
 * `billing_line.quantity_basis`, so no backfill can be wrong. `roster_required_hours` is
 * «المطلوب» from the rostering projection — a fixed-pay exempt contract's charge, which is
 * NOT a device total and NOT actual attendance, and the label says so on the invoice. The
 * two never appear on the same line; `billing_line_roster_required_basis` enforces it.
 */
export const BILLING_QUANTITY_BASES = ['actual_attendance', 'roster_required_hours'] as const
export type BillingQuantityBasis = (typeof BILLING_QUANTITY_BASES)[number]
export const billingQuantityBasis = z.enum(BILLING_QUANTITY_BASES)
export const BILLING_QUANTITY_BASIS_LABEL_AR = {
  actual_attendance: 'الحضور الفعلي',
  roster_required_hours: 'الساعات المطلوبة في الروستر',
} as const satisfies Record<BillingQuantityBasis, string>

/** `billing_classification.face` (0702:54): the billing face; the payroll face is day_classification. */
export const BILLING_FACES = ['billing'] as const
export type BillingFace = (typeof BILLING_FACES)[number]
export const billingFace = z.enum(BILLING_FACES)

// ------------------------------------------------------------------ documents

/** `invoice.status` (0704:90-92), migration order. */
export const INVOICE_STATUSES = ['draft', 'issued', 'credited', 'superseded', 'cancelled'] as const
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number]
export const invoiceStatus = z.enum(INVOICE_STATUSES)
export const INVOICE_STATUS_LABEL_AR = {
  draft: 'مسوّدة',
  issued: 'صادرة',
  credited: 'مغطّاة بإشعار دائن',
  superseded: 'مُستبدلة',
  cancelled: 'ملغاة',
} as const satisfies Record<InvoiceStatus, string>

/** `credit_note.status` (0704:221-223), migration order. */
export const CREDIT_NOTE_STATUSES = [
  'draft',
  'pending_second_approval',
  'approved',
  'issued',
  'void',
] as const
export type CreditNoteStatus = (typeof CREDIT_NOTE_STATUSES)[number]

/**
 * `credit_note.purpose` (0711, R-23/PD-498): a correction's credit note (P7-T10, R-16) or the FULL
 * credit note of a supersede — requested by one user, issued by a second in the supersede's one
 * transaction.
 */
export const CREDIT_NOTE_PURPOSES = ['correction', 'supersede'] as const
export type CreditNotePurpose = (typeof CREDIT_NOTE_PURPOSES)[number]
export const creditNotePurpose = z.enum(CREDIT_NOTE_PURPOSES)
export const CREDIT_NOTE_PURPOSE_LABEL_AR = {
  correction: 'تصحيح فاتورة',
  supersede: 'استبدال فاتورة',
} as const satisfies Record<CreditNotePurpose, string>
export const creditNoteStatus = z.enum(CREDIT_NOTE_STATUSES)
export const CREDIT_NOTE_STATUS_LABEL_AR = {
  draft: 'مسوّدة',
  pending_second_approval: 'بانتظار الموافقة الثانية',
  approved: 'معتمدة',
  issued: 'صادرة',
  void: 'ملغاة',
} as const satisfies Record<CreditNoteStatus, string>

/** `document_number_sequence.doc_kind` (0704:301), migration order. */
export const DOCUMENT_NUMBER_KINDS = ['invoice', 'credit_note', 'quotation'] as const
export type DocumentNumberKind = (typeof DOCUMENT_NUMBER_KINDS)[number]
export const documentNumberKind = z.enum(DOCUMENT_NUMBER_KINDS)
export const DOCUMENT_NUMBER_KIND_LABEL_AR = {
  invoice: 'فاتورة',
  credit_note: 'إشعار دائن',
  quotation: 'عرض سعر',
} as const satisfies Record<DocumentNumberKind, string>

// ------------------------------------------------------------------ corrections

/** `billing_correction.cause` (0705:73-75), migration order. */
export const CORRECTION_CAUSES = [
  'attendance_reopened',
  'day_rejected',
  'classification_changed',
  'rate_corrected',
  'billable_changed',
  'manual',
] as const
export type CorrectionCause = (typeof CORRECTION_CAUSES)[number]
export const correctionCause = z.enum(CORRECTION_CAUSES)
export const CORRECTION_CAUSE_LABEL_AR = {
  attendance_reopened: 'إعادة فتح الحضور',
  day_rejected: 'رفض يوم',
  classification_changed: 'تغيّر التصنيف',
  rate_corrected: 'تصحيح سعر',
  billable_changed: 'تغيّر قابلية الفوترة',
  manual: 'يدوي',
} as const satisfies Record<CorrectionCause, string>

/** `billing_correction.status` (0705:83-85), migration order. */
export const CORRECTION_STATUSES = [
  'detected',
  'awaiting_choice',
  'routed',
  'applied',
  'void',
] as const
export type CorrectionStatus = (typeof CORRECTION_STATUSES)[number]
export const correctionStatus = z.enum(CORRECTION_STATUSES)
export const CORRECTION_STATUS_LABEL_AR = {
  detected: 'مرصودة',
  awaiting_choice: 'بانتظار القرار',
  routed: 'موجّهة',
  applied: 'مطبّقة',
  void: 'ملغاة',
} as const satisfies Record<CorrectionStatus, string>

/**
 * `billing_correction.policy_applied` and `commercial_contract.correction_policy`
 * (0705:79-80, 44-46) are the SAME three values phase 1 already declares; REUSED from
 * `org.ts:84` (which R-11 widened to include `client_choice`).
 */
export const correctionPolicy = z.enum(CORRECTION_POLICIES)
export const CORRECTION_POLICY_LABEL_AR = {
  credit_note: 'إشعار دائن',
  next_period_adjustment: 'تسوية الفترة التالية',
  client_choice: 'اختيار العميل',
} as const satisfies Record<(typeof CORRECTION_POLICIES)[number], string>

// ------------------------------------------------------------------ quotations

/** `quotation.status` (0707:57-59), migration order. */
export const QUOTATION_STATUSES = [
  'draft',
  'sent',
  'accepted',
  'rejected',
  'expired',
  'superseded',
] as const
export type QuotationStatus = (typeof QUOTATION_STATUSES)[number]
export const quotationStatus = z.enum(QUOTATION_STATUSES)
export const QUOTATION_STATUS_LABEL_AR = {
  draft: 'مسوّدة',
  sent: 'مُرسلة',
  accepted: 'مقبولة',
  rejected: 'مرفوضة',
  expired: 'منتهية',
  superseded: 'مُستبدلة',
} as const satisfies Record<QuotationStatus, string>

/** `quotation_line.kind` (0707:112), migration order. */
export const QUOTATION_LINE_KINDS = ['labor', 'non_labor', 'lump_sum'] as const
export type QuotationLineKind = (typeof QUOTATION_LINE_KINDS)[number]
export const quotationLineKind = z.enum(QUOTATION_LINE_KINDS)
export const QUOTATION_LINE_KIND_LABEL_AR = {
  labor: 'عمالة',
  non_labor: 'غير عمالة',
  lump_sum: 'مقطوع',
} as const satisfies Record<QuotationLineKind, string>

// ------------------------------------------------------------------ snapshots

/** `profitability_snapshot.scope_kind` (0708:29-30), migration order. */
export const PROFITABILITY_SCOPE_KINDS = [
  'commercial_contract',
  'work_package',
  'client',
  'site',
  'department',
] as const
export type ProfitabilityScopeKind = (typeof PROFITABILITY_SCOPE_KINDS)[number]
export const profitabilityScopeKind = z.enum(PROFITABILITY_SCOPE_KINDS)
export const PROFITABILITY_SCOPE_KIND_LABEL_AR = {
  commercial_contract: 'عقد تجاري',
  work_package: 'حزمة عمل',
  client: 'عميل',
  site: 'موقع',
  department: 'قسم',
} as const satisfies Record<ProfitabilityScopeKind, string>

// ------------------------------------------------------------------ contract parameters

/** `commercial_contract.cost_basis` (0701:36, 52-53), migration order. */
export const COST_BASES = ['gross', 'gross_plus_employer_ss'] as const
export type CostBasis = (typeof COST_BASES)[number]
export const costBasis = z.enum(COST_BASES)
export const COST_BASIS_LABEL_AR = {
  gross: 'الإجمالي',
  gross_plus_employer_ss: 'الإجمالي + حصة الشركة من الضمان',
} as const satisfies Record<CostBasis, string>

/** `commercial_contract.billing_invoice_basis` (0701:44, 54-55), migration order. */
export const BILLING_INVOICE_BASES = ['computed', 'signed_sheet'] as const
export type BillingInvoiceBasis = (typeof BILLING_INVOICE_BASES)[number]
export const billingInvoiceBasis = z.enum(BILLING_INVOICE_BASES)
export const BILLING_INVOICE_BASIS_LABEL_AR = {
  computed: 'محسوبة من النظام',
  signed_sheet: 'كشف موقّع',
} as const satisfies Record<BillingInvoiceBasis, string>

// --------------------------------------------------------------------- review queue

/**
 * Phase-7 spec §2.2 step 5 and §2.7 — the two review-queue kinds the billing run raises,
 * in `QUEUE_KINDS` order (the exact order migration 0709 appends them to the database
 * CHECK). Parallel to `PHASE_3_QUEUE_KINDS` (attendance), `CLASSIFICATION_QUEUE_KINDS`
 * (classification) and `PAYROLL_QUEUE_KINDS` (payroll): a reader can ask which phase a
 * kind's detector belongs to without diffing the master list. BOTH are
 * `blocks_close = false` — a missing sale rate or a pending client choice bites at the
 * INVOICE (§2.6), never at the payroll close.
 */
export const BILLING_QUEUE_KINDS = [
  'billing_no_rate',
  'billing_correction_choice',
] as const satisfies readonly QueueKind[]
export type BillingQueueKind = (typeof BILLING_QUEUE_KINDS)[number]

// `HOUR_CLASSES`/`HourClass` are deliberately NOT re-exported here: `org.ts` already
// exports them from the same root barrel, and a second `export *` of the same name is the
// ambiguity `payroll/enums.ts:55` documents. Billing consumers import the pair from the
// package root; this module adds only `HOUR_CLASS_LABEL_AR`.
