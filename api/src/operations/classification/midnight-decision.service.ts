import { z } from 'zod'
import { ulid } from 'ulid'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  bucketDistributionSchema,
  dayClassificationRowSchema,
  decideMidnightPhInputSchema,
  firstPassResultSchema,
  midnightPhDecisionRowSchema,
  midnightSplitSource,
  QUEUE_KIND_LABEL_AR,
  weightedHoursDeltaSchema,
  type BucketDistribution,
  type DayClassificationRow,
  type DecideMidnightPhInput,
  type DecideMidnightPhResponse,
  type FirstPassResult,
  type MidnightPhDecisionRow,
  type MidnightSplitSource,
  type QueueKind,
  type WeightedHoursDelta,
} from '@tajwal/contracts'
import { createAuditWriter } from '../../kernel/audit/index.js'
import { queueItemSubject } from '../attendance/queues/subject-label.js'
import type { WriteContext } from '../../platform/db/repository.js'
import { inTransaction, type Tx } from '../../platform/db/tx.js'
import { findFrozenPeriods, frozenPeriodError } from '../../platform/periods/frozen-periods.js'
import { publishAttendanceSheetChange } from '../attendance/index.js'

/**
 * P4-T05 — the midnight/PH decision writer (`POST
 * /classification/midnight-ph/{item}/decide`'s service half; the route, the 422 pipe and the
 * controller context are P4-T10).
 *
 * ONE ATOMIC TRANSACTION (`inTransaction`: joins an ambient transaction when one is present,
 * opens one otherwise). It resolves the CALLER's legal entity first and locks the addressed
 * `review_queue_item` FOR UPDATE bound on `(id, legal_entity_id)`, requires a
 * `midnight_ph_choice` that is not yet `resolved`, loads the day row through the item's own
 * `{attendance_record_id}` subject, lands it and every other relation on the CALLER'S
 * `legal_entity_id` (never a bare id, and never the addressed row's own — the `findPunchById`
 * defect class), stamps the previous current decision superseded (append-only, PD-348), INSERTS
 * the new current decision, applies the chosen distribution to `day_classification`, resolves
 * the item as `candidate_chosen`, and writes the sensitive audit event — the row and its audit
 * commit or roll back together.
 *
 * NO IMPORT OF THE BARREL (the classification/index -> midnight-decision.service -> index
 * cycle). The local structural types below mirror the barrel's `ClassificationPricer` /
 * `MidnightPhPricingInput`; `index.ts`'s factory return type is the compatibility check.
 *
 * THE APPEND-ONLY SUPERSESSION (PD-348, 0402): the application role's UPDATE on
 * `midnight_ph_decision` is COLUMN-LEVEL on `superseded_at`/`superseded_by` alone, so only the
 * lifecycle stamp moves; every decided field on the old row stays as evidence. The replacement
 * names the NEW queue item and its deferred composite FK is checked at COMMIT, when the new row
 * exists.
 */

/** The barrel's `ClassificationPricer`, declared locally (no barrel import). */
export type MidnightPhPricerShape = {
  priceMidnightPhChoice(input: MidnightPhPricingInputShape): Promise<unknown | null>
}

/** The barrel's `MidnightPhPricingInput`, declared locally. */
export type MidnightPhPricingInputShape = {
  firstPass: FirstPassResult
  computedOvertimeFirst: BucketDistribution
  computedBasicFirst: BucketDistribution
  weightedHoursDelta: WeightedHoursDelta
}

/**
 * The decision writer's context: the shared `WriteContext`, plus the caller's legal entity when
 * T10's controller supplies it. Declared locally (the barrel is not imported) and OPTIONAL so
 * every existing in-process fixture built against the base `WriteContext` keeps compiling.
 *
 * THE CALLER'S ENTITY IS NEVER INFERRED FROM THE ROW BEING ADDRESSED. The first locking SELECT
 * is bound on `(id, legal_entity_id)`, so a foreign or unknown id is an indistinguishable
 * no-row; a plain fixture that predates `legalEntityId` falls back to the transaction's
 * `default_legal_entity_id()`, which is the same entity every fixture seeds into.
 */
export type MidnightPhDecisionContext = WriteContext & { legalEntityId?: string }

/** The decision service's shape, structurally identical to the barrel's public interface. */
export type MidnightPhDecisionServiceShape = {
  decide(
    queueItemId: string,
    input: DecideMidnightPhInput,
    ctx: MidnightPhDecisionContext,
  ): Promise<DecideMidnightPhResponse>
}

/** The barrel's `PeriodLock`, declared locally (spec §2.9; `NeverLocked` ships in phase 4). */
export type MidnightPhPeriodLockShape = {
  isLocked(contractId: string, entryDate: string): Promise<boolean>
}

export type MidnightPhDecisionDependencies = {
  pricer: MidnightPhPricerShape
  periodLock: MidnightPhPeriodLockShape
}

type ChoiceSnapshot = {
  firstPass: FirstPassResult
  computedOvertimeFirst: BucketDistribution
  computedBasicFirst: BucketDistribution
  weightedHoursDelta: WeightedHoursDelta
  defaultSource: MidnightSplitSource
}

type QueueItemRow = {
  id: string
  legal_entity_id: string
  kind: string
  subject_ref: Record<string, unknown>
  evidence: Record<string, unknown> | null
  person_name_ar: string | null
  entry_date: string | null
  entry_date_label: string | null
  department_name_ar: string | null
  period: string | null
}

type DayRow = {
  id: string
  legal_entity_id: string
  attendance_record_id: string
  employment_contract_id: string
  person_id: string
  entry_date: string
  roster_seconds: number | null
  roster_day_kind: DayClassificationRow['roster_day_kind']
  actual_seconds: number
  basic_seconds: number
  overtime_seconds: number
  rest_day_seconds: number
  holiday_seconds: number
  ph_allowance_seconds: number
  authorised_overtime_seconds: number
  unauthorised_overtime_seconds: number
  midnight_split_applied: boolean
  midnight_split_source: MidnightSplitSource | null
  rule_set_id: string
  rule_set_version: number
  trace_id: string | null
  classification_source: DayClassificationRow['classification_source']
  standard_day_applied: boolean
  qualifies_as_worked_day: boolean
  resolved_multipliers: unknown
  midnight_decision_id: string | null
  input_hash: string
  computed_at: Date
  computed_by_run_id: string
  classifier_version: number | null
}

type DecisionRow = {
  id: string
  legal_entity_id: string
  day_classification_id: string
  review_item_id: string
  first_pass: unknown
  computed_overtime_first: unknown
  computed_basic_first: unknown
  weighted_hours_delta: unknown
  priced_delta: unknown
  default_source: MidnightSplitSource
  chosen_source: MidnightSplitSource
  decided_by: string
  decided_at: Date
  reason_code_id: string
  note: string | null
  superseded_at: Date | null
  superseded_by: string | null
}

const DAY_COLUMNS = `
  dc.id, dc.legal_entity_id, dc.attendance_record_id, dc.employment_contract_id, dc.person_id,
  dc.entry_date, dc.roster_seconds, dc.roster_day_kind, dc.actual_seconds, dc.basic_seconds,
  dc.overtime_seconds, dc.rest_day_seconds, dc.holiday_seconds, dc.ph_allowance_seconds,
  dc.authorised_overtime_seconds, dc.unauthorised_overtime_seconds, dc.midnight_split_applied,
  dc.midnight_split_source, dc.rule_set_id, dc.rule_set_version, dc.trace_id,
  dc.classification_source, dc.standard_day_applied, dc.qualifies_as_worked_day,
  dc.resolved_multipliers, dc.midnight_decision_id, dc.input_hash, dc.computed_at,
  dc.computed_by_run_id, dc.classifier_version
`

const DECISION_COLUMNS = `
  id, legal_entity_id, day_classification_id, review_item_id, first_pass,
  computed_overtime_first, computed_basic_first, weighted_hours_delta, priced_delta,
  default_source, chosen_source, decided_by, decided_at, reason_code_id, note,
  superseded_at, superseded_by
`

/**
 * The queue item's payload (spec §2.3), exactly as T-7 reads it: the stored first pass, both
 * distributions, the weighted-hours delta and the default. NON-strict on purpose — T09's runner
 * may carry extra keys (the T-7 fixture carries `locked`) — but every required member is
 * schema-validated, never cast. When this shape is absent (the owned audit fixture seeds `{}`)
 * the decision snapshot is reconstructed from the existing day row instead of fabricated.
 */
const choiceEvidenceSchema = z.object({
  first_pass: firstPassResultSchema,
  computed_overtime_first: bucketDistributionSchema,
  computed_basic_first: bucketDistributionSchema,
  weighted_hours_delta: weightedHoursDeltaSchema,
  default_source: midnightSplitSource,
})

export function buildMidnightPhDecisionService(
  deps: MidnightPhDecisionDependencies,
): MidnightPhDecisionServiceShape {
  return {
    async decide(
      queueItemId: string,
      input: DecideMidnightPhInput,
      ctx: MidnightPhDecisionContext,
    ): Promise<DecideMidnightPhResponse> {
      // The service is a domain boundary, not only a controller helper: the audit fixture and
      // any in-process caller go through the same validation the 422 pipe applies.
      const parsed = decideMidnightPhInputSchema.parse(input)

      return inTransaction(async (tx) => {
        // Resolve the CALLER's entity BEFORE reading the item, and bind it into the first
        // locking SELECT: a T10 request from entity B naming entity A's item is a no-row, never
        // a write performed in A because the addressed row said so.
        const legalEntityId = await resolveCallerLegalEntity(tx, ctx)
        const item = await lockQueueItem(tx, queueItemId, legalEntityId)
        if (!item) throw new Error(`review_queue_item ${queueItemId} does not exist`)

        // A wrong-kind or already-settled item is a DOMAIN conflict (409), never a silent
        // overwrite: «a settled choice cannot be decided again in place» (spec §4, PD-348).
        if (item.kind !== 'midnight_ph_choice') {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.DatedRowStarted,
            status: 409,
            messageAr: `عنصر المراجعة ${queueItemSubject(item)} من النوع "${QUEUE_KIND_LABEL_AR[item.kind as QueueKind]}" وليس ${QUEUE_KIND_LABEL_AR.midnight_ph_choice}`,
            messageEn:
              `the review item ${queueItemSubject(item)} has kind '${item.kind}', not 'midnight_ph_choice' ` +
              '— it does not carry a decision this route can settle',
            details: { queue_item_id: item.id, kind: item.kind },
          })
        }
        if (item.status === 'resolved') {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.DatedRowStarted,
            status: 409,
            messageAr: `عنصر المراجعة ${queueItemSubject(item)} محلول بالفعل — لا يمكن قرار خيار جديد عليه`,
            messageEn:
              `the review item ${queueItemSubject(item)} is already resolved — a settled choice cannot be ` +
              'decided again in place (PD-348); open a new item to supersede it',
            details: { queue_item_id: item.id, status: item.status },
          })
        }

        const attendanceRecordId = readAttendanceRecordId(item)
        const day = await lockDay(tx, attendanceRecordId, legalEntityId)
        if (!day) {
          throw new Error(
            `day_classification for attendance_record ${attendanceRecordId} does not exist in ` +
              `legal_entity ${legalEntityId}`,
          )
        }

        // Classification freshness (30 Sep 2026): a proposed month answers with the
        // actionable PeriodProposed refusal. Closed months retain this route's existing
        // DatedRowStarted response below.
        const [frozen] = await findFrozenPeriods(tx, {
          contractIds: [day.employment_contract_id],
          from: day.entry_date,
          to: day.entry_date,
        })
        if (frozen?.status === 'proposed') throw frozenPeriodError(frozen)

        // The documented precondition (spec §4): a LOCKED contract-day cannot take a decision.
        // Phase 4 ships `NeverLocked`; phase 5 replaces it over `accounting_period`. Checked
        // after the day is locked and before any write, so a locked day changes nothing.
        if (await deps.periodLock.isLocked(day.employment_contract_id, day.entry_date)) {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.DatedRowStarted,
            status: 409,
            messageAr:
              `الفترة المحاسبية لسجل الدوام المحدد في ${day.entry_date} مقفلة ` +
              '— لا يمكن تطبيق قرار الانقسام',
            messageEn:
              `the accounting period covering contract ${day.employment_contract_id} on ` +
              `${day.entry_date} is locked — a midnight/PH decision cannot be applied to it`,
            details: {
              queue_item_id: item.id,
              employment_contract_id: day.employment_contract_id,
              entry_date: day.entry_date,
            },
          })
        }

        await assertReasonCodeResolves(tx, parsed.reason_code_id, legalEntityId)

        const prior = await lockCurrentDecision(tx, day.id, legalEntityId)
        const snapshot = readChoiceSnapshot(item.evidence, day)
        const chosen =
          parsed.chosen_source === 'overtime_first'
            ? snapshot.computedOvertimeFirst
            : snapshot.computedBasicFirst

        const newDecisionId = ulid()
        const decidedAt = new Date()

        // PD-348: stamp the CURRENT row first — the partial unique index allows exactly one
        // current row per day, so the replacement INSERT must follow the stamp. The deferred
        // composite FK validates `superseded_by` at COMMIT, when the new row exists.
        if (prior) {
          await tx.query(
            `UPDATE midnight_ph_decision
                SET superseded_at = now(), superseded_by = $2
              WHERE id = $1 AND day_classification_id = $3 AND legal_entity_id = $4`,
            [prior.id, newDecisionId, day.id, legalEntityId],
          )
        }

        const pricedDelta = await deps.pricer.priceMidnightPhChoice({
          firstPass: snapshot.firstPass,
          computedOvertimeFirst: snapshot.computedOvertimeFirst,
          computedBasicFirst: snapshot.computedBasicFirst,
          weightedHoursDelta: snapshot.weightedHoursDelta,
        })

        await tx.query(
          `INSERT INTO midnight_ph_decision
             (id, legal_entity_id, day_classification_id, review_item_id, first_pass,
              computed_overtime_first, computed_basic_first, weighted_hours_delta, priced_delta,
              default_source, chosen_source, decided_by, decided_at, reason_code_id, note)
           VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::jsonb, $8::jsonb, $9::jsonb,
                   $10, $11, $12, $13, $14, $15)`,
          [
            newDecisionId,
            legalEntityId,
            day.id,
            item.id,
            JSON.stringify(snapshot.firstPass),
            JSON.stringify(snapshot.computedOvertimeFirst),
            JSON.stringify(snapshot.computedBasicFirst),
            JSON.stringify(snapshot.weightedHoursDelta),
            pricedDelta === null || pricedDelta === undefined ? null : JSON.stringify(pricedDelta),
            snapshot.defaultSource,
            parsed.chosen_source,
            ctx.actorId,
            decidedAt,
            parsed.reason_code_id,
            parsed.note,
          ],
        )

        // Apply the chosen distribution. The authorised/unauthorised halves are kept coherent
        // with the new overtime WITHOUT re-deriving the T06 policy (which does not exist yet):
        // the existing authorised seconds are preserved up to the new overtime ceiling and the
        // remainder is unauthorised, so `authorised + unauthorised = overtime` holds and no
        // CHECK is violated. T06 re-derives the split when it lands.
        const authorised = Math.min(day.authorised_overtime_seconds, chosen.overtime)
        const unauthorised = chosen.overtime - authorised
        await tx.query(
          `UPDATE day_classification
              SET basic_seconds = $3,
                  overtime_seconds = $4,
                  rest_day_seconds = $5,
                  holiday_seconds = $6,
                  authorised_overtime_seconds = $7,
                  unauthorised_overtime_seconds = $8,
                  midnight_split_applied = true,
                  midnight_split_source = $9,
                  midnight_decision_id = $10
            WHERE id = $1 AND legal_entity_id = $2`,
          [
            day.id,
            legalEntityId,
            chosen.basic,
            chosen.overtime,
            chosen.restDay,
            chosen.holiday,
            authorised,
            unauthorised,
            parsed.chosen_source,
            newDecisionId,
          ],
        )

        // `resolution_ref = {candidate_key: chosen_source}` — the selected candidate, per the
        // brief and PRD §5.4.3's «recorded with a reason». The item is resolved, never edited.
        await tx.query(
          `UPDATE review_queue_item
              SET status = 'resolved',
                  resolution_kind = 'candidate_chosen',
                  resolution_ref = $2::jsonb,
                  resolution_note = $3,
                  resolved_by = $4,
                  resolved_at = now(),
                  reason_code_id = $5
            WHERE id = $1 AND legal_entity_id = $6`,
          [
            item.id,
            JSON.stringify({ candidate_key: parsed.chosen_source }),
            parsed.note,
            ctx.actorId,
            parsed.reason_code_id,
            legalEntityId,
          ],
        )

        const decision = mapDecision(
          requireRow(await selectDecisionRow(tx, newDecisionId, legalEntityId), newDecisionId),
        )
        const priorMapped = prior ? mapDecision(prior) : null

        await createAuditWriter().write({
          actorId: ctx.actorId,
          // The decision belongs to the locked day, even when the actor is a system identity.
          legalEntityId: day.legal_entity_id,
          actorRole: ctx.actorRole,
          realm: ctx.realm,
          entityType: 'midnight_ph_decision',
          entityId: newDecisionId,
          action: 'update',
          before: priorMapped,
          after: decision,
          reason: ctx.reason ?? null,
          reasonCodeId: parsed.reason_code_id,
          ip: ctx.ip ?? null,
          station: ctx.station ?? null,
          requestId: ctx.requestId,
        })

        const dayAfter = mapDay(requireRow(await selectDayRow(tx, day.id, legalEntityId), day.id))

        await publishAttendanceSheetChange({
          tx,
          legalEntityId,
          attendanceRecordIds: [attendanceRecordId],
          actorId: ctx.actorId,
          source: 'user',
          reasonCodeId: parsed.reason_code_id,
        })

        return {
          decision,
          day_classification: dayAfter,
        }
      })
    },
  }
}

/** The item's subject is `{attendance_record_id}` (queue.ts:149) — never any other key. */
function readAttendanceRecordId(item: QueueItemRow): string {
  const value = item.subject_ref['attendance_record_id']
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(
      `review_queue_item ${item.id} subject_ref carries no attendance_record_id — a ` +
        'midnight_ph_choice item is about one attendance record and nothing else',
    )
  }
  return value
}

/**
 * The CALLER-scoped first locking read: `WHERE id = $1 AND legal_entity_id = $2`. A row that
 * exists in another entity comes back as no row — indistinguishable from a genuinely missing
 * id — so the service never performs entity A's write because entity B named A's item.
 */
async function lockQueueItem(
  tx: Tx,
  queueItemId: string,
  legalEntityId: string,
): Promise<(QueueItemRow & { status: string }) | null> {
  const { rows } = await tx.query<QueueItemRow & { status: string }>(
    `SELECT q.id, q.legal_entity_id, q.kind, q.subject_ref, q.status, q.evidence,
            person.name_ar AS person_name_ar,
            ar.entry_date::text AS entry_date,
            to_char(ar.entry_date, 'DD/MM/YYYY') AS entry_date_label,
            department.name_ar AS department_name_ar, q.period
       FROM review_queue_item q
       LEFT JOIN attendance_record ar ON ar.id = q.subject_ref->>'attendance_record_id'
       LEFT JOIN person ON person.id = COALESCE(q.person_id, ar.person_id)
       LEFT JOIN department ON department.id = COALESCE(q.department_id, ar.department_id)
      WHERE q.id = $1 AND q.legal_entity_id = $2
      FOR UPDATE OF q`,
    [queueItemId, legalEntityId],
  )
  return rows[0] ?? null
}

/**
 * The caller's legal entity, resolved BEFORE the addressed row is read. T10's controller passes
 * it on the context; an in-process fixture whose plain `WriteContext` predates that field
 * resolves the transaction's `default_legal_entity_id()` — the entity every fixture seeds into.
 */
async function resolveCallerLegalEntity(tx: Tx, ctx: MidnightPhDecisionContext): Promise<string> {
  const supplied = ctx.legalEntityId
  if (typeof supplied === 'string' && supplied.length > 0) return supplied

  const { rows } = await tx.query<{ legal_entity_id: string }>(
    'SELECT default_legal_entity_id() AS legal_entity_id',
  )
  const fallback = rows[0]?.legal_entity_id
  if (!fallback) {
    throw new Error('midnight-ph decide: default_legal_entity_id() returned no row')
  }
  return fallback
}

/**
 * Load and lock the day row THROUGH the item's own legal entity, joined to its attendance
 * record in the same entity: a row that exists in another legal entity is «no row», never a
 * cross-entity join merely because an id matches.
 */
async function lockDay(tx: Tx, attendanceRecordId: string, legalEntityId: string): Promise<DayRow | null> {
  const { rows } = await tx.query<DayRow>(
    `SELECT ${DAY_COLUMNS}
       FROM day_classification dc
       JOIN attendance_record ar ON ar.id = dc.attendance_record_id
      WHERE dc.attendance_record_id = $1
        AND dc.legal_entity_id = $2
        AND ar.legal_entity_id = $2
      FOR UPDATE OF dc`,
    [attendanceRecordId, legalEntityId],
  )
  return rows[0] ?? null
}

async function selectDayRow(tx: Tx, dayId: string, legalEntityId: string): Promise<DayRow | null> {
  const { rows } = await tx.query<DayRow>(
    `SELECT ${DAY_COLUMNS}
       FROM day_classification dc
      WHERE dc.id = $1 AND dc.legal_entity_id = $2`,
    [dayId, legalEntityId],
  )
  return rows[0] ?? null
}

async function lockCurrentDecision(
  tx: Tx,
  dayClassificationId: string,
  legalEntityId: string,
): Promise<DecisionRow | null> {
  const { rows } = await tx.query<DecisionRow>(
    `SELECT ${DECISION_COLUMNS}
       FROM midnight_ph_decision
      WHERE day_classification_id = $1 AND legal_entity_id = $2 AND superseded_at IS NULL
      FOR UPDATE`,
    [dayClassificationId, legalEntityId],
  )
  return rows[0] ?? null
}

async function selectDecisionRow(
  tx: Tx,
  decisionId: string,
  legalEntityId: string,
): Promise<DecisionRow | null> {
  const { rows } = await tx.query<DecisionRow>(
    `SELECT ${DECISION_COLUMNS} FROM midnight_ph_decision WHERE id = $1 AND legal_entity_id = $2`,
    [decisionId, legalEntityId],
  )
  return rows[0] ?? null
}

/** The reason is required (422) and must resolve in the SAME legal entity (no cross-entity FK). */
async function assertReasonCodeResolves(
  tx: Tx,
  reasonCodeId: string,
  legalEntityId: string,
): Promise<void> {
  const { rows } = await tx.query<{ id: string }>(
    'SELECT id FROM reason_code WHERE id = $1 AND legal_entity_id = $2',
    [reasonCodeId, legalEntityId],
  )
  if (rows[0]) return
  throw new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr: 'رمز السبب غير موجود في الكيان القانوني نفسه',
    messageEn: 'reason_code_id does not resolve in the queue item’s legal entity',
    details: { reason_code_id: reasonCodeId, legal_entity_id: legalEntityId },
  })
}

/**
 * A non-empty `evidence` that fails the choice-payload schema is CORRUPT, not absent: it may be
 * a partial T09 write or a payload whose candidate distributions do not add up. Deciding it as a
 * zero-delta copy of the current day would store a fabricated choice, so it is refused instead.
 */
export class MidnightPhEvidenceCorruptionError extends Error {
  constructor(detail: string) {
    super(`midnight_ph_choice evidence is not a valid choice payload: ${detail}`)
    this.name = 'MidnightPhEvidenceCorruptionError'
  }
}

/**
 * The decision snapshot. The normal T09-produced item carries the complete choice payload in
 * `evidence`; the owned audit fixture deliberately seeds `{}` (and the DDL's NOT NULL DEFAULT
 * makes null unreachable). ONLY that exact absence shape falls back to the EXISTING day row —
 * the first pass is the row's own continuity-checked buckets, both distributions coincide with
 * it, the default is the row's recorded split source and the weighted delta is `'0'`. Any
 * non-empty evidence is schema-validated and BOTH candidate distributions must satisfy the
 * continuity identity, so a corrupt candidate is never stored even when the chosen one would
 * satisfy the DB check.
 */
function readChoiceSnapshot(evidence: Record<string, unknown> | null, day: DayRow): ChoiceSnapshot {
  if (evidence === null || Object.keys(evidence).length === 0) {
    return snapshotFromDay(day)
  }

  const parsed = choiceEvidenceSchema.safeParse(evidence)
  if (!parsed.success) {
    throw new MidnightPhEvidenceCorruptionError(parsed.error.message)
  }

  const snapshot: ChoiceSnapshot = {
    firstPass: parsed.data.first_pass,
    computedOvertimeFirst: parsed.data.computed_overtime_first,
    computedBasicFirst: parsed.data.computed_basic_first,
    weightedHoursDelta: parsed.data.weighted_hours_delta,
    defaultSource: parsed.data.default_source,
  }
  assertCandidateContinuity(
    'computed_overtime_first',
    snapshot.computedOvertimeFirst,
    snapshot.firstPass.actualSeconds,
  )
  assertCandidateContinuity(
    'computed_basic_first',
    snapshot.computedBasicFirst,
    snapshot.firstPass.actualSeconds,
  )
  return snapshot
}

/** The legacy/test absence shape: a valid snapshot built from the day row, schema-checked. */
function snapshotFromDay(day: DayRow): ChoiceSnapshot {
  const firstPass = firstPassResultSchema.parse({
    actualSeconds: day.actual_seconds,
    buckets: {
      basic: day.basic_seconds,
      overtime: day.overtime_seconds,
      restDay: day.rest_day_seconds,
      holiday: day.holiday_seconds,
      phAllowance: day.ph_allowance_seconds,
    },
  })
  const distribution = bucketDistributionSchema.parse(firstPass.buckets)
  const snapshot: ChoiceSnapshot = {
    firstPass,
    computedOvertimeFirst: { ...distribution },
    computedBasicFirst: { ...distribution },
    weightedHoursDelta: weightedHoursDeltaSchema.parse({ overtime_first: '0', basic_first: '0' }),
    defaultSource: day.midnight_split_source ?? 'overtime_first',
  }
  assertCandidateContinuity(
    'computed_overtime_first',
    snapshot.computedOvertimeFirst,
    snapshot.firstPass.actualSeconds,
  )
  assertCandidateContinuity(
    'computed_basic_first',
    snapshot.computedBasicFirst,
    snapshot.firstPass.actualSeconds,
  )
  return snapshot
}

/** `phAllowance` stays outside the identity — it is an allowance input, not a slice of the day. */
function assertCandidateContinuity(
  name: string,
  distribution: BucketDistribution,
  actualSeconds: number,
): void {
  const sum = distribution.basic + distribution.overtime + distribution.restDay + distribution.holiday
  if (sum !== actualSeconds) {
    throw new MidnightPhEvidenceCorruptionError(
      `${name} buckets sum to ${sum} but firstPass.actualSeconds is ${actualSeconds} (PRD-INV-1)`,
    )
  }
}

function mapDecision(row: DecisionRow): MidnightPhDecisionRow {
  return midnightPhDecisionRowSchema.parse({
    id: row.id,
    legal_entity_id: row.legal_entity_id,
    day_classification_id: row.day_classification_id,
    review_item_id: row.review_item_id,
    first_pass: row.first_pass,
    computed_overtime_first: row.computed_overtime_first,
    computed_basic_first: row.computed_basic_first,
    weighted_hours_delta: row.weighted_hours_delta,
    priced_delta: row.priced_delta ?? null,
    default_source: row.default_source,
    chosen_source: row.chosen_source,
    decided_by: row.decided_by,
    decided_at: row.decided_at.toISOString(),
    reason_code_id: row.reason_code_id,
    note: row.note,
    superseded_at: row.superseded_at ? row.superseded_at.toISOString() : null,
    superseded_by: row.superseded_by,
  })
}

function mapDay(row: DayRow): DayClassificationRow {
  return dayClassificationRowSchema.parse({
    id: row.id,
    legal_entity_id: row.legal_entity_id,
    attendance_record_id: row.attendance_record_id,
    employment_contract_id: row.employment_contract_id,
    person_id: row.person_id,
    entry_date: row.entry_date,
    roster_seconds: row.roster_seconds,
    roster_day_kind: row.roster_day_kind,
    actual_seconds: row.actual_seconds,
    basic_seconds: row.basic_seconds,
    overtime_seconds: row.overtime_seconds,
    rest_day_seconds: row.rest_day_seconds,
    holiday_seconds: row.holiday_seconds,
    ph_allowance_seconds: row.ph_allowance_seconds,
    authorised_overtime_seconds: row.authorised_overtime_seconds,
    unauthorised_overtime_seconds: row.unauthorised_overtime_seconds,
    midnight_split_applied: row.midnight_split_applied,
    midnight_split_source: row.midnight_split_source,
    rule_set_id: row.rule_set_id,
    rule_set_version: row.rule_set_version,
    trace_id: row.trace_id,
    classification_source: row.classification_source,
    standard_day_applied: row.standard_day_applied,
    qualifies_as_worked_day: row.qualifies_as_worked_day,
    resolved_multipliers: row.resolved_multipliers,
    midnight_decision_id: row.midnight_decision_id,
    input_hash: row.input_hash,
    computed_at: row.computed_at.toISOString(),
    computed_by_run_id: row.computed_by_run_id,
    classifier_version: row.classifier_version,
  })
}

function requireRow<T>(row: T | null | undefined, id: string): T {
  if (!row) throw new Error(`midnight-ph decide: no row ${id} after write`)
  return row
}
