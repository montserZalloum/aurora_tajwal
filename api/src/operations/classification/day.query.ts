import {
  CLASSIFICATION_QUEUE_KINDS,
  classificationDayResponseSchema,
  dayClassificationRowSchema,
  personDayClassificationRowSchema,
  personDayResponseSchema,
  type ClassificationDayResponse,
  type ClassificationQueueKind,
  type DayClassificationRow,
  type PersonDayClassificationRow,
  type PersonDayQuery,
  type PersonDayResponse,
} from '@tajwal/contracts'
import type { ScopeContext } from '../../kernel/iam/index.js'
import { scoped } from '../../kernel/iam/index.js'
import { appPool } from '../../platform/db/pool.js'

/**
 * P4-FIX-08 — the classification module's DAY and PERSON-DAY reads (phase-4 spec §4).
 *
 * `GET /classification/day?record=` and `GET /classification/person-day?person=&date=|period=`
 * were published as contracts (P4-T02) with no route in front of them. This module is the
 * scoped database side of both; `classification.controller.ts` is the thin HTTP edge that
 * turns its missing-row error into the indistinguishable 404 envelope.
 *
 * THREE RULES SHAPE EVERY QUERY HERE.
 *
 *   **`scoped()` APPENDS ITS PREDICATE.** It always adds `AND legal_entity_id IN (…)` at the
 *   END of the text, so a query that needs `ORDER BY` wraps the scoped SELECT as a subquery
 *   and orders outside it — the same shape `summary.query.ts` documents. A bare `ORDER BY`
 *   after the scoped text is invalid SQL, not a style choice.
 *
 *   **DATES AND TIMESTAMPS ARE CAST TO THE CONTRACT'S TEXT.** `entry_date` crosses the wire as
 *   `yyyy-MM-dd` (`dateString`) and `computed_at`/`superseded_at` as text, so `to_char` and
 *   `::text` do the rendering once, at the source, instead of leaking the driver's `Date`
 *   rendering into a Zod parse that refuses it.
 *
 *   **THE DRIVER'S ROWS ARE VALIDATED, NEVER RETURNED.** Both paths end in the published
 *   strict row schemas (`dayClassificationRowSchema` /
 *   `personDayClassificationRowSchema`); a column that drifts from the contract is a named
 *   parse failure here, not a shape the client discovers at render time.
 *
 * No barrel import (the `day.query.ts -> index.ts` cycle); the barrel's factory return types
 * are the compatibility check, exactly as `summary.query.ts` does it.
 */

/** Structurally identical to the barrel's public `ClassificationDayService`. */
export type ClassificationDayServiceShape = {
  day(ctx: ScopeContext, recordId: string): Promise<ClassificationDayResponse>
}

/** Structurally identical to the barrel's public `ClassificationPersonDayService`. */
export type ClassificationPersonDayServiceShape = {
  personDay(ctx: ScopeContext, query: PersonDayQuery): Promise<PersonDayResponse>
}

/** Every `day_classification` column the contract names, in the order the row schema reads. */
const DAY_COLUMNS = `
  id, legal_entity_id, attendance_record_id, employment_contract_id, person_id,
  to_char(entry_date, 'YYYY-MM-DD') AS entry_date,
  roster_seconds, roster_day_kind, actual_seconds, basic_seconds, overtime_seconds,
  rest_day_seconds, holiday_seconds, ph_allowance_seconds, authorised_overtime_seconds,
  unauthorised_overtime_seconds, midnight_split_applied, midnight_split_source, rule_set_id,
  rule_set_version, trace_id, classification_source, standard_day_applied,
  qualifies_as_worked_day, resolved_multipliers, midnight_decision_id, input_hash,
  computed_at::text AS computed_at, computed_by_run_id, classifier_version
`

/** Every `person_day_classification` column the contract names. */
const PERSON_DAY_COLUMNS = `
  id, legal_entity_id, person_id, to_char(entry_date, 'YYYY-MM-DD') AS entry_date,
  total_actual_seconds, summed_contract_seconds, interval_union_seconds, overlap_seconds,
  EXISTS (SELECT 1 FROM review_queue_item rqi
           WHERE rqi.legal_entity_id = person_day_classification.legal_entity_id
             AND rqi.kind = 'cross_contract_overlap' AND rqi.status <> 'resolved'
             AND rqi.subject_ref->>'person_id' = person_day_classification.person_id
             AND rqi.subject_ref->>'entry_date' = person_day_classification.entry_date::text)
    AS cross_contract_overlap_open,
  COALESCE((SELECT (rqi.evidence->>'cross_date_overlap_seconds')::int
              FROM review_queue_item rqi
             WHERE rqi.legal_entity_id = person_day_classification.legal_entity_id
               AND rqi.kind = 'cross_contract_overlap' AND rqi.status <> 'resolved'
               AND rqi.subject_ref->>'person_id' = person_day_classification.person_id
               AND rqi.subject_ref->>'entry_date' = person_day_classification.entry_date::text
             ORDER BY rqi.id LIMIT 1), 0) AS cross_date_overlap_seconds,
  COALESCE((SELECT rqi.evidence->'cross_date_overlap_dates'
              FROM review_queue_item rqi
             WHERE rqi.legal_entity_id = person_day_classification.legal_entity_id
               AND rqi.kind = 'cross_contract_overlap' AND rqi.status <> 'resolved'
               AND rqi.subject_ref->>'person_id' = person_day_classification.person_id
               AND rqi.subject_ref->>'entry_date' = person_day_classification.entry_date::text
             ORDER BY rqi.id LIMIT 1), '[]'::jsonb) AS cross_date_overlap_dates,
  statutory_basic_seconds, statutory_overtime_seconds, contract_count,
  contributing_contract_ids, trace_id, concurrency_check_kind, over_16h, over_24h,
  statutory_day_seconds, computed_at::text AS computed_at, superseded_at::text AS superseded_at,
  superseded_by
`

/** The raw `day_classification` projection before the strict row schema parses it. */
type DayDbRow = Omit<DayClassificationRow, 'computed_at'> & { computed_at: string }

/** The raw `person_day_classification` projection before the strict row schema parses it. */
type PersonDayDbRow = Omit<PersonDayClassificationRow, 'computed_at'> & { computed_at: string }

export function buildClassificationDayService(): ClassificationDayServiceShape {
  return {
    async day(ctx: ScopeContext, recordId: string): Promise<ClassificationDayResponse> {
      const scopedDay = scoped(
        {
          text: `SELECT ${DAY_COLUMNS} FROM day_classification WHERE attendance_record_id = $1`,
          values: [recordId],
        },
        ctx,
        { legal_entity: 'legal_entity_id' },
      )
      const { rows } = await appPool().query<DayDbRow>(scopedDay.text, scopedDay.values)
      const row = rows[0]
      // A foreign entity's record and a missing id are the SAME absent row (the scope
      // predicate makes them indistinguishable before any row is read). The controller
      // turns this into the one 404 envelope.
      if (!row) {
        throw new Error(`day_classification for attendance_record ${recordId} does not exist`)
      }
      const dayClassification = dayClassificationRowSchema.parse(row)

      // Only the unresolved CLASSIFICATION queue items on THIS record: the wider phase-3
      // vocabulary never crosses the narrower classification response contract
      // (`classificationQueueKind`), and a resolved item is not open work.
      const scopedItems = scoped(
        {
          text: `SELECT id, kind FROM review_queue_item
                  WHERE status <> 'resolved'
                    AND kind = ANY($1::text[])
                    AND subject_ref ->> 'attendance_record_id' = $2`,
          values: [[...CLASSIFICATION_QUEUE_KINDS], recordId],
        },
        ctx,
        { legal_entity: 'legal_entity_id' },
      )
      const items = await appPool().query<{ id: string; kind: ClassificationQueueKind }>(
        `SELECT id, kind FROM (${scopedItems.text}) AS scoped_items ORDER BY id`,
        scopedItems.values,
      )

      return classificationDayResponseSchema.parse({
        day_classification: dayClassification,
        open_queue_items: items.rows.map((item) => ({ id: item.id, kind: item.kind })),
        trace_id: dayClassification.trace_id,
      })
    },
  }
}

export function buildPersonDayQueryService(): ClassificationPersonDayServiceShape {
  return {
    async personDay(ctx: ScopeContext, query: PersonDayQuery): Promise<PersonDayResponse> {
      // The contract's superRefine guarantees exactly one of date/period; the branch here
      // mirrors it so the two predicates never overlap.
      const isDate = query.date !== undefined
      const scopeValue = isDate ? query.date : query.period
      const datePredicate = isDate
        ? `entry_date = $2::date`
        : `to_char(entry_date, 'YYYY-MM') = $2`
      // PD-347: the default read is the CURRENT row only; `include_superseded=true` appends the
      // retained evidence for the audit view.
      const supersededPredicate =
        query.include_superseded === true ? '' : `AND superseded_at IS NULL`

      const scopedRows = scoped(
        {
          text: `SELECT ${PERSON_DAY_COLUMNS} FROM person_day_classification
                  WHERE person_id = $1
                    AND ${datePredicate}
                    ${supersededPredicate}`,
          values: [query.person, scopeValue],
        },
        ctx,
        { legal_entity: 'legal_entity_id' },
      )
      const { rows } = await appPool().query<PersonDayDbRow>(
        `SELECT * FROM (${scopedRows.text}) AS scoped_rows ORDER BY entry_date, id`,
        scopedRows.values,
      )

      const parsed: PersonDayClassificationRow[] = rows.map((row) =>
        personDayClassificationRowSchema.parse(row),
      )
      return personDayResponseSchema.parse({ rows: parsed, total_row_count: parsed.length })
    },
  }
}
