import { z } from 'zod'

/**
 * Every closed vocabulary phase 3 uses, in one file, written ONCE.
 *
 * Each list below is the exact set its migration's `CHECK (col IN (…))` allows
 * (CONVENTIONS §3: enum-like columns are TEXT with a CHECK, so a new value is a
 * migration and not a redeploy). They live here rather than beside each schema
 * because eight contract modules, twenty services and seventeen screens read the
 * same words, and a second copy of `punch_state` is a second chance to write
 * `'checkin'`.
 *
 * THE ARABIC ONES ARE NOT LABELS. `SOURCE_FLAGS` and `DAY_KINDS` are stored
 * values — `attendance_record.source_flag` is `'آلي'` in the database, and the
 * grid's underline styles key on it (`SOURCE_UNDERLINE`,
 * packages/seed-data/src/attendance.ts). Translating them at the edge would mean
 * two vocabularies for one column, and the screens already speak this one.
 */

// ─────────────────────────────────────────────────────────── ingestion

/** `import_batch.source_kind` (0300). The six entry methods of PRD §5.3, minus the
 *  two the sync surface owns — an offline capture arrives as a command, not a file. */
export const IMPORT_SOURCE_KINDS = [
  'biotime_export',
  'biotime_pull',
  'filo_xls',
  'csv_upload',
  'manual',
] as const
export type ImportSourceKind = (typeof IMPORT_SOURCE_KINDS)[number]

/**
 * `superseded` is a status because `superseded_by_batch_id` was a column with no state
 * behind it: §5.3.7 reverses a batch with a COMPENSATING batch and never a delete, and a
 * reversed batch that still reads `completed` is one T-5's console cannot filter out of the
 * list of what landed.
 */
export const IMPORT_STATUSES = [
  'received',
  'parsing',
  'cleaning',
  'completed',
  'completed_with_warnings',
  'failed',
  'superseded',
] as const
export type ImportStatus = (typeof IMPORT_STATUSES)[number]

/**
 * The device's own word for which way a man went through the door.
 *
 * Stored snake_case; the BioTime export writes `Check In` / `Check Out` and the
 * parser normalises. It is NOT trustworthy on its own — analysis §7.2's second
 * inference, and the reason `roster_window` pairing exists — but it is evidence,
 * and 1,318 of 1,332 consecutive pairs in the July corpus alternate correctly.
 */
export const PUNCH_STATES = ['check_in', 'check_out'] as const
export type PunchState = (typeof PUNCH_STATES)[number]

/**
 * §3.5 and INV-18. `foreign_candidate` is a QUARANTINE, not a verdict: v1.0 made
 * it terminal by matching a client department string, and a Tajwal employee whose
 * department was typed differently left payroll in silence.
 */
export const RESOLUTION_STATUSES = [
  'unresolved',
  'resolved',
  'quarantined',
  'foreign_candidate',
] as const
export type ResolutionStatus = (typeof RESOLUTION_STATUSES)[number]

export const RESOLUTION_REASONS = [
  'unknown_badge',
  'ambiguous_badge',
  'no_device',
  'matched_identifier',
  'department_string_mismatch',
] as const
export type ResolutionReason = (typeof RESOLUTION_REASONS)[number]
export const RESOLUTION_REASON_LABEL_AR = {
  unknown_badge: 'بطاقة مجهولة',
  ambiguous_badge: 'بطاقة ملتبسة',
  no_device: 'لا يوجد جهاز',
  matched_identifier: 'تطابق معرّف',
  department_string_mismatch: 'عدم تطابق اسم القسم',
} as const satisfies Record<ResolutionReason, string>

/**
 * §2.5. A punch is NEVER deleted by cleaning; its state moves and a
 * `cleaning_action` row names the rule and the parameter that moved it.
 */
export const CLEANING_STATES = ['kept', 'collapsed_duplicate', 'discarded_noise'] as const
export type CleaningState = (typeof CLEANING_STATES)[number]

/** §2.5's rule table, plus the two repairs that are not rules but are actions. */
export const CLEANING_RULES = [
  'same_state_duplicate',
  'noise_pair',
  'orphan',
  'over_20h_span',
  'roster_aware_pair',
  'punch_state_breach',
  'filo_night_repair',
  'manual_pair',
  'manual_completion',
] as const
export type CleaningRule = (typeof CLEANING_RULES)[number]

export const CLEANING_ACTIONS = [
  'collapsed',
  'discarded',
  'queued',
  'flagged',
  'paired',
  'monitored',
] as const
export type CleaningActionKind = (typeof CLEANING_ACTIONS)[number]

/**
 * How a pair came to exist. `suggested` is «المقترح» accepted; `offline` is a capture
 * replayed from a tablet's outbox.
 *
 * `manual` and `manual_pair` are two different human acts and were one value until the
 * contracts were written against the schema.
 *
 * `manual` is PD-12's from-to ENTRY: a supervisor types 18:00 → 06:00 and there are no punch
 * events behind it at all. `manual_pair` is §4's `POST /punches/pair`: a supervisor joins two
 * REAL events the state machine could not — 148 of the July corpus's 1,560 punches sit
 * outside any sound shift and this is how they are repaired.
 *
 * With one value the endpoint was unsatisfiable: `punch_pair_manual_has_no_events` demands
 * NULL event ids on a `manual` pair, and pairing two events is the whole point of the other
 * one. `cleaning_action.rule` already told them apart; `pairing_method` did not.
 */
export const PAIRING_METHODS = [
  'state_machine',
  'roster_window',
  'filo_row',
  'filo_night_repair',
  'manual',
  'manual_pair',
  'manual_completion',
  'suggested',
  'offline',
] as const
export type PairingMethod = (typeof PAIRING_METHODS)[number]

export const PAIR_CONFIDENCES = ['machine', 'roster_assisted', 'manual'] as const
export type PairConfidence = (typeof PAIR_CONFIDENCES)[number]

// ───────────────────────────────────────────────────── record and layers

/**
 * FR-ATT-11, and these are STORED VALUES, not display strings. The grid's
 * underline encodes them: solid آلي · dashed يدوي · dotted مقترح · double مرحّل;
 * repaired device evidence (مصلح) has its own violet dashed underline.
 */
export const SOURCE_FLAGS = ['آلي', 'يدوي', 'مقترح', 'مرحّل', 'مصلح'] as const
export type SourceFlag = (typeof SOURCE_FLAGS)[number]

/**
 * PD-673 R1 and study §10: WHO VOUCHES for a segment, which is a different question from
 * `pairing_method` — that one is the HOW («which pairing rule produced this row») and it
 * names the same answer for a machine pairing and for a roster-window rescue.
 *
 * `pairing_method` stays the *how* and keeps all nine of its values (0300:326-329 widened
 * by 0750:27-29). `origin` is the *who*, and it is what the sheet, T-4 and the approval
 * payload show beside the hours, because «the machine said so» and «a supervisor typed
 * this» are different facts about a person's day and a client asking «من أين来了 الساعات؟»
 * deserves an answer that is not a pairing rule's internal vocabulary.
 *
 * The mapping from `pairing_method` to `origin` lives in ONE function —
 * `api/src/operations/attendance/segments/origin.ts` — until WS-B adds the `origin`
 * column. It is derived, never written, so a re-import cannot disagree with itself.
 */
export const SEGMENT_ORIGINS = [
  /** A device pairing with no human act behind it: state machine, roster rescue, FILO. */
  'device',
  /** Real device evidence a human completed or re-paired (T-6): «مصلح». */
  'device_repaired',
  /** A supervisor typed both clocks: «يدوي». */
  'supervisor_typed',
  /** A supervisor accepted what the roster suggested: «مقترح», never a device punch (D2). */
  'roster_suggestion_accepted',
] as const
export type SegmentOrigin = (typeof SEGMENT_ORIGINS)[number]

/**
 * WHY THE SUGGESTION IS `null`, as a CLOSED list (study §14's `reason_if_null`, spelled out
 * by the WS-A spike's decision 3).
 *
 * A null suggestion is an answer a supervisor has to act on — «اكتب الدخول والخروج» — so
 * the response has to say WHICH of the ten reasons applies, not merely that it failed. Two
 * classes carry real weight and the other eight are guards:
 *
 *   · `window_length_mismatch` is the one that used to be SILENT. On a boundary half-day
 *     `rostering_shift_windows()` returns the WHOLE shift window (12 h) for a 6 h
 *     `roster_seconds`, so a derivation that only asked «did a window resolve?» would
 *     confidently suggest twelve hours on a six-hour day — measured on 74/74 boundary work
 *     days in 2026-09. A wrong suggestion is worse than no suggestion, so a length
 *     disagreement is a refusal (spike §3.5 finding 1).
 *   · `rest_day` / `public_holiday` are gated on `day_kind`, never on window presence:
 *     all 277 public-holiday contract-days in 2026-09 return a window (spike §3.5
 *     finding 3), so gating on the window would suggest segments on 277 public holidays.
 */
export const SUGGESTED_SEGMENT_NULL_REASONS = [
  /** `rostering_day().day_kind = 'rest'`. */
  'rest_day',
  /** `day_kind = 'public_holiday'`. */
  'public_holiday',
  /** The day exists and is worked, but no assignment segment covered it. */
  'not_rostered',
  /** The contract is not effective on the date at all. */
  'not_employed',
  /** A `work` day whose `pattern_day.shift_type_id` is null — there are no clocks to suggest. */
  'work_day_no_shift_type',
  /** A `double_shift` transition day: eighteen hours that is not one shift. */
  'double_shift_transition_day',
  /** A `split_at_handover` transition day, including `boundary_split` halves. */
  'split_transition_day',
  /** The person's live contracts resolve DIFFERENT windows for the same date. */
  'windows_disagree',
  /** A window resolved, but its length is not `roster_seconds` (spike §3.5 finding 1). */
  'window_length_mismatch',
  /** A `work` day and no window resolved for any other reason. */
  'no_window_resolved',
] as const
export type SuggestedSegmentNullReason = (typeof SUGGESTED_SEGMENT_NULL_REASONS)[number]

/**
 * The tint a grid cell carries. Owned by phase 4's `day_classification` from the
 * moment it lands; phase 3 derives it from the roster day and the record's own
 * `out_of_roster`, and returns it on the cell so the client never re-derives.
 */
export const ATTENDANCE_DAY_KINDS = [
  'عمل',
  'راحة',
  'جمعة',
  'عطلة رسمية',
  'غياب',
  'إجازة معتمدة',
  'خارج الروستر',
] as const
export type AttendanceDayKind = (typeof ATTENDANCE_DAY_KINDS)[number]

/**
 * FR-ATT-14, and the distinction the customer's current practice does not make.
 * `grace` is AUTOMATIC, rule-based and adds no hours (its `from_seconds` equals
 * its `to_seconds`, by CHECK). `discretion` is a human act under BR-16 with a
 * reason, a note and a ceiling.
 */
export const ADJUSTMENT_KINDS = [
  'grace',
  'discretion',
  'correction',
  'repair',
  // PD-673 R8 — a reduction is an adjustment, not a correction of what happened.
  'approved_reduction',
] as const
export type AdjustmentKind = (typeof ADJUSTMENT_KINDS)[number]

// ──────────────────────────────────────────────────────── review queue

/**
 * Twenty-nine kinds. Phase 3 ships eleven; `midnight_ph_choice`,
 * `unauthorised_overtime` and `cross_statement_duplicate` are phase 4's; phase 5 adds
 * `negative_rest_gap` and `advance_recovery` plus the six §3 registers —
 * `negative_net`, `tax_brackets_missing`, `roster_exceeds_nominal`,
 * `cycle_window_breach`, `ss_pot_divergence` and `advance_reconciliation_gap` (migration
 * 0500 appends the same six to the database CHECK). Phase 7 adds `billing_no_rate`
 * (spec §2.2 step 5 — a line with no sale rate is HELD, never priced at zero) and
 * `billing_correction_choice` (spec §2.7 — a `client_choice` correction waits for the
 * commercial owner); migration 0709 appends the same two, both `blocks_close = false`
 * because the invoice, not the payroll close, is where they bite. PD-542 appends
 * `classification_missing`, the classification coverage gate for one department-month.
 * All reuse this table, this API and this screen. Migration 1293 adds G-93's
 * `sick_leave_attendance_conflict` after PD-661, PD-673, and G-93.
 */
export const QUEUE_KINDS = [
  'unpaired_punch',
  'orphan_out',
  'over_20h_span',
  'over_16h_person_day',
  'over_24h_person_day',
  'attribution_ambiguous',
  'unknown_badge',
  'ambiguous_badge',
  'foreign_candidate',
  'department_string_mismatch',
  'roster_mismatch',
  'punch_state_breach',
  'geographic_implausibility',
  'sync_conflict',
  'stale_reference_disagreement',
  'midnight_ph_choice',
  'unauthorised_overtime',
  'cross_statement_duplicate',
  'negative_rest_gap',
  'advance_recovery',
  'negative_net',
  'tax_brackets_missing',
  'roster_exceeds_nominal',
  'cycle_window_breach',
  'ss_pot_divergence',
  'advance_reconciliation_gap',
  // phase 7 (spec §2.2 step 5, §2.7) — raised by the billing run
  'billing_no_rate',
  'billing_correction_choice',
  // PD-542 — raised by the department × month classification coverage reconciler
  'classification_missing',
  // PD-661 — physical attendance intervals overlap across employment contracts
  'cross_contract_overlap',
  // PD-673 R7 / L-1 — a device segment arrived after an approved one and overlaps it.
  // CRITICAL, and deliberately NOT presence-holding: the day stays present on its
  // approved segments, so the item alone moves no pay (PD-545 amended).
  'segment_conflict',
  // G-93 — approved sick leave overlaps a payroll-attended person-day.
  'sick_leave_attendance_conflict',
] as const
export type QueueKind = (typeof QUEUE_KINDS)[number]

/** The Arabic name of each review-queue kind used by operator-facing messages. */
export const QUEUE_KIND_LABEL_AR = {
  unpaired_punch: 'بصمات غير مقترنة',
  orphan_out: 'بصمة يتيمة',
  over_20h_span: 'امتداد يتجاوز 20 ساعة',
  over_16h_person_day: 'يوم شخص يتجاوز 16 ساعة',
  over_24h_person_day: 'يوم شخص يتجاوز 24 ساعة',
  attribution_ambiguous: 'إسناد ملتبس بين قسمين',
  unknown_badge: 'بطاقة مجهولة',
  ambiguous_badge: 'بطاقة ملتبسة',
  foreign_candidate: 'مرشّح من موقع آخر',
  department_string_mismatch: 'عدم تطابق اسم القسم',
  roster_mismatch: 'عدم تطابق مع الروستر',
  punch_state_breach: 'خرق تسلسل حالات البصمة',
  geographic_implausibility: 'استحالة جغرافية',
  sync_conflict: 'تعارض مزامنة',
  stale_reference_disagreement: 'اختلاف بيانات مرجعية قديمة',
  midnight_ph_choice: 'اختيار منتصف الليل / العطلة',
  unauthorised_overtime: 'عمل إضافي غير مفوَّض',
  cross_statement_duplicate: 'تكرار عبر الكشوف',
  negative_rest_gap: 'فجوة راحة سالبة',
  advance_recovery: 'استرداد سلفة معلّق',
  negative_net: 'صافي سالب',
  tax_brackets_missing: 'شرائح الضريبة مفقودة',
  roster_exceeds_nominal: 'الروستر يتجاوز اليوم الاسمي',
  cycle_window_breach: 'حضور خارج نافذة الدورة',
  ss_pot_divergence: 'فارق وعاء الضمان عن الأجر',
  advance_reconciliation_gap: 'فجوة مطابقة السلف',
  billing_no_rate: 'بند بلا سعر بيع',
  billing_correction_choice: 'تصحيح فاتورة بانتظار اختيار العميل',
  classification_missing: 'تصنيف الشهر غير مكتمل',
  cross_contract_overlap: 'تداخل حضور بين عقود الشخص',
  segment_conflict: 'تعارض بين الحضور المعتمد وبصمة الجهاز',
  sick_leave_attendance_conflict: 'تعارض الإجازة المدفوعة مع الحضور',
} as const satisfies Record<QueueKind, string>

// `PAYROLL_QUEUE_KINDS` (the payroll-owned kinds) lives in `payroll/enums.ts`, beside
// `CLASSIFICATION_QUEUE_KINDS` in the classification module — the same convention: the
// master `QUEUE_KINDS` list here carries every kind, and each phase's module names its
// own subset. The six values are the last six of the list above.

/**
 * The FIFTEEN this phase's detectors raise. The rest arrive with their phase.
 *
 * Fifteen, not eleven, and the count is worth stating because three documents say eleven
 * over lists of thirteen, fifteen and fifteen: spec §2.13's own table, migration 0302's
 * header comment, and this constant's first draft. The eleven is a stale number from before
 * §7.2's and §3.5's three kinds were added and before `ambiguous_badge` was split out of
 * `unknown_badge`. Anything downstream that quotes a count — T-7's «عبر 17 نوع طابور
 * مراجعة» KPI, the kind rail's own comment — is quoting one of the wrong ones.
 */
export const PHASE_3_QUEUE_KINDS = [
  'unpaired_punch',
  'orphan_out',
  'over_20h_span',
  'over_16h_person_day',
  'over_24h_person_day',
  'attribution_ambiguous',
  'unknown_badge',
  'ambiguous_badge',
  'foreign_candidate',
  'department_string_mismatch',
  'roster_mismatch',
  'punch_state_breach',
  'geographic_implausibility',
  'sync_conflict',
  'stale_reference_disagreement',
] as const satisfies readonly QueueKind[]

export const QUEUE_STATUSES = ['open', 'deferred', 'escalated', 'resolved'] as const
export type QueueStatus = (typeof QUEUE_STATUSES)[number]

export const QUEUE_SEVERITIES = ['info', 'normal', 'high', 'critical'] as const
export type QueueSeverity = (typeof QUEUE_SEVERITIES)[number]

/**
 * How an item was settled. Spec §1.3 gives six by example and stops; `gate.md`
 * requires that resolving with the WRONG kind for the queue kind returns 422, so
 * the full mapping has to exist somewhere and this is it (PD-116).
 *
 * `RESOLUTION_KINDS_BY_QUEUE_KIND` below is that mapping — the thing the 422 is
 * checked against. It is deliberately a table and not a `switch`: a person adding
 * a queue kind in phase 4 must add its resolutions in the same edit, and a
 * `satisfies Record<QueueKind, …>` makes forgetting a compile error.
 */
export const RESOLUTION_KINDS = [
  /** the punch was paired with another, by hand; `resolution_ref` = the punch_pair id */
  'paired',
  /** the punch was noise and is discarded — the row survives with a cleaning_state */
  'discarded',
  /** a foreign candidate really is another contractor's; retained, cleared in bulk */
  'accepted_foreign',
  /** a foreign candidate belongs to the origin site and is sent back */
  'returned',
  /** the ambiguity was settled by naming a contract; `resolution_ref` = its id */
  'assigned_contract',
  /** a badge was mapped to a person; `resolution_ref` = the person_identifier id */
  'mapped_identifier',
  /** the finding is true, seen, and needs no data change */
  'acknowledged',
  /** the record was corrected; `resolution_ref` = the attendance_adjustment id */
  'corrected',
  /** phase 4's priced choice; `resolution_ref` = the selected candidate */
  'candidate_chosen',
  /** an authorisation now covers the hours; `resolution_ref` = its id */
  'authorisation_attached',
  /** the hours stay unauthorised, as a decision; «ممكن أرفضها أو ممكن أقبلها» */
  'accepted_unauthorised',
  /** a sync conflict resolved in favour of the value already on the server */
  'server_version_kept',
  /** a sync conflict resolved in favour of the offline capture, re-applied */
  'offline_version_applied',
  /** negative-net override approved and applied; `resolution_ref` = the override id */
  'override_applied',
  /** PD-673 §15.3: the device segment is adopted — the approved one is SUPERSEDED (R2 keeps
   *  it as evidence), payable and classification are recomputed, and the sheet re-opens. */
  'adopt_device',
  /** PD-673 §15.3: the approved segment stands, a reason is mandatory, and the device
   *  segment stays HELD and visible. The device evidence is never deleted by this. */
  'keep_approved',
  /** PD-673 §15.3: a new typed segment supersedes both, and R8's ceiling applies to it. */
  'edited',
  /** SYSTEM ONLY — a later re-check measured the condition gone (`QUEUE_KIND_LIFECYCLE`'s
   *  `measured` kinds). Never admissible to a person: it is in no row of
   *  `RESOLUTION_KINDS_BY_QUEUE_KIND`, and only the shared closer writes it. */
  'condition_cleared',
] as const
export type ResolutionKind = (typeof RESOLUTION_KINDS)[number]

/** The Arabic name of each admissible queue resolution. */
export const RESOLUTION_KIND_LABEL_AR = {
  paired: 'مقترنة',
  discarded: 'مستبعدة',
  accepted_foreign: 'مقبولة كمرشّح أجنبي',
  returned: 'مُعادة',
  assigned_contract: 'مسندة إلى عقد',
  mapped_identifier: 'مربوطة بمعرّف',
  acknowledged: 'مُقرّ بها',
  corrected: 'مصحّحة',
  candidate_chosen: 'اختيار المرشّح',
  authorisation_attached: 'مرفق بها تفويض',
  accepted_unauthorised: 'مقبولة دون تفويض',
  server_version_kept: 'إبقاء نسخة الخادم',
  offline_version_applied: 'تطبيق النسخة غير المتصلة',
  override_applied: 'تطبيق قرار صافي سالب',
  // PD-673 §15.3 — the three audited acts that settle a device-vs-approved conflict. The
  // wording is deliberately from the DECISION's point of view («اعتماد بصمة الجهاز» is the
  // pre-selected one on the conflict screen) rather than the operation's.
  adopt_device: 'اعتماد بصمة الجهاز',
  keep_approved: 'الإبقاء على الحضور المعتمد',
  edited: 'تعديل المقطع',
  condition_cleared: 'زال السبب تلقائياً',
} as const satisfies Record<ResolutionKind, string>

/** The VERB an operator clicks for each resolution (T-7's action bar) — also how RP-4 names
 *  a resolve in the audit timeline, so the button and the audit trail say the same word. */
export const RESOLUTION_ACTION_LABEL_AR = {
  paired: 'اقتران',
  discarded: 'استبعاد',
  accepted_foreign: 'قبول ضمن هذا الموقع',
  returned: 'إعادة للموقع الأصلي',
  assigned_contract: 'إسناد إلى عقد',
  mapped_identifier: 'ربط بطاقة',
  acknowledged: 'إقرار',
  corrected: 'تصحيح',
  candidate_chosen: 'اختيار الاحتساب',
  authorisation_attached: 'إرفاق تفويض',
  accepted_unauthorised: 'قبول غير مفوَّض',
  server_version_kept: 'إبقاء نسخة الخادم',
  offline_version_applied: 'تطبيق النسخة غير المتصلة',
  override_applied: 'تطبيق قرار صافي سالب',
  // PD-673 §15.3 — the three audited acts that settle a device-vs-approved conflict. The
  // wording is deliberately from the DECISION's point of view («اعتماد بصمة الجهاز» is the
  // pre-selected one on the conflict screen) rather than the operation's.
  adopt_device: 'اعتماد بصمة الجهاز',
  keep_approved: 'الإبقاء على الحضور المعتمد',
  edited: 'تعديل المقطع',
  condition_cleared: 'إغلاق تلقائي — زال السبب',
} as const satisfies Record<ResolutionKind, string>

/**
 * PD-116. Which resolutions each kind admits. `resolve` returns 422 with both the
 * kind and the admissible list in `details` when a caller sends anything else —
 * a resolution vocabulary that is merely documented is a vocabulary the first
 * integration widens.
 */
export const RESOLUTION_KINDS_BY_QUEUE_KIND = {
  unpaired_punch: ['paired', 'discarded'],
  orphan_out: ['paired', 'discarded'],
  over_20h_span: ['acknowledged', 'corrected'],
  over_16h_person_day: ['acknowledged', 'corrected'],
  over_24h_person_day: ['acknowledged', 'corrected'],
  attribution_ambiguous: ['assigned_contract'],
  unknown_badge: ['mapped_identifier', 'discarded'],
  ambiguous_badge: ['mapped_identifier', 'discarded'],
  foreign_candidate: ['accepted_foreign', 'returned'],
  department_string_mismatch: ['acknowledged'],
  roster_mismatch: ['acknowledged'],
  punch_state_breach: ['discarded', 'acknowledged'],
  geographic_implausibility: ['acknowledged', 'corrected'],
  sync_conflict: ['server_version_kept', 'offline_version_applied'],
  stale_reference_disagreement: ['acknowledged', 'corrected'],
  midnight_ph_choice: ['candidate_chosen'],
  unauthorised_overtime: ['authorisation_attached', 'accepted_unauthorised'],
  cross_statement_duplicate: ['acknowledged', 'discarded'],
  negative_rest_gap: ['acknowledged', 'corrected'],
  advance_recovery: ['acknowledged'],
  // Phase 5 (spec §2.19). A payroll override is the reasoned decision; resolution points
  // at that override so the queue history and decision history cannot drift apart.
  // `ss_pot_divergence` is a warning: the reason is what settles it, so there is no
  // `corrected` data change to record.
  negative_net: ['override_applied'],
  tax_brackets_missing: ['corrected'],
  roster_exceeds_nominal: ['acknowledged'],
  cycle_window_breach: ['acknowledged'],
  ss_pot_divergence: ['acknowledged'],
  advance_reconciliation_gap: ['acknowledged'],
  // Phase 7 (spec §2.2 step 5, §2.7). Both are settled OUTSIDE the queue: the commercial
  // owner sets the missing rate (A-1/A-4) or chooses the correction route
  // (`POST /billing/corrections/{id}/choose`), and the billing line / correction row carries
  // the change. No billing-specific `resolution_ref` key exists yet, so the queue resolution
  // is the acknowledgement — `corrected` would demand an `attendance_adjustment_id` that a
  // billing finding has no such row for.
  billing_no_rate: ['acknowledged'],
  billing_correction_choice: ['acknowledged'],
  // PD-542 — the coverage reconciler closes it when the month becomes complete.
  classification_missing: ['acknowledged'],
  // PD-661: the operator may request a live interval re-check; it resolves only if the
  // attendance has already been repaired, and never assigns or accepts hours.
  cross_contract_overlap: ['corrected'],
  // PD-673 §15.3 — the conflict is settled by ONE audited act, and the three acts are the
  // whole of it: adopt the device evidence (the approved segment is SUPERSEDED, never
  // deleted), keep what was approved (a reason is mandatory and the device segment stays
  // held and visible), or edit — which writes a new typed segment and is R8's ceiling from
  // there. Nothing here assigns or accepts hours; the money moves as a consequence of the
  // recompute the chosen act triggers.
  segment_conflict: ['adopt_device', 'keep_approved', 'edited'],
  // G-93 — T-6 changes the attendance fact; no manual T-7 action resolves this measure.
  sick_leave_attendance_conflict: [],
} as const satisfies Record<QueueKind, readonly ResolutionKind[]>

/**
 * WHO MAY CLOSE AN ITEM OF EACH KIND — the one table every queue kind must have a row in.
 *
 *   · `measured` — the system computed the finding from data (hours against a roster, a net
 *     below zero, a punch with no partner). When a later re-check measures the condition
 *     gone, nothing is left for a reviewer to act on, so the SYSTEM closes the item
 *     (`condition_cleared`). `owner` is the module that registers the re-check at boot
 *     (`registerQueueRechecks`, `operations/attendance/queues/auto-close.ts`); a module that
 *     omits one of its kinds is a compile error there, and a boot spec checks the whole set.
 *   · `decision` — the item exists because a PERSON must choose (a midnight split, a client's
 *     correction route, which of two segments stands). It is never closed for them, whatever
 *     the data does; the shared closer refuses it.
 *   · `dormant` — no production code raises it yet. `raiseQueueItems` refuses it, so whoever
 *     wires a raiser has to come here and classify it first — and a `measured` kind then
 *     needs its re-check before the code compiles.
 */
export const QUEUE_KIND_OWNERS = ['attendance', 'classification', 'payroll', 'billing'] as const
export type QueueKindOwner = (typeof QUEUE_KIND_OWNERS)[number]

export type QueueKindLifecycle =
  | { readonly lifecycle: 'measured'; readonly owner: QueueKindOwner }
  | { readonly lifecycle: 'decision' }
  | { readonly lifecycle: 'dormant' }

export const QUEUE_KIND_LIFECYCLE = {
  unpaired_punch: { lifecycle: 'measured', owner: 'attendance' },
  orphan_out: { lifecycle: 'measured', owner: 'attendance' },
  over_20h_span: { lifecycle: 'measured', owner: 'attendance' },
  over_16h_person_day: { lifecycle: 'measured', owner: 'classification' },
  over_24h_person_day: { lifecycle: 'measured', owner: 'classification' },
  // The person chose nothing yet; once attribution settles (a work code, one contract left)
  // the question itself is gone.
  attribution_ambiguous: { lifecycle: 'measured', owner: 'attendance' },
  unknown_badge: { lifecycle: 'measured', owner: 'attendance' },
  ambiguous_badge: { lifecycle: 'measured', owner: 'attendance' },
  // Retain-or-return is the contractor's call, even after the punches resolve.
  foreign_candidate: { lifecycle: 'decision' },
  department_string_mismatch: { lifecycle: 'measured', owner: 'attendance' },
  roster_mismatch: { lifecycle: 'measured', owner: 'attendance' },
  punch_state_breach: { lifecycle: 'dormant' },
  geographic_implausibility: { lifecycle: 'measured', owner: 'attendance' },
  sync_conflict: { lifecycle: 'decision' },
  stale_reference_disagreement: { lifecycle: 'decision' },
  // A decision; `classification/runner.ts` already closes the MOOT case (no midnight split
  // any more) with its own `acknowledged` — a vanished question, not a choice made.
  midnight_ph_choice: { lifecycle: 'decision' },
  // Measured: the hours over the authorised envelope. `accepted_unauthorised` stays a
  // person's decision; the system only closes an item with no unauthorised seconds left.
  unauthorised_overtime: { lifecycle: 'measured', owner: 'classification' },
  // Its detector (`duplicates/detector.ts`, like `cycles/window-breach.ts`'s for
  // `cycle_window_breach`) has no production caller yet — measured, so wiring one needs no
  // reclassification. The opening-balance cutover also raises it (and `advance_recovery`,
  // `negative_net`, `unauthorised_overtime`, `negative_rest_gap`) for a LEGACY finding; the
  // shared sweep never re-checks an item that carries `evidence.plan_id` (`auto-close.ts`).
  cross_statement_duplicate: { lifecycle: 'measured', owner: 'payroll' },
  // Raised by the payroll run's rest proration (`compute.ts` `raiseHaltQueue`).
  negative_rest_gap: { lifecycle: 'measured', owner: 'payroll' },
  advance_recovery: { lifecycle: 'measured', owner: 'payroll' },
  // Measured: the summed net. The carry/absorb/suspend choice is made by an override; the
  // system closes only an item whose re-run net is ≥ 0 with no decision in flight.
  negative_net: { lifecycle: 'measured', owner: 'payroll' },
  tax_brackets_missing: { lifecycle: 'measured', owner: 'payroll' },
  // The run HALTS on it and raises no item; the one raiser is the opening-balance cutover
  // (`OPEN_REVIEW_KINDS`), carrying a legacy finding a person must settle.
  roster_exceeds_nominal: { lifecycle: 'decision' },
  cycle_window_breach: { lifecycle: 'measured', owner: 'payroll' },
  // Like `roster_exceeds_nominal`: only the cutover raises it, for a legacy finding.
  ss_pot_divergence: { lifecycle: 'decision' },
  advance_reconciliation_gap: { lifecycle: 'measured', owner: 'payroll' },
  billing_no_rate: { lifecycle: 'measured', owner: 'billing' },
  billing_correction_choice: { lifecycle: 'decision' },
  classification_missing: { lifecycle: 'measured', owner: 'classification' },
  cross_contract_overlap: { lifecycle: 'measured', owner: 'classification' },
  segment_conflict: { lifecycle: 'decision' },
  // G-93 — payroll owns the live measure and closes only after attendance correction clears it.
  sick_leave_attendance_conflict: { lifecycle: 'measured', owner: 'payroll' },
} as const satisfies Record<QueueKind, QueueKindLifecycle>

/** The `measured` kinds, optionally only those one owner registers. */
export type MeasuredQueueKind<O extends QueueKindOwner = QueueKindOwner> = {
  [K in QueueKind]: (typeof QUEUE_KIND_LIFECYCLE)[K] extends { lifecycle: 'measured'; owner: O } ? K : never
}[QueueKind]

export const MEASURED_QUEUE_KINDS = QUEUE_KINDS.filter(
  (kind): kind is MeasuredQueueKind => QUEUE_KIND_LIFECYCLE[kind].lifecycle === 'measured',
)

export function isMeasuredQueueKind(kind: QueueKind): kind is MeasuredQueueKind {
  return QUEUE_KIND_LIFECYCLE[kind].lifecycle === 'measured'
}

// ───────────────────────────────────────────────── overtime authorisation

export const OT_SCOPE_KINDS = [
  'person_day',
  'person_period',
  'contract_period',
  'department_period',
  'work_package',
] as const
export type OtScopeKind = (typeof OT_SCOPE_KINDS)[number]

export const OT_AUTHORIZATION_STATUSES = ['authorised', 'revoked', 'expired'] as const
export type OtAuthorizationStatus = (typeof OT_AUTHORIZATION_STATUSES)[number]

/**
 * Third meeting §1.2's per-department toggle. «أي واحد بطلع نص ساعة زيادة بصير
 * بده إضافة، بصير معقّدة» is `required_above_threshold`; `not_required` is a
 * legacy choice that the completeness report REPORTS rather than hides.
 */
export const OT_POLICY_MODES = ['required', 'required_above_threshold', 'not_required'] as const
export type OtPolicyMode = (typeof OT_POLICY_MODES)[number]
export const OT_POLICY_MODE_LABEL_AR = {
  required: 'مطلوب',
  required_above_threshold: 'مطلوب فوق الحد',
  not_required: 'غير مطلوب',
} as const satisfies Record<OtPolicyMode, string>

/**
 * Why a coverage decision came out the way it did. `pre_gate_date` is PD-13's
 * exemption and the reason a parallel-run month reconciles instead of refusing
 * 2,971 hours the customer actually paid.
 */
export const OT_COVERAGE_REASONS = [
  'pre_gate_date',
  'department_not_required',
  'below_threshold',
  'authorised',
  'ceiling_exhausted',
  'no_authorisation',
  'contract_not_eligible',
] as const
export type OtCoverageReason = (typeof OT_COVERAGE_REASONS)[number]
export const OT_COVERAGE_REASON_LABEL_AR = {
  pre_gate_date: 'قبل تاريخ التطبيق',
  department_not_required: 'القسم لا يتطلب اعتماداً',
  below_threshold: 'دون الحد',
  authorised: 'مُعتمد',
  ceiling_exhausted: 'استُنفد السقف',
  no_authorisation: 'لا يوجد اعتماد',
  contract_not_eligible: 'العقد غير مؤهل',
} as const satisfies Record<OtCoverageReason, string>

// ────────────────────────────────────────────────── devices and travel

export const BADGE_SOURCES = ['device', 'hr_system', 'manual_upload'] as const
export type BadgeSource = (typeof BADGE_SOURCES)[number]

export const DEVICE_CONNECTIONS = ['pull', 'export_file', 'client_device', 'none'] as const
export type DeviceConnection = (typeof DEVICE_CONNECTIONS)[number]

/**
 * `skipped_no_credentials` is a first-class outcome, not an error dressed up.
 * BioTime credentials are pending (PRD §11.3), and a pull that recorded a
 * successful zero would be the same row a working device at a quiet site writes.
 */
export const DEVICE_PULL_STATUSES = [
  'running',
  'succeeded',
  'failed',
  'skipped_no_credentials',
] as const
export type DevicePullStatus = (typeof DEVICE_PULL_STATUSES)[number]

export const DEVICE_ALERT_KINDS = [
  'silent',
  'pull_failed',
  'no_credentials',
  'clock_drift',
] as const
export type DeviceAlertKind = (typeof DEVICE_ALERT_KINDS)[number]

export const TRAVEL_MATRIX_SOURCES = ['computed', 'edited'] as const
export type TravelMatrixSource = (typeof TRAVEL_MATRIX_SOURCES)[number]
export const TRAVEL_MATRIX_SOURCE_LABEL_AR = {
  computed: 'محسوب',
  edited: 'معدّل',
} as const satisfies Record<TravelMatrixSource, string>

// ────────────────────────────────────────────── sheets and offline sync

export const DAILY_SHEET_STATUSES = [
  'open',
  'supervisor_signed',
  'client_signed',
  'locked',
] as const
export type DailySheetStatus = (typeof DAILY_SHEET_STATUSES)[number]

/**
 * The three commands a tablet may hold. PRD §7.2 names exactly these — attendance
 * records, adjustments, supervisor sign-off — and the prototype's fourth
 * («بصمة يدوية») has no server command behind it and is not one.
 */
export const SYNC_COMMAND_KINDS = ['manual_entry', 'adjustment', 'sheet_sign'] as const
export type SyncCommandKind = (typeof SYNC_COMMAND_KINDS)[number]

export const SYNC_RESULTS = ['applied', 'duplicate', 'conflict_queued', 'rejected'] as const
export type SyncResult = (typeof SYNC_RESULTS)[number]
export const SYNC_RESULT_LABEL_AR = {
  applied: 'مُطبّق',
  duplicate: 'مكرّر',
  conflict_queued: 'تعارض بانتظار المراجعة',
  rejected: 'مرفوض',
} as const satisfies Record<SyncResult, string>

// ────────────────────────────────────────────────────────── the grid

/**
 * §2.12's paste diff. `applies nothing` is the first call's contract, so every
 * row arrives with one of these and the apply step writes only the `change` ones.
 */
export const PASTE_ROW_STATUSES = ['same', 'change', 'locked_conflict', 'invalid'] as const
export type PasteRowStatus = (typeof PASTE_ROW_STATUSES)[number]

/** Their Arabic renderings, which T-1's diff dialog already uses (`DIFF_TONE`). */
export const PASTE_ROW_STATUS_LABELS = {
  same: 'مطابق',
  change: 'تغيير',
  locked_conflict: 'تعارض — مقفل',
  invalid: 'قيمة غير صالحة',
} as const satisfies Record<PasteRowStatus, string>

// ─────────────────────────────────────────────────────── zod primitives

export const importSourceKind = z.enum(IMPORT_SOURCE_KINDS)
export const importStatus = z.enum(IMPORT_STATUSES)
export const punchState = z.enum(PUNCH_STATES)
export const resolutionStatus = z.enum(RESOLUTION_STATUSES)
export const resolutionReason = z.enum(RESOLUTION_REASONS)
export const cleaningState = z.enum(CLEANING_STATES)
export const cleaningRule = z.enum(CLEANING_RULES)
export const cleaningActionKind = z.enum(CLEANING_ACTIONS)
export const pairingMethod = z.enum(PAIRING_METHODS)
export const pairConfidence = z.enum(PAIR_CONFIDENCES)
export const sourceFlag = z.enum(SOURCE_FLAGS)
export const attendanceDayKind = z.enum(ATTENDANCE_DAY_KINDS)
export const adjustmentKind = z.enum(ADJUSTMENT_KINDS)
export const queueKind = z.enum(QUEUE_KINDS)
export const queueStatus = z.enum(QUEUE_STATUSES)
export const queueSeverity = z.enum(QUEUE_SEVERITIES)
export const resolutionKind = z.enum(RESOLUTION_KINDS)
export const otScopeKind = z.enum(OT_SCOPE_KINDS)
export const otAuthorizationStatus = z.enum(OT_AUTHORIZATION_STATUSES)
export const otPolicyMode = z.enum(OT_POLICY_MODES)
export const otCoverageReason = z.enum(OT_COVERAGE_REASONS)
export const badgeSource = z.enum(BADGE_SOURCES)
export const deviceConnection = z.enum(DEVICE_CONNECTIONS)
export const devicePullStatus = z.enum(DEVICE_PULL_STATUSES)
export const deviceAlertKind = z.enum(DEVICE_ALERT_KINDS)
export const travelMatrixSource = z.enum(TRAVEL_MATRIX_SOURCES)
export const dailySheetStatus = z.enum(DAILY_SHEET_STATUSES)
export const segmentOrigin = z.enum(SEGMENT_ORIGINS)
export const suggestedSegmentNullReason = z.enum(SUGGESTED_SEGMENT_NULL_REASONS)
export const syncCommandKind = z.enum(SYNC_COMMAND_KINDS)
export const syncResult = z.enum(SYNC_RESULTS)
export const pasteRowStatus = z.enum(PASTE_ROW_STATUSES)

/**
 * An hours value on the wire, as a STRING with one decimal place or `null`.
 *
 * The grid renders «11.5» and «0.0» and a BLANK, and those are three different
 * facts (INV-7). Durations are integer seconds everywhere else in this system
 * (`secondsObject`); the grid is the one payload that carries the display
 * quantity too, because 14,136 cells × a client-side conversion is 14,136 chances
 * to re-derive it differently from the totals footer above it.
 */
export const hoursString = z
  .string()
  .regex(/^\d+(\.\d)?$/, 'hours as a string with at most one decimal place, e.g. "11.5"')

/**
 * A wall-clock instant on the wire, ISO-8601 with an offset. Business dates are
 * Asia/Amman and computed in `platform/time.ts`; this is the shape a punch, a
 * capture and a signature cross the wire in.
 */
export const instantString = z
  .string()
  .regex(
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?([.]\d+)?(Z|[+-]\d{2}:\d{2})$/,
    'an ISO-8601 instant with an offset',
  )
