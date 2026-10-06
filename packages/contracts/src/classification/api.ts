import { z } from 'zod'
import { dateString, id, periodString } from '../common.js'
import { bucketDistributionSchema, firstPassResultSchema } from './buckets.js'
import { classificationCoverageSchema } from './coverage.js'
import {
  classificationQueueKind,
  classificationRunScopeKind,
  classificationRunStatus,
  classificationRunTriggerKind,
  classificationSourceKey,
  concurrencyCheckKind,
  midnightSplitSource,
  rosterDayKind,
} from './source.js'

/**
 * The wire contracts of the classification module (phase-4 spec §4), and the row
 * schemas mirroring migrations 0400–0402 column for column.
 *
 * UNITS ARE EXPLICIT, and the two shapes coexist on purpose (CONVENTIONS §3 and
 * §6): durations are INTEGER SECONDS in every `*_seconds` field, and wherever the
 * spec shows hours to a human the payload carries a decimal-hours STRING beside
 * the seconds (`{seconds, hours}`) — the client formats, never converts
 * (INV-5's hours twin). There is NO `Money` anywhere in this module: the summary
 * totals are bucket sums, and `priced_delta` is phase 5's opaque payload,
 * `unknown` here by design (spec §8 — the dependency law, not an oversight).
 *
 * Null-vs-zero follows the DDL: `roster_seconds` is POSITIVE for a work or
 * public_holiday cover, ZERO for a rest cover, and NULL only when no pattern day
 * covers the date (unassigned — PD-349); `midnight_split_source` NULL means «no split
 * was applied», `priced_delta` NULL means «no pricer has run» — while a bucket of zero
 * seconds is a recorded fact (INV-7). Nothing nullable silently defaults away.
 */

/**
 * Decimal hours as a string (`Hours.toDecimalHours()`), for display beside the
 * seconds. SIGNED on purpose: the midnight choice's weighted-hours delta is
 * `(ph_multiplier − ot_multiplier) × moved hours` and is legitimately negative when
 * the PH multiplier is the smaller of the two (spec §2.3). A bucket amount never is.
 */
export const decimalHoursString = z
  .string()
  .regex(/^-?\d+(\.\d+)?$/, 'decimal hours as a string, e.g. "12.5"')

/**
 * Decimal hours that cannot be negative — the hours twin of a bucket sum. Zero is a
 * real value (INV-7, a recorded absence); a negative bucket is a redistribution bug,
 * exactly as `bucketSeconds` refuses below.
 */
export const nonNegativeDecimalHoursString = z
  .string()
  .regex(/^\d+(\.\d+)?$/, 'a non-negative decimal-hours string, e.g. "12.5"')

/**
 * A bucket amount on the summary wire: seconds AND the decimal-hours string (spec §4).
 * Both halves are NON-NEGATIVE: every bucket is a sum of non-negative seconds, so a
 * negative total is impossible-by-construction and a contract that accepted one would
 * let a redistribution bug cross the wire. The signed quantity is
 * `weighted_hours_delta`, a different schema on purpose.
 */
export const bucketAmountSchema = z.strictObject({
  seconds: z.int().nonnegative(),
  hours: nonNegativeDecimalHoursString,
})
export type BucketAmount = z.infer<typeof bucketAmountSchema>

// ------------------------------------------------------------------ the rows

/**
 * Which rule won, for one multiplier kind (spec §2.6): `rule_id`, the scope
 * level it resolved at and the `because` string (`scope=person(…) > scope=site(…)`).
 * `value` is the multiplier RATIO as a decimal string when the kind carries one —
 * NEVER a JOD amount; `ot_rule.flat_per_hour`'s dinar value and `manual_amount`
 * are phase 5's and do not appear here.
 */
export const scopeName = z.enum([
  'system',
  'client',
  'commercial_contract',
  'site',
  'department',
  'period',
  'person',
  'record',
])
export const resolvedRuleSchema = z.strictObject({
  rule_id: id,
  kind: z.string().min(1),
  scope: scopeName,
  because: z.string().min(1),
  value: z.string().optional(),
})
export type ResolvedRule = z.infer<typeof resolvedRuleSchema>

/** `day_classification.resolved_multipliers` — INFORMATIVE (spec §2.6, §2.9). */
export const resolvedMultipliersSchema = z.strictObject({
  ot: resolvedRuleSchema.optional(),
  rest_day: resolvedRuleSchema.optional(),
  ph: resolvedRuleSchema.optional(),
})
export type ResolvedMultipliers = z.infer<typeof resolvedMultipliersSchema>

/** `day_classification` (0400), column for column. */
export const dayClassificationRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  attendance_record_id: id,
  employment_contract_id: id,
  person_id: id,
  entry_date: dateString,
  roster_seconds: z.int().nonnegative().nullable(),
  roster_day_kind: rosterDayKind,
  actual_seconds: z.int().nonnegative(),
  basic_seconds: z.int().nonnegative(),
  overtime_seconds: z.int().nonnegative(),
  rest_day_seconds: z.int().nonnegative(),
  holiday_seconds: z.int().nonnegative(),
  ph_allowance_seconds: z.int().nonnegative(),
  authorised_overtime_seconds: z.int().nonnegative(),
  unauthorised_overtime_seconds: z.int().nonnegative(),
  midnight_split_applied: z.boolean(),
  midnight_split_source: midnightSplitSource.nullable(),
  rule_set_id: id,
  rule_set_version: z.int(),
  classifier_version: z.int().nonnegative().nullable(),
  trace_id: id.nullable(),
  classification_source: classificationSourceKey,
  standard_day_applied: z.boolean(),
  qualifies_as_worked_day: z.boolean(),
  resolved_multipliers: resolvedMultipliersSchema,
  midnight_decision_id: id.nullable(),
  input_hash: z.string().min(1),
  computed_at: z.string(),
  computed_by_run_id: id,
})
export type DayClassificationRow = z.infer<typeof dayClassificationRowSchema>

/** `person_day_classification` (0401), column for column. Append-only supersession (PD-347). */
export const personDayClassificationRowSchema = z
  .strictObject({
    id,
    legal_entity_id: id,
    person_id: id,
    entry_date: dateString,
    total_actual_seconds: z.int().nonnegative(),
    /** Sum of per-contract classified seconds, retained beside physical union time. */
    summed_contract_seconds: z.int().nonnegative(),
    /** Exact interval union for fully timed days; NULL for the documented day-sum fallback. */
    interval_union_seconds: z.int().nonnegative().nullable(),
    /** Repeated physical time across contracts; NULL when any contributor has unknown times. */
    overlap_seconds: z.int().nonnegative().nullable(),
    /** Live queue state; unresolved items block money until repaired and reclassified. */
    cross_contract_overlap_open: z.boolean(),
    /** Cross-entry-date overlap seconds, for naming the other day in T-4. */
    cross_date_overlap_seconds: z.int().nonnegative().default(0),
    cross_date_overlap_dates: z.array(dateString).default([]),
    statutory_basic_seconds: z.int().nonnegative(),
    statutory_overtime_seconds: z.int().nonnegative(),
    contract_count: z.int().positive(),
    contributing_contract_ids: z.array(id),
    trace_id: id.nullable(),
    concurrency_check_kind: concurrencyCheckKind,
    over_16h: z.boolean(),
    over_24h: z.boolean(),
    statutory_day_seconds: z.int().positive(),
    computed_at: z.string(),
    /** NULL = the CURRENT compliance row for this person-day; set on historical evidence. */
    superseded_at: z.string().nullable(),
    /** The row that replaced this one at the same (entity, person, date). */
    superseded_by: id.nullable(),
  })
  .superRefine((row, ctx) => {
    // The edge twin of `person_day_classification_superseded_pair` (0401): a supersession
    // instant with no replacement is an incomplete lifecycle, not a current row.
    if ((row.superseded_at === null) !== (row.superseded_by === null)) {
      ctx.addIssue({
        code: 'custom',
        message: 'superseded_at and superseded_by travel together (PD-347)',
        path: ['superseded_by'],
      })
    }
  })
export type PersonDayClassificationRow = z.infer<typeof personDayClassificationRowSchema>

/**
 * The weighted-hours delta (spec §2.3): `(ph_multiplier − ot_multiplier) × moved
 * hours`, per source, as decimal-hours strings. The classification-side price of
 * the midnight choice — what T-7 shows until phase 5's pricer attaches JOD.
 */
export const weightedHoursDeltaSchema = z.strictObject({
  overtime_first: decimalHoursString,
  basic_first: decimalHoursString,
})
export type WeightedHoursDelta = z.infer<typeof weightedHoursDeltaSchema>

/** `midnight_ph_decision` (0402), column for column. Append-only supersession (PD-348). */
export const midnightPhDecisionRowSchema = z
  .strictObject({
    id,
    legal_entity_id: id,
    day_classification_id: id,
    review_item_id: id,
    first_pass: firstPassResultSchema,
    computed_overtime_first: bucketDistributionSchema,
    computed_basic_first: bucketDistributionSchema,
    weighted_hours_delta: weightedHoursDeltaSchema,
    /** Phase 5's JOD payload, stored opaquely — no Money type in this module. */
    priced_delta: z.unknown().nullable(),
    default_source: midnightSplitSource,
    chosen_source: midnightSplitSource,
    decided_by: z.string().min(1),
    decided_at: z.string(),
    reason_code_id: id,
    note: z.string().nullable(),
    /** NULL = the CURRENT decision for this day_classification; set on superseded evidence. */
    superseded_at: z.string().nullable(),
    /** The later decision that replaced this one. */
    superseded_by: id.nullable(),
  })
  .superRefine((row, ctx) => {
    // The edge twin of `midnight_ph_decision_superseded_pair` (0402).
    if ((row.superseded_at === null) !== (row.superseded_by === null)) {
      ctx.addIssue({
        code: 'custom',
        message: 'superseded_at and superseded_by travel together (PD-348)',
        path: ['superseded_by'],
      })
    }
  })
export type MidnightPhDecisionRow = z.infer<typeof midnightPhDecisionRowSchema>

/** `classification_run` (0402), including the 1112 background-request failure audit fields. */
export const classificationRunRowSchema = z.strictObject({
  id,
  classification_request_id: id.nullable(),
  legal_entity_id: id,
  scope_kind: classificationRunScopeKind,
  scope_ref: z.string().min(1),
  period: periodString,
  trigger_kind: classificationRunTriggerKind,
  triggered_by: z.string().nullable(),
  started_at: z.string(),
  finished_at: z.string().nullable(),
  status: classificationRunStatus,
  rule_set_id: id.nullable(),
  error: z.string().nullable(),
  record_count: z.int().nonnegative(),
  changed_count: z.int().nonnegative(),
  unchanged_count: z.int().nonnegative(),
  halted_count: z.int().nonnegative(),
  /** Per halted subject: {subject, code, rules: [both rule ids]} (spec §2.9). */
  halts: z.array(z.unknown()),
  queue_items_opened: z.int().nonnegative(),
  queue_items_closed: z.int().nonnegative(),
  /**
   * Contract-days the run declined to reclassify because `PeriodLock.isLocked` held
   * (spec §2.9, §4). `NeverLocked` keeps this 0 in phase 4; phase 5's `accounting_period`
   * lock makes it real and routes each skipped change through فروقات. Mirrors 0404's
   * `NOT NULL DEFAULT 0` non-negative column.
   */
  locked_skipped: z.int().nonnegative(),
  /** Rows whose completed client-final attendance was preserved by this system run. */
  client_final_skipped: z.int().nonnegative(),
})
export type ClassificationRunRow = z.infer<typeof classificationRunRowSchema>

// ------------------------------------------------------------- the endpoints

/**
 * `POST /classification/run?scope=…&ref=&period=YYYY-MM` (spec §4). The API
 * exposes four of the six scope kinds — `record` is the synchronous
 * reclassify path and `legal_entity` is opened by rule activation, never by a
 * caller.
 */
export const RUN_API_SCOPE_KINDS = ['department', 'site', 'person', 'contract'] as const
export const runClassificationQuerySchema = z.strictObject({
  scope: z.enum(RUN_API_SCOPE_KINDS),
  ref: id,
  period: periodString,
})
export type RunClassificationQuery = z.infer<typeof runClassificationQuerySchema>

export const runClassificationResponseSchema = z.strictObject({ run_id: id })
export type RunClassificationResponse = z.infer<typeof runClassificationResponseSchema>

/** `POST /classification/reclassify` — the synchronous single-record path (< 300 ms). */
export const reclassifyInputSchema = z.strictObject({ attendance_record_id: id })
export type ReclassifyInput = z.infer<typeof reclassifyInputSchema>
export const reclassifyResponseSchema = z.strictObject({
  day_classification: dayClassificationRowSchema,
  trace_id: id.nullable(),
})
export type ReclassifyResponse = z.infer<typeof reclassifyResponseSchema>

/** `GET /classification/day?record=` — the row, its open queue items, its trace. */
export const classificationDayQuerySchema = z.strictObject({ record: id })
export type ClassificationDayQuery = z.infer<typeof classificationDayQuerySchema>
export const classificationDayResponseSchema = z.strictObject({
  day_classification: dayClassificationRowSchema,
  open_queue_items: z.array(z.strictObject({ id, kind: classificationQueueKind })),
  trace_id: id.nullable(),
})
export type ClassificationDayResponse = z.infer<typeof classificationDayResponseSchema>

/**
 * `GET /classification/person-day?person=&date=` or `?person=&period=`
 * (spec §4): exactly one of the two — a day answers one row, a period answers
 * the month with its `total_row_count` (INV-9). The read returns CURRENT rows
 * (`superseded_at IS NULL`, PD-347) unless `include_superseded` is true, which adds the
 * superseded evidence rows for an audit view.
 */
export const personDayQuerySchema = z
  .strictObject({
    person: id,
    date: dateString.optional(),
    period: periodString.optional(),
    /**
     * false (default): current rows only; true: append the superseded evidence rows.
     * PD-294: a URL carries only strings, so an HTTP query parameter coerces here — the
     * same preprocessor `gridQuerySchema.exceptions_only` uses.
     */
    include_superseded: z.preprocess(
      (v) =>
        v === undefined
          ? undefined
          : v === 'true' || v === '1'
            ? true
            : v === 'false' || v === '0'
              ? false
              : v,
      z.boolean().default(false),
    ),
  })
  .superRefine((query, ctx) => {
    if ((query.date === undefined) === (query.period === undefined)) {
      ctx.addIssue({
        code: 'custom',
        message: 'exactly one of date (yyyy-MM-dd) or period (yyyy-MM)',
      })
    }
  })
export type PersonDayQuery = z.infer<typeof personDayQuerySchema>
export const personDayResponseSchema = z.strictObject({
  rows: z.array(personDayClassificationRowSchema),
  total_row_count: z.int().nonnegative(),
})
export type PersonDayResponse = z.infer<typeof personDayResponseSchema>

/**
 * `GET /classification/summary?department=&period=` (also `?contract=`, `?site=`).
 * Computed server-side over the FULL set, stating its row count (INV-9): T-1's
 * totals row and T-4 read this and never sum the rendered rows themselves.
 */
export const classificationSummaryQuerySchema = z
  .strictObject({
    department: id.optional(),
    contract: id.optional(),
    site: id.optional(),
    period: periodString,
  })
  .superRefine((query, ctx) => {
    const scopes = [query.department, query.contract, query.site].filter(
      (scope) => scope !== undefined,
    )
    if (scopes.length !== 1) {
      ctx.addIssue({
        code: 'custom',
        message: 'exactly one of department, contract or site',
      })
    }
  })
export type ClassificationSummaryQuery = z.infer<typeof classificationSummaryQuerySchema>

/** Per contract: the six buckets and the qualifying-day count (spec §4). */
export const classificationSummaryBucketsSchema = z.strictObject({
  actual: bucketAmountSchema,
  basic: bucketAmountSchema,
  overtime_authorised: bucketAmountSchema,
  overtime_unauthorised: bucketAmountSchema,
  rest_day: bucketAmountSchema,
  holiday: bucketAmountSchema,
  ph_allowance: bucketAmountSchema,
  qualifying_days: z.int().nonnegative(),
})
export type ClassificationSummaryBuckets = z.infer<typeof classificationSummaryBucketsSchema>

export const classificationSummaryRowSchema = classificationSummaryBucketsSchema.extend({
  employment_contract_id: id,
  person_id: id,
})
export type ClassificationSummaryRow = z.infer<typeof classificationSummaryRowSchema>

export const classificationSummaryResponseSchema = z.strictObject({
  rows: z.array(classificationSummaryRowSchema),
  totals: classificationSummaryBucketsSchema,
  total_row_count: z.int().nonnegative(),
  coverage: classificationCoverageSchema,
})
export type ClassificationSummaryResponse = z.infer<typeof classificationSummaryResponseSchema>

/**
 * `POST /classification/midnight-ph/{queue_item_id}/decide` (spec §4). The reason
 * is MANDATORY — 422 without it — and the item must be open and the period
 * unlocked (409 otherwise). Audited as sensitive.
 */
export const decideMidnightPhInputSchema = z.strictObject({
  chosen_source: midnightSplitSource,
  reason_code_id: id,
  note: z.string().max(1000).nullable().default(null),
})
export type DecideMidnightPhInput = z.infer<typeof decideMidnightPhInputSchema>
export const decideMidnightPhResponseSchema = z.strictObject({
  decision: midnightPhDecisionRowSchema,
  day_classification: dayClassificationRowSchema,
})
export type DecideMidnightPhResponse = z.infer<typeof decideMidnightPhResponseSchema>

/** `GET /classification/runs?scope=&period=` · `GET /classification/runs/{id}`. */
export const classificationRunsQuerySchema = z.strictObject({
  scope: classificationRunScopeKind.optional(),
  period: periodString.optional(),
})
export type ClassificationRunsQuery = z.infer<typeof classificationRunsQuerySchema>
export const classificationRunsResponseSchema = z.strictObject({
  rows: z.array(classificationRunRowSchema),
  total_row_count: z.int().nonnegative(),
})
export type ClassificationRunsResponse = z.infer<typeof classificationRunsResponseSchema>
