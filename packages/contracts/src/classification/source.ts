import { z } from 'zod'
import type { QueueKind } from '../attendance/enums.js'

/**
 * The closed vocabularies of the classification module (phase-4 spec §1 and §2).
 * One `as const` array, one derived type, one camelCase zod primitive per
 * vocabulary — the `attendance/enums.ts` idiom. The database CHECKs in
 * 0400–0402 list exactly these members; adding a value is a migration here and
 * there, never a redeploy of a Postgres enum (CONVENTIONS §3).
 */

/**
 * PD-11, third meeting §2.2: WHICH source produced the row. Only
 * `roster_comparison` exists in this phase; the other two arrive with their
 * evaluators in phase 7, and the CHECK lists all three now so phase 7 adds rows,
 * not columns (spec §1.1). Mirrors the `source` enum of
 * `classificationSourceParameters` (`rules/templates/classification_source.ts`).
 */
export const CLASSIFICATION_SOURCES = [
  'roster_comparison',
  'checkout_threshold',
  'calendar',
] as const
export type ClassificationSourceKey = (typeof CLASSIFICATION_SOURCES)[number]
export const classificationSourceKey = z.enum(CLASSIFICATION_SOURCES)

/** `day_classification.roster_day_kind` — the pattern day's kind for the date. */
export const ROSTER_DAY_KINDS = ['work', 'rest', 'public_holiday', 'unassigned'] as const
export type RosterDayKind = (typeof ROSTER_DAY_KINDS)[number]
export const rosterDayKind = z.enum(ROSTER_DAY_KINDS)
export const ROSTER_DAY_KIND_LABEL_AR = {
  work: 'عمل',
  rest: 'راحة',
  public_holiday: 'عطلة رسمية',
  unassigned: 'غير مُسند',
} as const satisfies Record<RosterDayKind, string>

/**
 * The kinds a DayInput `roster` cover may carry (spec §2.2, PD-349). A `rest` cover
 * carries ZERO scheduled seconds and a `work` / `public_holiday` cover carries
 * POSITIVE seconds — the phase-2 `pattern_day` constraint (`pattern_day_rest_is_empty`,
 * 0200; the same pair in `transition_day_override_rest_is_empty`). `unassigned` is NOT
 * a cover: a date no pattern day covers is `roster: null`. `day_classification.roster_day_kind`
 * keeps `unassigned` for the persisted row (0400); this is the DayInput-side subset.
 */
export const ROSTER_COVER_KINDS = ['work', 'rest', 'public_holiday'] as const
export type RosterCoverKind = (typeof ROSTER_COVER_KINDS)[number]
export const rosterCoverKind = z.enum(ROSTER_COVER_KINDS)

/**
 * BR-5a (§5.4.3): WHICH BUCKET the in-PH seconds are drawn from when a shift
 * crosses local midnight onto a holiday. DD-17 ships `overtime_first` as the
 * default; the per-occurrence choice is mandatory and recorded.
 */
export const MIDNIGHT_SPLIT_SOURCES = ['overtime_first', 'basic_first'] as const
export type MidnightSplitSource = (typeof MIDNIGHT_SPLIT_SOURCES)[number]
export const midnightSplitSource = z.enum(MIDNIGHT_SPLIT_SOURCES)
export const MIDNIGHT_SPLIT_SOURCE_LABEL_AR = {
  overtime_first: 'الإضافي أولاً',
  basic_first: 'الأساسي أولاً',
} as const satisfies Record<MidnightSplitSource, string>

/**
 * New classifier outputs under PD-674. Every attended person-day has effective segments,
 * so current writes always run `time_overlap`; `day_sum_only` is read below only for
 * frozen or superseded rows created before the immediate cut-over.
 */
export const CONCURRENCY_CHECK_KINDS = ['time_overlap'] as const
export type CurrentConcurrencyCheckKind = (typeof CONCURRENCY_CHECK_KINDS)[number]
/** Read-compatible stored values; current classifiers write only `CONCURRENCY_CHECK_KINDS`. */
export const PERSISTED_CONCURRENCY_CHECK_KINDS = ['time_overlap', 'day_sum_only'] as const
export type ConcurrencyCheckKind = (typeof PERSISTED_CONCURRENCY_CHECK_KINDS)[number]
export const concurrencyCheckKind = z.enum(PERSISTED_CONCURRENCY_CHECK_KINDS)
export const CONCURRENCY_CHECK_KIND_LABEL_AR = {
  time_overlap: 'تداخل زمني',
  day_sum_only: 'جمع اليوم فقط (سجل قديم)',
} as const satisfies Record<ConcurrencyCheckKind, string>

/**
 * The classification review-queue kinds (spec §2.3, §2.4; PD-542). A checked
 * subset of attendance's `QUEUE_KINDS`, so a rename there fails to compile here
 * rather than drifting.
 */
export const CLASSIFICATION_QUEUE_KINDS = [
  'midnight_ph_choice',
  'unauthorised_overtime',
  'classification_missing',
  // PD-661 — person-day classification detector, separately gated from attribution ambiguity.
  'cross_contract_overlap',
] as const satisfies readonly QueueKind[]
export type ClassificationQueueKind = (typeof CLASSIFICATION_QUEUE_KINDS)[number]
export const classificationQueueKind = z.enum(CLASSIFICATION_QUEUE_KINDS)

/**
 * What opened the run (spec §2.9). `record` is the synchronous single-record
 * reclassification; `legal_entity` is a rule-activation whole-population run.
 */
export const CLASSIFICATION_RUN_TRIGGER_KINDS = [
  'manual',
  'import',
  'attendance_change',
  'roster_change',
  'authorisation_change',
  'holiday_change',
  'midnight_decision',
  'payroll_run',
  'rule_activation',
  'contract_change',
  'sweep',
] as const
export type ClassificationRunTriggerKind = (typeof CLASSIFICATION_RUN_TRIGGER_KINDS)[number]
export const classificationRunTriggerKind = z.enum(CLASSIFICATION_RUN_TRIGGER_KINDS)
export const CLASSIFICATION_RUN_TRIGGER_KIND_LABEL_AR = {
  manual: 'يدوي',
  import: 'استيراد حضور',
  attendance_change: 'تغيير الحضور',
  roster_change: 'تغيير الروستر',
  authorisation_change: 'تغيير الاعتماد',
  holiday_change: 'تغيير العطلة',
  midnight_decision: 'قرار منتصف الليل',
  payroll_run: 'تشغيل الرواتب',
  rule_activation: 'تفعيل القاعدة',
  contract_change: 'تعديل العقد',
  sweep: 'تحديث تلقائي',
} as const satisfies Record<ClassificationRunTriggerKind, string>

/** `classification_run.scope_kind` — the CHECK in 0402 lists the same six. */
export const CLASSIFICATION_RUN_SCOPE_KINDS = [
  'department',
  'site',
  'person',
  'contract',
  'record',
  'legal_entity',
] as const
export type ClassificationRunScopeKind = (typeof CLASSIFICATION_RUN_SCOPE_KINDS)[number]
export const classificationRunScopeKind = z.enum(CLASSIFICATION_RUN_SCOPE_KINDS)
export const CLASSIFICATION_RUN_SCOPE_KIND_LABEL_AR = {
  department: 'قسم',
  site: 'موقع',
  person: 'شخص',
  contract: 'عقد',
  record: 'سجل',
  legal_entity: 'كيان قانوني',
} as const satisfies Record<ClassificationRunScopeKind, string>

/** `running → complete | failed`, the `dry_run_report` vocabulary (0006). */
export const CLASSIFICATION_RUN_STATUSES = ['running', 'complete', 'failed'] as const
export type ClassificationRunStatus = (typeof CLASSIFICATION_RUN_STATUSES)[number]
export const classificationRunStatus = z.enum(CLASSIFICATION_RUN_STATUSES)
export const CLASSIFICATION_RUN_STATUS_LABEL_AR = {
  running: 'جارٍ',
  complete: 'مكتمل',
  failed: 'فشل',
} as const satisfies Record<ClassificationRunStatus, string>
