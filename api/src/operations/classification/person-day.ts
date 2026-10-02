import {
  personDayClassificationRowSchema,
  type PersonDayClassificationRow,
} from '@tajwal/contracts'
import { ulid } from 'ulid'
import { createAuditWriter } from '../../kernel/audit/index.js'
import type { WriteContext } from '../../platform/db/repository.js'
import { inTransaction, type Tx } from '../../platform/db/tx.js'
import {
  summarizeCrossContractIntervals,
  summarizeCrossDateContractIntervals,
  type AttendanceInterval,
  type CrossDateOverlapSummary,
} from '../attendance/cross-contract-overlap.js'
import {
  liveCrossContractOverlap,
  liveCrossContractOverlapEvidence,
  type LiveCrossContractOverlap,
} from '../attendance/cross-contract-overlap-live.js'
import { liveCrossContractOverlaps } from '../attendance/cross-contract-overlap-live-batch.js'
import { raiseQueueItems } from '../attendance/cleaning/review-queue-writer.js'
import {
  legalEntityCodeById,
  openQueueItemId,
  queueItemSlaFor,
} from '../attendance/records/records-support.js'
import { effectiveSegmentPredicateForDay } from '../attendance/segments/effective-segments.js'
import { hasFullDayWindowFor } from '../attendance/segments/entry-date.js'

/**
 * P4-T08 — the person-day compliance layer (spec §2.7–§2.8, FR-EMP-16, FR-ATT-9,
 * PRD §5.4.4–5.4.5).
 *
 * The per-contract rows hide the person: عتويل's two 8 h contracts are ZERO overtime
 * on each row and 16 h/day — 8 h of statutory overtime — once both are summed. This
 * pass is the ONLY place that sees every contract of the person for the day, so it is
 * also the authoritative re-evaluation of phase 3's `over_16h_person_day` /
 * `over_24h_person_day` alerts and the source of physical-time union/overlap evidence.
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
 * `alerts.service.ts` does. Overlap repair auto-resolution is scoped to this dedicated kind
 * and writes an audit event with the repaired record ids and current intervals.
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
  time_intervals: AttendanceInterval[]
}

type PersonDayDbRow = {
  id: string
  legal_entity_id: string
  person_id: string
  entry_date: string
  total_actual_seconds: number
  summed_contract_seconds: number
  interval_union_seconds: number | null
  overlap_seconds: number | null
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
  id, legal_entity_id, person_id, entry_date, total_actual_seconds, summed_contract_seconds,
  interval_union_seconds, overlap_seconds, statutory_basic_seconds,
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
        const surroundingRows = await loadDayRowsForGroups(
          tx,
          [personId],
          adjacentEntryDates(entryDate),
          legalEntityId,
        )
        const rowsByDate = groupRowsByEntryDate(surroundingRows)
        const rows = rowsByDate.get(entryDate) ?? []
        if (rows.length === 0) {
          throw noCurrentDayRows(personId, entryDate, legalEntityId)
        }

        const group = computeGroup(rows, statutoryDaySeconds)
        const crossDateOverlaps = summarizeCrossDateRows(surroundingRows)
        // PD-661: a positive-duration overlap between different contracts opens one
        // idempotent dedicated blocker. Touching endpoints are not overlap. Geographic
        // implausibility stays phase 3's and is deliberately not recomputed here.
        const openOverlapDates = await loadOpenOverlapDates(
          tx,
          legalEntityId,
          personId,
          adjacentEntryDates(entryDate),
        )
        const candidateDates = new Set([
          entryDate,
          ...adjacentEntryDates(entryDate),
          ...crossDateOverlaps.keys(),
          ...openOverlapDates,
        ])
        const frozenPersonDays = await loadFrozenPersonDayKeys(
          tx,
          legalEntityId,
          [personId],
          [...candidateDates],
        )
        const relevantDates = candidateDates
        const liveChecksByDate = new Map<string, LiveCrossContractOverlap>()
        for (const date of relevantDates) {
          const live = await liveCrossContractOverlap(tx, legalEntityId, personId, date)
          liveChecksByDate.set(date, live)
          if (
            live.has_positive_overlap &&
            canReconcileOverlapItemForDate(live, date, personId, frozenPersonDays)
          ) {
            await openCrossContractOverlap(tx, {
              ctx,
              personId,
              entryDate: date,
              legalEntityId,
              live,
            })
          }
        }

        // PD-631 freezes the single shared PDC row when any contributing contract's period
        // is frozen. That must not suppress the independent PD-661 blocker for a mutable
        // contract participating on the same date.
        const targetKey = personDayKey(personId, entryDate)
        if (frozenPersonDays.has(targetKey)) {
          const prior = await lockCurrentPersonDay(tx, legalEntityId, personId, entryDate)
          if (prior) {
            for (const date of relevantDates) {
              const live = liveChecksByDate.get(date)
              if (
                !live || live.has_positive_overlap ||
                !canReconcileOverlapItemForDate(live, date, personId, frozenPersonDays)
              ) continue
              await autoResolveCrossContractOverlap(tx, ctx, {
                personId,
                entryDate: date,
                legalEntityId,
                live,
                personDayId: null,
              })
            }
            const frozenRow = await selectPersonDay(tx, prior.id, legalEntityId)
            if (!frozenRow) throw new Error(`frozen person-day ${prior.id} missing after read`)
            return mapPersonDay(
              frozenRow,
              liveChecksByDate.get(entryDate)?.has_positive_overlap ?? false,
            )
          }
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
              summed_contract_seconds, interval_union_seconds, overlap_seconds,
              statutory_basic_seconds, statutory_overtime_seconds, contract_count,
              contributing_contract_ids, trace_id, concurrency_check_kind, over_16h, over_24h,
              statutory_day_seconds)
           VALUES ($1, $2, $3, $4::date, $5, $6, $7, $8, $9, $10, $11, $12::text[], NULL, $13, $14, $15, $16)`,
          [
            newId,
            legalEntityId,
            personId,
            entryDate,
            group.total,
            group.summedContractSeconds,
            group.intervalUnionSeconds,
            group.overlapSeconds,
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
          shouldBeOpen: await over16hAlertDue(group.over16h, personId, entryDate),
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

        for (const date of relevantDates) {
          const live = liveChecksByDate.get(date)
          if (
            !live || live.has_positive_overlap ||
            !canReconcileOverlapItemForDate(live, date, personId, frozenPersonDays)
          ) continue
          await autoResolveCrossContractOverlap(tx, ctx, {
            personId,
            entryDate: date,
            legalEntityId,
            live,
            personDayId: date === entryDate ? newId : null,
          })
        }

        const inserted = await selectPersonDay(tx, newId, legalEntityId)
        if (!inserted) throw new Error(`person-day ${newId} missing after insert`)
        return mapPersonDay(inserted, liveChecksByDate.get(entryDate)?.has_positive_overlap ?? false)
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
        const inputDates = [...new Set(ordered.map((group) => group.entryDate))]
        const dates = [...new Set(inputDates.flatMap(adjacentEntryDates))]

        const dayRows = await loadDayRowsForGroups(tx, personIds, dates, legalEntityId)
        const rowsByGroup = new Map<string, GroupDayRow[]>()
        for (const group of ordered) rowsByGroup.set(personDayKey(group.personId, group.entryDate), [])
        for (const row of dayRows) {
          rowsByGroup.get(personDayKey(row.person_id, row.entry_date))?.push(row)
        }

        const computedAll: ComputedGroup[] = ordered.map((group) => {
          const rows = rowsByGroup.get(personDayKey(group.personId, group.entryDate)) ?? []
          if (rows.length === 0) {
            throw noCurrentDayRows(group.personId, group.entryDate, legalEntityId)
          }
          return { group, rows, computation: computeGroup(rows, group.statutoryDaySeconds), newId: ulid() }
        })

        const rowsByPerson = groupRowsByPerson(dayRows)
        const crossDateOverlapsByPerson = new Map<string, Map<string, CrossDateOverlapSummary>>()
        for (const [personId, rows] of rowsByPerson) {
          crossDateOverlapsByPerson.set(personId, summarizeCrossDateRows(rows))
        }
        const openOverlapDatesByPerson = await loadOpenOverlapDatesForGroups(
          tx,
          legalEntityId,
          personIds,
          dates,
        )
        const candidateDatesByPerson = new Map<string, Set<string>>()
        for (const entry of computedAll) {
          const datesForPerson = candidateDatesByPerson.get(entry.group.personId) ?? new Set<string>()
          for (const date of adjacentEntryDates(entry.group.entryDate)) datesForPerson.add(date)
          for (const date of crossDateOverlapsByPerson.get(entry.group.personId)?.keys() ?? []) {
            datesForPerson.add(date)
          }
          for (const date of openOverlapDatesByPerson.get(entry.group.personId) ?? []) {
            datesForPerson.add(date)
          }
          candidateDatesByPerson.set(entry.group.personId, datesForPerson)
        }
        const frozenPersonDays = await loadFrozenPersonDayKeys(
          tx,
          legalEntityId,
          personIds,
          [...new Set([...candidateDatesByPerson.values()].flatMap((values) => [...values]))],
        )
        const liveChecksByPersonDay = await liveCrossContractOverlaps(
          tx,
          legalEntityId,
          [...candidateDatesByPerson].flatMap(([personId, candidateDates]) =>
            [...candidateDates].map((entryDate) => ({ personId, entryDate })),
          ),
        )

        // PD-661's dedicated item is idempotent per person-day and separate from the
        // phase-3 attribution_ambiguous item and its assignment resolution.
        for (const entry of computedAll) {
          const crossDateOverlaps = crossDateOverlapsByPerson.get(entry.group.personId) ?? new Map()
          const candidateDates = new Set([
            entry.group.entryDate,
            ...adjacentEntryDates(entry.group.entryDate),
            ...crossDateOverlaps.keys(),
            ...(openOverlapDatesByPerson.get(entry.group.personId) ?? []),
          ])
          const relevantDates = candidateDates
          for (const date of relevantDates) {
            const live = liveChecksByPersonDay.get(personDayKey(entry.group.personId, date))
            if (!live) throw new Error(`live overlap ${entry.group.personId} on ${date} missing from batch`)
            if (
              live.has_positive_overlap &&
              canReconcileOverlapItemForDate(live, date, entry.group.personId, frozenPersonDays)
            ) {
              await openCrossContractOverlap(tx, {
                ctx,
                personId: entry.group.personId,
                entryDate: date,
                legalEntityId,
                live,
              })
            }
          }
        }

        // Keep an existing PDC byte-identical when any contributing department-month has
        // frozen it. The queue blocker above is independently eligible on mutable dates.
        const priors = await loadCurrentPersonDays(tx, legalEntityId, personIds, dates)
        const priorIdByKey = new Map(
          priors.map((prior) => [personDayKey(prior.person_id, prior.entry_date), prior.id]),
        )
        const frozenExisting = computedAll.filter((entry) => {
          const key = personDayKey(entry.group.personId, entry.group.entryDate)
          return frozenPersonDays.has(key) && priorIdByKey.has(key)
        })
        const computed = computedAll.filter((entry) => {
          const key = personDayKey(entry.group.personId, entry.group.entryDate)
          return !frozenPersonDays.has(key) || !priorIdByKey.has(key)
        })

        // PD-347: stamp every prior CURRENT row, then insert the replacements. The stamp
        // MUST precede the inserts, because the partial unique index only tolerates one
        // CURRENT row per `(legal_entity, person, date)` at any statement boundary.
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
        const resultsByKey = new Map<string, PersonDayClassificationRow>()
        for (const entry of computed) {
          const key = personDayKey(entry.group.personId, entry.group.entryDate)
          const specs: readonly PersonDayAlertSpec[] = [
            {
              kind: 'over_16h_person_day',
              thresholdSeconds: OVER_16H_SECONDS,
              severity: 'normal',
              shouldBeOpen: await over16hAlertDue(
                entry.computation.over16h,
                entry.group.personId,
                entry.group.entryDate,
              ),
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
          const crossDateOverlaps = crossDateOverlapsByPerson.get(entry.group.personId) ?? new Map()
          const candidateDates = new Set([
            entry.group.entryDate,
            ...adjacentEntryDates(entry.group.entryDate),
            ...crossDateOverlaps.keys(),
            ...(openOverlapDatesByPerson.get(entry.group.personId) ?? []),
          ])
          const relevantDates = candidateDates
          for (const date of relevantDates) {
            // There is nothing to lock or resolve when no open overlap item exists for
            // this person/day. `loadOpenOverlapDatesForGroups` is the set-oriented source
            // for that condition; the previous path issued one empty SELECT ... FOR UPDATE
            // for every candidate date in a clean batch.
            if (!(openOverlapDatesByPerson.get(entry.group.personId) ?? []).includes(date)) continue
            const live = liveChecksByPersonDay.get(personDayKey(entry.group.personId, date))
            if (!live) throw new Error(`live overlap ${entry.group.personId} on ${date} missing from batch`)
            if (
              live.has_positive_overlap ||
              !canReconcileOverlapItemForDate(live, date, entry.group.personId, frozenPersonDays)
            ) continue
            await autoResolveCrossContractOverlap(tx, ctx, {
              personId: entry.group.personId,
              entryDate: date,
              legalEntityId,
              live,
              personDayId: date === entry.group.entryDate ? entry.newId : null,
            })
          }
          resultsByKey.set(key, mapPersonDay(
            row,
            liveChecksByPersonDay.get(personDayKey(entry.group.personId, entry.group.entryDate))
              ?.has_positive_overlap ?? false,
          ))
        }
        for (const entry of frozenExisting) {
          const key = personDayKey(entry.group.personId, entry.group.entryDate)
          const priorId = priorIdByKey.get(key)
          if (!priorId) continue
          const row = await selectPersonDay(tx, priorId, legalEntityId)
          if (!row) throw new Error(`frozen person-day ${priorId} missing after read`)
          resultsByKey.set(key, mapPersonDay(
            row,
            liveChecksByPersonDay.get(key)?.has_positive_overlap ?? false,
          ))
        }
        await closePersonDayItems(tx, [...new Set(stale)], ctx.actorId, legalEntityId)
        return ordered.map((group) => {
          const result = resultsByKey.get(personDayKey(group.personId, group.entryDate))
          if (!result) throw new Error(`person-day ${group.personId} on ${group.entryDate} has no result`)
          return result
        })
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
 * A positive-duration overlap between two DIFFERENT rows. `a.in < b.out && b.in < a.out` is
 * strict on both sides, so two shifts that merely touch at an endpoint (`a.out = b.in`) are
 * NOT an overlap — the spec's «touching endpoints are not overlap».
 */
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
  summedContractSeconds: number
  intervalUnionSeconds: number | null
  overlapSeconds: number | null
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

function adjacentEntryDates(entryDate: string): string[] {
  const center = Date.parse(`${entryDate}T00:00:00.000Z`)
  if (!Number.isFinite(center)) throw new Error(`invalid entry date for adjacent-day check: ${entryDate}`)
  return [-1, 0, 1].map((offset) =>
    new Date(center + offset * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
  )
}

function groupRowsByEntryDate(rows: readonly GroupDayRow[]): Map<string, GroupDayRow[]> {
  const result = new Map<string, GroupDayRow[]>()
  for (const row of rows) {
    const group = result.get(row.entry_date) ?? []
    group.push(row)
    result.set(row.entry_date, group)
  }
  return result
}

function groupRowsByPerson(rows: readonly GroupDayRow[]): Map<string, GroupDayRow[]> {
  const result = new Map<string, GroupDayRow[]>()
  for (const row of rows) {
    const group = result.get(row.person_id) ?? []
    group.push(row)
    result.set(row.person_id, group)
  }
  return result
}

function summarizeCrossDateRows(rows: readonly GroupDayRow[]): Map<string, CrossDateOverlapSummary> {
  return summarizeCrossDateContractIntervals(rows.map((row) => ({
    entry_date: row.entry_date,
    employment_contract_id: row.employment_contract_id,
    intervals: row.time_intervals,
  })))
}

/** A cross-midnight recheck may see a neighboring entry date whose accounting period is
 * already proposed/closed. Keep its queue snapshot frozen while still writing a blocker for
 * the mutable participating date. */
async function loadFrozenPersonDayKeys(
  tx: Tx,
  legalEntityId: string,
  personIds: readonly string[],
  dates: readonly string[],
): Promise<Set<string>> {
  if (personIds.length === 0 || dates.length === 0) return new Set()
  const { rows } = await tx.query<{ person_id: string; entry_date: string }>(
    `SELECT DISTINCT ar.person_id, to_char(ar.entry_date, 'YYYY-MM-DD') AS entry_date
       FROM attendance_record ar
       JOIN employment_contract ec
         ON ec.id = ar.employment_contract_id AND ec.legal_entity_id = ar.legal_entity_id
       JOIN accounting_period ap
         ON ap.department_id = ec.department_id
        AND trim(ap.year_month) = to_char(ar.entry_date, 'YYYY-MM')
      WHERE ar.legal_entity_id = $1 AND ar.person_id = ANY($2::text[])
        AND ar.entry_date = ANY($3::date[]) AND ap.status IN ('proposed', 'closed')`,
    [legalEntityId, personIds, dates],
  )
  return new Set(rows.map((row) => personDayKey(row.person_id, row.entry_date)))
}

/**
 * Queue lifecycle follows the periods of live records participating on this entry date,
 * independently of the shared PDC freeze. If a repair removed every live row, retain the
 * prior fallback: no remaining frozen attendance row means a stale open item can resolve.
 */
function canReconcileOverlapItemForDate(
  live: LiveCrossContractOverlap,
  entryDate: string,
  personId: string,
  frozenPersonDays: ReadonlySet<string>,
): boolean {
  const dateContributions = live.contributions.filter((row) => row.entry_date === entryDate)
  return dateContributions.length > 0
    ? dateContributions.some((row) => row.period_is_mutable)
    : !frozenPersonDays.has(personDayKey(personId, entryDate))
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
  let summedContractSeconds = 0
  const payableByContract = new Map<string, number>()
  for (const row of rows) {
    const seconds = assertNonNegativeSafeInteger(
      Number(row.actual_seconds),
      `day_classification.actual_seconds for contract ${row.employment_contract_id}`,
    )
    summedContractSeconds += seconds
    assertNonNegativeSafeInteger(summedContractSeconds, 'summed_contract_seconds')
    const contractTotal = (payableByContract.get(row.employment_contract_id) ?? 0) + seconds
    assertNonNegativeSafeInteger(contractTotal, 'single_contract_actual_seconds')
    payableByContract.set(row.employment_contract_id, contractTotal)
  }

  const intervalSummary = summarizeCrossContractIntervals(rows.map((row) => ({
    employment_contract_id: row.employment_contract_id,
    intervals: row.time_intervals,
  })))
  const everyRowTimed = rows.every(
    (row) => !row.times_unknown && row.time_intervals.length > 0,
  )
  // Keep the classified amount as the compliance basis, removing only seconds physically
  // counted under more than one contract. This preserves rounding, grace and withholding
  // already reflected in day_classification.actual_seconds for clean/single-contract days.
  const maxSingleContractSeconds = Math.max(...payableByContract.values())
  const total = everyRowTimed
    ? Math.max(maxSingleContractSeconds, summedContractSeconds - intervalSummary.overlapSeconds)
    : summedContractSeconds
  assertNonNegativeSafeInteger(total, 'total_actual_seconds')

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

  const concurrencyCheckKind: PersonDayClassificationRow['concurrency_check_kind'] = everyRowTimed
    ? 'time_overlap'
    : 'day_sum_only'

  return {
    total,
    summedContractSeconds,
    intervalUnionSeconds: everyRowTimed ? intervalSummary.intervalUnionSeconds : null,
    overlapSeconds: everyRowTimed ? intervalSummary.overlapSeconds : null,
    statutoryBasic,
    statutoryOvertime,
    contributingContractIds,
    contractCount,
    over16h,
    over24h,
    concurrencyCheckKind,
    degradedToDaySum: concurrencyCheckKind === 'day_sum_only',
    hasOverlap: intervalSummary.hasPositiveCrossContractOverlap,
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
            (ar.times_unknown OR COALESCE(pp.open_pair_count, 0) > 0 OR
              (COALESCE(pp.pair_count, 0) = 0 AND
                (ar.manual_in_at IS NULL OR ar.manual_out_at IS NULL))) AS times_unknown,
            COALESCE(
              pp.intervals,
              CASE WHEN ar.manual_in_at IS NOT NULL AND ar.manual_out_at IS NOT NULL
                THEN jsonb_build_array(jsonb_build_object('in_at', ar.manual_in_at, 'out_at', ar.manual_out_at))
                ELSE '[]'::jsonb END
            ) AS time_intervals
       FROM day_classification dc
       JOIN attendance_record ar ON ar.id = dc.attendance_record_id
       LEFT JOIN LATERAL (
         SELECT COUNT(*)::int AS pair_count,
                COUNT(*) FILTER (WHERE p.out_at IS NULL)::int AS open_pair_count,
                jsonb_agg(jsonb_build_object('in_at', p.in_at, 'out_at', p.out_at)
                          ORDER BY p.in_at) FILTER (WHERE p.out_at IS NOT NULL) AS intervals
           FROM punch_pair p
          WHERE p.person_id = ar.person_id
            AND p.employment_contract_id = ar.employment_contract_id
            AND p.entry_date = ar.entry_date AND ${effectiveSegmentPredicateForDay('p')}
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

async function loadOpenOverlapDates(
  tx: Tx,
  legalEntityId: string,
  personId: string,
  dates: readonly string[],
): Promise<string[]> {
  const { rows } = await tx.query<{ entry_date: string }>(
    `SELECT DISTINCT subject_ref->>'entry_date' AS entry_date
       FROM review_queue_item
      WHERE legal_entity_id = $1 AND kind = 'cross_contract_overlap' AND status <> 'resolved'
        AND subject_ref->>'person_id' = $2 AND subject_ref->>'entry_date' = ANY($3::text[])
      ORDER BY entry_date`,
    [legalEntityId, personId, dates],
  )
  return rows.map((row) => row.entry_date)
}

async function loadOpenOverlapDatesForGroups(
  tx: Tx,
  legalEntityId: string,
  personIds: readonly string[],
  dates: readonly string[],
): Promise<Map<string, string[]>> {
  const { rows } = await tx.query<{ person_id: string; entry_date: string }>(
    `SELECT DISTINCT subject_ref->>'person_id' AS person_id,
            subject_ref->>'entry_date' AS entry_date
       FROM review_queue_item
      WHERE legal_entity_id = $1 AND kind = 'cross_contract_overlap' AND status <> 'resolved'
        AND subject_ref->>'person_id' = ANY($2::text[])
        AND subject_ref->>'entry_date' = ANY($3::text[])
      ORDER BY person_id, entry_date`,
    [legalEntityId, personIds, dates],
  )
  const result = new Map<string, string[]>()
  for (const row of rows) {
    const entries = result.get(row.person_id) ?? []
    entries.push(row.entry_date)
    result.set(row.person_id, entries)
  }
  return result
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
    summed_contract_seconds: insert.computation.summedContractSeconds,
    interval_union_seconds: insert.computation.intervalUnionSeconds,
    overlap_seconds: insert.computation.overlapSeconds,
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
       (id, legal_entity_id, person_id, entry_date, total_actual_seconds, summed_contract_seconds,
        interval_union_seconds, overlap_seconds, statutory_basic_seconds, statutory_overtime_seconds,
        contract_count, contributing_contract_ids, trace_id,
        concurrency_check_kind, over_16h, over_24h, statutory_day_seconds)
     SELECT m.id, m.legal_entity_id, m.person_id, m.entry_date::date, m.total_actual_seconds,
            m.summed_contract_seconds, m.interval_union_seconds, m.overlap_seconds,
            m.statutory_basic_seconds, m.statutory_overtime_seconds, m.contract_count,
            m.contributing_contract_ids, NULL, m.concurrency_check_kind, m.over_16h, m.over_24h,
            m.statutory_day_seconds
       FROM jsonb_to_recordset($1::jsonb) AS m(
         id text, legal_entity_id text, person_id text, entry_date text,
         total_actual_seconds int, summed_contract_seconds int, interval_union_seconds int,
         overlap_seconds int, statutory_basic_seconds int, statutory_overtime_seconds int,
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

/** PD-661's dedicated, repair-only, no-override money blocker. */
async function openCrossContractOverlap(
  tx: Tx,
  params: {
    ctx: PersonDayWriteContext
    personId: string
    entryDate: string
    legalEntityId: string
    live: LiveCrossContractOverlap
  },
): Promise<void> {
  const legalEntityCode = await legalEntityCodeById(tx, params.legalEntityId)
  const sla = await queueItemSlaFor(tx, legalEntityCode, 'cross_contract_overlap')
  const live = params.live
  const evidence = liveCrossContractOverlapEvidence(live)
  const { rows: priorRows } = await tx.query<{ id: string }>(
    `SELECT id FROM review_queue_item
      WHERE legal_entity_id = $1 AND kind = 'cross_contract_overlap'
        AND status <> 'resolved'
        AND subject_ref->>'person_id' = $2 AND subject_ref->>'entry_date' = $3`,
    [params.legalEntityId, params.personId, params.entryDate],
  )
  const priorIds = new Set(priorRows.map((row) => row.id))
  await raiseQueueItems(
    tx,
    [
      {
        kind: 'cross_contract_overlap',
        subjectRef: { person_id: params.personId, entry_date: params.entryDate },
        evidence,
        personId: params.personId,
        period: params.entryDate.slice(0, 7),
        legalEntityId: params.legalEntityId,
        severity: 'critical',
        blocksCloseOverride: true,
      },
    ],
    () => sla,
  )

  // The generic writer owns SLA/due_at/idempotency. This detector adds an audit event for
  // newly created domain blockers and refreshes their live evidence on subsequent passes.
  const { rows: openItems } = await tx.query<{
    id: string
    evidence: Record<string, unknown>
  }>(
    `SELECT id, evidence FROM review_queue_item
      WHERE legal_entity_id = $1 AND kind = 'cross_contract_overlap'
        AND status <> 'resolved'
        AND subject_ref->>'person_id' = $2 AND subject_ref->>'entry_date' = $3
      ORDER BY id FOR UPDATE`,
    [params.legalEntityId, params.personId, params.entryDate],
  )
  for (const item of openItems) {
    if (!priorIds.has(item.id)) {
      await createAuditWriter().write({
        actorId: params.ctx.actorId,
        actorRole: params.ctx.actorRole,
        realm: params.ctx.realm,
        legalEntityId: params.legalEntityId,
        entityType: 'review_queue_item',
        entityId: item.id,
        action: 'create',
        before: null,
        after: {
          kind: 'cross_contract_overlap',
          subject_ref: { person_id: params.personId, entry_date: params.entryDate },
          evidence,
          blocks_close: true,
        },
        reason: 'PD-661 cross-contract overlap detected from live attendance intervals',
        reasonCodeId: null,
        ip: params.ctx.ip ?? null,
        station: params.ctx.station ?? null,
        requestId: params.ctx.requestId,
      })
    }
    const refreshed = await tx.query(
      `UPDATE review_queue_item SET evidence = $2::jsonb, updated_at = now()
        WHERE id = $1 AND evidence IS DISTINCT FROM $2::jsonb`,
      [item.id, JSON.stringify(evidence)],
    )
    if ((refreshed.rowCount ?? 0) === 0) continue
    await createAuditWriter().write({
      actorId: params.ctx.actorId,
      actorRole: params.ctx.actorRole,
      realm: params.ctx.realm,
      legalEntityId: params.legalEntityId,
      entityType: 'review_queue_item',
      entityId: item.id,
      action: 'update',
      before: { evidence: item.evidence },
      after: { evidence, evidence_refreshed_from_live_person_day: true },
      reason: params.ctx.reason ?? 'PD-661 refreshed overlap evidence from live attendance intervals',
      reasonCodeId: null,
      ip: params.ctx.ip ?? null,
      station: params.ctx.station ?? null,
      requestId: params.ctx.requestId,
    })
  }
}

async function autoResolveCrossContractOverlap(
  tx: Tx,
  ctx: PersonDayWriteContext,
  params: {
    personId: string
    entryDate: string
    legalEntityId: string
    live: LiveCrossContractOverlap
    personDayId: string | null
  },
): Promise<void> {
  const { rows: openItems } = await tx.query<{
    id: string
    status: string
    evidence: Record<string, unknown>
  }>(
    `SELECT id, status, evidence FROM review_queue_item
      WHERE legal_entity_id = $1 AND kind = 'cross_contract_overlap'
        AND status <> 'resolved'
        AND subject_ref->>'person_id' = $2 AND subject_ref->>'entry_date' = $3
      ORDER BY detected_at, id
      FOR UPDATE`,
    [params.legalEntityId, params.personId, params.entryDate],
  )
  for (const item of openItems) {
    const resolutionRef = {
      ...(params.personDayId ? { person_day_classification_id: params.personDayId } : {}),
      rechecked_entry_date: params.entryDate,
      live_interval_recheck: {
        has_positive_overlap: params.live.has_positive_overlap,
        overlap_seconds: params.live.overlap_seconds,
        same_date_overlap_seconds: params.live.same_date_overlap_seconds,
        cross_date_overlap_seconds: params.live.cross_date_overlap_seconds,
        cross_date_overlap_dates: params.live.cross_date_overlap_dates,
      },
      repaired_attendance_record_ids: params.live.attendance_record_ids,
    }
    const resolutionNote =
      'Automatically resolved after attendance intervals were repaired and the open month was reclassified.'
    await tx.query(
      `UPDATE review_queue_item
          SET status = 'resolved', resolution_kind = 'corrected',
              resolution_ref = $2::jsonb, resolution_note = $3,
              resolved_by = $4, resolved_at = now(), blocks_close = true
        WHERE id = $1`,
      [item.id, JSON.stringify(resolutionRef), resolutionNote, ctx.actorId],
    )
    await createAuditWriter().write({
      actorId: ctx.actorId,
      actorRole: ctx.actorRole,
      realm: ctx.realm,
      legalEntityId: params.legalEntityId,
      entityType: 'review_queue_item',
      entityId: item.id,
      action: 'update',
      before: { status: item.status, evidence: item.evidence },
      after: {
        status: 'resolved',
        resolution_kind: 'corrected',
        resolution_ref: resolutionRef,
        repair: {
          attendance_record_ids: resolutionRef.repaired_attendance_record_ids,
          intervals: params.live.contributions.map((row) => ({
            entry_date: row.entry_date,
            attendance_record_id: row.attendance_record_id,
            employment_contract_id: row.employment_contract_id,
            intervals: row.intervals,
          })),
          person_day_classification_id: params.personDayId,
        },
      },
      reason: ctx.reason ?? 'PD-661 automatic resolution after attendance repair and reclassification',
      reasonCodeId: null,
      ip: ctx.ip ?? null,
      station: ctx.station ?? null,
      requestId: ctx.requestId,
    })
  }
}

function contributionEvidence(rows: readonly DayRow[]): Array<Record<string, unknown>> {
  return rows.map((row) => {
    const seconds = Number(row.actual_seconds)
    const intervals = row.time_intervals.map((interval) => ({
      in_at: interval.in_at instanceof Date ? interval.in_at.toISOString() : interval.in_at,
      out_at: interval.out_at instanceof Date ? interval.out_at.toISOString() : interval.out_at,
    }))
    return {
      attendance_record_id: row.attendance_record_id,
      employment_contract_id: row.employment_contract_id,
      // The production reader (`person-month.service.ts:394`) reads `site_id` off each
      // contribution; the authoritative per-record value is `day_classification.actual_seconds`
      // and lands in `payable_seconds`, with `actual_seconds` kept as the named twin.
      site_id: row.site_id,
      payable_seconds: seconds,
      actual_seconds: seconds,
      // Keep the prior single-interval evidence keys for existing readers. Never use an
      // envelope for multiple intervals: `intervals` is the authoritative physical evidence.
      in_at: intervals.length === 1 ? intervals[0]?.in_at : null,
      out_at: intervals.length === 1 ? intervals[0]?.out_at : null,
      intervals,
      times_unknown: row.times_unknown,
    }
  })
}

function mapPersonDay(
  row: PersonDayDbRow,
  crossContractOverlapOpen: boolean,
): PersonDayClassificationRow {
  return personDayClassificationRowSchema.parse({
    id: row.id,
    legal_entity_id: row.legal_entity_id,
    person_id: row.person_id,
    entry_date: row.entry_date,
    total_actual_seconds: row.total_actual_seconds,
    summed_contract_seconds: row.summed_contract_seconds,
    interval_union_seconds: row.interval_union_seconds,
    overlap_seconds: row.overlap_seconds,
    cross_contract_overlap_open: crossContractOverlapOpen,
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

/**
 * PD-673 §16 item 4: `over_16h_person_day` is evidence-only and is SUPPRESSED when the roster
 * itself explains the span (a 24-hour window: a 24 h shift type or an approved R-12 coverage
 * exception) — the same rule `attendance/records/alerts.service.ts` applies at record-write
 * time. This pass is the authoritative re-evaluation, so without the same gate it re-opened
 * what the write path had correctly left closed. The stored `over_16h` column stays the raw
 * fact (total > 16 h); only the queue item is gated. `over_24h_person_day` is never gated.
 */
async function over16hAlertDue(over16h: boolean, personId: string, entryDate: string): Promise<boolean> {
  if (!over16h) return false
  const window = await hasFullDayWindowFor(personId, entryDate)
  return !(window !== null && window.hours >= 24)
}
