import type pg from 'pg'
import { ulid } from 'ulid'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  SUBJECT_FLAG_REASON_AR,
  type ApprovalStationRow,
  type BatchInput,
  type BatchResponse,
  type SubjectFlag,
} from '@tajwal/contracts'
import { appPool } from '../../platform/db/pool.js'
import { withTransaction, type Tx } from '../../platform/db/tx.js'
import { assertStationAuthorization } from './approval.service.js'
import { loadDepartmentSubjectContext, loadStationById, loadStationsForChain } from './chain.service.js'
import type { ActorContext, BatchService } from './index.js'
import { createNotificationRouter } from './notifications.factories.js'
import { nextHoldingStation } from './state-machine.js'

/**
 * `PgBatchService` — approve-all-except-flagged and the flag rail (spec §2.5, §7;
 * PD-457, PD-454). `batch()` is steps 1-7 of §2.5, verbatim; `flagsFor()` is the
 * five actor-independent flags from `approval_subject_flag` (0607) PLUS the
 * actor-dependent sixth, `edited_since_last_view`, ANDed in here — never in the view.
 *
 * The station authorisation is `approval.service.ts`'s `assertStationAuthorization` (PD-466:
 * the actor's own right, else a live delegation whose delegator is recorded on every action
 * of the batch); the batch's «subject» for the scope check is the station's department
 * (`loadDepartmentSubjectContext`), since a batch has no single subject row.
 */

type Queryable = Pick<pg.Pool | pg.PoolClient, 'query'>

// ------------------------------------------------------------------ error builders


function countMismatch(currentCount: number, flaggedCount: number, expectedCount: number): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.CountMismatch,
    status: 409,
    messageAr: 'عدد السجلات لا يطابق ما ظهر على الشاشة — أعد التحميل وحاول مجدداً',
    messageEn:
      `expected_count ${expectedCount} disagrees with the server-recomputed ` +
      `current_count ${currentCount} (flagged_count ${flaggedCount})`,
    details: { current_count: currentCount, flagged_count: flaggedCount },
  })
}

function exceptionsNotViewed(subjectCount: number, threshold: number): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ExceptionsNotViewed,
    status: 409,
    messageAr: 'يجب عرض قائمة الاستثناءات قبل الاعتماد الجماعي لهذا العدد من السجلات',
    messageEn:
      `${subjectCount} subjects exceeds batch_view_threshold ${threshold} with no valid ` +
      `station_view_receipt by this actor for this station within view_receipt_ttl_minutes`,
    details: { current_count: subjectCount, threshold },
  })
}

/**
 * PD-190: `BatchService.batch`'s signature (`index.ts`) carries no dedicated code for
 * "batch not supported at a dual station" — none of the eight untyped phase-6 codes
 * fits, and `packages/contracts/**` is out of this task's scope to extend. Reusing
 * `SameApproverTwice` (409): both codes exist because a dual station's "two DISTINCT
 * people" rule has no safe single-actor answer, and the message states plainly that
 * this is a deliberate scope cut, not a misfire of the dual mechanic itself.
 */
function dualStationBatchNotSupported(stationId: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.SameApproverTwice,
    status: 409,
    messageAr: 'الاعتماد الجماعي غير مدعوم لمحطة تتطلب موافقتين مستقلتين',
    messageEn:
      `batch is not supported at station ${stationId} (allows_dual): a bulk approval cannot ` +
      `safely resolve which subjects already carry a distinct second approver this visit — ` +
      `use /approvals/{station}/act per subject at a dual station (P6-T05's own scope cut, reported)`,
    details: { station_id: stationId },
  })
}

// -------------------------------------------------------------------------- flags

/**
 * PD-457: the five actor-independent flags (`approval_subject_flag`, 0607) plus the
 * sixth, `edited_since_last_view` — an `audit_event` on the record after a
 * `station_view_receipt` this actor held for the SAME scope, BEFORE that edit. "The
 * actor's latest receipt" (spec §2.5) is anchored to the edit's own moment: an EXISTS
 * join against any qualifying receipt, not a bare `MAX(viewed_at)` compared against
 * `now()`. That distinction matters because `queue()`'s own `with_receipt=true` writes
 * a FRESH receipt (real wall-clock `now()`) on every read, including reads that run
 * AFTER a record was flagged — a "globally latest receipt" comparison would let an
 * unrelated later viewing silently un-flag a row the fixture built to stay flagged
 * (`fixtures/p6/shutdown-batch.ts`'s `flagEditedSinceLastView` seeds exactly this: a
 * receipt then an edit, both dated in the fixture's May 2026, followed later in the
 * SAME test by two real `with_receipt=true` reads whose receipts land in real time).
 * "No receipt → the flag is never raised" falls out of the EXISTS with no extra code:
 * zero qualifying receipts means the join finds nothing.
 */
async function flagsForImpl(
  runner: Queryable,
  recordIds: string[],
  actorId: string,
  scope: { departmentId: string; dateFrom: string; dateTo: string },
): Promise<Record<string, Array<{ flag: SubjectFlag; reason_ar: string }>>> {
  const result: Record<string, Array<{ flag: SubjectFlag; reason_ar: string }>> = {}
  if (recordIds.length === 0) return result

  const { rows: viewRows } = await runner.query<{
    attendance_record_id: string
    flag: SubjectFlag
    reason_ar: string
  }>(
    `SELECT attendance_record_id, flag, reason_ar
       FROM approval_subject_flag
      WHERE attendance_record_id = ANY($1::text[])`,
    [recordIds],
  )
  for (const row of viewRows) {
    const list = result[row.attendance_record_id] ?? (result[row.attendance_record_id] = [])
    list.push({ flag: row.flag, reason_ar: row.reason_ar })
  }

  const { rows: editedRows } = await runner.query<{ attendance_record_id: string }>(
    `SELECT DISTINCT ae.entity_id AS attendance_record_id
       FROM audit_event ae
      WHERE ae.entity_type = 'attendance_record'
        AND ae.entity_id = ANY($1::text[])
        AND EXISTS (
          SELECT 1 FROM station_view_receipt svr
           WHERE svr.actor_id = $2
             AND svr.scope_ref ->> 'department_id' = $3
             AND svr.scope_ref ->> 'date_from' = $4
             AND svr.scope_ref ->> 'date_to' = $5
             AND svr.viewed_at < ae.at
        )`,
    [recordIds, actorId, scope.departmentId, scope.dateFrom, scope.dateTo],
  )
  for (const row of editedRows) {
    const list = result[row.attendance_record_id] ?? (result[row.attendance_record_id] = [])
    list.push({ flag: 'edited_since_last_view', reason_ar: SUBJECT_FLAG_REASON_AR.edited_since_last_view })
  }

  return result
}

// -------------------------------------------------------------------- authorisation


// ------------------------------------------------------------------ workflow_setting

type WorkflowSetting = { threshold: number; ttlMinutes: number }

/** `payroll_setting`'s "default row" idiom (spec §2.5 step 5) — `workflow_setting`
 *  (0601) carries no seed row of its own, so a missing row means the DDL defaults. */
async function loadWorkflowSetting(runner: Queryable, legalEntityId: string): Promise<WorkflowSetting> {
  const { rows } = await runner.query<{ batch_view_threshold: number; view_receipt_ttl_minutes: number }>(
    `SELECT batch_view_threshold, view_receipt_ttl_minutes FROM workflow_setting WHERE legal_entity_id = $1`,
    [legalEntityId],
  )
  const row = rows[0]
  return row
    ? { threshold: row.batch_view_threshold, ttlMinutes: row.view_receipt_ttl_minutes }
    : { threshold: 200, ttlMinutes: 30 }
}

/** A `view_receipt_id` the request names must be THIS actor's own, for THIS station,
 *  inside `view_receipt_ttl_minutes` (spec §2.5 step 5). */
async function hasValidReceipt(
  runner: Queryable,
  receiptId: string,
  actorId: string,
  stationId: string,
  ttlMinutes: number,
): Promise<boolean> {
  const { rows } = await runner.query<{ id: string }>(
    `SELECT id FROM station_view_receipt
      WHERE id = $1 AND actor_id = $2 AND station_id = $3
        AND now() - viewed_at < ($4 || ' minutes')::interval`,
    [receiptId, actorId, stationId, ttlMinutes],
  )
  return rows.length > 0
}

// ------------------------------------------------------------------------- subjects

type SubjectRow = { id: string; person_id: string; entry_date: string; payable_seconds: number }

/** Spec §2.5 step 2, a HOLDING station: "records in_chain at the station within scope
 *  (department + [date_from, date_to] inclusive dates) — the FULL set, never a page." */
async function loadHoldingSubjects(
  runner: Queryable,
  stationId: string,
  legalEntityId: string,
  scope: BatchInput['scope'],
): Promise<SubjectRow[]> {
  const { rows } = await runner.query<SubjectRow>(
    `SELECT ar.id, ar.person_id, ar.entry_date::text AS entry_date, ar.payable_seconds
       FROM attendance_record ar
      WHERE ar.legal_entity_id = $1
        AND ar.current_station_id = $2
        AND ar.status = 'in_chain'
        AND ar.department_id = $3
        AND ar.entry_date >= $4::date
        AND ar.entry_date <= $5::date
      ORDER BY ar.entry_date, ar.id`,
    [legalEntityId, stationId, scope.department_id, scope.date_from, scope.date_to],
  )
  return rows
}

/**
 * Spec §2.4/§2.5, a CLIENT (`holds_subject = false`) station: the client station never
 * holds the record (`current_station_id` never equals a client station's id — the engine
 * moves the record straight on to the next HOLDING station the moment the item opens),
 * so the batch's subject set here is the OPEN client items (`pending`/`reopened`) for
 * records within scope — the SAME set `ApprovalService.queue()`'s own client-station
 * branch reads (`approval.service.ts`: `ca.station_id = $2 AND ca.state IN ('pending',
 * 'reopened')`). Before this fix, `loadHoldingSubjects` was used unconditionally and a
 * client station's `current_station_id` predicate matched nothing — `current_count 0`
 * on every client-station batch (this task's own defect (b)).
 */
async function loadClientSubjects(
  runner: Queryable,
  stationId: string,
  legalEntityId: string,
  scope: BatchInput['scope'],
): Promise<SubjectRow[]> {
  const { rows } = await runner.query<SubjectRow>(
    `SELECT ar.id, ar.person_id, ar.entry_date::text AS entry_date, ar.payable_seconds
       FROM attendance_record ar
       JOIN client_approval ca ON ca.attendance_record_id = ar.id
      WHERE ar.legal_entity_id = $1
        AND ca.station_id = $2
        AND ca.state IN ('pending', 'reopened')
        AND ar.department_id = $3
        AND ar.entry_date >= $4::date
        AND ar.entry_date <= $5::date
      ORDER BY ar.entry_date, ar.id`,
    [legalEntityId, stationId, scope.department_id, scope.date_from, scope.date_to],
  )
  return rows
}

// ---------------------------------------------------------------------------- batch

export function createPgBatchService(): BatchService {
  return {
    async flagsFor(
      recordIds: string[],
      actorId: string,
      scope: { departmentId: string; dateFrom: string; dateTo: string },
      tx?: Tx,
    ): Promise<Record<string, Array<{ flag: SubjectFlag; reason_ar: string }>>> {
      return flagsForImpl(tx ?? appPool(), recordIds, actorId, scope)
    },

    async batch(stationId: string, input: BatchInput, actorIn: ActorContext): Promise<BatchResponse> {
      let actor = actorIn
      const pool = appPool()

      // (1) the station, tenancy-scoped (a foreign entity's station does not exist to
      // this query — the controller's notFoundOn404 turns that into 404), then the
      // station's role within scope.
      const station: ApprovalStationRow | undefined = await loadStationById(pool, stationId, actor.legalEntityId)
      if (!station) throw new Error(`approval_station ${stationId} does not exist`)

      if (station.allows_dual) throw dualStationBatchNotSupported(stationId)

      const deptContext = await loadDepartmentSubjectContext(input.scope.department_id)
      if (!deptContext) throw new Error(`department ${input.scope.department_id} does not exist`)
      // The same authorisation the single act uses (PD-466): the actor's own right, else
      // a live delegation — whose delegator is then recorded on every action of the batch.
      const resolution = await withTransaction((tx) =>
        assertStationAuthorization(tx, actor, station.role_id, station.id, {
          departmentId: input.scope.department_id,
          siteId: deptContext.siteId,
          clientId: deptContext.clientId,
          legalEntityId: deptContext.legalEntityId,
          entryDate: input.scope.date_from,
        }),
      )
      actor =
        resolution.actingForUserId !== null
          ? { ...actor, actingForUserId: resolution.actingForUserId, delegationId: resolution.delegationId }
          : actor

      // (2) subjects — the full set, server-side. Spec §2.4: a CLIENT station never holds
      // the record, so its subject set is the open client items, never `current_station_id`.
      const subjects = station.holds_subject
        ? await loadHoldingSubjects(pool, stationId, actor.legalEntityId, input.scope)
        : await loadClientSubjects(pool, stationId, actor.legalEntityId, input.scope)
      const subjectIds = subjects.map((s) => s.id)
      const subjectById = new Map(subjects.map((s) => [s.id, s]))

      // (3) flagged := subjects ∩ approval_subject_flag ∪ edited_since_last_view,
      // narrowed to filter.kinds when given (PD-457, this task's brief).
      const flagsMap = await flagsForImpl(pool, subjectIds, actor.actorId, {
        departmentId: input.scope.department_id,
        dateFrom: input.scope.date_from,
        dateTo: input.scope.date_to,
      })
      const kindsFilter = input.filter.kinds && input.filter.kinds.length > 0 ? new Set(input.filter.kinds) : null
      const matchingFlags = (id: string): Array<{ flag: SubjectFlag; reason_ar: string }> => {
        const all = flagsMap[id] ?? []
        return kindsFilter ? all.filter((f) => kindsFilter.has(f.flag)) : all
      }
      const flaggedIds = subjectIds.filter((id) => matchingFlags(id).length > 0)
      const flaggedIdSet = new Set(flaggedIds)
      const unflaggedIds = subjectIds.filter((id) => !flaggedIdSet.has(id))

      // (4) the button's number must be true.
      const currentCount = unflaggedIds.length
      if (currentCount !== input.expected_count) {
        throw countMismatch(currentCount, flaggedIds.length, input.expected_count)
      }

      // (5) over the threshold with nothing recently viewed → refused.
      const setting = await loadWorkflowSetting(pool, actor.legalEntityId)
      if (subjectIds.length > setting.threshold) {
        const valid = input.view_receipt_id
          ? await hasValidReceipt(pool, input.view_receipt_id, actor.actorId, stationId, setting.ttlMinutes)
          : false
        if (!valid) throw exceptionsNotViewed(subjectIds.length, setting.threshold)
      }

      // (6) ONE transaction — the writes, in bulk. None of the "where does the record go
      // next" resolution applies at a CLIENT station (spec §2.4: it never holds the
      // record, so nothing here ever moves it) — `nextHolding`/`opensClientItem` stay at
      // their empty defaults for that branch.
      const stations = station.holds_subject ? await loadStationsForChain(pool, station.chain_id) : []
      const nextHolding = station.holds_subject ? nextHoldingStation(stations, station) : null
      const immediateNext = station.holds_subject ? stations.find((s) => s.sequence === station.sequence + 1) : undefined
      const opensClientItem = immediateNext !== undefined && immediateNext.station_kind === 'client_rep'

      const batchId = ulid()
      const startedAt = performance.now()

      await withTransaction(async (tx) => {
        await tx.query(
          `INSERT INTO approval_batch
             (id, legal_entity_id, station_id, actor_id, acting_for_user_id, scope_ref,
              subject_count, excluded_flagged_count, filter, reason, view_receipt_id, duration_ms)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9::jsonb, $10, $11, NULL)`,
          [
            batchId,
            actor.legalEntityId,
            stationId,
            actor.actorId,
            actor.actingForUserId,
            JSON.stringify(input.scope),
            unflaggedIds.length,
            flaggedIds.length,
            JSON.stringify(input.filter),
            input.reason,
            input.view_receipt_id ?? null,
          ],
        )

        if (unflaggedIds.length > 0) {
          const actionIds = unflaggedIds.map(() => ulid())
          await tx.query(
            `INSERT INTO approval_action
               (id, subject_kind, subject_ref, station_id, actor_id, acting_for_user_id, delegation_id,
                decision, reason_code_id, note, at, batch_id, from_station_id, to_station_id,
                subject_hours_snapshot)
             SELECT u.id, 'attendance_record', ar.id, $2, $3, $4, $5,
                    'approve', NULL, NULL, now(), $6, $2, $7, ar.payable_seconds
               FROM unnest($1::text[], $8::text[]) AS u(id, record_id)
               JOIN attendance_record ar ON ar.id = u.record_id`,
            [
              actionIds,
              stationId,
              actor.actorId,
              actor.actingForUserId,
              actor.delegationId,
              batchId,
              nextHolding?.id ?? null,
              unflaggedIds,
            ],
          )

          if (opensClientItem && immediateNext) {
            const capIds = unflaggedIds.map(() => ulid())
            await tx.query(
              `INSERT INTO client_approval
                 (id, legal_entity_id, attendance_record_id, station_id, commercial_contract_id,
                  state, required_approvals)
               SELECT u.id, ar.legal_entity_id, ar.id, $2,
                      (SELECT cc.id FROM commercial_contract cc
                         WHERE cc.client_id = s.client_id
                           AND cc.valid_from <= ar.entry_date
                           AND (cc.valid_to IS NULL OR ar.entry_date < cc.valid_to)
                         ORDER BY cc.valid_from DESC LIMIT 1),
                      'pending', $3
                 FROM unnest($1::text[], $4::text[]) AS u(id, record_id)
                 JOIN attendance_record ar ON ar.id = u.record_id
                 JOIN site s ON s.id = ar.site_id
               ON CONFLICT (attendance_record_id) DO NOTHING`,
              [capIds, immediateNext.id, immediateNext.allows_dual ? 2 : 1, unflaggedIds],
            )
          }

          if (station.holds_subject) {
            await tx.query(
              `UPDATE attendance_record
                  SET status = CASE WHEN $2::text IS NOT NULL THEN 'in_chain' ELSE 'approved' END,
                      current_station_id = $2,
                      current_station_since = CASE WHEN $2::text IS NOT NULL THEN now() ELSE NULL END
                WHERE id = ANY($1::text[])`,
              [unflaggedIds, nextHolding?.id ?? null],
            )
          } else {
            // Spec §2.4: the client station never holds the record — its own item is the
            // only thing this decision touches. No `attendance_record` UPDATE (the record
            // already sits at whatever holding station it was moved to when the item
            // opened) and no new `client_approval` row (`loadClientSubjects` only ever
            // returns records that already carry one, `pending`/`reopened`).
            await tx.query(
              `UPDATE client_approval
                  SET state = 'approved', completed_at = now(),
                      first_action_at = coalesce(first_action_at, now())
                WHERE attendance_record_id = ANY($1::text[]) AND station_id = $2`,
              [unflaggedIds, stationId],
            )
          }
        }

        await createNotificationRouter().notify(
          {
            kind: 'batch_completed',
            severity: 'info',
            entity: { type: 'approval_batch', id: batchId },
            recipients: { userIds: [actor.actorId] },
            titleAr: 'اكتمل الاعتماد الجماعي',
            bodyAr: `تم اعتماد ${unflaggedIds.length} من ${subjectIds.length} سجلاً في الدفعة`,
            dedupeKey: `batch_completed:${batchId}:${actor.actorId}`,
          },
          tx,
        )
      })

      const durationMs = Math.round(performance.now() - startedAt)

      // (7) the response — every excluded row states its own flags.
      const excluded = flaggedIds.map((id) => {
        const subject = subjectById.get(id)
        if (!subject) throw new Error(`batch: subject ${id} vanished between the read and the response`)
        return {
          attendance_record_id: id,
          person_id: subject.person_id,
          entry_date: subject.entry_date,
          flags: matchingFlags(id),
        }
      })

      return { batch_id: batchId, approved_count: unflaggedIds.length, excluded, duration_ms: durationMs }
    },
  }
}
