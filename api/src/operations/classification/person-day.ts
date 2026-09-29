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
  /**
   * P4-T13 — the set-oriented path the multi-record runner uses. It computes the SAME
   * per-`(person, date)` result as `classify` and writes the SAME rows, but loads the
   * contributing day rows, locks the current person-day rows, supersedes, inserts and
   * reconciles the alerts with a fixed number of statements for the WHOLE batch instead of
   * ~6 per group. The single-day `classify` remains the public/synchronous path.
   */
  classifyMany(
    inputs: readonly PersonDayClassificationInputShape[],
    ctx: PersonDayWriteContext,
  ): Promise<PersonDayClassificationRow[]>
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
          throw noCurrentDayRows(personId, entryDate, legalEntityId)
        }

        const group = computeGroup(rows, statutoryDaySeconds)

        // §2.8 / §2.7: a genuine positive-duration same-instant overlap across two
        // DIFFERENT contributing rows opens one idempotent `attribution_ambiguous` item.
        // Touching endpoints are not an overlap. Geographic implausibility stays phase 3's
        // (it needs punch times at pairing) and is deliberately not recomputed here.
        if (group.hasOverlap) {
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
            group.total,
            group.statutoryBasic,
            group.statutoryOvertime,
            group.contractCount,
            group.contributingContractIds,
            group.concurrencyCheckKind,
            group.over16h,
            group.over24h,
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
          shouldBeOpen: group.over16h,
          total: group.total,
          degradedToDaySum: group.degradedToDaySum,
          personId,
          entryDate,
          legalEntityId,
          rows,
        })
        await reconcilePersonDayAlert(tx, ctx, {
          kind: 'over_24h_person_day',
          thresholdSeconds: OVER_24H_SECONDS,
          severity: 'critical',
          shouldBeOpen: group.over24h,
          total: group.total,
          degradedToDaySum: group.degradedToDaySum,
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

    async classifyMany(
      inputs: readonly PersonDayClassificationInputShape[],
      ctx: PersonDayWriteContext,
    ): Promise<PersonDayClassificationRow[]> {
      if (inputs.length === 0) return []

      // Deduplicate by `(person, date)` while validating every input the single path
      // validates — a bad id/date/statutory bound must fail the whole batch, not be
      // silently dropped from it.
      const groups = new Map<string, NormalizedGroup>()
      for (const input of inputs) {
        const personId = assertId(input.personId, 'personId')
        const entryDate = assertDate(input.entryDate)
        const statutoryDaySeconds = assertPositiveSafeInteger(
          input.statutoryDaySeconds,
          'statutoryDaySeconds',
        )
        const key = personDayKey(personId, entryDate)
        if (!groups.has(key)) groups.set(key, { personId, entryDate, statutoryDaySeconds })
      }
      const ordered = [...groups.values()]

      return inTransaction(async (tx) => {
        const legalEntityId = await resolveCallerLegalEntity(tx, ctx)
        const personIds = [...new Set(ordered.map((group) => group.personId))]
        const dates = [...new Set(ordered.map((group) => group.entryDate))]

        const dayRows = await loadDayRowsForGroups(tx, personIds, dates, legalEntityId)
        const rowsByGroup = new Map<string, GroupDayRow[]>()
        for (const group of ordered) rowsByGroup.set(personDayKey(group.personId, group.entryDate), [])
        for (const row of dayRows) {
          rowsByGroup.get(personDayKey(row.person_id, row.entry_date))?.push(row)
        }

        const computed: ComputedGroup[] = ordered.map((group) => {
          const rows = rowsByGroup.get(personDayKey(group.personId, group.entryDate)) ?? []
          if (rows.length === 0) {
            throw noCurrentDayRows(group.personId, group.entryDate, legalEntityId)
          }
          return { group, rows, computation: computeGroup(rows, group.statutoryDaySeconds), newId: ulid() }
        })

        // Overlap items stay per group: they are rare (only timed multi-contract days) and
        // the idempotent writer is phase 3's, unchanged.
        for (const entry of computed) {
          if (entry.computation.hasOverlap) {
            await openAttributionAmbiguous(tx, {
              personId: entry.group.personId,
              entryDate: entry.group.entryDate,
              legalEntityId,
              rows: entry.rows,
            })
          }
        }

        // PD-347: stamp every prior CURRENT row, then insert the replacements. The stamp
        // MUST precede the inserts, because the partial unique index only tolerates one
        // CURRENT row per `(legal_entity, person, date)` at any statement boundary.
        const priors = await loadCurrentPersonDays(tx, legalEntityId, personIds, dates)
        const priorIdByKey = new Map(priors.map((prior) => [personDayKey(prior.person_id, prior.entry_date), prior.id]))
        const supersede = computed.flatMap((entry) => {
          const priorId = priorIdByKey.get(personDayKey(entry.group.personId, entry.group.entryDate))
          return priorId === undefined ? [] : [{ priorId, newId: entry.newId }]
        })
        await supersedePersonDays(tx, supersede)
        const inserted = await insertPersonDays(
          tx,
          computed.map((entry) => ({
            id: entry.newId,
            legalEntityId,
            personId: entry.group.personId,
            entryDate: entry.group.entryDate,
            statutoryDaySeconds: entry.group.statutoryDaySeconds,
            computation: entry.computation,
          })),
        )
        const insertedById = new Map(inserted.map((row) => [row.id, row]))

        // §2.7 alert reconciliation, set-oriented: one lookup for every group's open
        // items, close the stale ones in one UPDATE, and only open the (rare) missing ones
        // through phase 3's idempotent writer.
        const openItems = await loadOpenPersonDayItems(tx, legalEntityId, personIds, dates)
        const stale: string[] = []
        const results: PersonDayClassificationRow[] = []
        for (const entry of computed) {
          const key = personDayKey(entry.group.personId, entry.group.entryDate)
          const specs: readonly PersonDayAlertSpec[] = [
            {
              kind: 'over_16h_person_day',
              thresholdSeconds: OVER_16H_SECONDS,
              severity: 'normal',
              shouldBeOpen: entry.computation.over16h,
            },
            {
              kind: 'over_24h_person_day',
              thresholdSeconds: OVER_24H_SECONDS,
              severity: 'critical',
              shouldBeOpen: entry.computation.over24h,
            },
          ]
          for (const spec of specs) {
            const openId = openItems.get(`${spec.kind}|${key}`) ?? null
            if (spec.shouldBeOpen) {
              if (openId === null) {
                await raisePersonDayAlert(tx, {
                  ...spec,
                  total: entry.computation.total,
                  degradedToDaySum: entry.computation.degradedToDaySum,
                  personId: entry.group.personId,
                  entryDate: entry.group.entryDate,
                  legalEntityId,
                  rows: entry.rows,
                })
              }
            } else if (openId !== null) {
              stale.push(openId)
            }
          }
          const row = insertedById.get(entry.newId)
          if (!row) throw new Error(`person-day ${entry.newId} missing after insert`)
          results.push(mapPersonDay(row))
        }
        await closePersonDayItems(tx, [...new Set(stale)], ctx.actorId, legalEntityId)
        return results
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
            AND p.entry_date = ar.entry_date AND p.superseded_by_pair_id IS NULL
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

/* ─────────────────────────────────────────── P4-T13 set-oriented person-day path */

/** One `(person, date)` group the batch path processes. */
type NormalizedGroup = {
  personId: string
  entryDate: string
  statutoryDaySeconds: number
}

/** A contributing day row plus the group keys `loadDayRowsForGroups` selects. */
type GroupDayRow = DayRow & { person_id: string; entry_date: string }

/** The per-group statutory verdict `computeGroup` produces — shared by both paths. */
type GroupComputation = {
  total: number
  statutoryBasic: number
  statutoryOvertime: number
  contributingContractIds: string[]
  contractCount: number
  over16h: boolean
  over24h: boolean
  concurrencyCheckKind: PersonDayClassificationRow['concurrency_check_kind']
  degradedToDaySum: boolean
  hasOverlap: boolean
}

type ComputedGroup = {
  group: NormalizedGroup
  rows: GroupDayRow[]
  computation: GroupComputation
  newId: string
}

type PersonDayAlertSpec = {
  kind: 'over_16h_person_day' | 'over_24h_person_day'
  thresholdSeconds: number
  severity: 'normal' | 'critical'
  shouldBeOpen: boolean
}

type PersonDayInsert = {
  id: string
  legalEntityId: string
  personId: string
  entryDate: string
  statutoryDaySeconds: number
  computation: GroupComputation
}

function personDayKey(personId: string, entryDate: string): string {
  return `${personId}|${entryDate}`
}

function noCurrentDayRows(personId: string, entryDate: string, legalEntityId: string): Error {
  return new Error(
    `person-day ${personId} on ${entryDate} has no CURRENT day_classification rows ` +
      `in legal_entity ${legalEntityId} — a person-day is not invented from zero rows`,
  )
}

/**
 * The §2.7 statutory arithmetic and §2.8 concurrency verdict for one person-day, shared by
 * the single-day and batch paths so the two cannot drift. Returns the exact fields the row
 * and both alert reconciliations read.
 */
function computeGroup(rows: readonly DayRow[], statutoryDaySeconds: number): GroupComputation {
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

  const contributingContractIds = [...new Set(rows.map((row) => row.employment_contract_id))].toSorted()
  const contractCount = contributingContractIds.length
  const over16h = total > OVER_16H_SECONDS
  const over24h = total > OVER_24H_SECONDS

  const everyRowTimed = rows.every(
    (row) => !row.times_unknown && row.in_at !== null && row.out_at !== null,
  )
  const concurrencyCheckKind: PersonDayClassificationRow['concurrency_check_kind'] = everyRowTimed
    ? 'time_overlap'
    : 'day_sum_only'

  return {
    total,
    statutoryBasic,
    statutoryOvertime,
    contributingContractIds,
    contractCount,
    over16h,
    over24h,
    concurrencyCheckKind,
    degradedToDaySum: concurrencyCheckKind === 'day_sum_only',
    hasOverlap: concurrencyCheckKind === 'time_overlap' && hasPositiveOverlap(rows),
  }
}

/** Every contributing day row for the whole batch, in one scoped query. */
async function loadDayRowsForGroups(
  tx: Tx,
  personIds: readonly string[],
  dates: readonly string[],
  legalEntityId: string,
): Promise<GroupDayRow[]> {
  const { rows } = await tx.query<GroupDayRow>(
    `SELECT dc.person_id, to_char(dc.entry_date, 'YYYY-MM-DD') AS entry_date,
            dc.employment_contract_id, dc.attendance_record_id, ar.site_id, dc.actual_seconds,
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
            AND p.entry_date = ar.entry_date AND p.superseded_by_pair_id IS NULL
       ) pp ON TRUE
      WHERE dc.person_id = ANY($1::text[])
        AND dc.entry_date = ANY($2::date[])
        AND dc.legal_entity_id = $3
        AND ar.legal_entity_id = $3
      ORDER BY dc.person_id, dc.entry_date, dc.employment_contract_id, dc.attendance_record_id`,
    [personIds, dates, legalEntityId],
  )
  return rows
}

/** The CURRENT person-day rows for the whole batch, locked, in one query. */
async function loadCurrentPersonDays(
  tx: Tx,
  legalEntityId: string,
  personIds: readonly string[],
  dates: readonly string[],
): Promise<Array<{ id: string; person_id: string; entry_date: string }>> {
  const { rows } = await tx.query<{ id: string; person_id: string; entry_date: string }>(
    `SELECT id, person_id, to_char(entry_date, 'YYYY-MM-DD') AS entry_date
       FROM person_day_classification
      WHERE legal_entity_id = $1 AND superseded_at IS NULL
        AND person_id = ANY($2::text[]) AND entry_date = ANY($3::date[])
      ORDER BY person_id, entry_date, id
      FOR UPDATE`,
    [legalEntityId, personIds, dates],
  )
  return rows
}

/** Stamp every prior CURRENT row in one statement (PD-347). */
async function supersedePersonDays(
  tx: Tx,
  pairs: readonly { priorId: string; newId: string }[],
): Promise<void> {
  if (pairs.length === 0) return
  await tx.query(
    `UPDATE person_day_classification AS p
        SET superseded_at = now(), superseded_by = m.new_id
       FROM unnest($1::text[], $2::text[]) AS m(id, new_id)
      WHERE p.id = m.id`,
    [pairs.map((pair) => pair.priorId), pairs.map((pair) => pair.newId)],
  )
}

/** Insert every replacement row in one statement, returning the stored shape. */
async function insertPersonDays(
  tx: Tx,
  inserts: readonly PersonDayInsert[],
): Promise<PersonDayDbRow[]> {
  if (inserts.length === 0) return []
  const payload = inserts.map((insert) => ({
    id: insert.id,
    legal_entity_id: insert.legalEntityId,
    person_id: insert.personId,
    entry_date: insert.entryDate,
    total_actual_seconds: insert.computation.total,
    statutory_basic_seconds: insert.computation.statutoryBasic,
    statutory_overtime_seconds: insert.computation.statutoryOvertime,
    contract_count: insert.computation.contractCount,
    contributing_contract_ids: insert.computation.contributingContractIds,
    concurrency_check_kind: insert.computation.concurrencyCheckKind,
    over_16h: insert.computation.over16h,
    over_24h: insert.computation.over24h,
    statutory_day_seconds: insert.statutoryDaySeconds,
  }))
  const { rows } = await tx.query<PersonDayDbRow>(
    `INSERT INTO person_day_classification
       (id, legal_entity_id, person_id, entry_date, total_actual_seconds, statutory_basic_seconds,
        statutory_overtime_seconds, contract_count, contributing_contract_ids, trace_id,
        concurrency_check_kind, over_16h, over_24h, statutory_day_seconds)
     SELECT m.id, m.legal_entity_id, m.person_id, m.entry_date::date, m.total_actual_seconds,
            m.statutory_basic_seconds, m.statutory_overtime_seconds, m.contract_count,
            m.contributing_contract_ids, NULL, m.concurrency_check_kind, m.over_16h, m.over_24h,
            m.statutory_day_seconds
       FROM jsonb_to_recordset($1::jsonb) AS m(
         id text, legal_entity_id text, person_id text, entry_date text,
         total_actual_seconds int, statutory_basic_seconds int, statutory_overtime_seconds int,
         contract_count int, contributing_contract_ids text[], concurrency_check_kind text,
         over_16h boolean, over_24h boolean, statutory_day_seconds int)
     RETURNING ${PERSON_DAY_COLUMNS}`,
    [JSON.stringify(payload)],
  )
  return rows
}

/**
 * The unresolved over-16/24 items for the whole batch, newest first so the map keeps the
 * item `openQueueItemId` would return (`ORDER BY detected_at DESC LIMIT 1`).
 */
async function loadOpenPersonDayItems(
  tx: Tx,
  legalEntityId: string,
  personIds: readonly string[],
  dates: readonly string[],
): Promise<Map<string, string>> {
  const { rows } = await tx.query<{
    id: string
    kind: string
    person_id: string
    entry_date: string
  }>(
    `SELECT id, kind, subject_ref ->> 'person_id' AS person_id,
            subject_ref ->> 'entry_date' AS entry_date
       FROM review_queue_item
      WHERE legal_entity_id = $1
        AND kind = ANY($2::text[])
        AND status <> 'resolved'
        AND subject_ref ->> 'person_id' = ANY($3::text[])
        AND subject_ref ->> 'entry_date' = ANY($4::text[])
      ORDER BY detected_at DESC`,
    [legalEntityId, ['over_16h_person_day', 'over_24h_person_day'], personIds, dates],
  )
  const byKey = new Map<string, string>()
  for (const row of rows) {
    const key = `${row.kind}|${personDayKey(row.person_id, row.entry_date)}`
    if (!byKey.has(key)) byKey.set(key, row.id)
  }
  return byKey
}

/** Resolve every stale alert in one scoped UPDATE, satisfying 0302's resolution CHECKs. */
async function closePersonDayItems(
  tx: Tx,
  ids: readonly string[],
  actorId: string,
  legalEntityId: string,
): Promise<void> {
  if (ids.length === 0) return
  await tx.query(
    `UPDATE review_queue_item
        SET status = 'resolved',
            resolution_kind = 'acknowledged',
            resolution_ref = NULL,
            resolution_note = $2,
            resolved_by = $3,
            resolved_at = now()
      WHERE id = ANY($1::text[]) AND legal_entity_id = $4`,
    [
      ids,
      'البند لم يعد قائماً — إعادة التقييم المرجعية على مستوى يوم الشخص',
      actorId,
      legalEntityId,
    ],
  )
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
