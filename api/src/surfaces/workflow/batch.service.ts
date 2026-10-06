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
import { drainClassificationRequestsForDailySheet } from '../../operations/classification/index.js'
import { withTransaction, type Tx } from '../../platform/db/tx.js'
import { approveDailySheetBatchMember, assertStationAuthorization } from './approval.service.js'
import { loadDepartmentSubjectContext, loadStationById } from './chain.service.js'
import type { ActorContext, BatchService } from './index.js'
import { createNotificationRouter } from './notifications.factories.js'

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

/** PD-652/655: a shared destination is insufficient if sheet-specific authorization
 * makes the actor carry through differently (including a different delegation).
 */
export function assertCommonDailySheetRouteSignature(
  commonSignature: string | null,
  signature: string,
  dailySheetId: string,
): string {
  if (commonSignature !== null && signature !== commonSignature) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.InvalidRoute,
      status: 422,
      messageAr: 'يختلف مسار التمرير بين الكشوف — أرسل كل مجموعة على حدة',
      messageEn: `daily-sheet batch carry-through differs for ${dailySheetId}`,
      details: { daily_sheet_id: dailySheetId, route_signature: signature },
    })
  }
  return signature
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
  scope: { department_id: string; date_from: string; date_to: string },
  ttlMinutes: number,
): Promise<boolean> {
  const { rows } = await runner.query<{ id: string }>(
    `SELECT id FROM station_view_receipt
      WHERE id = $1 AND actor_id = $2 AND station_id = $3
        AND scope_ref = $4::jsonb
        AND now() - viewed_at < ($5 || ' minutes')::interval`,
    [receiptId, actorId, stationId, JSON.stringify(scope), ttlMinutes],
  )
  return rows.length > 0
}

// ------------------------------------------------------------------------- subjects

type DailySheetBatchRow = {
  daily_sheet_id: string
  attendance_record_id: string
  person_id: string
  entry_date: string
}

async function batchDailySheets(
  stationId: string,
  input: BatchInput,
  actor: ActorContext,
): Promise<BatchResponse> {
  const pendingTargets = await appPool().query<{ department_id: string; sheet_date: string }>(
    `SELECT DISTINCT ds.department_id, ds.sheet_date::text AS sheet_date
       FROM approval_instance ai
       JOIN daily_sheet ds ON ds.id = ai.daily_sheet_id AND ds.legal_entity_id = ai.legal_entity_id
      WHERE ai.legal_entity_id = $1 AND ai.current_station_id = $2
        AND ai.state IN ('at_station', 'returned') AND ds.department_id = $3
        AND ds.sheet_date >= $4::date AND ds.sheet_date <= $5::date
      ORDER BY ds.sheet_date::text`,
    [actor.legalEntityId, stationId, input.scope.department_id, input.scope.date_from, input.scope.date_to],
  )
  for (const target of pendingTargets.rows) await drainClassificationRequestsForDailySheet({
    legalEntityId: actor.legalEntityId,
    departmentId: target.department_id,
    date: target.sheet_date,
  })
  return withTransaction(async (tx) => {
    const { rows: candidateRows } = await tx.query<DailySheetBatchRow>(
      `SELECT ds.id AS daily_sheet_id, ar.id AS attendance_record_id, ar.person_id,
              ar.entry_date::text AS entry_date
         FROM approval_instance ai
         JOIN daily_sheet ds ON ds.id = ai.daily_sheet_id AND ds.legal_entity_id = ai.legal_entity_id
         JOIN attendance_record ar ON ar.legal_entity_id = ds.legal_entity_id
          AND ar.department_id = ds.department_id AND ar.entry_date = ds.sheet_date
          AND NOT ar.voided_by_reattribution
        WHERE ai.legal_entity_id = $1 AND ai.current_station_id = $2
          AND ai.state IN ('at_station', 'returned') AND ds.department_id = $3
          AND ds.sheet_date >= $4::date AND ds.sheet_date <= $5::date
        ORDER BY ds.sheet_date, ds.id, ar.id
        FOR UPDATE OF ai, ds, ar`,
      [actor.legalEntityId, stationId, input.scope.department_id, input.scope.date_from, input.scope.date_to],
    )
    const sheetIds = [...new Set(candidateRows.map((row) => row.daily_sheet_id))]
    const recordIds = candidateRows.map((row) => row.attendance_record_id)
    const flagsMap = await flagsForImpl(tx, recordIds, actor.actorId, {
      departmentId: input.scope.department_id,
      dateFrom: input.scope.date_from,
      dateTo: input.scope.date_to,
    })
    const kindsFilter = input.filter.kinds?.length ? new Set(input.filter.kinds) : null
    const matchingFlags = (recordId: string) => {
      const all = flagsMap[recordId] ?? []
      return kindsFilter ? all.filter((flag) => kindsFilter.has(flag.flag)) : all
    }
    const flaggedSheetIds = new Set<string>()
    for (const row of candidateRows) {
      if (matchingFlags(row.attendance_record_id).length > 0) flaggedSheetIds.add(row.daily_sheet_id)
    }
    const unflaggedSheetIds = sheetIds.filter((id) => !flaggedSheetIds.has(id))
    if (unflaggedSheetIds.length !== input.expected_count) {
      throw countMismatch(unflaggedSheetIds.length, flaggedSheetIds.size, input.expected_count)
    }

    const setting = await loadWorkflowSetting(tx, actor.legalEntityId)
    if (sheetIds.length > setting.threshold) {
      const valid = input.view_receipt_id
        ? await hasValidReceipt(
            tx,
            input.view_receipt_id,
            actor.actorId,
            stationId,
            input.scope,
            setting.ttlMinutes,
          )
        : false
      if (!valid) throw exceptionsNotViewed(sheetIds.length, setting.threshold)
    }

    const batchId = ulid()
    const startedAt = performance.now()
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
        unflaggedSheetIds.length,
        flaggedSheetIds.size,
        JSON.stringify(input.filter),
        input.reason,
        input.view_receipt_id ?? null,
      ],
    )
    let commonSignature: string | null = null
    for (const dailySheetId of unflaggedSheetIds) {
      const signature = await approveDailySheetBatchMember(
        tx,
        stationId,
        dailySheetId,
        input.route ?? [],
        actor,
        batchId,
      )
      commonSignature = assertCommonDailySheetRouteSignature(commonSignature, signature, dailySheetId)
    }
    await createNotificationRouter().notify(
      {
        kind: 'batch_completed',
        severity: 'info',
        entity: { type: 'approval_batch', id: batchId },
        recipients: { userIds: [actor.actorId] },
        titleAr: 'اكتمل الاعتماد الجماعي',
        bodyAr: `تم اعتماد ${unflaggedSheetIds.length} كشفاً من ${sheetIds.length} كشف`,
        dedupeKey: `batch_completed:${batchId}:${actor.actorId}`,
      },
      tx,
    )
    const excluded = candidateRows.flatMap((row) => {
      if (!flaggedSheetIds.has(row.daily_sheet_id)) return []
      const flags = matchingFlags(row.attendance_record_id)
      if (flags.length === 0) return []
      return [{
        attendance_record_id: row.attendance_record_id,
        person_id: row.person_id,
        entry_date: row.entry_date,
        flags,
      }]
    })
    return {
      batch_id: batchId,
      approved_count: unflaggedSheetIds.length,
      excluded,
      duration_ms: Math.round(performance.now() - startedAt),
    }
  })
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
      if (deptContext.legalEntityId !== actor.legalEntityId) {
        throw new Error(`department ${input.scope.department_id} does not exist`)
      }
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

      const { rows: chainRows } = await pool.query<{ attendance_chain: boolean }>(
        `SELECT c.scope_kind = 'client' AND EXISTS (
                  SELECT 1 FROM approval_station origin
                   WHERE origin.chain_id = c.id AND origin.station_kind = 'preparer'
                ) AS attendance_chain
           FROM approval_chain c WHERE c.id = $1 AND c.legal_entity_id = $2`,
        [station.chain_id, actor.legalEntityId],
      )
      if (chainRows[0]?.attendance_chain) return batchDailySheets(stationId, input, actor)
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.InvalidRoute,
        status: 422,
        messageAr: 'اعتماد الحضور الجماعي يتطلب مسار كشف يومي موقّع',
        messageEn: `attendance batches require a client-scoped daily-sheet chain at station ${stationId}`,
        details: { station_id: stationId },
      })


    },
  }
}
