import { ulid } from 'ulid'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  type ActInput,
  type ActResponse,
  type ApprovalActionHistoryRow,
  type ApprovalInboxQuery,
  type ApprovalInboxResponse,
  type ApprovalPathStep,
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
  type DailySheetApprovalResponse,
  type DailySheetWorkerApprovalRow,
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
import { allowedNext, nextHoldingStation, previousHoldingStation, previousStation } from './state-machine.js'
import { createNotificationRouter } from './notifications.factories.js'
import { createBatchService } from './batch.factories.js'
import { createChainService } from './chain.factories.js'
import { loadDailySheetSnapshot, type SheetSnapshotRow } from './sheet-fingerprint.js'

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

function dailySheetBatchDualNotSupported(stationId: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.SameApproverTwice,
    status: 409,
    messageAr: 'الاعتماد الجماعي غير مدعوم لمحطة تتطلب موافقتين مستقلتين',
    messageEn: `daily-sheet batch cannot act at dual station ${stationId}`,
    details: { station_id: stationId },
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

type DailySheetContext = {
  id: string
  legal_entity_id: string
  site_id: string
  department_id: string
  department_name_ar: string
  sheet_date: string
  status: string
  client_id: string
  client_name_ar: string
}

async function loadDailySheetForUpdate(
  tx: Tx,
  dailySheetId: string,
  legalEntityId: string,
): Promise<DailySheetContext | undefined> {
  const { rows } = await tx.query<DailySheetContext>(
    `SELECT ds.id, ds.legal_entity_id, ds.site_id, ds.department_id,
            d.name_ar AS department_name_ar, ds.sheet_date::text AS sheet_date,
            ds.status, c.id AS client_id, c.name_ar AS client_name_ar
       FROM daily_sheet ds
       JOIN department d ON d.id = ds.department_id AND d.legal_entity_id = ds.legal_entity_id
       JOIN site s ON s.id = ds.site_id AND s.legal_entity_id = ds.legal_entity_id
       JOIN client c ON c.id = s.client_id AND c.legal_entity_id = ds.legal_entity_id
      WHERE ds.id = $1 AND ds.legal_entity_id = $2
      FOR UPDATE OF ds`,
    [dailySheetId, legalEntityId],
  )
  return rows[0]
}

function stationScopeForSheet(sheet: DailySheetContext): StationScope {
  return {
    departmentId: sheet.department_id,
    siteId: sheet.site_id,
    clientId: sheet.client_id,
    legalEntityId: sheet.legal_entity_id,
    entryDate: sheet.sheet_date,
  }
}

function approvalChainMissing(sheet: DailySheetContext): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ApprovalChainMissing,
    status: 409,
    messageAr: `لا توجد سلسلة اعتماد سارية لعميل «${sheet.client_name_ar}» بتاريخ هذا الكشف — تُضبط من «سلاسل الاعتماد» (A-14)`,
    messageEn: `no valid approval chain for client ${sheet.client_id} on ${sheet.sheet_date}`,
    details: { client_id: sheet.client_id, daily_sheet_id: sheet.id, sheet_date: sheet.sheet_date },
  })
}

/** PD-632: an external account is hard-scoped by its external_user_link client. */
async function assertDailySheetActorClient(
  tx: Tx,
  sheet: DailySheetContext,
  actor: ActorContext,
  station?: ApprovalStationRow,
): Promise<void> {
  if (actor.realm !== 'external') return
  if (station && station.station_kind !== 'client_rep') {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.PermissionDenied,
      status: 403,
      messageAr: 'ليست لديك صلاحية لهذا الإجراء',
      messageEn: 'an external actor may only act at a client station',
      details: { daily_sheet_id: sheet.id },
    })
  }
  const { rows } = await tx.query<{ client_id: string }>(
    `SELECT link.client_id
       FROM external_user_link link
       JOIN user_account account ON account.id = link.user_account_id
      WHERE link.user_account_id = $1 AND account.legal_entity_id = $2
        AND link.offboarded_at IS NULL
        AND (link.reverify_due_at IS NULL OR link.reverify_due_at >= $3::timestamptz)`,
    [actor.actorId, sheet.legal_entity_id, businessDateStart(today())],
  )
  if (rows[0]?.client_id !== sheet.client_id) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.PermissionDenied,
      status: 403,
      messageAr: 'ليست لديك صلاحية لهذا الإجراء',
      messageEn: 'daily sheet is outside the external actor client scope',
      details: { daily_sheet_id: sheet.id },
    })
  }
}

function invalidNextStation(
  current: ApprovalStationRow,
  requested: string | null,
  allowed: readonly ApprovalStationRow[],
): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.InvalidNextStation,
    status: 422,
    messageAr: 'المحطة التالية غير مسموحة حسب ترتيب السلسلة',
    messageEn: `station ${requested ?? '—'} is not allowed after ${current.id}`,
    details: { current_station_id: current.id, requested_station_id: requested, allowed_next_station_ids: allowed.map((s) => s.id) },
  })
}

function invalidRoute(reason: string, index: number, stationId: string | null): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.InvalidRoute,
    status: 422,
    messageAr: 'مسار الاعتماد غير صالح',
    messageEn: reason,
    details: { reason, route_index: index, station_id: stationId },
  })
}

function dailySheetNotAtStation(stationId: string, dailySheetId: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.NotAtStation,
    status: 409,
    messageAr: 'الكشف ليس في هذه المحطة حالياً',
    messageEn: `daily_sheet ${dailySheetId} is not currently at station ${stationId}`,
    details: { station_id: stationId, daily_sheet_id: dailySheetId },
  })
}

function attendanceRequiresDailySheet(subjectRef: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.InvalidRoute,
    status: 422,
    messageAr: 'يجب اعتماد الحضور على مستوى الكشف اليومي',
    messageEn: `attendance decisions must use subject_kind daily_sheet; ${subjectRef} is an attendance_record`,
    details: { subject_kind: 'daily_sheet', subject_ref: subjectRef },
  })
}

async function eligibilityAtStation(
  tx: Tx,
  actor: ActorContext,
  station: ApprovalStationRow,
  scope: StationScope,
): Promise<{ actingForUserId: string | null; delegationId: string | null } | null> {
  try {
    return await assertStationAuthorization(tx, actor, station.role_id, station.id, scope)
  } catch (error) {
    if (
      error instanceof DomainError &&
      (error.code === DOMAIN_ERROR_CODES.StationRoleMismatch || error.code === DOMAIN_ERROR_CODES.DelegationOutOfScope)
    ) return null
    throw error
  }
}

type ValidatedRouteEntry = {
  station: ApprovalStationRow
  groupId: string
  carried: boolean
  authorization: { actingForUserId: string | null; delegationId: string | null } | null
}

type ValidatedRoute = {
  entries: ValidatedRouteEntry[]
  pendingStation: ApprovalStationRow | null
  completed: boolean
}

async function validateDailySheetRoute(
  tx: Tx,
  actor: ActorContext,
  stations: readonly ApprovalStationRow[],
  current: ApprovalStationRow,
  currentGroupId: string,
  route: readonly string[],
  scope: StationScope,
): Promise<ValidatedRoute> {
  const last = [...stations].sort((a, b) => a.sequence - b.sequence).at(-1)
  if (!last) throw new Error('approval chain has no stations')
  if (route.length === 0) {
    if (current.id === last.id) return { entries: [], pendingStation: null, completed: true }
    throw invalidNextStation(current, null, allowedNext(stations, current))
  }

  const entries: ValidatedRouteEntry[] = []
  let from = current
  let activeGroupId = currentGroupId
  for (let index = 0; index < route.length; index += 1) {
    const requestedId = route[index]!
    const destination = stations.find((station) => station.id === requestedId)
    const allowed = allowedNext(stations, from)
    if (!destination || !allowed.some((station) => station.id === requestedId)) {
      throw invalidNextStation(from, requestedId, allowed)
    }
    const authorization = await eligibilityAtStation(tx, actor, destination, scope)
    if (index < route.length - 1 && !authorization) {
      throw invalidRoute('the actor cannot carry through a station they are not eligible to approve', index, requestedId)
    }
    if (destination.allows_dual && authorization && index < route.length - 1) {
      throw invalidRoute('carry-through stops at a dual station until a second approver acts', index, requestedId)
    }

    const carried = authorization !== null
    const groupId = carried ? activeGroupId : ulid()
    entries.push({ station: destination, groupId, carried, authorization })

    if (!carried || destination.allows_dual) {
      if (index !== route.length - 1) {
        throw invalidRoute('route continues after a station where the sheet must wait', index, requestedId)
      }
      return { entries, pendingStation: destination, completed: false }
    }
    if (destination.id === last.id) {
      if (index !== route.length - 1) {
        throw invalidRoute('route continues after the final station', index, requestedId)
      }
      return { entries, pendingStation: null, completed: true }
    }
    from = destination
    activeGroupId = groupId
  }

  throw invalidRoute('the actor is eligible at the chosen destination and must continue the route', route.length - 1, route.at(-1) ?? null)
}

async function insertDailySheetAction(
  tx: Tx,
  params: {
    id?: string
    sheet: DailySheetContext
    instanceId: string
    groupId: string
    stationId: string
    actor: ActorContext
    decision: 'submit' | 'approve' | 'reject'
    fromStationId: string | null
    toStationId: string | null
    subjectHoursSnapshot: number
    carried?: boolean
    batchId?: string | null
    reasonCodeId?: string | null
    note?: string | null
  },
): Promise<string> {
  const id = params.id ?? ulid()
  await tx.query(
    `INSERT INTO approval_action
       (id, legal_entity_id, subject_kind, subject_ref, station_id, actor_id,
        acting_for_user_id, delegation_id, decision, reason_code_id, note,
        from_station_id, to_station_id, subject_hours_snapshot, instance_id, group_id, carried, batch_id)
     VALUES ($1, $2, 'daily_sheet', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
    [
      id,
      params.sheet.legal_entity_id,
      params.sheet.id,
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
      params.instanceId,
      params.groupId,
      params.carried ?? false,
      params.batchId ?? null,
    ],
  )
  return id
}

async function appendInstanceStep(
  tx: Tx,
  params: { instanceId: string; stationId: string; groupId: string; enteredByActionId: string },
): Promise<number> {
  const { rows } = await tx.query<{ ordinal: number }>(
    `INSERT INTO approval_instance_step
       (instance_id, ordinal, station_id, group_id, entered_by_action_id)
     SELECT $1, COALESCE(MAX(ordinal), 0) + 1, $2, $3, $4
       FROM approval_instance_step WHERE instance_id = $1
     RETURNING ordinal`,
    [params.instanceId, params.stationId, params.groupId, params.enteredByActionId],
  )
  const ordinal = rows[0]?.ordinal
  if (ordinal === undefined) throw new Error(`could not append approval path step for ${params.instanceId}`)
  return ordinal
}

async function sheetHours(tx: Tx, sheet: DailySheetContext): Promise<number> {
  const { rows } = await tx.query<{ seconds: number }>(
    `SELECT COALESCE(sum(payable_seconds), 0)::int AS seconds
      FROM attendance_record
      WHERE legal_entity_id = $1 AND department_id = $2 AND entry_date = $3::date`,
    [sheet.legal_entity_id, sheet.department_id, sheet.sheet_date],
  )
  return Number(rows[0]?.seconds ?? 0)
}

async function saveSheetSnapshot(
  tx: Tx,
  instanceId: string,
  actionId: string,
  sheet: DailySheetContext,
  snapshot: { rows: SheetSnapshotRow[]; fingerprint: string },
): Promise<void> {
  await tx.query(
    `INSERT INTO approval_sheet_snapshot (instance_id, action_id, legal_entity_id, fingerprint, rows)
     VALUES ($1, $2, $3, $4, $5::jsonb)`,
    [instanceId, actionId, sheet.legal_entity_id, snapshot.fingerprint, JSON.stringify(snapshot.rows)],
  )
}

async function projectDailySheetState(
  tx: Tx,
  sheet: DailySheetContext,
  state: 'in_chain' | 'approved',
  stationId: string | null,
): Promise<void> {
  await tx.query(
    `UPDATE attendance_record
        SET status = $4,
            current_station_id = $5,
            current_station_since = CASE WHEN $4 = 'in_chain' THEN now() ELSE NULL END,
            escalated_at = NULL
      WHERE legal_entity_id = $1 AND department_id = $2 AND entry_date = $3::date`,
    [sheet.legal_entity_id, sheet.department_id, sheet.sheet_date, state, stationId],
  )
}

async function loadApprovalPath(tx: Tx, instanceId: string): Promise<ApprovalPathStep[]> {
  const { rows } = await tx.query<{
    ordinal: number
    station_id: string
    station_kind: ApprovalPathStep['station_kind']
    role_id: string
    group_id: string
    required: boolean
    entered_at: Date
    popped_at: Date | null
    carried: boolean
  }>(
    `SELECT step.ordinal, step.station_id, station.station_kind, station.role_id,
            step.group_id, station.required, step.entered_at, step.popped_at,
            EXISTS (
              SELECT 1 FROM approval_action action
               WHERE action.instance_id = step.instance_id
                 AND action.station_id = step.station_id
                 AND action.group_id = step.group_id AND action.carried
            ) AS carried
       FROM approval_instance_step step
       JOIN approval_station station ON station.id = step.station_id
      WHERE step.instance_id = $1
      ORDER BY step.ordinal`,
    [instanceId],
  )
  return rows.map((row) => ({
    ordinal: row.ordinal,
    station_id: row.station_id,
    station_kind: row.station_kind,
    role_id: row.role_id,
    group_id: row.group_id,
    required: row.required,
    entered_at: row.entered_at.toISOString(),
    popped_at: row.popped_at?.toISOString() ?? null,
    carried: row.carried,
  }))
}

async function dailySheetPreparerContext(
  sheet: DailySheetContext,
  by: WriteContext,
): Promise<ActorContext> {
  return {
    actorId: by.actorId,
    actingForUserId: null,
    delegationId: null,
    realm: by.realm,
    legalEntityId: sheet.legal_entity_id,
  }
}

async function applyDailySheetRoute(
  tx: Tx,
  params: {
    sheet: DailySheetContext
    instanceId: string
    route: readonly string[]
    plan: ValidatedRoute
    sourceStation: ApprovalStationRow
    sourceActionId: string
    snapshot: { rows: SheetSnapshotRow[]; fingerprint: string }
    totalSeconds: number
    actor: ActorContext
    batchId?: string | null
  },
): Promise<void> {
  let senderActionId = params.sourceActionId
  let previousStation = params.sourceStation
  for (let index = 0; index < params.plan.entries.length; index += 1) {
    const entry = params.plan.entries[index]!
    await appendInstanceStep(tx, {
      instanceId: params.instanceId,
      stationId: entry.station.id,
      groupId: entry.groupId,
      enteredByActionId: senderActionId,
    })
    if (entry.carried && entry.authorization) {
      const carriedActor: ActorContext = entry.authorization.actingForUserId
        ? {
            ...params.actor,
            actingForUserId: entry.authorization.actingForUserId,
            delegationId: entry.authorization.delegationId,
          }
        : params.actor
      senderActionId = await insertDailySheetAction(tx, {
        sheet: params.sheet,
        instanceId: params.instanceId,
        groupId: entry.groupId,
        stationId: entry.station.id,
        actor: carriedActor,
        decision: 'approve',
        fromStationId: previousStation.id,
        toStationId: params.route[index + 1] ?? null,
        subjectHoursSnapshot: params.totalSeconds,
        carried: true,
        batchId: params.batchId,
      })
      await saveSheetSnapshot(tx, params.instanceId, senderActionId, params.sheet, params.snapshot)
      previousStation = entry.station
    }
  }

  await saveSheetSnapshot(tx, params.instanceId, params.sourceActionId, params.sheet, params.snapshot)
  await tx.query(
    `UPDATE approval_instance
        SET state = $2,
            current_station_id = $3,
            current_station_since = CASE WHEN $2 = 'completed' THEN NULL ELSE now() END,
            escalated_at = NULL,
            submitted_fingerprint = $4,
            approved_fingerprint = CASE WHEN $2 = 'completed' THEN $4 ELSE NULL END,
            completed_at = CASE WHEN $2 = 'completed' THEN now() ELSE NULL END
      WHERE id = $1`,
    [
      params.instanceId,
      params.plan.completed ? 'completed' : 'at_station',
      params.plan.pendingStation?.id ?? null,
      params.snapshot.fingerprint,
    ],
  )
  await projectDailySheetState(
    tx,
    params.sheet,
    params.plan.completed ? 'approved' : 'in_chain',
    params.plan.pendingStation?.id ?? null,
  )
}

/** PD-633/636: one atomic member of the common-route daily-sheet batch. */
export async function approveDailySheetBatchMember(
  tx: Tx,
  stationId: string,
  dailySheetId: string,
  route: string[],
  actor: ActorContext,
  batchId: string,
): Promise<string> {
  const station = await loadStationById(tx, stationId, actor.legalEntityId)
  if (!station) throw new Error(`approval_station ${stationId} does not exist`)
  if (station.allows_dual) throw dailySheetBatchDualNotSupported(stationId)
  const sheet = await loadDailySheetForUpdate(tx, dailySheetId, actor.legalEntityId)
  if (!sheet) throw new Error(`daily_sheet ${dailySheetId} does not exist`)
  await assertDailySheetActorClient(tx, sheet, actor, station)
  const { rows: instanceRows } = await tx.query<{
    id: string
    chain_id: string
    state: 'at_station' | 'returned' | 'completed' | 'superseded'
    current_station_id: string | null
  }>(
    `SELECT id, chain_id, state, current_station_id
       FROM approval_instance
      WHERE daily_sheet_id = $1 AND legal_entity_id = $2 AND state <> 'superseded'
      FOR UPDATE`,
    [sheet.id, sheet.legal_entity_id],
  )
  const instance = instanceRows[0]
  if (!instance || (instance.state !== 'at_station' && instance.state !== 'returned') || instance.current_station_id !== station.id) {
    throw dailySheetNotAtStation(station.id, sheet.id)
  }
  const { rows: headRows } = await tx.query<{ station_id: string; group_id: string }>(
    `SELECT station_id, group_id FROM approval_instance_step
      WHERE instance_id = $1 AND popped_at IS NULL
      ORDER BY ordinal DESC LIMIT 1`,
    [instance.id],
  )
  const head = headRows[0]
  if (!head || head.station_id !== station.id) throw dailySheetNotAtStation(station.id, sheet.id)
  const authorization = await assertStationAuthorization(tx, actor, station.role_id, station.id, stationScopeForSheet(sheet))
  const effectiveActor: ActorContext = authorization.actingForUserId
    ? { ...actor, actingForUserId: authorization.actingForUserId, delegationId: authorization.delegationId }
    : actor
  const chainStations = await loadStationsForChain(tx, instance.chain_id)
  const plan = await validateDailySheetRoute(
    tx,
    actor,
    chainStations,
    station,
    head.group_id,
    route,
    stationScopeForSheet(sheet),
  )
  const pathSignature = JSON.stringify({
    source_authorization: {
      acting_for_user_id: authorization.actingForUserId,
      delegation_id: authorization.delegationId,
    },
    entries: plan.entries.map((entry) => ({
      station_id: entry.station.id,
      carried: entry.carried,
      acting_for_user_id: entry.authorization?.actingForUserId ?? null,
      delegation_id: entry.authorization?.delegationId ?? null,
    })),
    pending_station_id: plan.pendingStation?.id ?? null,
    completed: plan.completed,
  })
  const snapshot = await loadDailySheetSnapshot(tx, sheet.id)
  const totalSeconds = await sheetHours(tx, sheet)
  const decision = station.station_kind === 'preparer' && instance.state === 'returned' ? 'submit' : 'approve'
  const actionId = await insertDailySheetAction(tx, {
    sheet,
    instanceId: instance.id,
    groupId: head.group_id,
    stationId: station.id,
    actor: effectiveActor,
    decision,
    fromStationId: station.id,
    toStationId: route[0] ?? null,
    subjectHoursSnapshot: totalSeconds,
    batchId,
  })
  await applyDailySheetRoute(tx, {
    sheet,
    instanceId: instance.id,
    route,
    plan,
    sourceStation: station,
    sourceActionId: actionId,
    snapshot,
    totalSeconds,
    actor: effectiveActor,
    batchId,
  })
  return pathSignature
}

async function actAtDailySheet(
  tx: Tx,
  station: ApprovalStationRow,
  input: ActInput,
  actor: ActorContext,
): Promise<import('@tajwal/contracts').ActResponse> {
  const route = input.route ?? []
  const sheet = await loadDailySheetForUpdate(tx, input.subject_ref, actor.legalEntityId)
  if (!sheet) throw new Error(`daily_sheet ${input.subject_ref} does not exist`)
  // PD-632: external identities are tied to exactly one client, even if a stale
  // data_scope or role assignment would otherwise make another client visible.
  await assertDailySheetActorClient(tx, sheet, actor, station)
  const { rows: instanceRows } = await tx.query<{
    id: string
    chain_id: string
    cycle: number
    state: 'at_station' | 'returned' | 'completed' | 'superseded'
    current_station_id: string | null
  }>(
    `SELECT id, chain_id, cycle, state, current_station_id
       FROM approval_instance
      WHERE daily_sheet_id = $1 AND legal_entity_id = $2 AND state <> 'superseded'
      FOR UPDATE`,
    [sheet.id, sheet.legal_entity_id],
  )
  const instance = instanceRows[0]
  if (!instance || (instance.state !== 'at_station' && instance.state !== 'returned') || instance.current_station_id !== station.id) {
    throw dailySheetNotAtStation(station.id, sheet.id)
  }
  const { rows: headRows } = await tx.query<{ station_id: string; group_id: string }>(
    `SELECT station_id, group_id FROM approval_instance_step
      WHERE instance_id = $1 AND popped_at IS NULL
      ORDER BY ordinal DESC LIMIT 1`,
    [instance.id],
  )
  const head = headRows[0]
  if (!head || head.station_id !== station.id) throw dailySheetNotAtStation(station.id, sheet.id)

  const authorization = await assertStationAuthorization(tx, actor, station.role_id, station.id, stationScopeForSheet(sheet))
  const effectiveActor: ActorContext = authorization.actingForUserId
    ? { ...actor, actingForUserId: authorization.actingForUserId, delegationId: authorization.delegationId }
    : actor
  const effectiveActorId = effectiveActor.actingForUserId ?? effectiveActor.actorId
  let dualReceived = 0
  let dualCompletes = true
  if (station.allows_dual) {
    const { rows } = await tx.query<{ effective: string }>(
      `SELECT DISTINCT coalesce(acting_for_user_id, actor_id) AS effective
         FROM approval_action
        WHERE instance_id = $1 AND station_id = $2 AND group_id = $3 AND decision = 'approve'`,
      [instance.id, station.id, head.group_id],
    )
    const effectiveIds = rows.map((row) => row.effective)
    if (effectiveIds.includes(effectiveActorId)) throw sameApproverTwice(station.id, effectiveActorId)
    dualReceived = effectiveIds.length + 1
    dualCompletes = dualReceived >= 2
    if (!dualCompletes && route.length > 0) {
      throw invalidRoute('a dual station can only route after its second distinct approval', 0, route[0] ?? null)
    }
  }

  const chainStations = await loadStationsForChain(tx, instance.chain_id)
  const plan = station.allows_dual && !dualCompletes
    ? { entries: [], pendingStation: station, completed: false }
    : await validateDailySheetRoute(
        tx,
        actor,
        chainStations,
        station,
        head.group_id,
        route,
        stationScopeForSheet(sheet),
      )
  const snapshot = await loadDailySheetSnapshot(tx, sheet.id)
  const totalSeconds = await sheetHours(tx, sheet)
  const decision = station.station_kind === 'preparer' && instance.state === 'returned' ? 'submit' : 'approve'
  const sourceActionId = await insertDailySheetAction(tx, {
    sheet,
    instanceId: instance.id,
    groupId: head.group_id,
    stationId: station.id,
    actor: effectiveActor,
    decision,
    fromStationId: station.id,
    toStationId: route[0] ?? null,
    subjectHoursSnapshot: totalSeconds,
    note: input.note,
  })

  if (station.allows_dual && !dualCompletes) {
    return {
      subject: { kind: 'daily_sheet', ref: sheet.id, status: instance.state, current_station_id: station.id },
      moved_to_station: null,
      client_approval: null,
      dual_progress: { required: 2, received: dualReceived },
    }
  }

  await applyDailySheetRoute(tx, {
    sheet,
    instanceId: instance.id,
    route,
    plan,
    sourceStation: station,
    sourceActionId,
    snapshot,
    totalSeconds,
    actor: effectiveActor,
  })
  const nextState = plan.completed ? 'completed' : 'at_station'
  return {
    subject: { kind: 'daily_sheet', ref: sheet.id, status: nextState, current_station_id: plan.pendingStation?.id ?? null },
    moved_to_station: plan.pendingStation ?? null,
    client_approval: null,
    dual_progress: station.allows_dual ? { required: 2, received: 2 } : null,
  }
}

async function rejectAtDailySheet(
  tx: Tx,
  station: ApprovalStationRow,
  dailySheetId: string,
  input: RejectInput,
  actor: ActorContext,
): Promise<import('@tajwal/contracts').RejectResponse> {
  const sheet = await loadDailySheetForUpdate(tx, dailySheetId, actor.legalEntityId)
  if (!sheet) throw new Error(`daily_sheet ${dailySheetId} does not exist`)
  await assertDailySheetActorClient(tx, sheet, actor, station)
  await assertReasonCodeResolves(tx, input.reason_code_id, actor.legalEntityId, input.note)
  const authorization = await assertStationAuthorization(tx, actor, station.role_id, station.id, stationScopeForSheet(sheet))
  const effectiveActor: ActorContext = authorization.actingForUserId
    ? { ...actor, actingForUserId: authorization.actingForUserId, delegationId: authorization.delegationId }
    : actor
  const { rows: instanceRows } = await tx.query<{
    id: string
    chain_id: string
    cycle: number
    state: 'at_station' | 'returned' | 'completed' | 'superseded'
    current_station_id: string | null
  }>(
    `SELECT id, chain_id, cycle, state, current_station_id
       FROM approval_instance
      WHERE daily_sheet_id = $1 AND legal_entity_id = $2 AND state <> 'superseded'
      FOR UPDATE`,
    [sheet.id, sheet.legal_entity_id],
  )
  const instance = instanceRows[0]
  if (!instance || (instance.state !== 'at_station' && instance.state !== 'returned') || instance.current_station_id !== station.id) {
    throw dailySheetNotAtStation(station.id, sheet.id)
  }
  const { rows: pathRows } = await tx.query<Array<{ station_id: string; group_id: string; ordinal: number }>[number]>(
    `SELECT station_id, group_id, ordinal
       FROM approval_instance_step
      WHERE instance_id = $1 AND popped_at IS NULL
      ORDER BY ordinal DESC`,
    [instance.id],
  )
  const head = pathRows[0]
  if (!head || head.station_id !== station.id) throw dailySheetNotAtStation(station.id, sheet.id)
  const previousGroupHead = pathRows.find((step) => step.group_id !== head.group_id)
  if (!previousGroupHead) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.OriginCannotReject,
      status: 409,
      messageAr: 'محطة المُعِدّ تصحح الكشف ثم تعيد إرساله ولا ترفضه',
      messageEn: `the preparer origin cannot reject daily_sheet ${sheet.id}`,
      details: { daily_sheet_id: sheet.id, station_id: station.id },
    })
  }
  const previousStation = await loadStationById(tx, previousGroupHead.station_id, sheet.legal_entity_id)
  if (!previousStation) throw new Error(`previous approval station ${previousGroupHead.station_id} does not exist`)

  const snapshot = await loadDailySheetSnapshot(tx, sheet.id)
  const totalSeconds = await sheetHours(tx, sheet)
  const actionId = await insertDailySheetAction(tx, {
    sheet,
    instanceId: instance.id,
    groupId: head.group_id,
    stationId: station.id,
    actor: effectiveActor,
    decision: 'reject',
    fromStationId: station.id,
    toStationId: previousStation.id,
    subjectHoursSnapshot: totalSeconds,
    reasonCodeId: input.reason_code_id,
    note: input.note,
  })
  // PD-636/639: rejection hands the same immutable sheet back to the prior group;
  // preserve the exact contents alongside the rejection evidence.
  await saveSheetSnapshot(tx, instance.id, actionId, sheet, snapshot)
  await tx.query(
    `UPDATE approval_instance_step
        SET popped_at = now(), popped_by_action_id = $3
      WHERE instance_id = $1 AND group_id = $2 AND popped_at IS NULL`,
    [instance.id, head.group_id, actionId],
  )
  await tx.query(
    `UPDATE approval_instance
        SET state = 'returned', current_station_id = $2,
            current_station_since = now(), escalated_at = NULL
      WHERE id = $1`,
    [instance.id, previousStation.id],
  )
  await projectDailySheetState(tx, sheet, 'in_chain', previousStation.id)

  const { rows: reasonRows } = await tx.query<{ name_ar: string }>(
    'SELECT name_ar FROM reason_code WHERE id = $1 AND legal_entity_id = $2',
    [input.reason_code_id, sheet.legal_entity_id],
  )
  const reasonName = reasonRows[0]?.name_ar ?? input.reason_code_id
  const recipients = await recipientsForRoleWithinScope(tx, previousStation.role_id, {
    departmentId: sheet.department_id,
    siteId: sheet.site_id,
    clientId: sheet.client_id,
    legalEntityId: sheet.legal_entity_id,
  })
  if (recipients.length > 0) {
    await createNotificationRouter().notify(
      {
        kind: 'rejection',
        severity: 'warning',
        entity: { type: 'daily_sheet', id: sheet.id },
        recipients: { userIds: recipients },
        titleAr: 'أُعيد كشف يومي إلى محطتكم',
        bodyAr: `أُعيد كشف ${sheet.department_name_ar} بتاريخ ${sheet.sheet_date} بسبب «${reasonName}»${input.note?.trim() ? ` — ${input.note.trim()}` : ''}`,
        link: `/daily-sheets/${sheet.id}/approval`,
        dedupeKey: `daily-sheet-rejection:${instance.id}:${instance.cycle}:${actionId}`,
        sourceRef: { instance_id: instance.id, cycle: instance.cycle, action_id: actionId, reason_code_id: input.reason_code_id },
      },
      tx,
    )
  }
  return { moved_to_station: previousStation, client_approval_state: null }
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

// Kept temporarily for the phase-2 edit/reopen transition code; new approval
// requests are dispatched only through the daily-sheet instance engine.
void rejectAtHoldingStation
void rejectAtClientStation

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
  instance_id: string | null
  group_id: string | null
  carried: boolean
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
    instance_id: row.instance_id,
    group_id: row.group_id,
    carried: row.carried,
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

    async startDailySheet(
      dailySheetId: string,
      route: string[],
      legalEntityId: string,
      by: WriteContext,
      tx?: Tx,
    ): Promise<void> {
      const run = async (t: Tx): Promise<void> => {
        const sheet = await loadDailySheetForUpdate(t, dailySheetId, legalEntityId)
        if (!sheet) throw new Error(`daily_sheet ${dailySheetId} does not exist`)

        let resolved: { chain: { id: string }; stations: ApprovalStationRow[] }
        try {
          resolved = await createChainService().resolve(
            {
              legalEntityId: sheet.legal_entity_id,
              departmentId: sheet.department_id,
              siteId: sheet.site_id,
              clientId: sheet.client_id,
              entryDate: sheet.sheet_date,
            },
            t,
            true,
          )
        } catch (error) {
          if (error instanceof DomainError && error.code === DOMAIN_ERROR_CODES.ChainNotResolved) {
            throw approvalChainMissing(sheet)
          }
          throw error
        }

        const stations = [...resolved.stations].sort((a, b) => a.sequence - b.sequence)
        const preparer = stations[0]
        const final = stations.at(-1)
        if (!preparer || preparer.station_kind !== 'preparer' || !preparer.required || !final?.required) {
          throw approvalChainMissing(sheet)
        }
        const actor = await dailySheetPreparerContext(sheet, by)
        await assertStationAuthorization(t, actor, preparer.role_id, preparer.id, stationScopeForSheet(sheet))
        const snapshot = await loadDailySheetSnapshot(t, sheet.id)
        const totalSeconds = await sheetHours(t, sheet)
        const originGroupId = ulid()
        const plan = await validateDailySheetRoute(
          t,
          actor,
          stations,
          preparer,
          originGroupId,
          route,
          stationScopeForSheet(sheet),
        )
        const instanceId = ulid()
        await t.query(
          `INSERT INTO approval_instance
             (id, legal_entity_id, daily_sheet_id, chain_id, cycle, state,
              current_station_id, current_station_since, submitted_fingerprint,
              approved_fingerprint, started_by, completed_at)
           VALUES ($1, $2, $3, $4, 1, $5, $6,
                   CASE WHEN $5 = 'completed' THEN NULL ELSE now() END,
                   $7, CASE WHEN $5 = 'completed' THEN $7 ELSE NULL END,
                   $8, CASE WHEN $5 = 'completed' THEN now() ELSE NULL END)`,
          [
            instanceId,
            sheet.legal_entity_id,
            sheet.id,
            resolved.chain.id,
            plan.completed ? 'completed' : 'at_station',
            plan.pendingStation?.id ?? null,
            snapshot.fingerprint,
            actor.actorId,
          ],
        )
        const actionId = await insertDailySheetAction(t, {
          sheet,
          instanceId,
          groupId: originGroupId,
          stationId: preparer.id,
          actor,
          decision: 'submit',
          fromStationId: null,
          toStationId: route[0] ?? null,
          subjectHoursSnapshot: totalSeconds,
        })
        await appendInstanceStep(t, {
          instanceId,
          stationId: preparer.id,
          groupId: originGroupId,
          enteredByActionId: actionId,
        })
        await applyDailySheetRoute(t, {
          sheet,
          instanceId,
          route,
          plan,
          sourceStation: preparer,
          sourceActionId: actionId,
          snapshot,
          totalSeconds,
          actor,
        })
      }
      if (tx) await run(tx)
      else await withTransaction(run)
    },

    async act(stationId: string, input: ActInput, actor: ActorContext): Promise<ActResponse> {
      if (input.subject_kind === 'attendance_record') throw attendanceRequiresDailySheet(input.subject_ref)
      return withTransaction(async (tx) => {
        const station = await loadStationById(tx, stationId, actor.legalEntityId)
        if (!station) throw new Error(`approval_station ${stationId} does not exist`)
        if (input.subject_kind === 'daily_sheet') return actAtDailySheet(tx, station, input, actor)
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
      if (subjectKind === 'daily_sheet') {
        return withTransaction(async (tx) => {
          const station = await loadStationById(tx, input.station_id, actor.legalEntityId)
          if (!station) throw new Error(`approval_station ${input.station_id} does not exist`)
          return rejectAtDailySheet(tx, station, subjectRef, input, actor)
        })
      }
      if (subjectKind !== 'attendance_record') {
        // accounting_period/leave_request/advance rejection is a different
        // workflow's own route (spec §2.3, §2.7).
        throw new Error(`ApprovalService.reject: subject_kind ${subjectKind} is not implemented by P6-T03`)
      }
      throw attendanceRequiresDailySheet(subjectRef)
    },

    async dailySheetApproval(dailySheetId: string, actor: ActorContext): Promise<DailySheetApprovalResponse> {
      return withTransaction(async (tx) => {
        const sheet = await loadDailySheetForUpdate(tx, dailySheetId, actor.legalEntityId)
        if (!sheet) throw new Error(`daily_sheet ${dailySheetId} does not exist`)
        // Verify client ownership before reading worker rows or exposing the path.
        await assertDailySheetActorClient(tx, sheet, actor)
        const snapshot = await loadDailySheetSnapshot(tx, sheet.id)
        const { rows: instanceRows } = await tx.query<{
          id: string
          chain_id: string
          cycle: number
          state: 'at_station' | 'returned' | 'completed' | 'superseded'
          current_station_id: string | null
          current_station_since: Date | null
        }>(
          `SELECT id, chain_id, cycle, state, current_station_id, current_station_since
             FROM approval_instance
            WHERE daily_sheet_id = $1 AND legal_entity_id = $2 AND state <> 'superseded'
            ORDER BY cycle DESC LIMIT 1`,
          [sheet.id, sheet.legal_entity_id],
        )
        const instance = instanceRows[0]
        if (actor.realm === 'external' && (!instance || instance.current_station_id === null)) {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.PermissionDenied,
            status: 403,
            messageAr: 'ليست لديك صلاحية لعرض هذا الكشف',
            messageEn: `external actor cannot read daily_sheet ${sheet.id} outside its active client station`,
          })
        }

        let path: ApprovalPathStep[] = []
        let allowed: ApprovalStationRow[] = []
        let latestRejection: DailySheetApprovalResponse['latest_rejection'] = null
        let submittedBy: string | null = null
        if (instance) {
          path = await loadApprovalPath(tx, instance.id)
          const { rows: senderRows } = await tx.query<{ actor_id: string }>(
            `SELECT action.actor_id
               FROM approval_instance_step step
               JOIN approval_action action ON action.id = step.entered_by_action_id
              WHERE step.instance_id = $1 AND step.popped_at IS NULL
              ORDER BY step.ordinal DESC LIMIT 1`,
            [instance.id],
          )
          submittedBy = senderRows[0]?.actor_id ?? null
          if (instance.current_station_id) {
            const stationRows = await loadStationsForChain(tx, instance.chain_id)
            const current = stationRows.find((station) => station.id === instance.current_station_id)
            if (current) {
              if (actor.realm === 'external') {
                if (current.station_kind !== 'client_rep') {
                  throw new DomainError({
                    code: DOMAIN_ERROR_CODES.PermissionDenied,
                    status: 403,
                    messageAr: 'ليست لديك صلاحية لعرض هذا الكشف',
                    messageEn: `external actor cannot read station ${current.id}`,
                    details: { station_id: current.id },
                  })
                }
                const eligibility = await eligibilityAtStation(tx, actor, current, stationScopeForSheet(sheet))
                if (!eligibility) throw stationRoleMismatch(current.role_id, actor.actorId)
              }
              allowed = allowedNext(stationRows, current)
            }
          }
          const { rows: rejectionRows } = await tx.query<{
            reason_code_id: string
            note: string | null
            at: Date
          }>(
            `SELECT reason_code_id, note, at FROM approval_action
              WHERE instance_id = $1 AND decision = 'reject'
              ORDER BY at DESC, id DESC LIMIT 1`,
            [instance.id],
          )
          const rejection = rejectionRows[0]
          if (rejection) {
            latestRejection = {
              reason_code_id: rejection.reason_code_id,
              note: rejection.note,
              at: rejection.at.toISOString(),
            }
          }
        }
        const state: DailySheetApprovalResponse['state'] = instance
          ? instance.state === 'superseded' ? 'no_chain' : instance.state
          : sheet.status === 'open' ? 'unsigned' : 'no_chain'
        const workers: DailySheetWorkerApprovalRow[] = snapshot.rows.map((row) => ({
          attendance_record_id: row.attendance_record_id,
          person_id: row.person_id,
          person_name_ar: row.person_name_ar,
          employment_contract_id: row.employment_contract_id,
          payable_seconds: row.payable_seconds,
          manual_in_at: row.manual_in_at ? new Date(row.manual_in_at).toISOString() : null,
          manual_out_at: row.manual_out_at ? new Date(row.manual_out_at).toISOString() : null,
          first_in_at: row.first_in_at ? new Date(row.first_in_at).toISOString() : null,
          last_out_at: row.last_out_at ? new Date(row.last_out_at).toISOString() : null,
          times_unknown: row.times_unknown,
          out_of_roster: row.out_of_roster,
          out_of_roster_accepted: row.out_of_roster_accepted_by !== null,
          day_kind: row.day_kind,
          basic_seconds: row.basic_seconds,
          overtime_seconds: row.overtime_seconds,
          rest_day_seconds: row.rest_day_seconds,
          holiday_seconds: row.holiday_seconds,
          authorised_overtime_seconds: row.authorised_overtime_seconds,
          unauthorised_overtime_seconds: row.unauthorised_overtime_seconds,
          source_flag: row.source_flag,
        }))
        return {
          daily_sheet_id: sheet.id,
          legal_entity_id: sheet.legal_entity_id,
          client_id: sheet.client_id,
          site_id: sheet.site_id,
          department_id: sheet.department_id,
          department_name_ar: sheet.department_name_ar,
          sheet_date: sheet.sheet_date,
          sheet_status: sheet.status,
          instance_id: instance?.id ?? null,
          cycle: instance?.cycle ?? null,
          state,
          chain_id: instance?.chain_id ?? null,
          current_station_id: instance?.current_station_id ?? null,
          current_station_since: instance?.current_station_since?.toISOString() ?? null,
          submitted_by: submittedBy,
          path,
          allowed_next: allowed,
          latest_rejection: latestRejection,
          workers,
        }
      })
    },

    async inbox(query: ApprovalInboxQuery, actor: ActorContext): Promise<ApprovalInboxResponse> {
      return withTransaction(async (tx) => {
        const { rows } = await tx.query<{
          daily_sheet_id: string
          instance_id: string
          cycle: number
          state: 'at_station' | 'returned'
          chain_id: string
          client_id: string
          client_name_ar: string
          site_id: string
          site_name_ar: string
          department_id: string
          department_name_ar: string
          sheet_date: string
          submitted_by: string | null
          submitted_by_name_ar: string | null
          current_station_id: string
          current_station_kind: ApprovalStationRow['station_kind']
          current_station_since: Date
          rejection_reason_code_id: string | null
          rejection_note: string | null
          rejection_at: Date | null
          worker_count: number
          payable_seconds: number
        }>(
          `SELECT ds.id AS daily_sheet_id, ai.id AS instance_id, ai.cycle, ai.state,
                  ai.chain_id, c.id AS client_id, c.name_ar AS client_name_ar,
                  s.id AS site_id, s.name_ar AS site_name_ar,
                  d.id AS department_id, d.name_ar AS department_name_ar,
                  ds.sheet_date::text AS sheet_date, sender.actor_id AS submitted_by,
                  submitter.display_name AS submitted_by_name_ar,
                  station.id AS current_station_id, station.station_kind AS current_station_kind,
                  ai.current_station_since, rejection.reason_code_id,
                  rejection.note AS rejection_note, rejection.at AS rejection_at,
                  worker_stats.worker_count, worker_stats.payable_seconds
             FROM approval_instance ai
             JOIN daily_sheet ds ON ds.id = ai.daily_sheet_id
             JOIN department d ON d.id = ds.department_id
             JOIN site s ON s.id = ds.site_id
             JOIN client c ON c.id = s.client_id
             JOIN approval_station station ON station.id = ai.current_station_id
             LEFT JOIN LATERAL (
               SELECT action.actor_id
                 FROM approval_instance_step step
                 JOIN approval_action action ON action.id = step.entered_by_action_id
                WHERE step.instance_id = ai.id AND step.popped_at IS NULL
                ORDER BY step.ordinal DESC LIMIT 1
             ) sender ON true
             LEFT JOIN user_account submitter ON submitter.id = sender.actor_id
             LEFT JOIN LATERAL (
               SELECT action.reason_code_id, action.note, action.at
                 FROM approval_action action
                WHERE action.instance_id = ai.id AND action.decision = 'reject'
                ORDER BY action.at DESC, action.id DESC LIMIT 1
             ) rejection ON true
             JOIN LATERAL (
               SELECT count(*)::int AS worker_count, COALESCE(sum(ar.payable_seconds), 0)::int AS payable_seconds
                 FROM attendance_record ar
                WHERE ar.legal_entity_id = ai.legal_entity_id
                  AND ar.department_id = ds.department_id AND ar.entry_date = ds.sheet_date
             ) worker_stats ON true
            WHERE ai.legal_entity_id = $1 AND ai.state IN ('at_station', 'returned')
              AND ($2::text IS NULL OR c.id = $2)
              AND ($3::text IS NULL OR s.id = $3)
              AND ($4::text IS NULL OR d.id = $4)
              AND ($5::date IS NULL OR ds.sheet_date >= $5::date)
              AND ($6::date IS NULL OR ds.sheet_date <= $6::date)
              AND ($7::text IS NULL OR station.id = $7)
              AND ($8::text <> 'external' OR (
                station.station_kind = 'client_rep' AND EXISTS (
                  SELECT 1 FROM external_user_link link
                  JOIN user_account external_account ON external_account.id = link.user_account_id
                  WHERE link.user_account_id = $9 AND link.client_id = c.id
                    AND external_account.legal_entity_id = ai.legal_entity_id
                    AND link.offboarded_at IS NULL
                    AND (link.reverify_due_at IS NULL OR link.reverify_due_at >= $10::timestamptz)
                )
              ))`,
          [
            actor.legalEntityId,
            query.client_id ?? null,
            query.site_id ?? null,
            query.department_id ?? null,
            query.date_from ?? null,
            query.date_to ?? null,
            query.station_id ?? null,
            actor.realm,
            actor.actorId,
            businessDateStart(today()),
          ],
        )
        const visible: ApprovalInboxResponse['rows'] = []
        for (const row of rows) {
          const station = await loadStationById(tx, row.current_station_id, actor.legalEntityId)
          if (!station) continue
          const authorization = await eligibilityAtStation(tx, actor, station, {
            departmentId: row.department_id,
            siteId: row.site_id,
            clientId: row.client_id,
            legalEntityId: actor.legalEntityId,
            entryDate: row.sheet_date,
          })
          if (!authorization) continue
          visible.push({
            daily_sheet_id: row.daily_sheet_id,
            instance_id: row.instance_id,
            cycle: row.cycle,
            state: row.state,
            client_id: row.client_id,
            client_name_ar: row.client_name_ar,
            site_id: row.site_id,
            site_name_ar: row.site_name_ar,
            department_id: row.department_id,
            department_name_ar: row.department_name_ar,
            sheet_date: row.sheet_date,
            submitted_by: row.submitted_by ?? '',
            submitted_by_name_ar: row.submitted_by_name_ar ?? 'غير معروف',
            current_station_id: row.current_station_id,
            current_station_kind: row.current_station_kind,
            current_station_since: row.current_station_since.toISOString(),
            acting_for_user_id: authorization.actingForUserId,
            latest_rejection: row.rejection_reason_code_id && row.rejection_at
              ? {
                  reason_code_id: row.rejection_reason_code_id,
                  note: row.rejection_note,
                  at: row.rejection_at.toISOString(),
                }
              : null,
            worker_count: row.worker_count,
            payable_seconds: row.payable_seconds,
            path: await loadApprovalPath(tx, row.instance_id),
            workers: (await loadDailySheetSnapshot(tx, row.daily_sheet_id)).rows.map((worker) => ({
              attendance_record_id: worker.attendance_record_id,
              person_id: worker.person_id,
              person_name_ar: worker.person_name_ar,
              employment_contract_id: worker.employment_contract_id,
              payable_seconds: worker.payable_seconds,
              manual_in_at: worker.manual_in_at ? new Date(worker.manual_in_at).toISOString() : null,
              manual_out_at: worker.manual_out_at ? new Date(worker.manual_out_at).toISOString() : null,
              first_in_at: worker.first_in_at ? new Date(worker.first_in_at).toISOString() : null,
              last_out_at: worker.last_out_at ? new Date(worker.last_out_at).toISOString() : null,
              times_unknown: worker.times_unknown,
              out_of_roster: worker.out_of_roster,
              out_of_roster_accepted: worker.out_of_roster_accepted_by !== null,
              day_kind: worker.day_kind,
              basic_seconds: worker.basic_seconds,
              overtime_seconds: worker.overtime_seconds,
              rest_day_seconds: worker.rest_day_seconds,
              holiday_seconds: worker.holiday_seconds,
              authorised_overtime_seconds: worker.authorised_overtime_seconds,
              unauthorised_overtime_seconds: worker.unauthorised_overtime_seconds,
              source_flag: worker.source_flag,
            })),
          })
        }
        visible.sort((a, b) => {
          if (a.state !== b.state) return a.state === 'returned' ? -1 : 1
          return a.current_station_since.localeCompare(b.current_station_since) || a.sheet_date.localeCompare(b.sheet_date)
        })
        const offset = (query.page - 1) * query.limit
        return {
          rows: visible.slice(offset, offset + query.limit),
          total_row_count: visible.length,
          totals: {},
        }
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
          'aa.batch_id, aa.instance_id, aa.group_id, aa.carried, aa.from_station_id, aa.to_station_id, aa.subject_hours_snapshot, ' +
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
  if (subjectKind === 'daily_sheet') {
    const { rows } = await appPool().query<{ legal_entity_id: string }>(
      'SELECT legal_entity_id FROM daily_sheet WHERE id = $1',
      [subjectRef],
    )
    return rows[0]?.legal_entity_id
  }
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
