import {
  personDayClassificationRowSchema,
  type PersonDayClassificationRow,
} from '@tajwal/contracts'
import { ulid } from 'ulid'
import type { WriteContext } from '../../platform/db/repository.js'
import { inTransaction, type Tx } from '../../platform/db/tx.js'
import { raiseQueueItems } from '../attendance/cleaning/review-queue-writer.js'
import {
  legalEntityCodeById,
  openQueueItemId,
  queueItemSlaFor,
} from '../attendance/records/records-support.js'

/**
 * P4-T08 — the person-day compliance layer (spec §2.7–§2.8, FR-EMP-16, FR-ATT-9,
 * PRD §5.4.4–5.4.5).
 *
 * The per-contract rows hide the person: عتويل's two 8 h contracts are ZERO overtime
 * on each row and 16 h/day — 8 h of statutory overtime — once both are summed. This
 * pass is the ONLY place that sees every contract of the person for the day, so it is
 * also the authoritative re-evaluation of phase 3's `over_16h_person_day` /
 * `over_24h_person_day` alerts and the home of the same-instant overlap check.
 *
 * DEPENDENCY LAW. Nothing here prices: seconds are integers, there is no import from
 * `api/src/money/**`, and no `Money`/JOD/rounding token appears. `api/test/gates/p4/dependency-law.spec.ts`
 * scans this directory so that stays a gate, not a comment.
 *
 * ONE CURRENT ROW PER (legal_entity, person, date). Reclassification is append-only
 * evidence (PD-347): the previous CURRENT row is stamped `superseded_at`/`superseded_by`
 * and the replacement is INSERTed in the SAME transaction. Totals are never updated in
 * place, evidence is never deleted, and the partial unique index guarantees the pair can
 * coexist only because the old row falls out of it the instant it is stamped.
 *
 * THE QUEUE SEAM IS REUSED, NOT REPRODUCED. Openings go through phase 3's
 * `raiseQueueItems` (its `ON CONFLICT (legal_entity_id, kind, subject_key) WHERE status <>
 * 'resolved'` is the idempotency) with the SLA resolved by `queueItemSlaFor`, exactly as
 * `alerts.service.ts` does. The shared queue writer and audit writer are NOT edited; a
 * stale alert is closed by a scoped UPDATE that satisfies the 0302 resolution CHECKs.
 */

const OVER_16H_SECONDS = 16 * 3600
const OVER_24H_SECONDS = 24 * 3600

/** The barrel's `PersonDayClassificationInput`, declared locally (the barrel is not imported). */
export type PersonDayClassificationInputShape = {
  personId: string
  entryDate: string
  statutoryDaySeconds: number
}

/**
 * The service's context: the shared `WriteContext`, plus the caller's legal entity when a
 * controller supplies it. The public interface's `WriteContext` is kept (P4-FIX-02), so the
 * field is OPTIONAL and an in-process fixture resolves the transaction's
 * `default_legal_entity_id()` — the entity every fixture seeds into. The person id is GLOBAL
 * (0103), so an unscoped read would let a second entity's rows contribute to this one's
 * person-day; the caller's entity is never inferred from the row being addressed.
 */
export type PersonDayWriteContext = WriteContext & { legalEntityId?: string }

/** Structurally identical to the barrel's public `PersonDayClassificationService`. */
export type PersonDayClassificationServiceShape = {
  classify(
    input: PersonDayClassificationInputShape,
    ctx: PersonDayWriteContext,
  ): Promise<PersonDayClassificationRow>
}

type DayRow = {
  employment_contract_id: string
  attendance_record_id: string
  site_id: string
  actual_seconds: number
  times_unknown: boolean
  in_at: Date | null
  out_at: Date | null
}

type PersonDayDbRow = {
  id: string
  legal_entity_id: string
  person_id: string
  entry_date: string
  total_actual_seconds: number
  statutory_basic_seconds: number
  statutory_overtime_seconds: number
  contract_count: number
  contributing_contract_ids: string[]
  trace_id: string | null
  concurrency_check_kind: string
  over_16h: boolean
  over_24h: boolean
  statutory_day_seconds: number
  computed_at: Date
  superseded_at: Date | null
  superseded_by: string | null
}

const PERSON_DAY_COLUMNS = `
  id, legal_entity_id, person_id, entry_date, total_actual_seconds, statutory_basic_seconds,
  statutory_overtime_seconds, contract_count, contributing_contract_ids, trace_id,
  concurrency_check_kind, over_16h, over_24h, statutory_day_seconds, computed_at,
  superseded_at, superseded_by
`

export function buildPersonDayClassificationService(): PersonDayClassificationServiceShape {
  return {
    async classify(
      input: PersonDayClassificationInputShape,
      ctx: PersonDayWriteContext,
    ): Promise<PersonDayClassificationRow> {
      const personId = assertId(input.personId, 'personId')
      const entryDate = assertDate(input.entryDate)
      const statutoryDaySeconds = assertPositiveSafeInteger(
        input.statutoryDaySeconds,
        'statutoryDaySeconds',
      )

      return inTransaction(async (tx) => {
        const legalEntityId = await resolveCallerLegalEntity(tx, ctx)

        // §2.7: the CURRENT day_classification rows for this person-day, across
        // contracts/sites/statements — both sides bound to the CALLER's entity so a
        // global person id cannot pull another entity's rows in.
        const rows = await loadCurrentDayRows(tx, personId, entryDate, legalEntityId)
        if (rows.length === 0) {
          throw new Error(
            `person-day ${personId} on ${entryDate} has no CURRENT day_classification rows ` +
              `in legal_entity ${legalEntityId} — a person-day is not invented from zero rows`,
          )
        }

        let total = 0
        for (const row of rows) {
          const seconds = assertNonNegativeSafeInteger(
            Number(row.actual_seconds),
            `day_classification.actual_seconds for contract ${row.employment_contract_id}`,
          )
          total += seconds
          assertNonNegativeSafeInteger(total, 'total_actual_seconds')
        }

        const statutoryBasic = Math.min(total, statutoryDaySeconds)
        const statutoryOvertime = Math.max(total - statutoryDaySeconds, 0)
        // The identity the 0401 CHECK enforces at the last line; asserted here so a
        // redistribution defect is a named failure before any write.
        if (statutoryBasic + statutoryOvertime !== total) {
          throw new Error(
            `person-day statutory continuity violated: ${statutoryBasic} + ${statutoryOvertime} ` +
              `!= ${total} (PRD-INV-1)`,
          )
        }

        // Deterministic and unique: ascending is what a human and a re-run both read, and
        // an unordered `Set` iteration would move `contributing_contract_ids` (and the md5
        // of nothing here, but the evidence) between runs.
        const contributingContractIds = [...new Set(rows.map((row) => row.employment_contract_id))]
          .toSorted()
        const contractCount = contributingContractIds.length

        const over16h = total > OVER_16H_SECONDS
        const over24h = total > OVER_24H_SECONDS

        // §2.7: `time_overlap` is allowed only when EVERY contributing row has BOTH
        // resolvable instants and is not times-unknown; anything else is the honest
        // `day_sum_only` the UI states (PD-198/PD-240's rule, applied here).
        const everyRowTimed = rows.every(
          (row) => !row.times_unknown && row.in_at !== null && row.out_at !== null,
        )
        const concurrencyCheckKind: PersonDayClassificationRow['concurrency_check_kind'] =
          everyRowTimed ? 'time_overlap' : 'day_sum_only'
        const degradedToDaySum = concurrencyCheckKind === 'day_sum_only'

        // §2.8 / §2.7: a genuine positive-duration same-instant overlap across two
        // DIFFERENT contributing rows opens one idempotent `attribution_ambiguous` item.
        // Touching endpoints are not an overlap. Geographic implausibility stays phase 3's
        // (it needs punch times at pairing) and is deliberately not recomputed here.
        if (concurrencyCheckKind === 'time_overlap' && hasPositiveOverlap(rows)) {
          await openAttributionAmbiguous(tx, {
            personId,
            entryDate,
            legalEntityId,
            rows,
          })
        }

        // Append-only supersession (PD-347): stamp the CURRENT row, then insert the
        // replacement. The `superseded_by` FK is DEFERRABLE INITIALLY DEFERRED, so it may
        // name the replacement before that row exists — checked at COMMIT.
        const newId = ulid()
        const prior = await lockCurrentPersonDay(tx, legalEntityId, personId, entryDate)
        if (prior) {
          await tx.query(
            `UPDATE person_day_classification
                SET superseded_at = now(), superseded_by = $2
              WHERE id = $1`,
            [prior.id, newId],
          )
        }

        await tx.query(
          `INSERT INTO person_day_classification
             (id, legal_entity_id, person_id, entry_date, total_actual_seconds,
              statutory_basic_seconds, statutory_overtime_seconds, contract_count,
              contributing_contract_ids, trace_id, concurrency_check_kind, over_16h, over_24h,
              statutory_day_seconds)
           VALUES ($1, $2, $3, $4::date, $5, $6, $7, $8, $9::text[], NULL, $10, $11, $12, $13)`,
          [
            newId,
            legalEntityId,
            personId,
            entryDate,
            total,
            statutoryBasic,
            statutoryOvertime,
            contractCount,
            contributingContractIds,
            concurrencyCheckKind,
            over16h,
            over24h,
            statutoryDaySeconds,
          ],
        )

        // §2.7: phase 3 raised these at record-write time from attendance sums; this pass
        // is the AUTHORITATIVE re-evaluation, keyed to the exact `{person_id, entry_date}`
        // and entity so the two never duplicate. In the same transaction as the row.
        await reconcilePersonDayAlert(tx, ctx, {
          kind: 'over_16h_person_day',
          thresholdSeconds: OVER_16H_SECONDS,
          severity: 'normal',
          shouldBeOpen: over16h,
          total,
          degradedToDaySum,
          personId,
          entryDate,
          legalEntityId,
          rows,
        })
        await reconcilePersonDayAlert(tx, ctx, {
          kind: 'over_24h_person_day',
          thresholdSeconds: OVER_24H_SECONDS,
          severity: 'critical',
          shouldBeOpen: over24h,
          total,
          degradedToDaySum,
          personId,
          entryDate,
          legalEntityId,
          rows,
        })

        const inserted = await selectPersonDay(tx, newId, legalEntityId)
        if (!inserted) throw new Error(`person-day ${newId} missing after insert`)
        return mapPersonDay(inserted)
      })
    },
  }
}

/** The caller's legal entity, resolved BEFORE any row is read (the midnight-service pattern). */
async function resolveCallerLegalEntity(tx: Tx, ctx: PersonDayWriteContext): Promise<string> {
  const supplied = ctx.legalEntityId
  if (typeof supplied === 'string' && supplied.length > 0) return supplied

  const { rows } = await tx.query<{ legal_entity_id: string }>(
    'SELECT default_legal_entity_id() AS legal_entity_id',
  )
  const fallback = rows[0]?.legal_entity_id
  if (!fallback) throw new Error('person-day: default_legal_entity_id() returned no row')
  return fallback
}

/**
 * The attendance windows behind the current rows, mirroring phase 3's `alerts.service.ts`
 * exactly: a punch pair's MIN(in)/MAX(out) when one exists, else the record's manual
 * from-to entry (PD-12), with `times_unknown` read beside them so the check can degrade.
 */
async function loadCurrentDayRows(
  tx: Tx,
  personId: string,
  entryDate: string,
  legalEntityId: string,
): Promise<DayRow[]> {
  const { rows } = await tx.query<DayRow>(
    `SELECT dc.employment_contract_id, dc.attendance_record_id, ar.site_id, dc.actual_seconds,
            ar.times_unknown,
            COALESCE(pp.in_at, ar.manual_in_at) AS in_at,
            COALESCE(pp.out_at, ar.manual_out_at) AS out_at
       FROM day_classification dc
       JOIN attendance_record ar ON ar.id = dc.attendance_record_id
       LEFT JOIN LATERAL (
         SELECT MIN(p.in_at) AS in_at, MAX(p.out_at) AS out_at
           FROM punch_pair p
          WHERE p.person_id = ar.person_id
            AND p.employment_contract_id = ar.employment_contract_id
            AND p.entry_date = ar.entry_date
       ) pp ON TRUE
      WHERE dc.person_id = $1
        AND dc.entry_date = $2::date
        AND dc.legal_entity_id = $3
        AND ar.legal_entity_id = $3
      ORDER BY dc.employment_contract_id, dc.attendance_record_id`,
    [personId, entryDate, legalEntityId],
  )
  return rows
}

/**
 * A positive-duration overlap between two DIFFERENT rows. `a.in < b.out && b.in < a.out` is
 * strict on both sides, so two shifts that merely touch at an endpoint (`a.out = b.in`) are
 * NOT an overlap — the spec's «touching endpoints are not overlap».
 */
function hasPositiveOverlap(rows: readonly DayRow[]): boolean {
  for (let i = 0; i < rows.length; i += 1) {
    for (let j = i + 1; j < rows.length; j += 1) {
      const a = rows[i] as DayRow
      const b = rows[j] as DayRow
      if (a.in_at === null || a.out_at === null || b.in_at === null || b.out_at === null) continue
      if (a.in_at.getTime() < b.out_at.getTime() && b.in_at.getTime() < a.out_at.getTime()) {
        return true
      }
    }
  }
  return false
}

async function lockCurrentPersonDay(
  tx: Tx,
  legalEntityId: string,
  personId: string,
  entryDate: string,
): Promise<{ id: string } | null> {
  const { rows } = await tx.query<{ id: string }>(
    `SELECT id FROM person_day_classification
      WHERE legal_entity_id = $1 AND person_id = $2 AND entry_date = $3::date
        AND superseded_at IS NULL
      FOR UPDATE`,
    [legalEntityId, personId, entryDate],
  )
  return rows[0] ?? null
}

async function selectPersonDay(
  tx: Tx,
  id: string,
  legalEntityId: string,
): Promise<PersonDayDbRow | null> {
  const { rows } = await tx.query<PersonDayDbRow>(
    `SELECT ${PERSON_DAY_COLUMNS} FROM person_day_classification
      WHERE id = $1 AND legal_entity_id = $2`,
    [id, legalEntityId],
  )
  return rows[0] ?? null
}

type ReconcileParams = {
  kind: 'over_16h_person_day' | 'over_24h_person_day'
  thresholdSeconds: number
  severity: 'normal' | 'critical'
  shouldBeOpen: boolean
  total: number
  degradedToDaySum: boolean
  personId: string
  entryDate: string
  legalEntityId: string
  rows: readonly DayRow[]
}

/**
 * §2.7's authoritative reconciliation for one strict threshold. The subject is
 * `{person_id, entry_date}` (SUBJECT_REF_KEYS), scoped by entity:
 *
 *   - strict condition true, no unresolved item  ⇒ open one (through `raiseQueueItems`)
 *   - strict condition true, item already open   ⇒ keep the single unresolved item
 *   - strict condition false, an unresolved item ⇒ resolve the stale item
 *   - strict condition false, nothing open       ⇒ nothing to do
 */
async function reconcilePersonDayAlert(
  tx: Tx,
  ctx: PersonDayWriteContext,
  params: ReconcileParams,
): Promise<void> {
  const openId = await openQueueItemId(
    tx,
    params.kind,
    { person_id: params.personId, entry_date: params.entryDate },
    params.legalEntityId,
  )

  if (params.shouldBeOpen) {
    if (openId === null) await raisePersonDayAlert(tx, params)
    return
  }

  if (openId !== null) {
    // A resolved item must satisfy 0302's CHECKs: `resolved_is_complete` needs the three
    // resolution columns, and `unresolved_is_clean` is vacuous once status = 'resolved'.
    // `acknowledged` is admissible for both person-day kinds (RESOLUTION_KINDS_BY_QUEUE_KIND).
    await tx.query(
      `UPDATE review_queue_item
          SET status = 'resolved',
              resolution_kind = 'acknowledged',
              resolution_ref = NULL,
              resolution_note = $2,
              resolved_by = $3,
              resolved_at = now()
        WHERE id = $1 AND legal_entity_id = $4`,
      [
        openId,
        'البند لم يعد قائماً — إعادة التقييم المرجعية على مستوى يوم الشخص',
        ctx.actorId,
        params.legalEntityId,
      ],
    )
  }
}

async function raisePersonDayAlert(tx: Tx, params: ReconcileParams): Promise<void> {
  const legalEntityCode = await legalEntityCodeById(tx, params.legalEntityId)
  const sla = await queueItemSlaFor(tx, legalEntityCode, params.kind)
  const contributions = contributionEvidence(params.rows)
  // PD-199 / phase-3 compatibility: `grid/person-month.service.ts:323-327,383-396` reads
  // `total_payable_seconds`, `threshold_seconds`, `degraded_to_day_sum` and per-contribution
  // `site_id`/`payable_seconds`. T08's AUTHORITATIVE source is `day_classification.actual_seconds`
  // (spec §2.7), so that value is placed in the legacy-named fields; the `*_actual_seconds`
  // twins are retained because they name the real source and no reader mistakes them.
  const evidence = {
    total_payable_seconds: params.total,
    threshold_seconds: params.thresholdSeconds,
    degraded_to_day_sum: params.degradedToDaySum,
    contributions,
    total_actual_seconds: params.total,
  }

  await raiseQueueItems(
    tx,
    [
      {
        kind: params.kind,
        subjectRef: { person_id: params.personId, entry_date: params.entryDate },
        evidence,
        personId: params.personId,
        period: params.entryDate.slice(0, 7),
        legalEntityId: params.legalEntityId,
        severity: params.severity,
      },
    ],
    () => sla,
  )
}

/**
 * Step 4 of the attribution chain, reused for the same-instant overlap (§2.8): one
 * idempotent `attribution_ambiguous` item per person-day, with the contributing records
 * side by side as evidence. The fallback is OFFERED, never applied — nothing here chooses
 * a contract.
 */
async function openAttributionAmbiguous(
  tx: Tx,
  params: {
    personId: string
    entryDate: string
    legalEntityId: string
    rows: readonly DayRow[]
  },
): Promise<void> {
  const legalEntityCode = await legalEntityCodeById(tx, params.legalEntityId)
  const sla = await queueItemSlaFor(tx, legalEntityCode, 'attribution_ambiguous')

  await raiseQueueItems(
    tx,
    [
      {
        kind: 'attribution_ambiguous',
        subjectRef: { person_id: params.personId, entry_date: params.entryDate },
        evidence: { contributions: contributionEvidence(params.rows) },
        personId: params.personId,
        period: params.entryDate.slice(0, 7),
        legalEntityId: params.legalEntityId,
      },
    ],
    () => sla,
  )
}

function contributionEvidence(rows: readonly DayRow[]): Array<Record<string, unknown>> {
  return rows.map((row) => {
    const seconds = Number(row.actual_seconds)
    return {
      attendance_record_id: row.attendance_record_id,
      employment_contract_id: row.employment_contract_id,
      // The production reader (`person-month.service.ts:394`) reads `site_id` off each
      // contribution; the authoritative per-record value is `day_classification.actual_seconds`
      // and lands in `payable_seconds`, with `actual_seconds` kept as the named twin.
      site_id: row.site_id,
      payable_seconds: seconds,
      actual_seconds: seconds,
      in_at: row.in_at ? row.in_at.toISOString() : null,
      out_at: row.out_at ? row.out_at.toISOString() : null,
      times_unknown: row.times_unknown,
    }
  })
}

function mapPersonDay(row: PersonDayDbRow): PersonDayClassificationRow {
  return personDayClassificationRowSchema.parse({
    id: row.id,
    legal_entity_id: row.legal_entity_id,
    person_id: row.person_id,
    entry_date: row.entry_date,
    total_actual_seconds: row.total_actual_seconds,
    statutory_basic_seconds: row.statutory_basic_seconds,
    statutory_overtime_seconds: row.statutory_overtime_seconds,
    contract_count: row.contract_count,
    contributing_contract_ids: row.contributing_contract_ids,
    trace_id: row.trace_id,
    concurrency_check_kind: row.concurrency_check_kind,
    over_16h: row.over_16h,
    over_24h: row.over_24h,
    statutory_day_seconds: row.statutory_day_seconds,
    computed_at: row.computed_at.toISOString(),
    superseded_at: row.superseded_at ? row.superseded_at.toISOString() : null,
    superseded_by: row.superseded_by,
  })
}

function assertId(value: string, label: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`person-day: ${label} must be a non-empty id`)
  }
  return value
}

function assertDate(value: string): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(`person-day: entryDate '${value}' is not a yyyy-MM-dd date`)
  }
  return value
}

function assertNonNegativeSafeInteger(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`person-day: ${label} must be a non-negative safe integer, got ${value}`)
  }
  return value
}

function assertPositiveSafeInteger(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`person-day: ${label} must be a positive safe integer, got ${value}`)
  }
  return value
}
