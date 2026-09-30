import { ulid } from 'ulid'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  type ActInput,
  type ActResponse,
  type ApprovalActionHistoryRow,
  type ApprovalQueueQuery,
  type ApprovalQueueResponse,
  type ApprovalStationRow,
  type ApprovalSubjectKind,
  type ClientApprovalRow,
  type ClientApprovalState,
  type ClientPendingQuery,
  type ClientPendingResponse,
  type FieldError,
  type HistoryQuery,
  type HistoryResponse,
  type NotificationKind,
  type RejectInput,
  type RejectResponse,
  type SubmitResponse,
} from '@tajwal/contracts'
import { resolveActiveDelegations, scoped, type ScopeContext } from '../../kernel/iam/index.js'
import { appPool } from '../../platform/db/pool.js'
import { pageOf, pagedList } from '../../platform/http/pagination.js'
import type { WriteContext } from '../../platform/db/repository.js'
import { withTransaction, type Tx } from '../../platform/db/tx.js'
import { businessDateStart, today } from '../../platform/time.js'
import { queueItemSubject } from '../../operations/attendance/index.js'
import { loadStationById, loadStationsForChain, mapStationRow } from './chain.service.js'
import type { ActorContext, ApprovalService } from './index.js'
import { nextHoldingStation, previousHoldingStation, previousStation } from './state-machine.js'
import { createNotificationRouter } from './notifications.factories.js'
import { createBatchService } from './batch.factories.js'

/**
 * `PgApprovalService` — the one-subject act/reject path, the queue, the
 * history read and the two cross-module entry points `submit`/`reopen` (spec
 * §2.2, §2.4, §2.8; `index.ts`'s own `ApprovalService` doc comments).
 *
 * `act`/`reject` take an `ActorContext`, never a `ScopeContext` — the
 * authorisation question this file answers is narrower than the ordinary
 * `scoped()` read: "does THIS PERSON hold THIS STATION'S role, with a data
 * scope covering THIS SUBJECT" (spec §2.2's "the pool = users holding role_id
 * with a data_scope covering the subject"), which is a per-station, per-row
 * fact `assertStationAuthorization` below checks directly against
 * `user_role`/`data_scope`, not the caller's whole `ScopeContext.scopes` array.
 * Every query in this file still carries an explicit
 * `legal_entity_id = actor.legalEntityId` (or the caller's `ScopeContext` via
 * `scoped()`, for `clientPendingRead`) predicate — CONVENTIONS §4's mandatory
 * scope, written directly because the interfaces this file implements do not
 * carry a `ScopeContext` to run `kernel/iam`'s `scoped()` through.
 */

// -------------------------------------------------------------- error builders

function notAtStation(stationId: string, subjectRef: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.NotAtStation,
    status: 409,
    messageAr: 'السجل ليس في هذه المحطة حالياً',
    messageEn: `attendance_record ${subjectRef} is not currently at station ${stationId}`,
    details: { station_id: stationId, subject_ref: subjectRef },
  })
}

function sameApproverTwice(stationId: string, effectiveActorId: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.SameApproverTwice,
    status: 409,
    messageAr: 'هذا الشخص وافق على هذه المحطة مسبقاً في هذه الزيارة',
    messageEn: `${effectiveActorId} has already approved this subject at station ${stationId} in its current visit`,
    details: { station_id: stationId, actor_id: effectiveActorId },
  })
}

function stationRoleMismatch(roleId: string, effectiveActorId: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.StationRoleMismatch,
    status: 403,
    messageAr: 'لا تملك دور المحطة أو نطاق البيانات اللازم لهذا الإجراء',
    messageEn: `${effectiveActorId} does not hold role ${roleId} with a data scope covering this subject`,
    details: { role_id: roleId, actor_id: effectiveActorId },
  })
}

/** Spec §2.8: a live delegation exists TO the actor, but none of them covers this
 *  station/scope/date for this subject — distinct from `stationRoleMismatch` (no
 *  live delegation at all, M4 case 3's "outside dates"). */
function delegationOutOfScope(stationId: string, actorId: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.DelegationOutOfScope,
    status: 403,
    messageAr: 'التفويض القائم لا يغطي محطة أو نطاق هذا الإجراء',
    messageEn: `${actorId} holds an active delegation, but none of them covers station ${stationId} for this subject`,
    details: { station_id: stationId, actor_id: actorId },
  })
}

/** PD-344's shape (`overtime-authorization.service.ts` `revoke()`'s own copy): a
 *  `reason_code_id` that does not resolve in the caller's legal entity, or names a
 *  retired row, is a 422 `ValidationFailed` naming the field — never a bare FK
 *  violation and never a write that then has to be undone. */
function reasonCodeNotFound(reasonCodeId: string): DomainError {
  const fields: FieldError[] = [
    {
      path: 'reason_code_id',
      code: 'not_found',
      message_en: 'no reason_code row named by reason_code_id',
      message_ar: 'سبب الرفض غير موجود',
    },
  ]
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr: 'مرجع غير صالح في طلب الرفض',
    messageEn: `reason_code_id ${reasonCodeId} does not resolve in the caller's legal entity`,
    details: { fields },
  })
}

/** `reason_code.requires_note` (RC-W4: «سبب آخر — يلزم بيان») is a per-code demand,
 *  not a blanket one — a blank or under-length note is the same 422 shape as a
 *  non-resolving reason, on `note` rather than `reason_code_id`. */
function noteRequired(reasonCodeId: string): DomainError {
  const fields: FieldError[] = [
    {
      path: 'note',
      code: 'required',
      message_en: 'this reason code requires a note',
      message_ar: 'هذا السبب يتطلب بياناً',
    },
  ]
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr: 'يلزم بيان مع هذا السبب',
    messageEn: `reason_code_id ${reasonCodeId} requires a note`,
    details: { fields },
  })
}

/** PD-344: the reason code must resolve in the CALLER's legal entity, and must not be
 *  retired, before `reject()` writes anything — the same rule `revoke()` already
 *  enforces for `revoke_reason_code_id`; only the FK held here before this fix. Also
 *  enforces the code's own `requires_note` (a note under 3 characters after trimming
 *  counts as absent — the same "blank note" a human would reject on sight). Called
 *  once from `reject()`'s single dispatch point, so both the holding-station and the
 *  client-station branches are covered by the one check. */
async function assertReasonCodeResolves(
  tx: Tx,
  reasonCodeId: string,
  legalEntityId: string,
  note: string | null,
): Promise<void> {
  const { rows } = await tx.query<{ id: string; requires_note: boolean }>(
    'SELECT id, requires_note FROM reason_code WHERE id = $1 AND legal_entity_id = $2 AND retired_at IS NULL',
    [reasonCodeId, legalEntityId],
  )
  const row = rows[0]
  if (!row) {
    throw reasonCodeNotFound(reasonCodeId)
  }
  if (row.requires_note && (note === null || note.trim().length < 3)) {
    throw noteRequired(reasonCodeId)
  }
}

// -------------------------------------------------------------------- rows

type RecordContextRow = {
  id: string
  status: string
  current_station_id: string | null
  current_station_since: Date | null
  payable_seconds: number
  device_seconds: number
  department_id: string | null
  site_id: string
  legal_entity_id: string
  entry_date: string
  entry_date_label: string
  created_by: string | null
  person_id: string
  person_name_ar: string
  client_id: string
  department_name_ar: string | null
}

/** `attendance_record` + its site's `client_id`, tenancy-scoped, `FOR UPDATE`
 *  (the brief: "load the subject FOR UPDATE inside `withTransaction`"). */
async function loadRecordForUpdate(
  tx: Tx,
  recordId: string,
  legalEntityId: string,
): Promise<RecordContextRow | undefined> {
  const { rows } = await tx.query<RecordContextRow>(
    `SELECT ar.id, ar.status, ar.current_station_id, ar.current_station_since,
            ar.payable_seconds, ar.device_seconds, ar.department_id, ar.site_id,
            ar.legal_entity_id, ar.entry_date::text AS entry_date,
            to_char(ar.entry_date, 'DD/MM/YYYY') AS entry_date_label,
            ar.created_by, ar.person_id,
            person.name_ar AS person_name_ar, s.client_id, department.name_ar AS department_name_ar
       FROM attendance_record ar
       JOIN site s ON s.id = ar.site_id
       JOIN person ON person.id = ar.person_id
       LEFT JOIN department ON department.id = ar.department_id
      WHERE ar.id = $1 AND ar.legal_entity_id = $2
      FOR UPDATE OF ar`,
    [recordId, legalEntityId],
  )
  return rows[0]
}

type ClientApprovalDbRow = {
  id: string
  legal_entity_id: string
  attendance_record_id: string
  station_id: string
  commercial_contract_id: string | null
  state: ClientApprovalState
  required_approvals: number
  opened_at: Date
  first_action_at: Date | null
  completed_at: Date | null
  reopened_count: number
  last_reason_code_id: string | null
  escalated_at: Date | null
}

function mapClientApprovalRow(row: ClientApprovalDbRow): ClientApprovalRow {
  return {
    id: row.id,
    legal_entity_id: row.legal_entity_id,
    attendance_record_id: row.attendance_record_id,
    station_id: row.station_id,
    commercial_contract_id: row.commercial_contract_id,
    state: row.state,
    required_approvals: row.required_approvals,
    opened_at: row.opened_at.toISOString(),
    first_action_at: row.first_action_at ? row.first_action_at.toISOString() : null,
    completed_at: row.completed_at ? row.completed_at.toISOString() : null,
    reopened_count: row.reopened_count,
    last_reason_code_id: row.last_reason_code_id,
    escalated_at: row.escalated_at ? row.escalated_at.toISOString() : null,
  }
}

const CLIENT_APPROVAL_COLUMNS =
  `id, legal_entity_id, attendance_record_id, station_id, commercial_contract_id, state, ` +
  `required_approvals, opened_at, first_action_at, completed_at, reopened_count, ` +
  `last_reason_code_id, escalated_at`

async function loadClientApprovalForUpdate(
  tx: Tx,
  recordId: string,
  stationId: string,
): Promise<ClientApprovalDbRow | undefined> {
  const { rows } = await tx.query<ClientApprovalDbRow>(
    `SELECT ${CLIENT_APPROVAL_COLUMNS} FROM client_approval
      WHERE attendance_record_id = $1 AND station_id = $2
      FOR UPDATE`,
    [recordId, stationId],
  )
  return rows[0]
}

// ----------------------------------------------------------- authorisation

type StationScope = {
  departmentId: string | null
  siteId: string
  clientId: string
  legalEntityId: string
  /** The subject's own business date (informational — PD-466: a delegation is live on
   *  the day of the ACT, `today()`, never on the subject's entry_date). */
  entryDate: string
}

/** Spec §2.2: "the pool = users holding role_id with a data_scope covering the
 *  subject" — the SAME EXISTS pair `assertStationAuthorization` runs for the
 *  actor's own grant and, per candidate, a delegation's `fromUserId`. */
async function hasRoleAndScope(
  tx: Tx,
  userId: string,
  roleId: string,
  scope: StationScope,
  day: string,
): Promise<boolean> {
  const { rows } = await tx.query<{ has_role: boolean; has_scope: boolean }>(
    `SELECT
       EXISTS (
         SELECT 1 FROM user_role ur
          WHERE ur.user_account_id = $1 AND ur.role_id = $2 AND ur.withdrawn_at IS NULL
            AND ur.valid_from <= $3 AND (ur.valid_to IS NULL OR $3 < ur.valid_to)
       ) AS has_role,
       EXISTS (
         SELECT 1 FROM data_scope ds
          WHERE ds.user_account_id = $1 AND ds.withdrawn_at IS NULL
            AND ds.valid_from <= $3 AND (ds.valid_to IS NULL OR $3 < ds.valid_to)
            AND (
              (ds.scope_kind = 'department' AND ds.scope_ref = $4)
              OR (ds.scope_kind = 'site' AND ds.scope_ref = $5)
              OR (ds.scope_kind = 'client' AND ds.scope_ref = $6)
              OR (ds.scope_kind = 'legal_entity' AND ds.scope_ref = $7)
            )
       ) AS has_scope`,
    [userId, roleId, day, scope.departmentId, scope.siteId, scope.clientId, scope.legalEntityId],
  )
  const row = rows[0]
  return Boolean(row?.has_role && row.has_scope)
}

/**
 * `delegation.scope_ref` (0105) carries no `scope_kind` — a delegation covers the
 * subject when its `scope_ref` names the subject's department, or the
 * department's OWN site/client/legal_entity (the same `legal_entity ⊇ client ⊇
 * site ⊇ department` covering rule `notifications/router.ts`'s
 * `coveringScopesFor` uses, restated here because every id in this schema is
 * unique regardless of kind, so equality against any one of the four ancestors
 * IS the covering test — no lookup needed).
 */
function delegationCoversSubject(scopeRef: string, scope: StationScope): boolean {
  return (
    scopeRef === scope.legalEntityId ||
    scopeRef === scope.clientId ||
    scopeRef === scope.siteId ||
    (scope.departmentId !== null && scopeRef === scope.departmentId)
  )
}

/**
 * Spec §2.8: `PermissionGuard` resolves the actor's own grants, then the active
 * delegations to the actor. A MATCHING delegation (scope + station + date all
 * satisfied, and the delegator ITSELF would pass this same check) is preferred
 * over the actor's own independent grant — INV-14-portal's own header: "a live
 * delegation from the holder/proposer to the actor taints the release/approval
 * EVEN WHEN the actor holds the permission independently", and M4 case 5 pins
 * the same rule for dual-station distinctness (a delegate who also happens to
 * hold the station in their own right still collapses with their delegator's
 * prior approval, `coalesce(acting_for_user_id, actor_id)`, T03's own SQL,
 * unchanged). Only once no delegation fully matches does the actor's own grant
 * decide it; `actingForUserId`/`delegationId` land on `approval_action` exactly
 * as spec §2.8 names them (`actor_id` = who clicked, `acting_for_user_id`,
 * `delegation_id`).
 *
 * outside scope/station → 403 `DelegationOutOfScope` (a delegation exists, none
 * of them reaches this subject/station); outside dates → the plain 403
 * `StationRoleMismatch` (`resolveActiveDelegations` already filters by date —
 * an expired delegation is indistinguishable from no delegation at all).
 */
export async function assertStationAuthorization(
  tx: Tx,
  actor: ActorContext,
  roleId: string,
  stationId: string,
  scope: StationScope,
): Promise<{ actingForUserId: string | null; delegationId: string | null }> {
  const day = today()
  // The actor's OWN right comes first (orchestrator ruling on review, PD-466): an
  // approval given in one's own right is never attributed to a colleague who happens
  // to have delegated to the same person — otherwise two legitimate approvers, one of
  // whom also covers for the other, would collapse into «the same person twice».
  if (await hasRoleAndScope(tx, actor.actorId, roleId, scope, day)) {
    return { actingForUserId: null, delegationId: null }
  }

  // A delegation is DATED cover for the delegator's absence: it is live on the day the
  // delegate ACTS, never on the subject's entry_date (a May delegation does not let its
  // holder act in September on May's records).
  const delegations = await resolveActiveDelegations(
    {
      userAccountId: actor.actorId,
      realm: actor.realm,
      roles: [],
      permissions: [],
      legalEntityId: actor.legalEntityId,
    },
    day,
  )

  for (const delegation of delegations) {
    if (delegation.stationId !== null && delegation.stationId !== stationId) continue
    if (!delegationCoversSubject(delegation.scopeRef, scope)) continue
    if (!(await hasRoleAndScope(tx, delegation.fromUserId, roleId, scope, day))) continue
    return { actingForUserId: delegation.fromUserId, delegationId: delegation.delegationId }
  }

  if (delegations.length > 0) throw delegationOutOfScope(stationId, actor.actorId)
  throw stationRoleMismatch(roleId, actor.actorId)
}

// ------------------------------------------------------------- notifications

/**
 * Spec §2.4/§2.2 need `client_approval_pending` and `rejection` notifications written
 * from INSIDE this transaction (the SAME transaction the reject/reopen happens in) —
 * the router takes the caller's `tx` and pushes over SSE only after it commits.
 */
async function writeNotificationDirect(
  tx: Tx,
  params: {
    kind: NotificationKind
    legalEntityId: string
    recipientUserId: string
    entityType: string
    entityId: string
    titleAr: string
    bodyAr: string
  },
): Promise<void> {
  // P6-T08 landed: the router owns the dedupe side table, the row and the post-commit
  // SSE push. The key keeps this file's shape (kind:entity:recipient:day — spec §1.4).
  await createNotificationRouter().notify(
    {
      kind: params.kind,
      severity: 'warning',
      entity: { type: params.entityType, id: params.entityId },
      recipients: { userIds: [params.recipientUserId] },
      titleAr: params.titleAr,
      bodyAr: params.bodyAr,
      dedupeKey: `${params.kind}:${params.entityId}:${params.recipientUserId}:${today()}`,
    },
    tx,
  )
}

/** Every active user holding `roleId` with a data scope covering `scope` — spec §2.2's
 *  pool. Exported for `client-approval.service.ts` (P6-T04, same module boundary,
 *  CONVENTIONS §1) — `reopenOnEdit`'s own `client_approval_pending` notification reuses
 *  this exact query rather than a second copy of it. */
export async function recipientsForRoleWithinScope(
  tx: Tx,
  roleId: string,
  scope: { departmentId: string | null; siteId: string; clientId: string; legalEntityId: string },
): Promise<string[]> {
  const day = today()
  const { rows } = await tx.query<{ user_account_id: string }>(
    `SELECT DISTINCT ur.user_account_id
       FROM user_role ur
       JOIN data_scope ds ON ds.user_account_id = ur.user_account_id
       JOIN user_account ua ON ua.id = ur.user_account_id
       LEFT JOIN external_user_link l ON l.user_account_id = ua.id
      WHERE ur.role_id = $1 AND ur.withdrawn_at IS NULL
        AND ur.valid_from <= $2 AND (ur.valid_to IS NULL OR $2 < ur.valid_to)
        AND ds.withdrawn_at IS NULL AND ds.valid_from <= $2 AND (ds.valid_to IS NULL OR $2 < ds.valid_to)
        -- The daily suspension job may not have run yet. An external link whose
        -- Amman due date has passed is already ineligible for a new notice.
        AND (ua.realm <> 'external' OR l.reverify_due_at IS NULL OR l.reverify_due_at >= $7::timestamptz)
        AND (
          (ds.scope_kind = 'department' AND ds.scope_ref = $3)
          OR (ds.scope_kind = 'site' AND ds.scope_ref = $4)
          OR (ds.scope_kind = 'client' AND ds.scope_ref = $5)
          OR (ds.scope_kind = 'legal_entity' AND ds.scope_ref = $6)
        )`,
    [roleId, day, scope.departmentId, scope.siteId, scope.clientId, scope.legalEntityId, businessDateStart(day)],
  )
  return rows.map((r) => r.user_account_id)
}

// -------------------------------------------------------------- the client item

/** Opens a `pending` `client_approval` item, or returns the one already there
 *  (a reopened item, spec §2.4 — "or, if the item already exists, leave it"). */
async function openOrGetClientApproval(
  tx: Tx,
  record: RecordContextRow,
  clientStation: ApprovalStationRow,
): Promise<ClientApprovalRow> {
  const existing = await tx.query<ClientApprovalDbRow>(
    `SELECT ${CLIENT_APPROVAL_COLUMNS} FROM client_approval WHERE attendance_record_id = $1`,
    [record.id],
  )
  const existingRow = existing.rows[0]
  if (existingRow) return mapClientApprovalRow(existingRow)

  const { rows: contractRows } = await tx.query<{ id: string }>(
    `SELECT id FROM commercial_contract
      WHERE client_id = $1 AND valid_from <= $2::date AND (valid_to IS NULL OR $2::date < valid_to)
      ORDER BY valid_from DESC
      LIMIT 1`,
    [record.client_id, record.entry_date],
  )
  const commercialContractId = contractRows[0]?.id ?? null

  const id = ulid()
  const requiredApprovals = clientStation.allows_dual ? 2 : 1
  const { rows } = await tx.query<ClientApprovalDbRow>(
    `INSERT INTO client_approval
       (id, legal_entity_id, attendance_record_id, station_id, commercial_contract_id, state, required_approvals)
     VALUES ($1, $2, $3, $4, $5, 'pending', $6)
     RETURNING ${CLIENT_APPROVAL_COLUMNS}`,
    [id, record.legal_entity_id, record.id, clientStation.id, commercialContractId, requiredApprovals],
  )
  const row = rows[0]
  if (!row) throw new Error(`client_approval insert for attendance_record ${record.id} returned no row`)
  return mapClientApprovalRow(row)
}

// -------------------------------------------------------------------- act()

async function insertApprovalAction(
  tx: Tx,
  params: {
    subjectRef: string
    stationId: string
    actor: ActorContext
    decision: 'approve' | 'reject'
    reasonCodeId?: string | null
    note?: string | null
    fromStationId: string | null
    toStationId: string | null
    subjectHoursSnapshot: number | null
  },
): Promise<void> {
  await tx.query(
    `INSERT INTO approval_action
       (id, subject_kind, subject_ref, station_id, actor_id, acting_for_user_id, delegation_id,
        decision, reason_code_id, note, at, from_station_id, to_station_id, subject_hours_snapshot)
     VALUES ($1, 'attendance_record', $2, $3, $4, $5, $6, $7, $8, $9, now(), $10, $11, $12)`,
    [
      ulid(),
      params.subjectRef,
      params.stationId,
      params.actor.actorId,
      params.actor.actingForUserId,
      params.actor.delegationId,
      params.decision,
      params.reasonCodeId ?? null,
      params.note ?? null,
      params.fromStationId,
      params.toStationId,
      params.subjectHoursSnapshot,
    ],
  )
}

async function actAtHoldingStation(
  tx: Tx,
  station: ApprovalStationRow,
  input: ActInput,
  actor: ActorContext,
): Promise<ActResponse> {
  const record = await loadRecordForUpdate(tx, input.subject_ref, actor.legalEntityId)
  if (!record) throw new Error(`attendance_record ${input.subject_ref} does not exist`)
  if (record.status !== 'in_chain' || record.current_station_id !== station.id) {
    throw notAtStation(station.id, record.id)
  }
  const resolution = await assertStationAuthorization(tx, actor, station.role_id, station.id, {
    departmentId: record.department_id,
    siteId: record.site_id,
    clientId: record.client_id,
    legalEntityId: record.legal_entity_id,
    entryDate: record.entry_date,
  })
  const effectiveActor: ActorContext =
    resolution.actingForUserId !== null
      ? { ...actor, actingForUserId: resolution.actingForUserId, delegationId: resolution.delegationId }
      : actor

  const effectiveActorId = effectiveActor.actingForUserId ?? effectiveActor.actorId
  let completes = true
  let received = 1
  if (station.allows_dual) {
    const { rows } = await tx.query<{ effective: string }>(
      `SELECT DISTINCT coalesce(acting_for_user_id, actor_id) AS effective
         FROM approval_action
        WHERE subject_kind = 'attendance_record' AND subject_ref = $1 AND station_id = $2
          AND decision = 'approve' AND at > $3`,
      [record.id, station.id, record.current_station_since],
    )
    const effectiveIds = rows.map((r) => r.effective)
    if (effectiveIds.includes(effectiveActorId)) throw sameApproverTwice(station.id, effectiveActorId)
    received = effectiveIds.length + 1
    completes = received >= 2
  }
  // rotating (any one member completes) and the plain single-approver station
  // both complete on the first `approve` — spec §2.2.

  const stations = await loadStationsForChain(tx, station.chain_id)
  const nextHolding = completes ? nextHoldingStation(stations, station) : null
  const immediateNext = completes ? stations.find((s) => s.sequence === station.sequence + 1) : undefined

  await insertApprovalAction(tx, {
    subjectRef: record.id,
    stationId: station.id,
    actor: effectiveActor,
    decision: 'approve',
    note: input.note,
    fromStationId: station.id,
    toStationId: completes ? (nextHolding?.id ?? null) : null,
    subjectHoursSnapshot: record.payable_seconds,
  })

  let clientApprovalRow: ClientApprovalRow | null = null
  if (completes) {
    if (immediateNext && immediateNext.station_kind === 'client_rep') {
      clientApprovalRow = await openOrGetClientApproval(tx, record, immediateNext)
    }
    if (nextHolding) {
      // P6-T09 (spec §2.6): the subject is ENTERING a new station, so a breach recorded
      // against the station it just left must not silently suppress that new station's own
      // SLA notification — `escalated_at IS NULL` is the escalation job's whole idempotency
      // guard, and a carried-forward timestamp from the PREVIOUS station would read as
      // "already notified" for a breach that has not happened yet.
      await tx.query(
        `UPDATE attendance_record
            SET status = 'in_chain', current_station_id = $2, current_station_since = now(), escalated_at = NULL
          WHERE id = $1`,
        [record.id, nextHolding.id],
      )
    } else {
      await tx.query(
        `UPDATE attendance_record SET status = 'approved', current_station_id = NULL, current_station_since = NULL
          WHERE id = $1`,
        [record.id],
      )
    }
  }

  const { rows: afterRows } = await tx.query<{ status: string; current_station_id: string | null }>(
    'SELECT status, current_station_id FROM attendance_record WHERE id = $1',
    [record.id],
  )
  const after = afterRows[0]
  if (!after) throw new Error(`attendance_record ${record.id} vanished mid-transaction`)

  return {
    subject: { kind: 'attendance_record', ref: record.id, status: after.status, current_station_id: after.current_station_id },
    moved_to_station: completes && nextHolding ? mapStationRow(nextHolding) : null,
    client_approval: clientApprovalRow,
    dual_progress: station.allows_dual ? { required: 2, received: completes ? 2 : received } : null,
  }
}

async function actAtClientStation(
  tx: Tx,
  station: ApprovalStationRow,
  input: ActInput,
  actor: ActorContext,
): Promise<ActResponse> {
  const record = await loadRecordForUpdate(tx, input.subject_ref, actor.legalEntityId)
  if (!record) throw new Error(`attendance_record ${input.subject_ref} does not exist`)

  const item = await loadClientApprovalForUpdate(tx, record.id, station.id)
  if (!item || (item.state !== 'pending' && item.state !== 'reopened')) {
    throw notAtStation(station.id, record.id)
  }
  const resolution = await assertStationAuthorization(tx, actor, station.role_id, station.id, {
    departmentId: record.department_id,
    siteId: record.site_id,
    clientId: record.client_id,
    legalEntityId: record.legal_entity_id,
    entryDate: record.entry_date,
  })
  const effectiveActor: ActorContext =
    resolution.actingForUserId !== null
      ? { ...actor, actingForUserId: resolution.actingForUserId, delegationId: resolution.delegationId }
      : actor

  const effectiveActorId = effectiveActor.actingForUserId ?? effectiveActor.actorId
  let completes = true
  let received = 1
  if (station.allows_dual) {
    // The client item's own "current visit" — `opened_at` (this file's own
    // approximation: `client_approval` carries no `reopened_at` column, only
    // `reopened_count`, so a reopened item's dual count restarts from its
    // ORIGINAL opening rather than its latest reopen; untouched by any M-file
    // in this task's verification loop — see the task's structured report).
    const { rows } = await tx.query<{ effective: string }>(
      `SELECT DISTINCT coalesce(acting_for_user_id, actor_id) AS effective
         FROM approval_action
        WHERE subject_kind = 'attendance_record' AND subject_ref = $1 AND station_id = $2
          AND decision = 'approve' AND at > $3`,
      [record.id, station.id, item.opened_at],
    )
    const effectiveIds = rows.map((r) => r.effective)
    if (effectiveIds.includes(effectiveActorId)) throw sameApproverTwice(station.id, effectiveActorId)
    received = effectiveIds.length + 1
    completes = received >= item.required_approvals
  }

  await insertApprovalAction(tx, {
    subjectRef: record.id,
    stationId: station.id,
    actor: effectiveActor,
    decision: 'approve',
    note: input.note,
    fromStationId: station.id,
    toStationId: null,
    subjectHoursSnapshot: record.payable_seconds,
  })

  const { rows: updatedRows } = await tx.query<ClientApprovalDbRow>(
    `UPDATE client_approval
        SET state = CASE WHEN $2 THEN 'approved' ELSE state END,
            completed_at = CASE WHEN $2 THEN now() ELSE completed_at END,
            first_action_at = coalesce(first_action_at, now())
      WHERE id = $1
      RETURNING ${CLIENT_APPROVAL_COLUMNS}`,
    [item.id, completes],
  )
  const updated = updatedRows[0]
  if (!updated) throw new Error(`client_approval ${item.id} UPDATE returned no row`)

  return {
    subject: { kind: 'attendance_record', ref: record.id, status: record.status, current_station_id: record.current_station_id },
    moved_to_station: null,
    client_approval: mapClientApprovalRow(updated),
    dual_progress: station.allows_dual
      ? { required: item.required_approvals, received: completes ? item.required_approvals : received }
      : null,
  }
}

// ----------------------------------------------------------------- reject()

async function notifyClientApprovalPending(tx: Tx, record: RecordContextRow, clientStation: ApprovalStationRow): Promise<void> {
  const recipients = await recipientsForRoleWithinScope(tx, clientStation.role_id, {
    departmentId: record.department_id,
    siteId: record.site_id,
    clientId: record.client_id,
    legalEntityId: record.legal_entity_id,
  })
  for (const recipientUserId of recipients) {
    await writeNotificationDirect(tx, {
      kind: 'client_approval_pending',
      legalEntityId: record.legal_entity_id,
      recipientUserId,
      entityType: 'attendance_record',
      entityId: record.id,
      titleAr: 'إعادة فتح بند موافقة العميل',
      bodyAr: `تم رفض السجل ${queueItemSubject(record)} من داخل السلسلة الداخلية — أُعيد فتح بند موافقة العميل`,
    })
  }
}

async function notifyRejection(tx: Tx, record: RecordContextRow, chain: ApprovalStationRow[]): Promise<void> {
  const recipients = new Set<string>()
  if (record.created_by) {
    const { rows } = await tx.query<{ id: string }>('SELECT id FROM user_account WHERE id = $1', [record.created_by])
    // "when it names a user account" — attendance_record.created_by carries no FK (0301).
    if (rows[0]) recipients.add(rows[0].id)
  }
  const supervisorStation = chain.find((s) => s.station_kind === 'supervisor')
  if (supervisorStation) {
    const supervisorPool = await recipientsForRoleWithinScope(tx, supervisorStation.role_id, {
      departmentId: record.department_id,
      siteId: record.site_id,
      clientId: record.client_id,
      legalEntityId: record.legal_entity_id,
    })
    for (const id of supervisorPool) recipients.add(id)
  }
  for (const recipientUserId of recipients) {
    await writeNotificationDirect(tx, {
      kind: 'rejection',
      legalEntityId: record.legal_entity_id,
      recipientUserId,
      entityType: 'attendance_record',
      entityId: record.id,
      titleAr: 'رفض العميل',
      bodyAr: `رفض العميل بند الموافقة للسجل ${queueItemSubject(record)}`,
    })
  }
}

async function rejectAtHoldingStation(
  tx: Tx,
  station: ApprovalStationRow,
  record: RecordContextRow,
  input: RejectInput,
  actor: ActorContext,
): Promise<RejectResponse> {
  if (record.status !== 'in_chain' || record.current_station_id !== station.id) {
    throw notAtStation(station.id, record.id)
  }
  const resolution = await assertStationAuthorization(tx, actor, station.role_id, station.id, {
    departmentId: record.department_id,
    siteId: record.site_id,
    clientId: record.client_id,
    legalEntityId: record.legal_entity_id,
    entryDate: record.entry_date,
  })
  const effectiveActor: ActorContext =
    resolution.actingForUserId !== null
      ? { ...actor, actingForUserId: resolution.actingForUserId, delegationId: resolution.delegationId }
      : actor

  const stations = await loadStationsForChain(tx, station.chain_id)
  // sequence − 1, EXACTLY (may be the non-holding client station) — what the
  // ACTION records as `to_station_id` (spec §2.4 ¶4).
  const stepBack = previousStation(stations, station)
  // The previous HOLDING station — where the subject actually LANDS.
  const holdingLanding = previousHoldingStation(stations, station)

  await insertApprovalAction(tx, {
    subjectRef: record.id,
    stationId: station.id,
    actor: effectiveActor,
    decision: 'reject',
    reasonCodeId: input.reason_code_id,
    note: input.note,
    fromStationId: station.id,
    toStationId: stepBack?.id ?? null,
    subjectHoursSnapshot: record.payable_seconds,
  })

  if (holdingLanding) {
    // P6-T09: the same reset as `act`'s own forward move, above — a reject steps the
    // subject BACK to a holding station it may re-breach independently; the station it just
    // left having been escalated must not suppress that.
    await tx.query(
      `UPDATE attendance_record SET status = 'in_chain', current_station_id = $2, current_station_since = now(), escalated_at = NULL
        WHERE id = $1`,
      [record.id, holdingLanding.id],
    )
  } else {
    await tx.query(
      `UPDATE attendance_record SET status = 'captured', current_station_id = NULL, current_station_since = NULL
        WHERE id = $1`,
      [record.id],
    )
  }

  let clientApprovalState: ClientApprovalState | null = null
  if (stepBack && stepBack.station_kind === 'client_rep') {
    const item = await loadClientApprovalForUpdate(tx, record.id, stepBack.id)
    if (item && item.state === 'approved') {
      const { rows } = await tx.query<{ state: ClientApprovalState }>(
        `UPDATE client_approval
            SET state = 'reopened', reopened_count = reopened_count + 1, last_reason_code_id = $2
          WHERE id = $1
          RETURNING state`,
        [item.id, input.reason_code_id],
      )
      clientApprovalState = rows[0]?.state ?? null
      await notifyClientApprovalPending(tx, record, stepBack)
    } else if (item) {
      clientApprovalState = item.state
    }
  }

  return { moved_to_station: holdingLanding ? mapStationRow(holdingLanding) : null, client_approval_state: clientApprovalState }
}

async function rejectAtClientStation(
  tx: Tx,
  station: ApprovalStationRow,
  record: RecordContextRow,
  input: RejectInput,
  actor: ActorContext,
): Promise<RejectResponse> {
  const item = await loadClientApprovalForUpdate(tx, record.id, station.id)
  if (!item || (item.state !== 'pending' && item.state !== 'reopened')) {
    throw notAtStation(station.id, record.id)
  }
  const resolution = await assertStationAuthorization(tx, actor, station.role_id, station.id, {
    departmentId: record.department_id,
    siteId: record.site_id,
    clientId: record.client_id,
    legalEntityId: record.legal_entity_id,
    entryDate: record.entry_date,
  })
  const effectiveActor: ActorContext =
    resolution.actingForUserId !== null
      ? { ...actor, actingForUserId: resolution.actingForUserId, delegationId: resolution.delegationId }
      : actor

  await insertApprovalAction(tx, {
    subjectRef: record.id,
    stationId: station.id,
    actor: effectiveActor,
    decision: 'reject',
    reasonCodeId: input.reason_code_id,
    note: input.note,
    fromStationId: station.id,
    toStationId: null,
    subjectHoursSnapshot: record.payable_seconds,
  })

  const { rows } = await tx.query<{ state: ClientApprovalState }>(
    `UPDATE client_approval SET state = 'rejected', last_reason_code_id = $2 WHERE id = $1 RETURNING state`,
    [item.id, input.reason_code_id],
  )

  // Spec §2.4's last bullet — the ONLY reject that never moves `current_station_id`;
  // the sheet is not blocked, so the record stays exactly where it is.
  const stations = await loadStationsForChain(tx, station.chain_id)
  await notifyRejection(tx, record, stations)

  return { moved_to_station: null, client_approval_state: rows[0]?.state ?? null }
}

// --------------------------------------------------------------------- queue

type QueueDbRow = {
  attendance_record_id: string
  person_id: string
  person_display_name: string
  entry_date: string
  payable_seconds: number
  device_seconds: number
  status: string
  current_station_since: Date | null
  ca_state: ClientApprovalState | null
  ca_required: number | null
  ca_first_action_at: Date | null
  total_row_count: string
}

// ------------------------------------------------------------------- history

type HistoryDbRow = {
  id: string
  legal_entity_id: string
  subject_kind: ApprovalSubjectKind
  subject_ref: string
  station_id: string | null
  actor_id: string
  acting_for_user_id: string | null
  delegation_id: string | null
  decision: string
  reason_code_id: string | null
  note: string | null
  at: Date
  batch_id: string | null
  from_station_id: string | null
  to_station_id: string | null
  subject_hours_snapshot: number | null
  actor_display_name: string
  acting_for_display_name: string | null
}

function mapHistoryRow(row: HistoryDbRow): ApprovalActionHistoryRow {
  return {
    id: row.id,
    legal_entity_id: row.legal_entity_id,
    subject_kind: row.subject_kind,
    subject_ref: row.subject_ref,
    station_id: row.station_id,
    actor_id: row.actor_id,
    acting_for_user_id: row.acting_for_user_id,
    delegation_id: row.delegation_id,
    decision: row.decision as ApprovalActionHistoryRow['decision'],
    reason_code_id: row.reason_code_id,
    note: row.note,
    at: row.at.toISOString(),
    batch_id: row.batch_id,
    from_station_id: row.from_station_id,
    to_station_id: row.to_station_id,
    subject_hours_snapshot: row.subject_hours_snapshot,
    actor_display_name: row.actor_display_name,
    acting_for_display_name: row.acting_for_display_name,
  }
}

// -------------------------------------------------------------------- service

export function createPgApprovalService(): ApprovalService {
  return {
    async submit(recordIds: string[], _by: WriteContext, tx?: Tx): Promise<SubmitResponse> {
      const run = async (t: Tx): Promise<SubmitResponse> => {
        let submitted = 0
        const skipped: SubmitResponse['skipped'] = []
        for (const recordId of recordIds) {
          const { rows } = await t.query<{
            id: string
            status: string
            department_id: string | null
            site_id: string
            legal_entity_id: string
            entry_date: string
            client_id: string
          }>(
            `SELECT ar.id, ar.status, ar.department_id, ar.site_id, ar.legal_entity_id,
                    ar.entry_date::text AS entry_date, s.client_id
               FROM attendance_record ar
               JOIN site s ON s.id = ar.site_id
              WHERE ar.id = $1
              FOR UPDATE OF ar`,
            [recordId],
          )
          const record = rows[0]
          if (!record) throw new Error(`attendance_record ${recordId} does not exist`)
          if (record.status !== 'captured' && record.status !== 'reopened') {
            // Already `in_chain`/`approved` (or any other status this phase names) —
            // untouched, never a second move. P6-FIX-03's `SubmitResponse` reports it
            // under the same `not_captured` reason `POST /approvals/submit` uses for
            // an `approved` subject named by id.
            skipped.push({ attendance_record_id: recordId, reason: 'not_captured' })
            continue
          }

          const { rows: chainRows } = await t.query<{ id: string }>(
            `SELECT id FROM approval_chain
              WHERE legal_entity_id = $1
                AND valid_from <= $2::date AND (valid_to IS NULL OR $2::date < valid_to)
                AND (
                  (scope_kind = 'department' AND scope_ref = $3)
                  OR (scope_kind = 'work_package' AND scope_ref = $4)
                  OR (scope_kind = 'site' AND scope_ref = $5)
                  OR (scope_kind = 'client' AND scope_ref = $6)
                  OR (scope_kind = 'legal_entity' AND scope_ref = $1)
                )
              ORDER BY CASE scope_kind
                         WHEN 'department' THEN 1 WHEN 'work_package' THEN 2 WHEN 'site' THEN 3
                         WHEN 'client' THEN 4 WHEN 'legal_entity' THEN 5 END
              LIMIT 1`,
            [record.legal_entity_id, record.entry_date, record.department_id, null, record.site_id, record.client_id],
          )
          const chainId = chainRows[0]?.id
          const stations = chainId ? await loadStationsForChain(t, chainId) : []
          const first = stations[0]
          if (!chainId || !first) {
            // P6-FIX-03: a department (or its site/client/legal-entity ancestor, §2.1)
            // with NO configured `approval_chain` — or a configured chain with no
            // stations, a save-time configuration error `ChainService.create`/`.fork`
            // already refuses — has nowhere to move this record TO. SKIPPED, never
            // thrown: this method now runs from TWO bulk producers (the daily-sheet
            // SIGN path, a creator's own multi-record submission) where one record's
            // missing configuration must not roll back every OTHER record's move.
            // `ChainNotResolved` (409) stays reserved for `ChainService.resolve`,
            // called from a place the caller can act on the refusal directly
            // (`chain.service.ts`'s own resolve route, `subscriptions/close.ts`'s
            // fallback) — never here.
            skipped.push({ attendance_record_id: recordId, reason: 'no_chain' })
            continue
          }
          await t.query(
            `UPDATE attendance_record SET status = 'in_chain', current_station_id = $2, current_station_since = now()
              WHERE id = $1`,
            [recordId, first.id],
          )
          submitted += 1
        }
        return { submitted, skipped }
      }
      if (tx) return run(tx)
      return withTransaction(run)
    },

    async act(stationId: string, input: ActInput, actor: ActorContext): Promise<ActResponse> {
      return withTransaction(async (tx) => {
        const station = await loadStationById(tx, stationId, actor.legalEntityId)
        if (!station) throw new Error(`approval_station ${stationId} does not exist`)
        return station.station_kind === 'client_rep'
          ? actAtClientStation(tx, station, input, actor)
          : actAtHoldingStation(tx, station, input, actor)
      })
    },

    async reject(
      subjectKind: ApprovalSubjectKind,
      subjectRef: string,
      input: RejectInput,
      actor: ActorContext,
    ): Promise<RejectResponse> {
      if (subjectKind !== 'attendance_record') {
        // accounting_period/leave_request/advance rejection is a different
        // phase's own route (spec §2.3, §2.7) — not wired by P6-T03.
        throw new Error(`ApprovalService.reject: subject_kind ${subjectKind} is not implemented by P6-T03`)
      }
      return withTransaction(async (tx) => {
        const station = await loadStationById(tx, input.station_id, actor.legalEntityId)
        if (!station) throw new Error(`approval_station ${input.station_id} does not exist`)
        const record = await loadRecordForUpdate(tx, subjectRef, actor.legalEntityId)
        if (!record) throw new Error(`attendance_record ${subjectRef} does not exist`)
        // PD-344, before either branch writes anything.
        await assertReasonCodeResolves(tx, input.reason_code_id, actor.legalEntityId, input.note)
        return station.holds_subject
          ? rejectAtHoldingStation(tx, station, record, input, actor)
          : rejectAtClientStation(tx, station, record, input, actor)
      })
    },

    async history(
      subjectKind: ApprovalSubjectKind,
      subjectRef: string,
      query: HistoryQuery,
    ): Promise<HistoryResponse> {
      const pool = appPool()
      return pagedList<ApprovalActionHistoryRow, Record<string, never>>(pool, {
        select: 'aa.id, aa.legal_entity_id, aa.subject_kind, aa.subject_ref, aa.station_id, aa.actor_id, ' +
          'aa.acting_for_user_id, aa.delegation_id, aa.decision, aa.reason_code_id, aa.note, aa.at, ' +
          'aa.batch_id, aa.from_station_id, aa.to_station_id, aa.subject_hours_snapshot, ' +
          'actor.display_name AS actor_display_name, acting_for.display_name AS acting_for_display_name',
        from: 'approval_action aa JOIN user_account actor ON actor.id = aa.actor_id ' +
          'LEFT JOIN user_account acting_for ON acting_for.id = aa.acting_for_user_id',
        where: 'aa.subject_kind = $1 AND aa.subject_ref = $2',
        values: [subjectKind, subjectRef],
        orderBy: ['at DESC', 'id DESC'],
        mapRow: (raw) => mapHistoryRow(raw as unknown as HistoryDbRow),
        mapTotals: () => ({}),
        page: pageOf(query),
      })
    },

    async queue(stationId: string, query: ApprovalQueueQuery, actor: ActorContext): Promise<ApprovalQueueResponse> {
      const pool = appPool()
      const station = await loadStationById(pool, stationId, actor.legalEntityId)
      if (!station) throw new Error(`approval_station ${stationId} does not exist`)
      // PD-472: an external session reads a CLIENT station's queue and nothing else —
      // `portals.client.view` opens the route, the station's kind decides the station
      // (M5 §2: a rep on the HR station's queue is 403, realm first).
      if (actor.realm === 'external' && station.station_kind !== 'client_rep') {
        throw new DomainError({
          code: DOMAIN_ERROR_CODES.PermissionDenied,
          status: 403,
          messageAr: 'ليست لديك صلاحية لهذا الإجراء',
          messageEn: `an external session may read a client station's queue only — ${stationId} is ${station.station_kind}`,
          details: { station_id: stationId, station_kind: station.station_kind },
        })
      }

      const values: unknown[] = [actor.legalEntityId, stationId]
      const filters = ['ar.legal_entity_id = $1']
      if (station.holds_subject) {
        filters.push(`ar.current_station_id = $2`, `ar.status = 'in_chain'`)
      } else {
        filters.push(`ca.station_id = $2`, `ca.state IN ('pending', 'reopened')`)
      }
      if (query.department_id !== undefined) {
        values.push(query.department_id)
        filters.push(`ar.department_id = $${values.length}`)
      }
      if (query.date_from !== undefined) {
        values.push(query.date_from)
        filters.push(`ar.entry_date >= $${values.length}::date`)
      }
      if (query.date_to !== undefined) {
        values.push(query.date_to)
        filters.push(`ar.entry_date <= $${values.length}::date`)
      }

      {
        const flagActorParam = values.length + 1
        values.push(actor.actorId)
        const flagDepartmentParam = values.length + 1
        values.push(query.department_id ?? '')
        const flagDateFromParam = values.length + 1
        values.push(query.date_from ?? '')
        const flagDateToParam = values.length + 1
        values.push(query.date_to ?? '')
        const flagExpression = [
          'EXISTS (SELECT 1 FROM approval_subject_flag asf',
          ' WHERE asf.attendance_record_id = ar.id)',
          'OR EXISTS (SELECT 1 FROM audit_event ae',
          " WHERE ae.entity_type = 'attendance_record'",
          '   AND ae.entity_id = ar.id',
          '   AND EXISTS (SELECT 1 FROM station_view_receipt svr',
          '    WHERE svr.actor_id = $' + flagActorParam,
          "      AND svr.scope_ref ->> 'department_id' = $" + flagDepartmentParam,
          "      AND svr.scope_ref ->> 'date_from' = $" + flagDateFromParam,
          "      AND svr.scope_ref ->> 'date_to' = $" + flagDateToParam,
          '      AND svr.viewed_at < ae.at',
          '   ))',
        ].join(' ')
        if (query.flagged !== undefined) {
          values.push(query.flagged)
        }
        const flaggedParam = values.length
        const flaggedWhere = query.flagged === undefined ? '' : 'WHERE has_flag = $' + flaggedParam
        const limitParam = values.length + 1
        const offsetParam = values.length + 2
        const candidateSelect = [
          'ar.id AS attendance_record_id, ar.person_id, p.name_ar AS person_display_name,',
          'ar.entry_date::text AS entry_date, ar.payable_seconds, ar.device_seconds, ar.status,',
          'ar.current_station_since, ca.state AS ca_state, ca.required_approvals AS ca_required,',
          'ca.first_action_at AS ca_first_action_at,',
          'CASE WHEN (' + flagExpression + ') THEN TRUE ELSE FALSE END AS has_flag',
        ].join(' ')
        const sql = [
          'WITH candidate AS MATERIALIZED (',
          '  SELECT ' + candidateSelect,
          '    FROM attendance_record ar',
          '    JOIN person p ON p.id = ar.person_id',
          '    LEFT JOIN client_approval ca ON ca.attendance_record_id = ar.id',
          '   WHERE ' + filters.join(' AND '),
          '),',
          'filtered AS MATERIALIZED (',
          '  SELECT * FROM candidate',
          '  ' + flaggedWhere,
          '),',
          'aggregate AS (',
          '  SELECT (SELECT count(*)::int FROM filtered) AS total_row_count,',
          '         (SELECT count(*)::int FROM candidate WHERE has_flag) AS flagged_count,',
          '         (SELECT count(*)::int FROM candidate) AS subject_count',
          '),',
          'page AS (',
          '  SELECT filtered.*, TRUE AS __paged_list_row_present',
          '    FROM filtered',
          '   ORDER BY entry_date ASC, attendance_record_id ASC',
          '   LIMIT $' + limitParam + ' OFFSET $' + offsetParam,
          ')',
          'SELECT page.*, aggregate.total_row_count, aggregate.flagged_count, aggregate.subject_count',
          '  FROM aggregate',
          '  LEFT JOIN page ON true',
          ' ORDER BY page.entry_date ASC, page.attendance_record_id ASC',
        ].join('\n')
        const { rows } = await pool.query<Record<string, unknown>>(
          sql,
          [...values, query.limit, (query.page - 1) * query.limit],
        )
        const aggregate = rows[0] ?? {}
        const pageRows = rows.filter((row) => row.__paged_list_row_present === true)
        const pageIds = pageRows.map((row) => String(row.attendance_record_id))
        const flagsMap = await createBatchService().flagsFor(pageIds, actor.actorId, {
          departmentId: query.department_id ?? '',
          dateFrom: query.date_from ?? '',
          dateTo: query.date_to ?? '',
        })
        const flaggedCount = Number(aggregate.flagged_count ?? 0)
        let viewReceiptId: string | null = null
        if (query.with_receipt) {
          const id = ulid()
          await pool.query(
            `INSERT INTO station_view_receipt (id, station_id, actor_id, scope_ref, subject_count, flagged_count)
             VALUES ($1, $2, $3, $4::jsonb, $5, $6)`,
            [
              id,
              stationId,
              actor.actorId,
              JSON.stringify({
                department_id: query.department_id ?? null,
                date_from: query.date_from ?? null,
                date_to: query.date_to ?? null,
              }),
              Number(aggregate.subject_count ?? 0),
              flaggedCount,
            ],
          )
          viewReceiptId = id
        }
        return {
          rows: pageRows.map((raw) => {
            const row = raw as unknown as QueueDbRow
            return {
              attendance_record_id: row.attendance_record_id,
              person_id: row.person_id,
              person_display_name: row.person_display_name,
              entry_date: row.entry_date,
              payable_seconds: row.payable_seconds,
              device_seconds: row.device_seconds,
              status: row.status,
              current_station_since: row.current_station_since
                ? row.current_station_since.toISOString()
                : null,
              flags: flagsMap[row.attendance_record_id] ?? [],
              client_approval:
                row.ca_state && row.ca_required !== null
                  ? {
                      state: row.ca_state,
                      required_approvals: row.ca_required,
                      received: row.ca_first_action_at ? 1 : 0,
                    }
                  : null,
            }
          }),
          total_row_count: Number(aggregate.total_row_count ?? 0),
          flagged_count: flaggedCount,
          view_receipt_id: viewReceiptId,
          totals: {},
        }
      }

    },

    async reopen(recordIds: string[], _reason: string, tx?: Tx): Promise<void> {
      const run = async (t: Tx): Promise<void> => {
        for (const recordId of recordIds) {
          const { rows } = await t.query<{ id: string }>(
            `UPDATE attendance_record SET status = 'reopened', current_station_id = NULL, current_station_since = NULL, escalated_at = NULL
              WHERE id = $1 AND status = 'approved'
              RETURNING id`,
            [recordId],
          )
          // FR-ROS-6: "re-opens the touched APPROVED days only" — a record not
          // currently `approved` is silently skipped, never forced.
          if (rows.length === 0) continue
          await t.query(
            `UPDATE client_approval SET state = 'reopened', reopened_count = reopened_count + 1
              WHERE attendance_record_id = $1 AND state = 'approved'`,
            [recordId],
          )
        }
      }
      if (tx) await run(tx)
      else await withTransaction(run)
    },
  }
}

/**
 * NOT part of `ApprovalService` — `history(subjectKind, subjectRef)` carries no
 * actor/`ScopeContext` (`index.ts`'s own signature), so `approval.controller.ts`
 * uses this to enforce the route's own tenancy rule (M1 case 10c: `asStaffOf`
 * another entity gets 404, never 403) BEFORE calling `history()`. `undefined`
 * for a subject_kind this phase does not wire yet (accounting_period, …) or a
 * subject_ref that names no row — both read as "not found" to the caller.
 */
export async function subjectLegalEntityId(
  subjectKind: ApprovalSubjectKind,
  subjectRef: string,
): Promise<string | undefined> {
  if (subjectKind !== 'attendance_record') return undefined
  const { rows } = await appPool().query<{ legal_entity_id: string }>(
    'SELECT legal_entity_id FROM attendance_record WHERE id = $1',
    [subjectRef],
  )
  return rows[0]?.legal_entity_id
}

// ---------------------------------------------------------- client/pending read

type ClientPendingDbRow = {
  id: string
  legal_entity_id: string
  attendance_record_id: string
  station_id: string
  commercial_contract_id: string | null
  state: ClientApprovalState
  required_approvals: number
  opened_at: Date
  first_action_at: Date | null
  completed_at: Date | null
  reopened_count: number
  last_reason_code_id: string | null
  escalated_at: Date | null
  person_id: string
  entry_date: string
  department_id: string | null
  person_name_ar: string
  department_name_ar: string | null
  age_hours: number
}

/**
 * NOT part of `ApprovalService` — `GET /approvals/client/pending` (spec §2.6,
 * §4). `ClientApprovalService.pending` (`index.ts`) is P6-T04's, and its
 * factory still throws `owedBy(...)`; the brief assigns THIS read to T03
 * ("the aging/escalation half is T09's, this is the read"), so
 * `approval.controller.ts` calls this function directly rather than the
 * still-throwing T04 service. Takes the caller's `ScopeContext` (unlike this
 * file's other exports) because it is the one route here answering a LIST
 * shape addressed by a `client_id` query param, not a path `:id` — the same
 * `scoped()` fail-closed predicate CONVENTIONS §4 asks for everywhere else.
 */
export async function clientPendingRead(query: ClientPendingQuery, ctx: ScopeContext): Promise<ClientPendingResponse> {
  const scopedQuery = scoped(
    {
      text: `
        SELECT ca.id, ca.legal_entity_id, ca.attendance_record_id, ca.station_id, ca.commercial_contract_id,
               ca.state, ca.required_approvals, ca.opened_at, ca.first_action_at, ca.completed_at,
               ca.reopened_count, ca.last_reason_code_id, ca.escalated_at,
               ar.person_id, person.name_ar AS person_name_ar,
               ar.entry_date::text AS entry_date, ar.department_id,
               department.name_ar AS department_name_ar,
               GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (now() - ca.opened_at)) / 3600))::int AS age_hours
          FROM client_approval ca
          JOIN attendance_record ar ON ar.id = ca.attendance_record_id
          JOIN site s ON s.id = ar.site_id
          JOIN person ON person.id = ar.person_id
          LEFT JOIN department ON department.id = ar.department_id
         WHERE s.client_id = $1
           AND ar.entry_date >= $2::date
           AND ar.entry_date < ($2::date + INTERVAL '1 month')
           AND ca.state = 'pending'
      `,
      values: [query.client_id, `${query.period}-01`],
    },
    ctx,
    { legal_entity: 'ca.legal_entity_id' },
  )
  const result = await pagedList<ClientPendingResponse['rows'][number], {
    pending_person_days: number
    oldest_age_hours: number | null
    oldest_attendance_record_id: string | null
  }>(appPool(), {
    select: 'pending.*',
    from: '(' + scopedQuery.text + ') AS pending',
    values: scopedQuery.values,
    orderBy: ['opened_at ASC', 'id ASC'],
    aggregates: {
      pending_person_days: 'count(*)::int',
      oldest_age_hours: '(array_agg(age_hours ORDER BY opened_at ASC, id ASC))[1]::int',
      oldest_attendance_record_id: '(array_agg(attendance_record_id ORDER BY opened_at ASC, id ASC))[1]',
    },
    mapRow: (raw) => {
      const row = raw as unknown as ClientPendingDbRow
      return {
        id: row.id,
        legal_entity_id: row.legal_entity_id,
        attendance_record_id: row.attendance_record_id,
        station_id: row.station_id,
        commercial_contract_id: row.commercial_contract_id,
        state: row.state,
        required_approvals: row.required_approvals,
        opened_at: row.opened_at.toISOString(),
        first_action_at: row.first_action_at ? row.first_action_at.toISOString() : null,
        completed_at: row.completed_at ? row.completed_at.toISOString() : null,
        reopened_count: row.reopened_count,
        last_reason_code_id: row.last_reason_code_id,
        escalated_at: row.escalated_at ? row.escalated_at.toISOString() : null,
        person_id: row.person_id,
        person_name_ar: row.person_name_ar,
        entry_date: row.entry_date,
        department_id: row.department_id ?? '',
        department_name_ar: row.department_name_ar,
        age_hours: row.age_hours,
      }
    },
    mapTotals: (raw) => ({
      pending_person_days: Number(raw.pending_person_days ?? 0),
      oldest_age_hours: raw.oldest_age_hours === null || raw.oldest_age_hours === undefined
        ? null
        : Number(raw.oldest_age_hours),
      oldest_attendance_record_id: raw.oldest_attendance_record_id
        ? String(raw.oldest_attendance_record_id)
        : null,
    }),
    page: pageOf(query),
  })
  return {
    rows: result.rows,
    total_row_count: result.total_row_count,
    ...result.totals,
    totals: {},
  }

}
