import { z } from 'zod'
import { code, id, reasonText } from '../common.js'
import { pageQuerySchema } from '../pagination.js'
import type { SecondsObject } from '../common.js'
import {
  PHASE_3_QUEUE_KINDS,
  QUEUE_KINDS,
  RESOLUTION_KINDS_BY_QUEUE_KIND,
  instantString,
  queueKind,
  resolutionKind,
} from './enums.js'
import type {
  QueueKind,
  QueueSeverity,
  QueueStatus,
  ResolutionKind,
} from './enums.js'

/**
 * The review queue — `review_queue_item` (0302), «إجراءات تحت التحقق» on T-7.
 *
 * The table keeps its PRD name (§3.2.4); the SCREEN was renamed in the third meeting §3,
 * because «طوابير المراجعة» reads as a backlog somebody else owns and «إجراءات تحت التحقق»
 * reads as work with a name on it. Everything in this file exists to make that second
 * reading true: a due date, an escalation target, an assignee, and a resolution that names
 * what was done rather than the fact that somebody touched it.
 *
 * THREE THINGS ARE SCHEMA HERE AND NOT PROCESS, and each of them is a v1.0 failure:
 *
 *  1. `due_at` / `escalates_to_role_id` / `blocks_close` are RESOLVED FROM THE `queue_sla`
 *     RULE at detection and re-resolved when a rule set activates (§2.13, §3). They arrive
 *     ON the item and ON the rail. No client-side constant may supply them — the prototype's
 *     `QUEUE_KINDS` table in `packages/seed-data/src/attendance.ts` is exactly such a
 *     constant, it disagrees with PRD §4.3 on every one of the SEVENTEEN kinds it carries
 *     (and carries no row at all for `ambiguous_badge`, `sync_conflict` and
 *     `stale_reference_disagreement`), and A-19's editor cannot move a number that a
 *     bundle re-ships.
 *
 *  2. ONE OPEN ITEM PER SUBJECT is a database fact — `UNIQUE (kind, subject_key) WHERE
 *     status <> 'resolved'` — and it is only as strong as `subject_ref` is canonical. That
 *     is what `SubjectRefByQueueKind` and `SUBJECT_REF_KEYS` below are for.
 *
 *  3. `resolution_kind` is validated PER KIND (PD-112, PD-116; gate.md: resolving with the
 *     wrong kind → 422). The mapping lives in `enums.ts` as a twenty-nine-row table, and
 *     `admissibleResolutionKinds()` below is the ONE reader of it: the 422 checks it, the
 *     detail response ships it, and T-7's action bar renders from what it shipped. A
 *     resolution vocabulary that is merely documented is a vocabulary the first integration
 *     widens.
 *
 * BLOCKS_CLOSE, PRECISELY (PRD §4.3, spec §3 and §6, third meeting §1.2). Exactly TWO of
 * the twenty kinds block an accounting close: `unauthorised_overtime` and
 * `negative_rest_gap`. Every other kind is `blocks_close = false`, including the eight the
 * prototype ships as `true` (`unpaired_punch`, `orphan_out`, `over_20h_span`,
 * `over_16h_person_day`, `over_24h_person_day`, `unknown_badge`, `midnight_ph_choice`,
 * `cross_statement_duplicate`) — those `true`s are DROPPED by the seed.
 * AND `negative_rest_gap` MUST BE `blocks_close = TRUE`: the prototype has it FALSE, which
 * is not a value being dropped but a value being FLIPPED, and it is the one flip the phrase
 * «the prototype's other `true`s are dropped» hides. Net: nine blocking kinds become two,
 * and one of the two was not blocking before. The close gate in P-11 goes from nine reasons
 * to two — a visible behavioural change, not a data tweak, and P-1, P-11, A-19, N-01 and
 * T-7's own «يحجب إقفال الشهر» KPI all read it.
 * The client's own sentence is the authority for the first of the two: «بيبين بس يكون غير
 * مفوّض، وبسكّر عليك الإقفال، روح اتفاهم مع هدول الشغلات الإضافية بعدين سكّر».
 *
 * INPUTS ARE ZOD, RESPONSES ARE PLAIN TYPES (the phase-2 rule, `rostering/projection.ts`).
 * The four action bodies are `strictObject` because each is closed by design — `escalate`
 * taking `{}` and rejecting anything else is how a client is prevented from naming its own
 * escalation target, which belongs to the rule.
 */

/* ─────────────────────────────────────────────── what an item is ABOUT (subject_ref) */

/**
 * One `subject_ref` shape per queue kind — the thing the item is about, and the thing the
 * partial UNIQUE counts as "the same thing".
 *
 * WITHOUT THIS, "one open item per subject" IS ACCIDENTAL. `subject_key` is
 * `md5(subject_ref::text)` over a JSONB value (0302, PD-113). JSONB normalises key ORDER,
 * so two detectors writing the same keys in a different order agree — but it does NOT
 * normalise key PRESENCE or number scale. A detector that writes `{punch_event_id, note:
 * null}` and one that writes `{punch_event_id}` produce two different digests for one
 * punch, the partial UNIQUE lets both in, and the person clearing the queue sees the same
 * unpaired punch twice. So every shape below is CLOSED and every key is REQUIRED: no
 * optional keys, no nullable keys, no numbers.
 *
 * The shapes are keyed by `kind` rather than carrying a discriminant, because the DDL keeps
 * `kind` in its own column and the index is `(kind, subject_key)` — a discriminant inside
 * the JSON would be a second copy of the column and a second thing to disagree with it.
 */
export type SubjectRefByQueueKind = {
  /** §2.6 residue: the in-punch with no out. The punch, not the day — two unpaired punches
   *  on one day are two decisions with two different suggested repairs. */
  unpaired_punch: { punch_event_id: string }
  /** §2.6 residue: the out-punch with no in. */
  orphan_out: { punch_event_id: string }
  /** The PAIR, not either punch: shortening the span is one decision about one pair. */
  over_20h_span: { punch_pair_id: string }
  /** §2.9 is a PERSON-day check, deliberately across contracts — a man on two contracts in
   *  one day is exactly the case the 16 h alert exists to catch (T-1 groups by person). */
  over_16h_person_day: { person_id: string; entry_date: string }
  over_24h_person_day: { person_id: string; entry_date: string }
  /** §2.7 step 4: which contract/department the day belongs to. Per person-day, because
   *  that is the granularity the supervisor classifies at. */
  attribution_ambiguous: { person_id: string; entry_date: string }
  /** PD-661: physical attendance intervals overlap across the person's contracts. */
  cross_contract_overlap: { person_id: string; entry_date: string }
  /**
   * PD-673 §15 / L-1: TWO segments, and the one that answers «what is this?» is the HELD
   * one — the device segment that arrived after a supervisor approved another. It is the
   * subject because it is the one with nowhere else to go: it is stored, not effective, and
   * this id is what a resolution clears. The approved segment it collides with is carried in
   * the item's evidence payload rather than as a second subject key, so the item stays
   * about ONE thing and the pair is read together on the conflict screen.
   */
  segment_conflict: { punch_pair_id: string; person_id: string; entry_date: string }
  /** G-93: approved sick leave overlaps a payroll-effective attendance day. */
  sick_leave_attendance_conflict: { person_id: string; entry_date: string }
  /** §2.4. The badge is the subject, not each punch behind it — E-4 sorts a badge queue by
   *  `punch_count`, and 40 punches from one unknown badge are ONE mapping decision.
   *
   *  `device_serial` here records WHERE THE SIGHTING HAPPENED. It is NOT the identifier's
   *  scope, and the distinction is load-bearing: **PD-133 rules `biotime_id` scoped to the
   *  SITE and `client_badge` scoped to the DEVICE.** BioTime numbering is per-installation,
   *  and both Phosphate readers are one installation at one site — 1,404 punches on
   *  `BRMC225360022`, 156 on `BRMC220860113`, and 17 of the 37 ids punch on BOTH. A resolver
   *  scoping `biotime_id` to the device quarantines those 156 punches — 10 % of the month —
   *  as `unknown_badge`, and `pairing-rate.spec.ts` then cannot reach its ≥ 99 % gate for a
   *  reason that has nothing to do with pairing. (This comment previously said the opposite;
   *  `api/src/kernel/identity/resolve.ts:99` already filters `scope_device_serial OR
   *  scope_site_id`, so the ruling costs no code.) */
  unknown_badge: { raw_badge: string; device_serial: string; period: string }
  /** §2.4: the same badge resolving to several people across periods. Same subject shape as
   *  `unknown_badge`, different quarantine reason (`resolution_reason`, §1.2) — do not
   *  conflate that column with `resolution_kind`. */
  ambiguous_badge: { raw_badge: string; device_serial: string; period: string }
  /** §2.3, and the reason the shape is (device, period): foreign candidates are CLEARABLE IN
   *  BULK per device and period, so the bulk action's key and the item's key are the same
   *  key. */
  foreign_candidate: { raw_badge: string; device_serial: string; period: string }
  /** §2.3: the client's spelling of a department against ours. The subject is the STRING,
   *  once per device-period — not once per punch that carried it, or Tadamon's four
   *  spellings become four hundred items. */
  department_string_mismatch: { device_serial: string; raw_department: string; period: string }
  /** §2.17 / T-13 is a contract-MONTH three-way comparison, so its subject is the
   *  contract-month. Re-running the comparison after an import must not raise a second. */
  roster_mismatch: { employment_contract_id: string; period: string }
  /** The SECOND of two consecutive same-state punches — the one a human decides about. */
  punch_state_breach: { punch_event_id: string }
  /** §2.9: the ARRIVING punch of the impossible hop. The pair is in `evidence`; the subject
   *  is the punch that could not have happened, because that is the one a supervisor either
   *  discards or explains. */
  geographic_implausibility: { punch_event_id: string } | { attendance_record_id: string }
  /** §2.15. The subject is the OFFLINE COMMAND, keyed by the idempotency key the tablet
   *  generated — the same key `sync_outbox_receipt` is keyed by. A tablet replaying its
   *  outbox ten times over a bad connection must raise ONE conflict, and this is the only
   *  key in the system that guarantees it. */
  sync_conflict: { idempotency_key: string }
  /** §2.15: a record captured against a slice older than `staleness_window_days` that
   *  disagrees with the authoritative roster on re-validation. */
  stale_reference_disagreement: { attendance_record_id: string }
  /** PHASE 4, provisional. BR-5a's per-occurrence priced choice, one per crossing record. */
  midnight_ph_choice: { attendance_record_id: string }
  /** PHASE 4, provisional. `classify_overtime` (§5.3.8) runs per contract-day, so the
   *  authorisation decision is per contract-day. NOT per person: BR-21's
   *  `overtime_eligible` and the `ot_authorization` department policy both hang off the
   *  contract, and one man's two contracts can resolve to different policies. */
  unauthorised_overtime: { employment_contract_id: string; entry_date: string }
  /** PHASE 4, provisional. The same person-day appearing on two client statements. */
  cross_statement_duplicate: { person_id: string; entry_date: string }
  /** PHASE 5. Raised per contract-month by the payroll run's rest proration
   *  (`compute.ts` `raiseHaltQueue`), so it is keyed the way the raiser measures it. It was
   *  `{person_id, entry_date}`, keys the raiser never supplied: the writer kept neither, every
   *  item was stored with `{}`, and one open item swallowed every other contract's gap. */
  negative_rest_gap: { employment_contract_id: string; period: string }
  /** PHASE 5, provisional. One pending recovery per person per period. */
  advance_recovery: { person_id: string; period: string }
  /** PHASE 5, provisional. INV-12's person-level halt: one per person-month. */
  negative_net: { person_id: string; period: string; payslip_id?: string }
  /** PHASE 5, provisional. An empty bracket set for a period (§2.10) — keyed by entity + period. */
  tax_brackets_missing: { legal_entity_id: string; period: string }
  /** PHASE 5, provisional. §2.5's monthly-model halt: one per contract-month. */
  roster_exceeds_nominal: { employment_contract_id: string; period: string }
  /** PHASE 5, provisional. §2.14: a participant's attendance outside the declared window. */
  cycle_window_breach: { pay_cycle_id: string; attendance_record_id: string }
  /** PHASE 5, provisional. §2.9: pot ≠ actual pay, one warning per person-month. */
  ss_pot_divergence: { person_id: string; period: string }
  /** PHASE 5, provisional. H3's withheld-vs-vouchered gap, one per cycle reconciliation. */
  advance_reconciliation_gap: { pay_cycle_id: string }
  /** PHASE 7, provisional. §2.2 step 5: one held line with NO sale rate. The LINE is the
   *  subject — a rate is set per (title, grade, hour class), and two lines missing a rate
   *  are two decisions. `grade_id` is present-and-null for a line with no grade rather than
   *  omitted: the key set must not vary between two sightings of the same subject, and a
   *  nullable VALUE in a present key is the one shape the digest stays stable on. */
  billing_no_rate: {
    billing_line_id: string
    commercial_contract_id: string
    billing_title_id: string
    grade_id: string | null
    hour_class: string
    entry_date: string
  }
  /** PHASE 7, provisional. §2.7: a `client_choice` correction awaiting the commercial
   *  owner's choice, one per correction. */
  billing_correction_choice: {
    billing_correction_id: string
    commercial_contract_id: string
    period_of_work: string
  }
  /** PD-542 — the incomplete department × payroll month, or contract × month where an
   *  attendance record has no department attribution. */
  classification_missing:
    | { department_id: string; period: string }
    | { contract_id: string; period: string }
}

/** Any subject, for the one place that holds all twenty-nine at once — the row type, which
 *  carries `kind` in its own field and cannot narrow the union from inside the JSON. */
export type SubjectRef = SubjectRefByQueueKind[QueueKind]
type KeysOfUnion<T> = T extends unknown ? keyof T : never

/**
 * The same table at RUNTIME, so a detector can assert its key set before writing.
 *
 * A type map cannot stop a service from `JSON.stringify`-ing one extra key into the JSONB
 * column, and one extra key is a different `subject_key` and therefore a duplicate open
 * item. `subjectRefKeysFor(kind)` is what the detector base class checks against, and what
 * the §2.13 gate test uses to assert that raising the same finding twice raises one row.
 *
 * The `satisfies` is the point, and it is keyed PER KIND against `SubjectRefByQueueKind`
 * rather than against `readonly string[]`: a phase-4 author adding a kind to `QUEUE_KINDS`
 * gets a compile error here until the subject is decided, AND a key that is not in that
 * kind's declared shape is a compile error too. Geographic alerts have two mutually
 * exclusive closed shapes; `subjectRefKeysFor` selects the actual shape from the value.
 * A plain `Record<QueueKind, readonly string[]>` would let this table and the type above
 * drift, and the detector validates against THIS one — a drifted key set silently multiplies.
 */
export const SUBJECT_REF_KEYS = {
  unpaired_punch: ['punch_event_id'],
  orphan_out: ['punch_event_id'],
  over_20h_span: ['punch_pair_id'],
  over_16h_person_day: ['person_id', 'entry_date'],
  over_24h_person_day: ['person_id', 'entry_date'],
  attribution_ambiguous: ['person_id', 'entry_date'],
  cross_contract_overlap: ['person_id', 'entry_date'],
  // The held segment is the subject; the person and the day are what the conflict is ABOUT
  // and what the halt, the hold and the close block are all scoped by (§15.4).
  segment_conflict: ['punch_pair_id', 'person_id', 'entry_date'],
  sick_leave_attendance_conflict: ['person_id', 'entry_date'],
  unknown_badge: ['raw_badge', 'device_serial', 'period'],
  ambiguous_badge: ['raw_badge', 'device_serial', 'period'],
  foreign_candidate: ['raw_badge', 'device_serial', 'period'],
  department_string_mismatch: ['device_serial', 'raw_department', 'period'],
  roster_mismatch: ['employment_contract_id', 'period'],
  punch_state_breach: ['punch_event_id'],
  geographic_implausibility: ['punch_event_id'],
  sync_conflict: ['idempotency_key'],
  stale_reference_disagreement: ['attendance_record_id'],
  midnight_ph_choice: ['attendance_record_id'],
  unauthorised_overtime: ['employment_contract_id', 'entry_date'],
  cross_statement_duplicate: ['person_id', 'entry_date'],
  negative_rest_gap: ['employment_contract_id', 'period'],
  advance_recovery: ['person_id', 'period'],
  negative_net: ['person_id', 'period'],
  tax_brackets_missing: ['legal_entity_id', 'period'],
  roster_exceeds_nominal: ['employment_contract_id', 'period'],
  cycle_window_breach: ['pay_cycle_id', 'attendance_record_id'],
  ss_pot_divergence: ['person_id', 'period'],
  advance_reconciliation_gap: ['pay_cycle_id'],
  billing_no_rate: [
    'billing_line_id',
    'commercial_contract_id',
    'billing_title_id',
    'grade_id',
    'hour_class',
    'entry_date',
  ],
  billing_correction_choice: ['billing_correction_id', 'commercial_contract_id', 'period_of_work'],
  // PD-542 — columns also mirror these subject keys so close matching stays exact.
  classification_missing: ['department_id', 'period'],
} as const satisfies { [K in QueueKind]: readonly KeysOfUnion<SubjectRefByQueueKind[K]>[] }

/** The default complete key set, or the selected closed variant when a kind has alternatives. */
export function subjectRefKeysFor<K extends QueueKind>(
  kind: K,
  subjectRef?: object,
): readonly KeysOfUnion<SubjectRefByQueueKind[K]>[] {
  if (kind === 'geographic_implausibility' && subjectRef && 'attendance_record_id' in subjectRef) {
    return ['attendance_record_id'] as unknown as readonly KeysOfUnion<SubjectRefByQueueKind[K]>[]
  }
  if (kind === 'classification_missing' && subjectRef && 'contract_id' in subjectRef) {
    return ['contract_id', 'period'] as unknown as readonly KeysOfUnion<SubjectRefByQueueKind[K]>[]
  }
  return SUBJECT_REF_KEYS[kind] as unknown as readonly KeysOfUnion<SubjectRefByQueueKind[K]>[]
}

/** Narrows a `?kind=` URL segment or a stored string. `QUEUE_KINDS` is the only list. */
export function isQueueKind(value: string): value is QueueKind {
  return (QUEUE_KINDS as readonly string[]).includes(value)
}

/** True for the kinds whose detectors ship in THIS phase; the rest arrive with their phase.
 *  The rail still draws all twenty-eight — a kind with no detector shows `detector_shipped: false`
 *  so a zero reads as «not yet looked for» and not as «cleared». */
export function isPhase3QueueKind(kind: QueueKind): boolean {
  return (PHASE_3_QUEUE_KINDS as readonly QueueKind[]).includes(kind)
}

/* ───────────────────────────────────────────────────────── evidence and candidates */

/**
 * `evidence` — the records side by side, verbatim, so the person deciding is not asked to
 * go and look (0302). Deliberately OPEN: each detector writes what its own decision needs
 * (the punch mini-table for `unpaired_punch`, the origin-vs-detected site pair for
 * `foreign_candidate`, BOTH versions for `sync_conflict` — §2.15's «never last-writer-wins
 * on money-bearing data» is only checkable if both are on the item).
 *
 * Typing it per kind would freeze twenty-eight detector outputs in a contracts package that
 * phases 4 and 5 also write to, and every widening would be a breaking change to a payload
 * nobody validates. It is rendered by kind-specific components; it is never summed, never
 * filtered on, and never the basis of a decision the server did not already record.
 * NOTE `NOT NULL DEFAULT '{}'` in the DDL: `{}` is a legal answer and the UI must draw
 * absence rather than an empty panel.
 */
export type QueueEvidence = { readonly [key: string]: unknown }

/**
 * One priced alternative on a `midnight_ph_choice` item (phase 4 supplies the amounts).
 *
 * `hours` is `SecondsObject` and `amount` is a decimal STRING — INV-5 and CONVENTIONS §3, and
 * the prototype's `{label, hours: number, amount: number}` is a violation of both. Two
 * candidates that differ by 0.5 h of a night premium are the whole point of the screen, and
 * a float is how the number on the card stops matching the number in the payroll run.
 *
 * `amount` is NULLABLE and null means «not priced», which the UI draws as «—». It is never
 * `"0.0000"` as a stand-in: a zero here reads as «this alternative is worth nothing», which
 * is a priced answer, and T-7 already refuses to resolve without a pick — that guard is
 * correct and must survive the wiring.
 */
export type QueueCandidate = {
  /** Stable, machine-side: `overtime_first` / `basic_first` (PRD §4.3 `midnight_ph`). It is
   *  what `resolution_ref.candidate_key` names, so it must not be the display label. */
  key: string
  label_ar: string
  /** `secondsObject`, the package's one duration shape (`../common.js`) — not a local
   *  `{ seconds: number }`, which would accept 1.5 seconds and drift from `Hours.toJSON()`. */
  hours: SecondsObject
  amount: string | null
}

/* ──────────────────────────────────────────────────────────────────── the item row */

/**
 * Every column of `review_queue_item` (0302), plus the joined display fields T-7 renders
 * and the two clock derivations the list is sorted and filtered by.
 *
 * The `*_name_ar` fields are SERVER-SIDE PROJECTIONS (CONVENTIONS §4: field visibility is
 * projection filtering server-side, the UI reflects it and never implements it). `null`
 * therefore means «this caller may not see it», NOT «this thing has no name» — a client that
 * renders a dash for the first case and a dash for the second has quietly told a site
 * supervisor that a person has no name.
 */
export type ReviewQueueItemRow = {
  id: string
  legal_entity_id: string
  kind: QueueKind
  /** Per ITEM, not per kind — the prototype's `tone` is a per-kind constant and cannot say
   *  that one unpaired punch is critical and the next is routine. */
  severity: QueueSeverity

  subject_ref: SubjectRef
  /** Human summary of the subject, composed from the projected person, date and department. */
  subject?: string
  /** `md5(subject_ref::text)`, generated and stored. On the wire because the duplicate-item
   *  error and the gate test both name it: «one open item per subject» is unarguable when
   *  the digest is printable. */
  subject_key: string
  evidence: QueueEvidence
  /** `null` = no computation exists. Phase 4 fills it for `midnight_ph_choice`. */
  candidates: readonly QueueCandidate[] | null

  site_id: string | null
  site_name_ar: string | null
  department_id: string | null
  department_name_ar: string | null
  person_id: string | null
  person_name_ar: string | null
  /** The job number T-7 lists people by; from `person`, subject to the same visibility. */
  job_no: string | null
  /** Exact attendance/work date for the item when the queue subject or evidence supplies one. */
  entry_date_label?: string | null
  /** Which import raised it — the handle for «clear this device's foreign candidates for
   *  this period» (§2.3) and for re-running a batch's detectors. */
  import_batch_id: string | null

  /** When the detector first found it. NEVER MOVES. */
  detected_at: string
  /** The ageing clock the rail, the `age` filter and the escalation job read. Equal to
   *  `detected_at` on creation; a deferral moves it (0302). It is on the wire NEXT TO
   *  `detected_at` because the two answer different questions and the DDL's own comments
   *  disagree about which one «true age» means — see the phase report. */
  aged_since: string
  /** `detected_at + queue_sla.due_after_hours` (§2.13), from the RESOLVED rule. Nullable in
   *  the DDL; `null` means no `queue_sla` rule resolved, which §3 says cannot happen («every
   *  queue kind has one») and which the rules engine answers with `NoRuleResolves` (409). A
   *  null here is a gap to report on the completeness report, not a due date of «never». */
  due_at: string | null
  /** now − `aged_since`, as INTEGER SECONDS (`secondsObject`, INV-5). The client renders
   *  hours from it and the remaining time from `due_at`; it never re-derives either from
   *  the other. */
  age: SecondsObject
  /** `due_at` is in the past and the item is not resolved. Computed server-side over the
   *  server's clock — a browser with a wrong clock must not be able to move an SLA.
   *  NOTE the DDL disagrees at the edges and neither the spec nor 0302 settles it: the
   *  `review_queue_item_overdue` index covers `status IN ('open','deferred')`, so an
   *  ESCALATED item past its due date is overdue by this field and outside that index,
   *  and a DEFERRED item is overdue here for the whole of a deferral that never moved
   *  `due_at`. Both are named in the phase report; do not narrow this field to match the
   *  index without deciding the deferral question first. */
  overdue: boolean

  /** From the resolved `queue_sla` rule, never from a client-side table. Nullable for the
   *  same reason as `due_at`. */
  escalates_to_role_id: string | null
  escalates_to_role_name_ar: string | null
  escalated_at: string | null
  /** Resolved from `queue_sla` at detection and RE-RESOLVED on rule activation, so an A-19
   *  edit retro-applies to open items. Only `unauthorised_overtime` and `negative_rest_gap`
   *  are ever true — see the module comment. */
  blocks_close: boolean
  /** Which rule row produced the three fields above. The «لماذا هذا الرقم» handle: an SLA
   *  the user disagrees with must lead to the rule that set it, not to a support ticket. */
  queue_sla_rule_id: string | null

  status: QueueStatus
  assigned_to: string | null
  assigned_to_name_ar: string | null
  assigned_at: string | null
  /** A deferral is a decision with a date AND a reason (CHECK
   *  `review_queue_item_deferred_has_both`), never a way to make an item quiet. */
  deferred_until: string | null
  defer_reason_code_id: string | null
  /** Optional operator wording captured with the deferral and retained in item history. */
  defer_note: string | null

  resolution_kind: ResolutionKind | null
  /** What the resolution POINTS AT — the created pair, the named contract, the attached
   *  authorisation. `null` for the kinds that resolve by a judgement rather than by an
   *  object (`acknowledged`, `accepted_foreign`, …); see `RESOLUTION_REF_FIELD`. */
  resolution_ref: ResolutionRef | null
  resolution_note: string | null
  resolved_by: string | null
  resolved_by_name_ar: string | null
  resolved_at: string | null
  /** The RESOLUTION's reason code (`/resolve {reason_code_id?}`), distinct from
   *  `defer_reason_code_id` above. The DDL names it plainly `reason_code_id`; it is read
   *  here as the resolution's, because that is the only action §4 gives it to. */
  reason_code_id: string | null

  created_at: string
  updated_at: string
  /** E2E-014: the item's month is `closed` in its department's `accounting_period`. A
   *  decision can no longer reach the frozen pay (the classifier skips a locked day), so
   *  resolve/defer/escalate answer 409 `PeriodClosed` and T-7 renders the item read-only;
   *  the correction is فروقات in a later period. */
  period_closed?: boolean
}

/* ────────────────────────────────────────────────────────────── resolution_ref shape */

/**
 * The typed forms of `resolution_ref` (jsonb, 0302). Every key names a row somewhere else in
 * the system, and which key is required is a function of `resolution_kind` alone —
 * `RESOLUTION_REF_FIELD` below.
 *
 * The DDL's `review_queue_item_resolved_is_complete` CHECK requires `resolution_kind`,
 * `resolved_by` and `resolved_at` and deliberately does NOT require `resolution_ref`,
 * because `acknowledged` has nothing to point at. That leaves the «`paired` with no pair»
 * case to the API, and this is where it is caught.
 */
export type ResolutionRef = {
  /** `paired`: the `punch_pair` the manual pairing created (§2.6, C6). */
  punch_pair_id?: string
  /** `mapped_identifier`: the `person_identifier` row phase 1's endpoint created (§2.4). */
  person_identifier_id?: string
  /** `assigned_contract`: the contract the ambiguous attribution was settled onto (§2.7). */
  employment_contract_id?: string
  /** `corrected`: the `attendance_adjustment` that changed the record (§2.8, FR-ATT-14). */
  attendance_adjustment_id?: string
  /** `candidate_chosen`: `QueueCandidate.key`, phase 4's priced pick (BR-5a). */
  candidate_key?: string
  /** `authorisation_attached`: the `overtime_authorization` that now covers the hours. */
  overtime_authorization_id?: string
  /** `override_applied`: the approved payroll decision that settles negative net. */
  payroll_override_id?: string
}

/** Arabic labels for the technical reference fields shown when a resolution needs one. */
export const RESOLUTION_REF_FIELD_LABEL_AR = {
  punch_pair_id: 'معرّف الاقتران',
  person_identifier_id: 'معرّف ربط البطاقة',
  employment_contract_id: 'معرّف عقد العمل',
  attendance_adjustment_id: 'معرّف تعديل الدوام',
  candidate_key: 'مرجع المرشّح',
  overtime_authorization_id: 'معرّف تفويض العمل الإضافي',
  payroll_override_id: 'معرّف قرار الرواتب',
} as const satisfies Record<keyof ResolutionRef, string>

/**
 * Which `ResolutionRef` key each resolution MUST carry, or `null` when the resolution is a
 * judgement with no object.
 *
 * `satisfies Record<ResolutionKind, …>` for the same reason `RESOLUTION_KINDS_BY_QUEUE_KIND`
 * is a table: adding a resolution in phase 4 without deciding what it points at is a
 * compile error, not a row whose history says «somebody dealt with this» and nothing else.
 *
 * The seven `null`s are each a decision. `discarded` — the punch survives with a
 * `cleaning_state` and the `cleaning_action` row already names the rule, so a second pointer
 * would be a second truth. `accepted_foreign` / `returned` — the outcome IS the answer; the
 * badge stays where the queue put it. `acknowledged` / `accepted_unauthorised` — the
 * finding is true, seen, and needs no data change («ممكن أرفضها أو ممكن أقبلها»).
 * `server_version_kept` / `offline_version_applied` — the two versions are already on the
 * item's `evidence` and the command is already keyed by `subject_ref.idempotency_key`.
 */
export const RESOLUTION_REF_FIELD = {
  paired: 'punch_pair_id',
  discarded: null,
  accepted_foreign: null,
  returned: null,
  assigned_contract: 'employment_contract_id',
  mapped_identifier: 'person_identifier_id',
  acknowledged: null,
  corrected: 'attendance_adjustment_id',
  candidate_chosen: 'candidate_key',
  authorisation_attached: 'overtime_authorization_id',
  accepted_unauthorised: null,
  server_version_kept: null,
  offline_version_applied: null,
  override_applied: 'payroll_override_id',
  // PD-673 §15.3: each of the three acts is audited WITH the segment it settled, so the ref
  // is the `punch_pair_id` in every case — for `keep_approved` the held device segment
  // (which stays held and visible, so the ref is the proof it was kept rather than dropped),
  // and for `adopt_device`/`edited` the segment that is effective after the act. `null` would
  // be allowed here; naming the row is what makes the audit answer «which segment?» later.
  adopt_device: 'punch_pair_id',
  keep_approved: 'punch_pair_id',
  edited: 'punch_pair_id',
  // System-only: the note carries the numbers that cleared it; there is no row to name.
  condition_cleared: null,
} as const satisfies Record<ResolutionKind, keyof ResolutionRef | null>

/**
 * PD-116, and the ONLY reader of `RESOLUTION_KINDS_BY_QUEUE_KIND`.
 *
 * gate.md asserts that resolving with the wrong `resolution_kind` for the kind returns 422.
 * The same function feeds `ReviewQueueItemDetail.admissible_resolutions`, so T-7's action
 * bar can only offer what the server would accept — a screen that offers a button the API
 * refuses is how «kind-specific» becomes «whatever the last integration sent».
 */
export function admissibleResolutionKinds(kind: QueueKind): readonly ResolutionKind[] {
  return RESOLUTION_KINDS_BY_QUEUE_KIND[kind]
}

export function isAdmissibleResolution(kind: QueueKind, resolution: ResolutionKind): boolean {
  return admissibleResolutionKinds(kind).includes(resolution)
}

/** The 422 body's `details` (CONVENTIONS §4's envelope). It carries the ADMISSIBLE LIST and
 *  not just a refusal, because the caller's next move is to pick from it. */
export type InadmissibleResolutionDetails = {
  queue_item_id: string
  kind: QueueKind
  resolution_kind: ResolutionKind
  admissible: readonly ResolutionKind[]
}

/* ──────────────────────────────────────────────────────────────────────── the query */

/**
 * `GET /review-queue?kind=&age=&overdue=&assigned=&site=&department=` (§4).
 *
 * `strictObject`: an unknown filter must 422 rather than be ignored. A queue silently
 * ignoring `?period=2026-08` would show the operator August's work and September's together
 * under a heading that says August.
 *
 * The scalars arrive as strings on a URL, and `zodBody` does no coercion — so `age`,
 * `overdue` and `page` coerce HERE, in the schema (PD-303: PD-294/PD-300's rule on this
 * third schema, before `GET /review-queue` was registered under P3-T26). The boolean is
 * `gridQuerySchema.exceptions_only`'s exact shape (`grid.ts:100-103`); the ints take a
 * string of digits to `Number(v)` and pass anything else through for Zod to refuse.
 * React Hook Form binds the same object on T-7's filter bar, which is why the shape is
 * here and not in a Nest DTO.
 */
export const queueQuerySchema = z.strictObject({
  kind: queueKind.optional(),
  /**
   * MINIMUM AGE IN HOURS — «show me everything older than 24 h». Hours, not seconds, because
   * §4 publishes the parameter that way and a URL a person types is part of the contract;
   * the ITEM's own `age` stays `{ seconds }` (INV-5). The two units meeting at this one
   * boundary is deliberate and is the only place in the module they do.
   */
  age: z.preprocess(
    (v) => (typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : v),
    z.int().min(0).optional(),
  ),
  /** True = only items past `due_at`. Not a severity and not a kind: an overdue
   *  `department_string_mismatch` is still routine, and an on-time `over_24h_person_day` is
   *  still an impossible day. The rail keeps them separate for that reason. */
  overdue: z.preprocess(
    (v) => (v === undefined ? undefined : v === 'true' || v === '1' ? true : v === 'false' || v === '0' ? false : v),
    z.boolean().optional(),
  ),
  /** True/false filter for the close-blocking rail, kept server-side with the other filters. */
  blocks_close: z.preprocess(
    (v) => (v === undefined ? undefined : v === 'true' || v === '1' ? true : v === 'false' || v === '0' ? false : v),
    z.boolean().optional(),
  ),
  /** The assignee's user id. NOTE: there is no way to ask for UNASSIGNED items — see the
   *  phase report; that is a gap in §4's parameter list, not something to invent here. */
  assigned: id.optional(),
  site: id.optional(),
  department: id.optional(),
  /** INV-9 exists because lists are paged; totals stay over the whole filtered set. */
  ...pageQuerySchema.shape,
})
export type QueueQuery = z.infer<typeof queueQuerySchema>

/* ─────────────────────────────────────────────────────────────── the four actions */

/**
 * `POST /review-queue/{id}/assign {assignee}`.
 *
 * All four actions are audited (§2.13) and all four accept `Idempotency-Key` (CONVENTIONS
 * §4) — a supervisor's tablet replaying its outbox must not escalate an item twice.
 *
 * There is no un-assign: the DDL's `review_queue_item_assignment_complete` CHECK pairs
 * `assigned_to` with `assigned_at` and would accept both being NULL, but §4 gives no body
 * that can say so. Re-assigning to someone else is the supported move.
 */
export const assignQueueItemSchema = z.strictObject({
  assignee: id,
})
export type AssignQueueItemInput = z.infer<typeof assignQueueItemSchema>

/**
 * `POST /review-queue/{id}/defer {until, reason_code_id, note?}`.
 *
 * BOTH ARE REQUIRED, and the database says so too (`review_queue_item_deferred_has_both`):
 * a deferral is a decision with a date and a reason, never a way to make an item quiet. An
 * optional `until` would be an item deferred to no particular time, which is a resolved item
 * with none of a resolution's obligations.
 *
 * T-7 collects an optional free-text note alongside the required date and reason code. The
 * note is stored separately from the resolution note in `review_queue_item.defer_note`.
 */
export const deferQueueItemSchema = z.strictObject({
  /** When it becomes actionable again. An instant, not a date: an item deferred «until the
   *  Sunday shift» is deferred to a moment inside that day, and `deferred_until` is
   *  `TIMESTAMPTZ`. */
  until: instantString,
  reason_code_id: id,
  note: z.string().trim().max(1000).optional(),
})
export type DeferQueueItemInput = z.infer<typeof deferQueueItemSchema>

/**
 * `POST /review-queue/{id}/escalate {}` — and the empty body is the contract.
 *
 * `strictObject({})` REJECTS every key. WHO an item escalates to is
 * `queue_sla.escalates_to_role` on the resolved rule (§2.13, §3), so a client that could
 * name a target would be a client that could route around A-19's configuration — and the
 * hourly pg-boss job that escalates overdue items has no client to ask, so a second path
 * that took a target would produce two escalation policies for one queue.
 */
export const escalateQueueItemSchema = z.strictObject({})
export type EscalateQueueItemInput = z.infer<typeof escalateQueueItemSchema>

/** The `resolution_ref` payload. `strictObject` so a typo'd key is a 422 and not a
 *  resolution that points at nothing.
 *
 *  The `satisfies` binds the schema's keys to `ResolutionRef`'s, in both directions.
 *  `RESOLUTION_REF_FIELD` is checked against the TYPE and enforced against THIS schema, so
 *  a key added to one and not the other is a resolution the refinement demands and the
 *  strictObject rejects — a 422 with no legal body behind it. */
export const resolutionRefSchema = z.strictObject({
  punch_pair_id: id.optional(),
  person_identifier_id: id.optional(),
  employment_contract_id: id.optional(),
  attendance_adjustment_id: id.optional(),
  candidate_key: code.optional(),
  overtime_authorization_id: id.optional(),
  payroll_override_id: id.optional(),
} satisfies Record<keyof ResolutionRef, z.ZodOptional<z.ZodString>>)

/**
 * `POST /review-queue/{id}/resolve {resolution_kind, resolution_ref, reason_code_id?, note?}`.
 *
 * TWO CHECKS, IN TWO PLACES, ON PURPOSE:
 *
 *  1. HERE (schema, so React Hook Form catches it before the round-trip): the resolution
 *     names the object it claims to have created, and NAMES NOTHING ELSE. `resolution_kind`
 *     alone determines which key is required (`RESOLUTION_REF_FIELD`), so this check needs
 *     no knowledge of the item. Exactly-one is checked, not at-least-one: every key of
 *     `resolutionRefSchema` is a real key, so `strictObject` cannot see that a `paired`
 *     carrying an `overtime_authorization_id` is pointing at two different things, and the
 *     ref is JSONB that phases 4 and 5 will follow.
 *
 *  2. IN THE SERVICE (422, `InadmissibleResolutionDetails`): the resolution is admissible for
 *     THIS ITEM'S KIND. That check cannot live here — the kind is a path parameter and never
 *     appears in the body — and pushing it into the body as a client-supplied `kind` would
 *     let a caller assert the very thing being validated.
 */
export const resolveQueueItemSchema = z
  .strictObject({
    resolution_kind: resolutionKind,
    resolution_ref: resolutionRefSchema.nullable().default(null),
    /** Free text is optional for most resolutions; discarding requires a trimmed reason.
     *  The reason code remains the grouping key for recurring resolution decisions. */
    reason_code_id: id.optional(),
    note: z.string().trim().pipe(reasonText).optional(),
  })
  .superRefine((body, ctx) => {
    const field = RESOLUTION_REF_FIELD[body.resolution_kind]
    const ref = body.resolution_ref
    if (field !== null && (ref == null || ref[field] === undefined)) {
      ctx.addIssue({
        code: 'custom',
        message: `${body.resolution_kind} must name its ${field} in resolution_ref`,
        path: ['resolution_ref', field],
      })
    }
    // And nothing but that one. `acknowledged` is a judgement (`field === null`) and may
    // carry no ref at all — a stray `punch_pair_id` on it is a pair nobody made.
    for (const [key, value] of Object.entries(ref ?? {})) {
      if (value !== undefined && key !== field) {
        ctx.addIssue({
          code: 'custom',
          message: `${body.resolution_kind} does not point at a ${key}`,
          path: ['resolution_ref', key],
        })
      }
    }
    if (body.resolution_kind === 'discarded' && body.note === undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'discarded requires a reason of at least three characters',
        path: ['note'],
      })
    }
  })
export type ResolveQueueItemInput = z.infer<typeof resolveQueueItemSchema>

/** What each of the four actions returns: the item as it now stands, plus the audit row it
 *  wrote. §2.13's «every action is audited» is assertable only if the id comes back. */
export type ReviewQueueActionResult = {
  item: ReviewQueueItemRow
  audit_event_id: string
  trace_id?: string
}

/* ─────────────────────────────────────────────────────────────────────── the rail */

/**
 * One entry of T-7's left rail — and every number on it comes from the RESOLVED `queue_sla`
 * rule for that kind, never from a client-side constant.
 *
 * This is the whole reason the rail is a payload. The prototype's `QUEUE_KINDS` carries
 * `dueAfterHours` (4–72 h), `escalatesTo` (eight different role names) and `blocksClose`
 * (nine `true`s) as literals in `packages/seed-data`, and every one of those values
 * disagrees with PRD §4.3's seeded defaults (48 h, the department head, two `true`s).
 * A-19 edits the rule; if the rail read a constant, A-19 would be a screen that changes
 * nothing.
 */
export type ReviewQueueKindRailEntry = {
  kind: QueueKind
  /** Items not yet resolved — `status IN (open, deferred, escalated)`. An ESCALATED item is
   *  still unsettled work, so a rail that counted only `status = 'open'` would show the
   *  queue emptying as its worst items escalated. */
  open_count: number
  /** Of those, past `due_at`. */
  overdue_count: number
  /** The `queue_sla` answer for THIS kind, in HOURS — `resolveQueueSla(parameters, kind)
   *  .due_after_hours`, i.e. the rule's `by_kind[kind].due_after_hours` if it names one and
   *  its `due_after_hours` scalar otherwise (default 48). Not a wire duration: it is a rule
   *  parameter A-19 types, and rewriting it as seconds here would mean the number on the SLA
   *  editor and the number in the payload differ. */
  due_after_hours: number | null
  escalates_to_role_id: string | null
  escalates_to_role_name_ar: string | null
  /** See the module comment: true for `unauthorised_overtime` and `negative_rest_gap` only. */
  blocks_close: boolean
  /** The rule row all four fields above came from — the trace handle for «who set this?».
   *
   *  NULLABLE, for the same reason `ReviewQueueItemRow.due_at` is: 0302 makes `due_at`,
   *  `escalates_to_role_id` and `queue_sla_rule_id` nullable, so «no `queue_sla` rule
   *  resolved for this kind» is a state the database admits even though §3 says it cannot
   *  happen. The rail is where that gap has to be VISIBLE — a kind drawn with a confident
   *  48 h that no rule actually sets is the client-side constant this whole payload exists
   *  to abolish, wearing the server's clothes. Null here is a row for §3's completeness
   *  report, and the rail draws it as «لا توجد قاعدة». */
  queue_sla_rule_id: string | null
  /** False for the kinds whose detectors belong to phases 4, 5 and 7. The rail draws them
   *  greyed, because a `0` next to a kind nobody is looking for reads as «clear». */
  detector_shipped: boolean
}

/**
 * `useQueueKinds` (spec §5) — the rail on its own.
 *
 * §4's table lists only `GET /review-queue` and `GET /review-queue/{id}`, so this response
 * has no endpoint of its own yet (reported). It is embedded on the list response below as
 * `kinds` so T-7 renders in one round-trip, and typed separately because the rail is also
 * what A-19 and P-11 read.
 *
 * THE RAIL IS COUNTED ACROSS ALL TWENTY-EIGHT KINDS. It is filtered by the caller's SCOPE (site,
 * department, data scope) and by nothing else — in particular NOT by the `kind` filter that
 * produced the rows beside it. A rail that honoured its own selection would empty every
 * bar but the one the user just clicked.
 */
export type ReviewQueueKindsResponse = {
  rows: readonly ReviewQueueKindRailEntry[]
  total_row_count: number
  totals: {
    open: number
    overdue: number
    /** How many items block an accounting close, across every kind — P-11's gate reads this
     *  and nothing else. Under the corrected `queue_sla` seed it can only be fed by
     *  `unauthorised_overtime` and `negative_rest_gap`. */
    blocks_close: number
  }
  trace_id?: string
}

/* ────────────────────────────────────────────────────────────────── the responses */

/**
 * `GET /review-queue?…` (§4). INV-9: `rows` · `total_row_count` · `totals`, with the totals
 * computed SERVER-SIDE OVER THE FULL FILTERED SET and not over the page — «متأخر عن الموعد:
 * 17» must be seventeen in the queue, not seventeen on this screen.
 */
export type ReviewQueueListResponse = {
  rows: readonly ReviewQueueItemRow[]
  total_row_count: number
  totals: {
    /** Not resolved: open + deferred + escalated. Matches the rail's `open_count`. */
    open: number
    overdue: number
    deferred: number
    escalated: number
    /** T-7's «يحجب إقفال الشهر» KPI. */
    blocks_close: number
    /** The count the queue is actually managed by — nobody's name on it, nobody clearing it.
     *  It is a TOTAL rather than a filter because §4's parameter list cannot express it. */
    unassigned: number
  }
  /** The rail, in `QUEUE_KINDS` order, unaffected by `?kind=`. See above. */
  kinds: readonly ReviewQueueKindRailEntry[]
  trace_id?: string
}

/**
 * `GET /review-queue/{id}` (§4) — the item, plus the one thing the detail pane cannot
 * compute for itself.
 *
 * `admissible_resolutions` ships from `admissibleResolutionKinds()`, the SAME table the 422
 * is checked against (PD-116). T-7 renders one button per entry; the foreign-candidate
 * «قبول ضمن هذا الموقع» / «إعادة للموقع الأصلي» pair (spec §5) is `accepted_foreign` /
 * `returned` arriving through this field rather than being hard-coded beside the screen.
 */
export type ReviewQueueItemDetail = ReviewQueueItemRow & {
  admissible_resolutions: readonly ResolutionKind[]
  /** Named active contracts for a phase-3 attribution ambiguity; ids are only form values. */
  contract_candidates?: readonly { employment_contract_id: string; label_ar: string }[]
  /** `RESOLUTION_REF_FIELD` itself: which key of `resolution_ref` each resolution requires,
   *  `null` for a judgement. The detail pane uses it to decide whether the button opens a
   *  picker or resolves outright.
   *
   *  Keyed by `ResolutionKind` and valued by `keyof ResolutionRef`, NOT by `string`: a
   *  `Record<string, string | null>` is the same table spelled a second, looser way, and a
   *  server that shipped `{ paired: 'punch_pair' }` under it would send T-7 to build a body
   *  the refinement above rejects. */
  resolution_ref_field: Readonly<Record<ResolutionKind, keyof ResolutionRef | null>>
  trace_id?: string
}
