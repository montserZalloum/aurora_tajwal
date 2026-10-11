import { ulid } from 'ulid'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  SUBJECT_FLAG_REASON_AR,
  type ActInput,
  type ActResponse,
  type ApprovalActionHistoryRow,
  type ApprovalInboxQuery,
  type ApprovalInboxResponse,
  type ApprovalPathStep,
  type ApprovalPathStation,
  type ApprovalRouteOption,
  type ApprovalStationRow,
  type ApprovalSubjectKind,
  type FieldError,
  type HistoryQuery,
  type HistoryResponse,
  type RejectInput,
  type RejectResponse,
  type DailySheetApprovalResponse,
  type DailySheetReadinessResponse,
  type ApprovalDayPathQuery,
  type ApprovalDayPathResponse,
  type DailySheetChangeEvent,
  type DailySheetChangeSnapshot,
  type DailySheetWorkerApprovalRow,
  type SubjectFlag,
} from '@tajwal/contracts'
import { resolveActiveDelegations } from '../../kernel/iam/index.js'
import { appPool } from '../../platform/db/pool.js'
import { drainClassificationRequestsForDailySheet } from '../../operations/classification/index.js'
import {
  loadEffectiveSegmentsForLegalEntity,
  segmentKey,
} from '../../operations/attendance/segments/effective-segments.js'
import { fixedPayExemptVerdicts } from '../../operations/attendance/facts/fixed-pay-exempt.js'
import { pageOf, pagedList } from '../../platform/http/pagination.js'
import type { WriteContext } from '../../platform/db/repository.js'
import { withTransaction, type Tx } from '../../platform/db/tx.js'
import { businessDateStart, humanDate, today } from '../../platform/time.js'
import { loadChainRef, loadStationById, loadStationsForChain } from './chain.service.js'
import type { ActorContext, ApprovalService } from './index.js'
import { allowedNext } from './state-machine.js'
import { createNotificationRouter } from './notifications.factories.js'
import { createChainService } from './chain.factories.js'
import { dailySheetApprovalNotificationLink } from './notification-links.js'
import { loadDailySheetSnapshot, loadDailySheetSnapshots, type SheetSnapshotRow } from './sheet-fingerprint.js'
import { carryReturnedHolderEdits } from './change-event-handoff.js'
import { assertDailySheetReady } from '../../operations/attendance/index.js'
import { recipientsForRoleWithinScope, unstaffedClientRepStationIds } from './recipient-eligibility.js'

export { recipientsForRoleWithinScope } from './recipient-eligibility.js'

function changeSnapshot(row: SheetSnapshotRow | null): DailySheetChangeSnapshot | null {
  if (!row) return null
  const instant = (value: string | Date | null): string | null => {
    if (value === null) return null
    return value instanceof Date ? value.toISOString() : new Date(value).toISOString()
  }
  return {
    attendance_record_id: row.attendance_record_id,
    person_id: row.person_id,
    person_name_ar: row.person_name_ar,
    employment_contract_id: row.employment_contract_id,
    payable_seconds: row.payable_seconds,
    actual_seconds: row.actual_seconds,
    first_in_at: instant(row.first_in_at),
    last_out_at: instant(row.last_out_at),
    out_of_roster: row.out_of_roster,
    out_of_roster_accepted_by: row.out_of_roster_accepted_by,
    out_of_roster_accepted_at: instant(row.out_of_roster_accepted_at),
    day_kind: row.day_kind,
    classification_source: row.classification_source,
    roster_seconds: row.roster_seconds,
    ph_allowance_seconds: row.ph_allowance_seconds,
    standard_day_applied: row.standard_day_applied,
    qualifies_as_worked_day: row.qualifies_as_worked_day,
    basic_seconds: row.basic_seconds,
    overtime_seconds: row.overtime_seconds,
    rest_day_seconds: row.rest_day_seconds,
    holiday_seconds: row.holiday_seconds,
    authorised_overtime_seconds: row.authorised_overtime_seconds,
    unauthorised_overtime_seconds: row.unauthorised_overtime_seconds,
    midnight_split_applied: row.midnight_split_applied,
    midnight_split_source: row.midnight_split_source,
    source_flag: row.source_flag,
  }
}

/**
 * `PgApprovalService` — daily-sheet instance start, routed act/reject, the
 * sheet inbox, and history (PD-650…PD-659). Attendance records are a temporary
 * projection; every station action and audit row belongs to the sheet instance.
 *
 * `act`/`reject` take an `ActorContext`, never a `ScopeContext` — the
 * authorisation question this file answers is narrower than the ordinary
 * `scoped()` read: "does THIS PERSON hold THIS STATION'S role, with a data
 * scope covering THIS SUBJECT" (spec §2.2's "the pool = users holding role_id
 * with a data_scope covering the subject"), which is a per-station, per-row
 * fact `assertStationAuthorization` below checks directly against
 * `user_role`/`data_scope`, not the caller's whole `ScopeContext.scopes` array.
 * Every query in this file still carries an explicit
 * `legal_entity_id = actor.legalEntityId` predicate — CONVENTIONS §4's mandatory
 * scope, written directly because the interfaces this file implements do not
 * carry a `ScopeContext` to run `kernel/iam`'s `scoped()` through.
 */

// -------------------------------------------------------------- error builders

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

export type StationScope = {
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
 * Sheet rejection and station escalation notifications are written in the same
 * transaction as their instance event; the router pushes over SSE after commit.
 */
async function notifyApprovalArrival(
  tx: Tx,
  sheet: DailySheetContext,
  instanceId: string,
  stepOrdinal: number,
  station: ApprovalStationRow,
): Promise<void> {
  const isClientStation = station.station_kind === 'client_rep'
  const recipients = await recipientsForRoleWithinScope(tx, station.role_id, {
    departmentId: sheet.department_id,
    siteId: sheet.site_id,
    clientId: sheet.client_id,
    legalEntityId: sheet.legal_entity_id,
  }, isClientStation ? 'external' : 'staff')
  if (recipients.length === 0) return
  await createNotificationRouter().notify({
    kind: 'approval_arrived',
    severity: 'info',
    entity: { type: 'daily_sheet', id: sheet.id },
    recipients: { userIds: recipients },
    titleAr: 'وصل كشف يومي إلى محطة الاعتماد',
    bodyAr: `وصل كشف ${sheet.department_name_ar} بتاريخ ${humanDate(sheet.sheet_date)} إلى محطتكم`,
    link: dailySheetApprovalNotificationLink(sheet, isClientStation ? 'external' : 'staff'),
    dedupeKey: `approval-arrived:${instanceId}:${stepOrdinal}`,
    sourceRef: { instance_id: instanceId, step_ordinal: stepOrdinal, station_id: station.id },
  }, tx)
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
  site_name_ar: string
}

async function loadDailySheetForUpdate(
  tx: Tx,
  dailySheetId: string,
  legalEntityId: string,
  forUpdate = true,
): Promise<DailySheetContext | undefined> {
  const { rows } = await tx.query<DailySheetContext>(
    `SELECT ds.id, ds.legal_entity_id, ds.site_id, ds.department_id,
            d.name_ar AS department_name_ar, ds.sheet_date::text AS sheet_date,
            ds.status, c.id AS client_id, c.name_ar AS client_name_ar, s.name_ar AS site_name_ar
       FROM daily_sheet ds
       JOIN department d ON d.id = ds.department_id AND d.legal_entity_id = ds.legal_entity_id
       JOIN site s ON s.id = ds.site_id AND s.legal_entity_id = ds.legal_entity_id
       JOIN client c ON c.id = s.client_id AND c.legal_entity_id = ds.legal_entity_id
      WHERE ds.id = $1 AND ds.legal_entity_id = $2
      ${forUpdate ? 'FOR UPDATE OF ds' : ''}`,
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

/**
 * The sheet cannot be signed: its department has no effective chain on the sheet date
 * (`missing`), or the effective chain is invalid (`invalid`, PD-720: never a fallback).
 */
function approvalChainMissing(
  sheet: DailySheetContext,
  cause: { reason: 'missing' | 'invalid'; chainId?: string; scopeKind?: string },
): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ApprovalChainMissing,
    status: 409,
    messageAr: cause.reason === 'missing'
      ? `لا توجد سلسلة اعتماد سارية لقسم «${sheet.department_name_ar}» (موقع «${sheet.site_name_ar}»، عميل «${sheet.client_name_ar}») بتاريخ هذا الكشف — تُضبط من شاشة «سلاسل الاعتماد»`
      : `سلسلة الاعتماد المطبّقة على قسم «${sheet.department_name_ar}» غير صالحة بتاريخ هذا الكشف — تُراجع من شاشة «سلاسل الاعتماد»`,
    messageEn: `no valid approval chain for department ${sheet.department_id} on ${sheet.sheet_date} (${cause.reason})`,
    details: {
      reason: cause.reason,
      department_id: sheet.department_id,
      site_id: sheet.site_id,
      client_id: sheet.client_id,
      daily_sheet_id: sheet.id,
      sheet_date: sheet.sheet_date,
      chain_id: cause.chainId ?? null,
      scope_kind: cause.scopeKind ?? null,
    },
  })
}

function dailySheetNotFound(dailySheetId: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ApprovalSubjectNotFound,
    status: 404,
    messageAr: 'لم يتم العثور على الكشف اليومي',
    messageEn: `daily_sheet ${dailySheetId} does not exist`,
    details: { daily_sheet_id: dailySheetId },
  })
}

/** PD-651: an external account is hard-scoped by its external_user_link client. */
async function assertDailySheetActorClient(
  tx: Tx,
  sheet: DailySheetContext,
  actor: ActorContext,
  station?: ApprovalStationRow,
): Promise<void> {
  if (actor.realm !== 'external') return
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
    // Keep cross-client sheet ids indistinguishable from missing ids for external actors.
    throw dailySheetNotFound(sheet.id)
  }
  if (station && station.station_kind !== 'client_rep') {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.PermissionDenied,
      status: 403,
      messageAr: 'ليست لديك صلاحية لهذا الإجراء',
      messageEn: 'an external actor may only act at a client station',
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
    details: {
      current_station_id: current.id,
      requested_station_id: requested,
      allowed_next: allowed.map((s) => s.id),
    },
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

function stationSubjectKindInvalid(subjectKind: string, subjectRef: string): DomainError {
  const fields: FieldError[] = [
    {
      path: 'subject_kind',
      code: 'daily_sheet_required',
      message_en: 'station approval actions accept daily_sheet subjects only',
      message_ar: 'تُنفَّذ موافقات المحطات على الكشف اليومي فقط',
    },
  ]
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr: 'نوع موضوع الاعتماد غير مدعوم لمحطات الموافقة',
    messageEn: `station approval routes only accept daily_sheet; received ${subjectKind} ${subjectRef}`,
    details: { fields, subject_kind: subjectKind, subject_ref: subjectRef },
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
  let effectiveRoute = [...route]
  if (effectiveRoute.length === 0) {
    if (current.id === last.id) return { entries: [], pendingStation: null, completed: true }
    let from = current
    while (from.id !== last.id) {
      const candidates = allowedNext(stations, from)
      if (candidates.length !== 1) throw invalidNextStation(from, null, candidates)
      const destination = candidates[0]!
      effectiveRoute.push(destination.id)
      const authorization = await eligibilityAtStation(tx, actor, destination, scope)
      if (!authorization || destination.allows_dual || destination.id === last.id) break
      from = destination
    }
  }

  const entries: ValidatedRouteEntry[] = []
  let from = current
  let activeGroupId = currentGroupId
  for (let index = 0; index < effectiveRoute.length; index += 1) {
    const requestedId = effectiveRoute[index]!
    const destination = stations.find((station) => station.id === requestedId)
    const allowed = allowedNext(stations, from)
    if (!destination || !allowed.some((station) => station.id === requestedId)) {
      throw invalidNextStation(from, requestedId, allowed)
    }
    const authorization = await eligibilityAtStation(tx, actor, destination, scope)
    if (index < effectiveRoute.length - 1 && !authorization) {
      throw invalidRoute('the actor cannot carry through a station they are not eligible to approve', index, requestedId)
    }
    if (destination.allows_dual && authorization && index < effectiveRoute.length - 1) {
      throw invalidRoute('carry-through stops at a dual station until a second approver acts', index, requestedId)
    }

    const carried = authorization !== null
    const groupId = carried ? activeGroupId : ulid()
    entries.push({ station: destination, groupId, carried, authorization })

    if (!carried || destination.allows_dual) {
      if (index !== effectiveRoute.length - 1) {
        throw invalidRoute('route continues after a station where the sheet must wait', index, requestedId)
      }
      return { entries, pendingStation: destination, completed: false }
    }
    if (destination.id === last.id) {
      if (index !== effectiveRoute.length - 1) {
        throw invalidRoute('route continues after the final station', index, requestedId)
      }
      return { entries, pendingStation: null, completed: true }
    }
    from = destination
    activeGroupId = groupId
  }

  throw invalidRoute(
    'the actor is eligible at the chosen destination and must continue the route',
    effectiveRoute.length - 1,
    effectiveRoute.at(-1) ?? null,
  )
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
       (instance_id, legal_entity_id, ordinal, station_id, group_id, entered_by_action_id)
     SELECT instance.id, instance.legal_entity_id, COALESCE(MAX(step.ordinal), 0) + 1, $2, $3, $4
       FROM approval_instance instance
       LEFT JOIN approval_instance_step step ON step.instance_id = instance.id
      WHERE instance.id = $1
      GROUP BY instance.id, instance.legal_entity_id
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
      WHERE legal_entity_id = $1 AND department_id = $2 AND entry_date = $3::date
        AND NOT voided_by_reattribution`,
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
    action_ids: string[]
  }>(
    `SELECT step.ordinal, step.station_id, station.station_kind, station.role_id,
            step.group_id, station.required, step.entered_at, step.popped_at,
            ARRAY(SELECT action.id FROM approval_action action
                   WHERE action.instance_id = step.instance_id
                     AND action.station_id = step.station_id
                     AND action.group_id = step.group_id
                   ORDER BY action.at, action.id) AS action_ids,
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
    action_ids: row.action_ids,
  }))
}

async function loadApprovalPathStations(tx: Tx, chainId: string): Promise<ApprovalPathStation[]> {
  const { rows } = await tx.query<ApprovalPathStation>(
    `SELECT station.id AS station_id, station.role_id, role.name_ar AS role_name_ar,
            station.station_kind, station.required, station.allows_dual, station.sequence,
            station.turnaround_sla_hours
       FROM approval_station station JOIN role ON role.id = station.role_id
      WHERE station.chain_id = $1 ORDER BY station.sequence`,
    [chainId],
  )
  return rows
}

async function loadRouteOptions(
  tx: Tx,
  stations: readonly ApprovalStationRow[],
  actor: ActorContext,
  scope: StationScope,
): Promise<ApprovalRouteOption[]> {
  const ordered = [...stations].sort((a, b) => a.sequence - b.sequence)
  const options: ApprovalRouteOption[] = []
  for (const from of ordered) {
    const destinations = allowedNext(ordered, from)
    if (destinations.length === 0) continue
    options.push({
      from_station_id: from.id,
      destinations: await Promise.all(destinations.map(async (destination) => ({
        station_id: destination.id,
        eligible_for_carry_through: (await eligibilityAtStation(tx, actor, destination, scope)) !== null,
      }))),
    })
  }
  return options
}

async function loadApprovalPaths(tx: Tx, instanceIds: readonly string[]): Promise<Map<string, ApprovalPathStep[]>> {
  const result = new Map<string, ApprovalPathStep[]>()
  if (instanceIds.length === 0) return result
  const { rows } = await tx.query<{
    instance_id: string
    ordinal: number
    station_id: string
    station_kind: ApprovalPathStep['station_kind']
    role_id: string
    group_id: string
    required: boolean
    entered_at: Date
    popped_at: Date | null
    carried: boolean
    action_ids: string[]
  }>(
    `SELECT step.instance_id, step.ordinal, step.station_id, station.station_kind,
            station.role_id, step.group_id, station.required, step.entered_at,
            step.popped_at,
            ARRAY(SELECT action.id FROM approval_action action
                   WHERE action.instance_id = step.instance_id
                     AND action.station_id = step.station_id
                     AND action.group_id = step.group_id
                   ORDER BY action.at, action.id) AS action_ids,
            EXISTS (
              SELECT 1 FROM approval_action action
               WHERE action.instance_id = step.instance_id
                 AND action.station_id = step.station_id
                 AND action.group_id = step.group_id AND action.carried
            ) AS carried
       FROM approval_instance_step step
       JOIN approval_station station ON station.id = step.station_id
      WHERE step.instance_id = ANY($1::text[])
      ORDER BY step.instance_id, step.ordinal`,
    [instanceIds],
  )
  for (const row of rows) {
    const path = result.get(row.instance_id) ?? []
    path.push({
      ordinal: row.ordinal,
      station_id: row.station_id,
      station_kind: row.station_kind,
      role_id: row.role_id,
      group_id: row.group_id,
      required: row.required,
      entered_at: row.entered_at.toISOString(),
      popped_at: row.popped_at?.toISOString() ?? null,
      carried: row.carried,
      action_ids: row.action_ids,
    })
    result.set(row.instance_id, path)
  }
  return result
}

type InboxFlag = { flag: SubjectFlag; reason_ar: string }

async function loadInboxFlags(
  tx: Tx,
  recordIds: readonly string[],
  actorId: string,
  exactReceiptScope?: { departmentId: string; dateFrom: string; dateTo: string },
): Promise<Map<string, InboxFlag[]>> {
  const result = new Map<string, InboxFlag[]>()
  if (recordIds.length === 0) return result
  const append = (recordId: string, flag: InboxFlag) => {
    const flags = result.get(recordId) ?? []
    flags.push(flag)
    result.set(recordId, flags)
  }
  const { rows: stableFlags } = await tx.query<{ attendance_record_id: string; flag: SubjectFlag; reason_ar: string }>(
    `SELECT attendance_record_id, flag, reason_ar
       FROM approval_subject_flag
      WHERE attendance_record_id = ANY($1::text[])`,
    [recordIds],
  )
  for (const row of stableFlags) append(row.attendance_record_id, { flag: row.flag, reason_ar: row.reason_ar })

  const { rows: editedRows } = await tx.query<{ attendance_record_id: string }>(
    `SELECT DISTINCT ae.entity_id AS attendance_record_id
       FROM audit_event ae
       JOIN attendance_record ar
         ON ar.id = ae.entity_id AND ar.legal_entity_id = ae.legal_entity_id
      WHERE ae.entity_type = 'attendance_record'
        AND ae.entity_id = ANY($1::text[])
        AND EXISTS (
          SELECT 1 FROM station_view_receipt receipt
           WHERE receipt.actor_id = $2
             AND receipt.scope_ref ->> 'department_id' = ${exactReceiptScope ? '$3' : 'ar.department_id'}
             AND ${exactReceiptScope
               ? "receipt.scope_ref ->> 'date_from' = $4 AND receipt.scope_ref ->> 'date_to' = $5"
               : "receipt.scope_ref ->> 'date_from' <= ar.entry_date::text AND receipt.scope_ref ->> 'date_to' >= ar.entry_date::text"}
             AND receipt.viewed_at < ae.at
        )`,
    exactReceiptScope
      ? [recordIds, actorId, exactReceiptScope.departmentId, exactReceiptScope.dateFrom, exactReceiptScope.dateTo]
      : [recordIds, actorId],
  )
  for (const row of editedRows) {
    append(row.attendance_record_id, {
      flag: 'edited_since_last_view',
      reason_ar: SUBJECT_FLAG_REASON_AR.edited_since_last_view,
    })
  }
  return result
}

/** Count the exact daily-sheet population `batchDailySheets()` will lock and compare. */
async function dailySheetBatchExpectedCount(
  tx: Tx,
  actor: ActorContext,
  stationId: string,
  scope: { departmentId: string; dateFrom: string; dateTo: string },
): Promise<{ candidateCount: number; flaggedCount: number; expectedCount: number }> {
  const { rows } = await tx.query<{ daily_sheet_id: string; attendance_record_id: string }>(
    `SELECT ds.id AS daily_sheet_id, ar.id AS attendance_record_id
       FROM approval_instance ai
       JOIN daily_sheet ds ON ds.id = ai.daily_sheet_id AND ds.legal_entity_id = ai.legal_entity_id
       JOIN attendance_record ar ON ar.legal_entity_id = ds.legal_entity_id
         AND ar.department_id = ds.department_id AND ar.entry_date = ds.sheet_date
         AND NOT ar.voided_by_reattribution
      WHERE ai.legal_entity_id = $1 AND ai.current_station_id = $2
        AND ai.state IN ('at_station', 'returned') AND ds.department_id = $3
        AND ds.sheet_date >= $4::date AND ds.sheet_date <= $5::date
      ORDER BY ds.sheet_date, ds.id, ar.id`,
    [actor.legalEntityId, stationId, scope.departmentId, scope.dateFrom, scope.dateTo],
  )
  const sheetByRecord = new Map(rows.map((row) => [row.attendance_record_id, row.daily_sheet_id]))
  const flags = await loadInboxFlags(tx, rows.map((row) => row.attendance_record_id), actor.actorId, scope)
  const flaggedSheets = new Set<string>()
  for (const row of rows) {
    if ((flags.get(row.attendance_record_id)?.length ?? 0) > 0) flaggedSheets.add(row.daily_sheet_id)
  }
  const candidateCount = new Set(sheetByRecord.values()).size
  const flaggedCount = flaggedSheets.size
  return { candidateCount, flaggedCount, expectedCount: candidateCount - flaggedCount }
}

type InboxEligibleGrant = {
  role_id: string
  scope_kind: string
  scope_ref: string
  acting_for_user_id: string | null
  delegation_id: string | null
  delegation_scope_ref: string | null
  station_id: string | null
}

/** Build the actor's live role × scope grants once. SQL uses this set to filter and
 * page eligible sheet heads, including a returned head group's other stations. */
async function loadInboxEligibleGrants(tx: Tx, actor: ActorContext): Promise<InboxEligibleGrant[]> {
  const day = today()
  const delegations = await resolveActiveDelegations({
    userAccountId: actor.actorId,
    realm: actor.realm,
    roles: [],
    permissions: [],
    legalEntityId: actor.legalEntityId,
  }, day)
  const users = [...new Set([actor.actorId, ...delegations.map((item) => item.fromUserId)])]
  const { rows } = await tx.query<{
    user_account_id: string
    role_id: string
    scope_kind: string
    scope_ref: string
  }>(
    `SELECT ur.user_account_id, ur.role_id, ds.scope_kind, ds.scope_ref
       FROM user_role ur
       JOIN data_scope ds ON ds.user_account_id = ur.user_account_id
      WHERE ur.user_account_id = ANY($1::text[])
        AND ur.withdrawn_at IS NULL AND ur.valid_from <= $2::date
        AND (ur.valid_to IS NULL OR $2::date < ur.valid_to)
        AND ds.withdrawn_at IS NULL AND ds.valid_from <= $2::date
        AND (ds.valid_to IS NULL OR $2::date < ds.valid_to)`,
    [users, day],
  )
  const grants: InboxEligibleGrant[] = []
  for (const row of rows) {
    if (row.user_account_id === actor.actorId) {
      grants.push({
        role_id: row.role_id,
        scope_kind: row.scope_kind,
        scope_ref: row.scope_ref,
        acting_for_user_id: null,
        delegation_id: null,
        delegation_scope_ref: null,
        station_id: null,
      })
      continue
    }
    for (const delegation of delegations) {
      if (delegation.fromUserId !== row.user_account_id) continue
      grants.push({
        role_id: row.role_id,
        scope_kind: row.scope_kind,
        scope_ref: row.scope_ref,
        acting_for_user_id: row.user_account_id,
        delegation_id: delegation.delegationId,
        delegation_scope_ref: delegation.scopeRef,
        station_id: delegation.stationId,
      })
    }
  }
  return grants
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
  let pendingStepOrdinal: number | null = null
  for (let index = 0; index < params.plan.entries.length; index += 1) {
    const entry = params.plan.entries[index]!
    const stepOrdinal = await appendInstanceStep(tx, {
      instanceId: params.instanceId,
      stationId: entry.station.id,
      groupId: entry.groupId,
      enteredByActionId: senderActionId,
    })
    if (entry.station.id === params.plan.pendingStation?.id) pendingStepOrdinal = stepOrdinal
    if (entry.carried && entry.authorization) {
      const carriedActor: ActorContext = {
        ...params.actor,
        actingForUserId: entry.authorization.actingForUserId,
        delegationId: entry.authorization.delegationId,
      }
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
  if (params.plan.pendingStation && pendingStepOrdinal !== null) {
    await notifyApprovalArrival(tx, params.sheet, params.instanceId, pendingStepOrdinal, params.plan.pendingStation)
  }
}

/** PD-652/655: one atomic member of the common-route daily-sheet batch. */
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
  if (!sheet) throw dailySheetNotFound(dailySheetId)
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
  const { rows: headRows } = await tx.query<{
    station_id: string
    group_id: string
    entered_at: Date
    entered_by_action_id: string
  }>(
    `SELECT station_id, group_id, entered_at, entered_by_action_id FROM approval_instance_step
      WHERE instance_id = $1 AND popped_at IS NULL
      ORDER BY ordinal DESC LIMIT 1`,
    [instance.id],
  )
  const head = headRows[0]
  if (!head || head.station_id !== station.id) throw dailySheetNotAtStation(station.id, sheet.id)
  const authorization = await assertStationAuthorization(tx, actor, station.role_id, station.id, stationScopeForSheet(sheet))
  const effectiveActor: ActorContext = {
    ...actor,
    actingForUserId: authorization.actingForUserId,
    delegationId: authorization.delegationId,
  }
  const chainStations = await loadStationsForChain(tx, instance.chain_id)
  const plan = await validateDailySheetRoute(
    tx,
    actor,
    chainStations,
    station,
    instance.state === 'returned' ? ulid() : head.group_id,
    route,
    stationScopeForSheet(sheet),
  )
  await assertDailySheetReady(tx, {
    departmentId: sheet.department_id,
    siteId: sheet.site_id,
    date: sheet.sheet_date,
    legalEntityId: sheet.legal_entity_id,
  })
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
  if (instance.state === 'returned' && plan.pendingStation) {
    await carryReturnedHolderEdits(tx, {
      legalEntityId: sheet.legal_entity_id,
      instanceId: instance.id,
      cycle: instance.cycle,
      holderStationId: station.id,
      previousSnapshotActionId: head.entered_by_action_id,
      sendSnapshotActionId: actionId,
      nextStationId: plan.pendingStation.id,
    })
  }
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
  if (!sheet) throw dailySheetNotFound(input.subject_ref)
  // PD-651: external identities are tied to exactly one client, even if a stale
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
  if (!instance || (instance.state !== 'at_station' && instance.state !== 'returned')) {
    throw dailySheetNotAtStation(station.id, sheet.id)
  }
  const { rows: headRows } = await tx.query<{
    station_id: string
    group_id: string
    entered_at: Date
    entered_by_action_id: string
  }>(
    `SELECT step.station_id, step.group_id, step.entered_at
            , step.entered_by_action_id
       FROM approval_instance_step step
      WHERE step.instance_id = $1 AND step.popped_at IS NULL
        AND step.group_id = (
          SELECT group_id FROM approval_instance_step
           WHERE instance_id = $1 AND popped_at IS NULL ORDER BY ordinal DESC LIMIT 1
        )
      ORDER BY step.ordinal DESC`,
    [instance.id],
  )
  const head = headRows.find((row) => row.station_id === station.id)
  if (!head) throw dailySheetNotAtStation(station.id, sheet.id)

  const authorization = await assertStationAuthorization(tx, actor, station.role_id, station.id, stationScopeForSheet(sheet))
  const effectiveActor: ActorContext = {
    ...actor,
    actingForUserId: authorization.actingForUserId,
    delegationId: authorization.delegationId,
  }
  const effectiveActorId = effectiveActor.actingForUserId ?? effectiveActor.actorId
  let dualReceived = 0
  let dualCompletes = true
  if (station.allows_dual) {
    const { rows } = await tx.query<{ effective: string }>(
      `SELECT DISTINCT coalesce(acting_for_user_id, actor_id) AS effective
         FROM approval_action
        WHERE instance_id = $1 AND station_id = $2 AND decision = 'approve' AND at >= $3`,
      [instance.id, station.id, head.entered_at],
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
        instance.state === 'returned' ? ulid() : head.group_id,
        route,
        stationScopeForSheet(sheet),
      )
  await assertDailySheetReady(tx, {
    departmentId: sheet.department_id,
    siteId: sheet.site_id,
    date: sheet.sheet_date,
    legalEntityId: sheet.legal_entity_id,
  })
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
        toStationId: (plan.entries[0]?.station.id) ?? null,
    subjectHoursSnapshot: totalSeconds,
    note: input.note,
  })

  if (station.allows_dual && !dualCompletes) {
      return {
        subject: { kind: 'daily_sheet', ref: sheet.id, status: instance.state, current_station_id: station.id },
        moved_to_station: null,
        dual_progress: { required: 2, received: dualReceived },
    }
  }

  await applyDailySheetRoute(tx, {
    sheet,
    instanceId: instance.id,
    route: plan.entries.map((entry) => entry.station.id),
    plan,
    sourceStation: station,
    sourceActionId,
    snapshot,
    totalSeconds,
    actor: effectiveActor,
  })
  if (instance.state === 'returned' && plan.pendingStation) {
    await carryReturnedHolderEdits(tx, {
      legalEntityId: sheet.legal_entity_id,
      instanceId: instance.id,
      cycle: instance.cycle,
      holderStationId: station.id,
      previousSnapshotActionId: head.entered_by_action_id,
      sendSnapshotActionId: sourceActionId,
      nextStationId: plan.pendingStation.id,
    })
  }
  const nextState = plan.completed ? 'completed' : 'at_station'
  return {
    subject: { kind: 'daily_sheet', ref: sheet.id, status: nextState, current_station_id: plan.pendingStation?.id ?? null },
    moved_to_station: plan.pendingStation ?? null,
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
  if (!sheet) throw dailySheetNotFound(dailySheetId)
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
  if (!instance || (instance.state !== 'at_station' && instance.state !== 'returned')) {
    throw dailySheetNotAtStation(station.id, sheet.id)
  }
  const { rows: pathRows } = await tx.query<{ station_id: string; group_id: string; ordinal: number; sequence: number; station_kind: string }>(
    `SELECT step.station_id, step.group_id, step.ordinal, station.sequence, station.station_kind
       FROM approval_instance_step step
       JOIN approval_station station ON station.id = step.station_id
      WHERE step.instance_id = $1 AND step.popped_at IS NULL
      ORDER BY step.ordinal`,
    [instance.id],
  )
  // The live route is exactly the unpopped path in ordinal order. Sequence numbers
  // describe chain configuration and cannot tell us which stations this sheet visited.
  const activeGroupId = pathRows.at(-1)?.group_id
  const headGroupFirstIndex = activeGroupId ? pathRows.findIndex((step) => step.group_id === activeGroupId) : -1
  const head = headGroupFirstIndex >= 0
    ? pathRows.slice(headGroupFirstIndex).find((step) => step.group_id === activeGroupId && step.station_id === station.id)
    : undefined
  if (!head) throw dailySheetNotAtStation(station.id, sheet.id)
  const previousActiveGroup = headGroupFirstIndex > 0
    ? pathRows.slice(0, headGroupFirstIndex).at(-1)?.group_id
    : undefined
  const previousGroupSteps = previousActiveGroup
    ? pathRows.filter((step) => step.group_id === previousActiveGroup)
    : []
  const previousGroupHead = previousGroupSteps[0]
  if (station.station_kind === 'preparer' || !previousActiveGroup || !previousGroupHead) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.OriginCannotReject,
      status: 409,
      messageAr: 'محطة المُعِدّ تصحح الكشف ثم تعيد إرساله ولا ترفضه',
      messageEn: `the preparer origin cannot reject daily_sheet ${sheet.id}`,
      details: { daily_sheet_id: sheet.id, station_id: station.id },
    })
  }
  const returningSteps = previousGroupSteps
  const returningStations: ApprovalStationRow[] = []
  for (const step of returningSteps) {
    if (returningStations.some((candidate) => candidate.id === step.station_id)) continue
    const returningStation = await loadStationById(tx, step.station_id, sheet.legal_entity_id)
    if (returningStation) returningStations.push(returningStation)
  }
  const previousStation = returningStations.at(-1)
  if (!previousStation) throw new Error(`previous approval station ${previousGroupHead.station_id} does not exist`)

  const snapshot = await loadDailySheetSnapshot(tx, sheet.id)
  const totalSeconds = await sheetHours(tx, sheet)
  const actionId = await insertDailySheetAction(tx, {
    sheet,
    instanceId: instance.id,
    groupId: activeGroupId!,
    stationId: station.id,
    actor: effectiveActor,
    decision: 'reject',
    fromStationId: station.id,
    toStationId: previousStation.id,
    subjectHoursSnapshot: totalSeconds,
    reasonCodeId: input.reason_code_id,
    note: input.note,
  })
  // PD-653/658: rejection hands the same immutable sheet back to a fresh visit of the prior group;
  // preserve the exact contents alongside the rejection evidence.
  await saveSheetSnapshot(tx, instance.id, actionId, sheet, snapshot)
  await tx.query(
    `UPDATE approval_instance_step
        SET popped_at = now(), popped_by_action_id = $3
      WHERE instance_id = $1 AND group_id = ANY($2::text[]) AND popped_at IS NULL`,
    [instance.id, [activeGroupId, previousActiveGroup], actionId],
  )
  // Popping the previous active group before cloning it makes the unpopped path
  // linear. A later rejection therefore unwinds to the group before this visit,
  // instead of finding a stale copy of the same group again (PD-653).
  const returnedGroupId = ulid()
  const returningStepOrdinals = new Map<string, number>()
  for (const returningStation of returningStations) {
    const stepOrdinal = await appendInstanceStep(tx, {
      instanceId: instance.id,
      stationId: returningStation.id,
      groupId: returnedGroupId,
      enteredByActionId: actionId,
    })
    returningStepOrdinals.set(returningStation.id, stepOrdinal)
  }
  await tx.query(
    `UPDATE approval_instance
        SET state = 'returned', current_station_id = $2,
            current_station_since = now(), escalated_at = NULL,
            submitted_fingerprint = $3
      WHERE id = $1`,
    [instance.id, previousStation.id, snapshot.fingerprint],
  )
  const { rows: reasonRows } = await tx.query<{ name_ar: string }>(
    'SELECT name_ar FROM reason_code WHERE id = $1 AND legal_entity_id = $2',
    [input.reason_code_id, sheet.legal_entity_id],
  )
  const reasonName = reasonRows[0]?.name_ar ?? input.reason_code_id
  const router = createNotificationRouter()
  for (const returningStation of returningStations) {
    const recipients = await recipientsForRoleWithinScope(tx, returningStation.role_id, {
      departmentId: sheet.department_id,
      siteId: sheet.site_id,
      clientId: sheet.client_id,
      legalEntityId: sheet.legal_entity_id,
    }, returningStation.station_kind === 'client_rep' ? 'external' : 'staff')
    const stepOrdinal = returningStepOrdinals.get(returningStation.id)
    if (recipients.length === 0 || stepOrdinal === undefined) continue
    const isClientStation = returningStation.station_kind === 'client_rep'
    await router.notify({
      kind: 'rejection',
      severity: 'warning',
      entity: { type: 'daily_sheet', id: sheet.id },
      recipients: { userIds: recipients },
      titleAr: 'أُعيد كشف يومي إلى محطتكم',
      bodyAr: `أُعيد كشف ${sheet.department_name_ar} بتاريخ ${humanDate(sheet.sheet_date)} بسبب «${reasonName}»${input.note?.trim() ? ` — ${input.note.trim()}` : ''}`,
      link: dailySheetApprovalNotificationLink(sheet, isClientStation ? 'external' : 'staff'),
      dedupeKey: `daily-sheet-rejection:${instance.id}:${stepOrdinal}`,
      sourceRef: {
        instance_id: instance.id,
        cycle: instance.cycle,
        action_id: actionId,
        step_ordinal: stepOrdinal,
        station_id: returningStation.id,
        reason_code_id: input.reason_code_id,
      },
    }, tx)
  }
  return { moved_to_station: previousStation }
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
  reason_ar: string | null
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
    reason_ar: row.reason_ar,
  }
}

// -------------------------------------------------------------------- service

export function createPgApprovalService(): ApprovalService {
  return {
    async dayPath(query: ApprovalDayPathQuery, actor: ActorContext): Promise<ApprovalDayPathResponse> {
      return readApprovalDayPath(query, actor)
    },
    async startDailySheet(
      dailySheetId: string,
      route: string[],
      legalEntityId: string,
      by: WriteContext,
      tx?: Tx,
      readiness?: DailySheetReadinessResponse,
    ): Promise<void> {
      if (!tx) {
        const { rows } = await appPool().query<{ department_id: string; sheet_date: string }>(
          `SELECT department_id, sheet_date::text AS sheet_date
             FROM daily_sheet WHERE id = $1 AND legal_entity_id = $2`,
          [dailySheetId, legalEntityId],
        )
        const target = rows[0]
        if (target) await drainClassificationRequestsForDailySheet({
          legalEntityId,
          departmentId: target.department_id,
          date: target.sheet_date,
        })
      }
      const run = async (t: Tx): Promise<void> => {
        const sheet = await loadDailySheetForUpdate(t, dailySheetId, legalEntityId)
        if (!sheet) throw dailySheetNotFound(dailySheetId)
        // The sign transaction already computed readiness after draining matching queued
        // classification work. Reuse that result for this hook in the same transaction;
        // standalone starts still perform their own server-side readiness check.
        const readinessMatchesSheet = readiness?.ready === true &&
          readiness.department_id === sheet.department_id && readiness.date === sheet.sheet_date
        if (!readinessMatchesSheet) {
          await assertDailySheetReady(t, {
            departmentId: sheet.department_id,
            siteId: sheet.site_id,
            date: sheet.sheet_date,
            legalEntityId: sheet.legal_entity_id,
          })
        }

        let resolved: { chain: { id: string; scope_kind: string }; stations: ApprovalStationRow[] }
        try {
          resolved = await createChainService().resolve(
            {
              legalEntityId: sheet.legal_entity_id,
              departmentId: sheet.department_id,
              entryDate: sheet.sheet_date,
            },
            t,
          )
        } catch (error) {
          if (error instanceof DomainError && error.code === DOMAIN_ERROR_CODES.ChainNotResolved) {
            const details = error.details as { reason: 'missing' | 'invalid'; chain_id?: string; scope_kind?: string }
            throw approvalChainMissing(sheet, { reason: details.reason, chainId: details.chain_id, scopeKind: details.scope_kind })
          }
          throw error
        }

        const stations = [...resolved.stations].sort((a, b) => a.sequence - b.sequence)
        const preparer = stations[0]
        const final = stations.at(-1)
        if (!preparer || preparer.station_kind !== 'preparer' || !preparer.required || !final?.required) {
          throw approvalChainMissing(sheet, { reason: 'invalid', chainId: resolved.chain.id, scopeKind: resolved.chain.scope_kind })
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
        const effectiveRoute = plan.entries.map((entry) => entry.station.id)
        const instanceId = ulid()
        const { rows: cycleRows } = await t.query<{ next_cycle: number }>(
          `SELECT COALESCE(MAX(cycle), 0)::int + 1 AS next_cycle
             FROM approval_instance
            WHERE daily_sheet_id = $1 AND legal_entity_id = $2`,
          [sheet.id, sheet.legal_entity_id],
        )
        const cycle = cycleRows[0]?.next_cycle ?? 1
        await t.query(
          `INSERT INTO approval_instance
             (id, legal_entity_id, daily_sheet_id, chain_id, cycle, state,
              current_station_id, current_station_since, submitted_fingerprint,
              approved_fingerprint, started_by, completed_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7,
                   CASE WHEN $6 = 'completed' THEN NULL ELSE now() END,
                   $8, CASE WHEN $6 = 'completed' THEN $8 ELSE NULL END,
                   $9, CASE WHEN $6 = 'completed' THEN now() ELSE NULL END)`,
          [
            instanceId,
            sheet.legal_entity_id,
            sheet.id,
            resolved.chain.id,
            cycle,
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
          toStationId: effectiveRoute[0] ?? null,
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
          route: effectiveRoute,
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
      if ((input as { subject_kind: string }).subject_kind !== 'daily_sheet') {
        throw stationSubjectKindInvalid((input as { subject_kind: string }).subject_kind, input.subject_ref)
      }
      const { rows: targetRows } = await appPool().query<{ department_id: string; sheet_date: string }>(
        `SELECT department_id, sheet_date::text AS sheet_date
           FROM daily_sheet WHERE id = $1 AND legal_entity_id = $2`,
        [input.subject_ref, actor.legalEntityId],
      )
      const target = targetRows[0]
      if (target) await drainClassificationRequestsForDailySheet({
        legalEntityId: actor.legalEntityId,
        departmentId: target.department_id,
        date: target.sheet_date,
      })
      return withTransaction(async (tx) => {
        const station = await loadStationById(tx, stationId, actor.legalEntityId)
        if (!station) throw new Error(`approval_station ${stationId} does not exist`)
        return actAtDailySheet(tx, station, input, actor)
      })
    },

    async reject(
      subjectKind: ApprovalSubjectKind,
      subjectRef: string,
      input: RejectInput,
      actor: ActorContext,
    ): Promise<RejectResponse> {
      if (subjectKind !== 'daily_sheet') throw stationSubjectKindInvalid(subjectKind, subjectRef)
      return withTransaction(async (tx) => {
        const station = await loadStationById(tx, input.station_id, actor.legalEntityId)
        if (!station) throw new Error(`approval_station ${input.station_id} does not exist`)
        return rejectAtDailySheet(tx, station, subjectRef, input, actor)
      })
    },

    async dailySheetApproval(dailySheetId: string, actor: ActorContext): Promise<DailySheetApprovalResponse> {
      return withTransaction(async (tx) => {
        const sheet = await loadDailySheetForUpdate(tx, dailySheetId, actor.legalEntityId, false)
        if (!sheet) throw dailySheetNotFound(dailySheetId)
        // Verify client ownership before reading worker rows or exposing the path.
        await assertDailySheetActorClient(tx, sheet, actor)
        const snapshot = await loadDailySheetSnapshot(tx, sheet.id)
        const { rows: versionRows } = await tx.query<{ id: string; version: number }>(
          `SELECT id, version FROM attendance_record
            WHERE legal_entity_id = $1 AND department_id = $2 AND entry_date = $3::date
              AND NOT voided_by_reattribution`,
          [sheet.legal_entity_id, sheet.department_id, sheet.sheet_date],
        )
        const versions = new Map(versionRows.map((row) => [row.id, row.version]))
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
            WHERE daily_sheet_id = $1 AND legal_entity_id = $2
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
        let chainStations: ApprovalPathStation[] = []
        let routeOptions: ApprovalRouteOption[] = []
        let allowed: ApprovalStationRow[] = []
        let actionStation: ApprovalStationRow | null = null
        let dualProgress: DailySheetApprovalResponse['dual_progress'] = null
        let canEditReturned = false
        let latestRejection: DailySheetApprovalResponse['latest_rejection'] = null
        let changeEvents: DailySheetChangeEvent[] = []
        let submittedBy: string | null = null
        let submittedByName: string | null = null
        let stations: ApprovalStationRow[] = []
        // The effective chain of an open sheet with no live instance (PD-720 §5): resolved, or named
        // by its invalid refusal. Null when no level has a chain.
        let effectiveChainId: string | null = null
        let invalidChainId: string | null = null
        if (instance) {
          let currentPathActionId: string | null = null
          path = await loadApprovalPath(tx, instance.id)
          const { rows: senderRows } = await tx.query<{ actor_id: string; display_name: string }>(
            `SELECT action.actor_id,
                    CASE WHEN account.is_system THEN 'النظام' ELSE account.display_name END AS display_name
               FROM approval_action action
               JOIN user_account account ON account.id = action.actor_id
              WHERE action.instance_id = $1 AND action.decision = 'submit'
              ORDER BY action.at DESC, action.id DESC LIMIT 1`,
            [instance.id],
          )
          submittedBy = senderRows[0]?.actor_id ?? null
          submittedByName = senderRows[0]?.display_name ?? null
          stations = await loadStationsForChain(tx, instance.chain_id)
          chainStations = await loadApprovalPathStations(tx, instance.chain_id)
          routeOptions = await loadRouteOptions(tx, stations, actor, stationScopeForSheet(sheet))
          if (instance.current_station_id) {
            const { rows: currentPathRows } = await tx.query<{ entered_by_action_id: string }>(
              `SELECT entered_by_action_id FROM approval_instance_step
                WHERE instance_id = $1 AND popped_at IS NULL
                ORDER BY ordinal DESC LIMIT 1`,
              [instance.id],
            )
            currentPathActionId = currentPathRows[0]?.entered_by_action_id ?? null
            const current = stations.find((station) => station.id === instance.current_station_id)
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
              }

              const activeSteps = path.filter((step) => step.popped_at === null)
              const headGroupId = activeSteps.at(-1)?.group_id
              const headSteps = headGroupId
                ? activeSteps.filter((step) => step.group_id === headGroupId)
                : []
              const eligibleHeadStations = [] as Array<{
                station: ApprovalStationRow
                ordinal: number
                authorization: { actingForUserId: string | null; delegationId: string | null }
              }>
              for (const step of headSteps) {
                const candidate = stations.find((station) => station.id === step.station_id)
                if (!candidate) continue
                const authorization = await eligibilityAtStation(tx, actor, candidate, stationScopeForSheet(sheet))
                if (authorization) eligibleHeadStations.push({ station: candidate, ordinal: step.ordinal, authorization })
              }
              eligibleHeadStations.sort((left, right) =>
                Number(left.authorization.actingForUserId !== null) - Number(right.authorization.actingForUserId !== null)
                  || right.ordinal - left.ordinal
                  || String(left.authorization.delegationId ?? '').localeCompare(String(right.authorization.delegationId ?? '')),
              )
              actionStation = eligibleHeadStations[0]?.station ?? null

              const internalReturnedStation = instance.state === 'returned' && actor.realm === 'staff'
                && headSteps.some((step) => stations.find((station) => station.id === step.station_id)?.station_kind !== 'client_rep')
              const callerEligibleAtInternalStation = eligibleHeadStations.some((entry) => entry.station.station_kind !== 'client_rep')
              canEditReturned = internalReturnedStation
                && (callerEligibleAtInternalStation || actor.permissions?.includes('attendance.adjustment.create') === true)

              if (actionStation) allowed = allowedNext(stations, actionStation)
              if (actionStation?.allows_dual && headGroupId) {
                const { rows: dualRows } = await tx.query<{ group_id: string | null; received: number }>(
                  `SELECT step.group_id,
                          (SELECT count(DISTINCT coalesce(action.acting_for_user_id, action.actor_id))::int
                             FROM approval_action action
                            WHERE action.instance_id = step.instance_id AND action.station_id = step.station_id
                              AND action.group_id = step.group_id AND action.decision = 'approve') AS received
                     FROM approval_instance_step step
                    WHERE step.instance_id = $1 AND step.station_id = $2
                      AND step.group_id = $3 AND step.popped_at IS NULL
                    ORDER BY step.ordinal DESC LIMIT 1`,
                  [instance.id, actionStation.id, headGroupId],
                )
                dualProgress = { required: 2, received: dualRows[0]?.received ?? 0 }
              }
            }
          }
          const { rows: rejectionRows } = await tx.query<{
            reason_code_id: string
            reason_ar: string
            note: string | null
            at: Date
          }>(
            `SELECT action.reason_code_id, reason.name_ar AS reason_ar, action.note, action.at
               FROM approval_action action JOIN reason_code reason ON reason.id = action.reason_code_id
              WHERE action.instance_id = $1 AND action.decision = 'reject'
              ORDER BY action.at DESC, action.id DESC LIMIT 1`,
            [instance.id],
          )
          const rejection = rejectionRows[0]
          if (rejection) {
            latestRejection = {
              reason_code_id: rejection.reason_code_id,
              reason_ar: rejection.reason_ar,
              note: rejection.note,
              at: rejection.at.toISOString(),
            }
          }
          const { rows: eventRows } = await tx.query<{
            event_type: DailySheetChangeEvent['event_type']
            actor_id: string | null
            actor_display_name: string
            source: 'user' | 'job'
            reason_code_id: string | null
            reason_name_ar: string | null
            created_at: Date | string
            details: {
              holder_station_id?: string
              reason_ar?: string
              before_fingerprint?: string
              after_fingerprint?: string
              baseline_action_id?: string
              previous_baseline_action_id?: string
              rows?: Array<{
                attendance_record_id: string
                person_name_ar?: string
                before: SheetSnapshotRow | null
                after: SheetSnapshotRow | null
              }>
            }
          }>(
            `SELECT event.event_type, event.actor_id,
                    CASE WHEN event.source = 'job' OR event.actor_id IS NULL OR account.is_system THEN 'النظام'
                         ELSE account.display_name END AS actor_display_name,
                    event.source, event.reason_code_id, reason.name_ar AS reason_name_ar,
                    event.created_at, event.details
               FROM approval_instance_event event
               LEFT JOIN user_account account ON account.id = event.actor_id
               LEFT JOIN reason_code reason ON reason.id = event.reason_code_id
              WHERE instance_id = $1 AND cycle = $2
                AND event.event_type IN ('changed_after_submit', 'returned_holder_edit', 'change_reconciled', 'approval_invalidated')
              ORDER BY event.created_at, event.id`,
            [instance.id, instance.cycle],
          )
          changeEvents = eventRows
            .filter((event) => event.event_type === 'approval_invalidated'
              ? instance.state === 'superseded' && event.details.previous_baseline_action_id != null
              : currentPathActionId !== null && event.details.baseline_action_id === currentPathActionId &&
                !(event.event_type === 'returned_holder_edit' &&
                  instance.state === 'returned' &&
                  event.details.holder_station_id === instance.current_station_id))
            .map((event) => ({
              event_type: event.event_type,
              at: event.created_at instanceof Date ? event.created_at.toISOString() : new Date(event.created_at).toISOString(),
              actor_id: event.actor_id,
              actor_display_name: event.actor_display_name,
              source: event.source,
              reason_code_id: event.reason_code_id,
              reason_ar: event.details.reason_ar ?? event.reason_name_ar ?? null,
              before_fingerprint: event.details.before_fingerprint ?? null,
              after_fingerprint: event.details.after_fingerprint ?? null,
              rows: (event.details.rows ?? []).map((row) => ({
                attendance_record_id: row.attendance_record_id,
                person_name_ar: row.person_name_ar ?? row.after?.person_name_ar ?? row.before?.person_name_ar ?? 'عامل',
                before: changeSnapshot(row.before),
                after: changeSnapshot(row.after),
              })),
            }))
        }
        // A superseded latest instance is not live (its sheet was reopened with no valid chain, and
        // the cycle's path and events are history only). The route then answers for today's effective
        // chain, exactly as for an open sheet with no instance (PD-720 §2, F-11).
        if (instance?.state === 'superseded') {
          stations = []
          chainStations = []
          routeOptions = []
          allowed = []
        }
        if ((!instance || instance.state === 'superseded') && sheet.status === 'open' && actor.realm === 'staff') {
          try {
            const resolved = await createChainService().resolve({
              legalEntityId: sheet.legal_entity_id,
              departmentId: sheet.department_id,
              entryDate: sheet.sheet_date,
            }, tx)
            effectiveChainId = resolved.chain.id
            stations = resolved.stations
            chainStations = await loadApprovalPathStations(tx, resolved.chain.id)
            const origin = stations.find((station) => station.station_kind === 'preparer')
            if (origin) {
              allowed = allowedNext(stations, origin)
              routeOptions = await loadRouteOptions(tx, stations, actor, stationScopeForSheet(sheet))
            }
          } catch (error) {
            if (!(error instanceof DomainError) || error.code !== DOMAIN_ERROR_CODES.ChainNotResolved) throw error
            const refusedChainId = error.details?.['chain_id']
            if (error.details?.['reason'] === 'invalid' && typeof refusedChainId === 'string') invalidChainId = refusedChainId
          }
        }
        const liveInstance = instance?.state === 'superseded' ? undefined : instance
        // With no live instance the sheet is `unsigned` only when a valid effective chain resolves; a
        // refused or absent chain keeps `no_chain`, so the sign action is not offered.
        const state: DailySheetApprovalResponse['state'] = liveInstance && liveInstance.state !== 'superseded'
          ? liveInstance.state
          : effectiveChainId !== null && sheet.status === 'open' ? 'unsigned' : 'no_chain'
        // PD-673 R1: the sheet's per-worker segments, ONE batched read for the whole sheet.
        // They are read HERE, beside the snapshot, and never inside `loadDailySheetSnapshots`
        // — those rows feed `buildSheetFingerprint`, so a new field on them would change the
        // hash of every already-signed sheet (PD-306/PD-308's lesson, in the place it applies).
        const sheetSegments = await loadEffectiveSegmentsForLegalEntity(
          sheet.legal_entity_id,
          [...new Set(snapshot.rows.map((row) => row.employment_contract_id))],
          sheet.sheet_date,
          sheet.sheet_date,
        )
        // PD-673 R9: the §12.0 fixed-pay-exempt verdict per contract-day, batched over the
        // SAME contract set and for the same reason the segments above are — a per-row read
        // would be N round trips on one sheet, and this is the identical call T-9's print
        // makes (`daily-sheet.service.ts:597-610`), so the paper and the inbox cannot disagree
        // about who is exempt. Absent from the map is NOT exempt: «could not prove it» reads
        // `false`, because the predicate never grants an exemption it did not establish.
        const exemptVerdicts = await fixedPayExemptVerdicts(
          [...new Set(snapshot.rows.map((row) => row.employment_contract_id))],
          sheet.sheet_date,
          sheet.sheet_date,
        )
        const workers: DailySheetWorkerApprovalRow[] = snapshot.rows.map((row) => ({
          attendance_record_id: row.attendance_record_id,
          person_id: row.person_id,
          person_name_ar: row.person_name_ar,
          employment_contract_id: row.employment_contract_id,
          payable_seconds: row.payable_seconds,
          first_in_at: row.first_in_at ? new Date(row.first_in_at).toISOString() : null,
          last_out_at: row.last_out_at ? new Date(row.last_out_at).toISOString() : null,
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
          version: versions.get(row.attendance_record_id)!,
          segments: sheetSegments.get(segmentKey(row.employment_contract_id, sheet.sheet_date)) ?? [],
          // Beside the segments, never inside the snapshot row: this is a per-contract-day
          // READING, so it stays out of `SheetSnapshotRow` and out of the sheet fingerprint —
          // a field on those rows would change the hash of every already-signed sheet.
          contract_exempt:
            exemptVerdicts.get(segmentKey(row.employment_contract_id, sheet.sheet_date))?.exempt ?? false,
        }))
        const unstaffedClientStations = await unstaffedClientRepStationIds(
          tx,
          chainStations.map((station) => ({ stationId: station.station_id, role_id: station.role_id, station_kind: station.station_kind })),
          {
            kind: 'sheet',
            value: {
              departmentId: sheet.department_id,
              siteId: sheet.site_id,
              clientId: sheet.client_id,
              legalEntityId: sheet.legal_entity_id,
            },
          },
        )
        // PD-720 §2: a live instance is described by its pinned chain, and an open sheet with no live
        // instance by today's effective chain for its date (a superseded instance counts as no instance).
        const chainId = liveInstance ? liveInstance.chain_id : effectiveChainId ?? invalidChainId
        const chainStatus: DailySheetApprovalResponse['chain_status'] = liveInstance
          ? 'available'
          : effectiveChainId !== null ? 'available' : invalidChainId !== null ? 'invalid' : 'missing'
        const chainRef = chainId === null ? undefined : await loadChainRef(tx, sheet.legal_entity_id, chainId)
        return {
          daily_sheet_id: sheet.id,
          legal_entity_id: sheet.legal_entity_id,
          client_id: sheet.client_id,
          client_name_ar: sheet.client_name_ar,
          site_id: sheet.site_id,
          site_name_ar: sheet.site_name_ar,
          department_id: sheet.department_id,
          department_name_ar: sheet.department_name_ar,
          sheet_date: sheet.sheet_date,
          sheet_status: sheet.status,
          instance_id: instance?.id ?? null,
          cycle: instance?.cycle ?? null,
          state,
          chain_status: chainStatus,
          chain_id: chainId,
          chain_scope_kind: chainRef?.scope_kind ?? null,
          chain_name_ar: chainRef?.name_ar ?? null,
          chain_scope_name_ar: chainRef?.scope_name_ar ?? null,
          chain_stations: chainStations,
          unstaffed_client_station_ids: unstaffedClientStations,
          current_station_id: instance?.current_station_id ?? null,
          action_station_id: actionStation?.id ?? null,
          current_station_since: instance?.current_station_since?.toISOString() ?? null,
          can_edit_returned: canEditReturned,
          submitted_by: submittedBy,
          submitted_by_name_ar: submittedByName,
          path,
          allowed_next: allowed,
          route_options: routeOptions,
          dual_progress: dualProgress,
          latest_rejection: latestRejection,
          change_events: changeEvents,
          worker_count: workers.length,
          payable_seconds: workers.reduce((total, worker) => total + worker.payable_seconds, 0),
          workers,
        }
      })
    },

    async inbox(query: ApprovalInboxQuery, actor: ActorContext): Promise<ApprovalInboxResponse> {
      return withTransaction(async (tx) => {
        if (query.with_receipt && (!query.station_id || !query.department_id || !query.date_from || !query.date_to)) {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 422,
            messageAr: 'يتطلب تسجيل عرض الاستثناءات تحديد المحطة والقسم وفترة التاريخ',
            messageEn: 'with_receipt requires station_id, department_id, date_from and date_to',
            details: {
              fields: ['station_id', 'department_id', 'date_from', 'date_to']
                .filter((field) => !query[field as keyof ApprovalInboxQuery])
                .map((path) => ({
                  path,
                  code: 'required_for_receipt',
                  message_en: `${path} is required when with_receipt=true`,
                  message_ar: 'هذا الحقل مطلوب عند تسجيل عرض قائمة الاستثناءات',
                })),
            },
          })
        }

        const grants = await loadInboxEligibleGrants(tx, actor)
        const candidateSql = `WITH eligible_grants AS MATERIALIZED (
           SELECT * FROM jsonb_to_recordset($11::jsonb) AS g(
             role_id text, scope_kind text, scope_ref text,
             acting_for_user_id text, delegation_id text,
             delegation_scope_ref text, station_id text
           )
         )
         SELECT ds.id AS daily_sheet_id, ai.id AS instance_id, ai.cycle, ai.state,
                ai.chain_id, c.id AS client_id, c.name_ar AS client_name_ar,
                s.id AS site_id, s.name_ar AS site_name_ar,
                d.id AS department_id, d.name_ar AS department_name_ar,
                ds.sheet_date::text AS sheet_date, sender.actor_id AS submitted_by,
                submitter.display_name AS submitted_by_name_ar,
                station.id AS current_station_id, station.station_kind AS current_station_kind,
                ai.current_station_since, action_station.id AS action_station_id,
                active_step.ordinal AS action_station_ordinal,
                active_step.acting_for_user_id, active_step.delegation_id,
                rejection.reason_code_id, rejection.reason_ar AS rejection_reason_ar,
                rejection.note AS rejection_note, rejection.at AS rejection_at,
                worker_stats.worker_count, worker_stats.payable_seconds,
                EXISTS (
                  SELECT 1 FROM attendance_record flag_record
                  WHERE flag_record.legal_entity_id = ai.legal_entity_id
                    AND flag_record.department_id = ds.department_id
                    AND flag_record.entry_date = ds.sheet_date
                    AND NOT flag_record.voided_by_reattribution
                    AND (
                      EXISTS (SELECT 1 FROM approval_subject_flag flag
                               WHERE flag.attendance_record_id = flag_record.id)
                      OR EXISTS (
                        SELECT 1 FROM audit_event edit_event
                         WHERE edit_event.legal_entity_id = flag_record.legal_entity_id
                           AND edit_event.entity_type = 'attendance_record'
                           AND edit_event.entity_id = flag_record.id
                           AND EXISTS (
                             SELECT 1 FROM station_view_receipt receipt
                              WHERE receipt.actor_id = $9
                                AND receipt.scope_ref ->> 'department_id' = flag_record.department_id
                                AND receipt.scope_ref ->> 'date_from' <= flag_record.entry_date::text
                                AND receipt.scope_ref ->> 'date_to' >= flag_record.entry_date::text
                                AND receipt.viewed_at < edit_event.at
                           )
                      )
                    )
                ) AS has_flags,
                EXISTS (
                  SELECT 1 FROM approval_instance_event change_event
                   WHERE change_event.instance_id = ai.id AND change_event.cycle = ai.cycle
                     AND change_event.event_type IN ('changed_after_submit', 'returned_holder_edit', 'change_reconciled')
                     AND change_event.details->>'baseline_action_id' = active_step.entered_by_action_id
                     AND NOT (change_event.event_type = 'returned_holder_edit'
                       AND ai.state = 'returned'
                       AND change_event.details->>'holder_station_id' = ai.current_station_id)
                ) AS has_changes
           FROM approval_instance ai
           JOIN daily_sheet ds ON ds.id = ai.daily_sheet_id AND ds.legal_entity_id = ai.legal_entity_id
           JOIN department d ON d.id = ds.department_id
           JOIN site s ON s.id = ds.site_id
           JOIN client c ON c.id = s.client_id
           JOIN approval_station station ON station.id = ai.current_station_id
           JOIN LATERAL (
             SELECT step.station_id, step.ordinal, step.entered_by_action_id,
                    g.acting_for_user_id, g.delegation_id
               FROM approval_instance_step step
               JOIN approval_station action_station ON action_station.id = step.station_id
               JOIN eligible_grants g ON g.role_id = action_station.role_id
              WHERE step.instance_id = ai.id AND step.popped_at IS NULL
                AND (
                  (ai.state = 'at_station' AND step.station_id = ai.current_station_id)
                  OR (ai.state = 'returned' AND step.group_id = (
                    SELECT current_step.group_id
                      FROM approval_instance_step current_step
                     WHERE current_step.instance_id = ai.id AND current_step.popped_at IS NULL
                     ORDER BY current_step.ordinal DESC LIMIT 1
                  ))
                )
                AND (g.station_id IS NULL OR g.station_id = action_station.id)
                AND (
                  (g.scope_kind = 'department' AND g.scope_ref = d.id)
                  OR (g.scope_kind = 'site' AND g.scope_ref = s.id)
                  OR (g.scope_kind = 'client' AND g.scope_ref = c.id)
                  OR (g.scope_kind = 'legal_entity' AND g.scope_ref = ai.legal_entity_id)
                )
                AND (g.delegation_scope_ref IS NULL OR g.delegation_scope_ref IN (
                  d.id, s.id, c.id, ai.legal_entity_id
                ))
                AND ($8::text <> 'external' OR (
                  action_station.station_kind = 'client_rep' AND EXISTS (
                    SELECT 1 FROM external_user_link link
                    JOIN user_account external_account ON external_account.id = link.user_account_id
                    WHERE link.user_account_id = $9 AND link.client_id = c.id
                      AND external_account.legal_entity_id = ai.legal_entity_id
                      AND link.offboarded_at IS NULL
                      AND (link.reverify_due_at IS NULL OR link.reverify_due_at >= $10::timestamptz)
                  )
                ))
              ORDER BY (g.acting_for_user_id IS NULL) DESC,
                       step.ordinal DESC, g.delegation_id NULLS FIRST
              LIMIT 1
           ) active_step ON true
           JOIN approval_station action_station ON action_station.id = active_step.station_id
           LEFT JOIN LATERAL (
             SELECT action.actor_id
               FROM approval_action action
              WHERE action.instance_id = ai.id AND action.decision = 'submit'
              ORDER BY action.at DESC, action.id DESC LIMIT 1
           ) sender ON true
           LEFT JOIN user_account submitter ON submitter.id = sender.actor_id
           LEFT JOIN LATERAL (
             SELECT action.reason_code_id, reason.name_ar AS reason_ar, action.note, action.at
               FROM approval_action action
               LEFT JOIN reason_code reason
                 ON reason.id = action.reason_code_id AND reason.legal_entity_id = ai.legal_entity_id
              WHERE action.instance_id = ai.id AND action.decision = 'reject'
              ORDER BY action.at DESC, action.id DESC LIMIT 1
           ) rejection ON true
           JOIN LATERAL (
             SELECT count(*)::int AS worker_count, COALESCE(sum(ar.payable_seconds), 0)::int AS payable_seconds
               FROM attendance_record ar
              WHERE ar.legal_entity_id = ai.legal_entity_id
                AND ar.department_id = ds.department_id AND ar.entry_date = ds.sheet_date
                AND NOT ar.voided_by_reattribution
           ) worker_stats ON true
          WHERE ai.legal_entity_id = $1 AND ai.state IN ('at_station', 'returned')
            AND ($2::text IS NULL OR c.id = $2)
            AND ($3::text IS NULL OR s.id = $3)
            AND ($4::text IS NULL OR d.id = $4)
            AND ($5::date IS NULL OR ds.sheet_date >= $5::date)
            AND ($6::date IS NULL OR ds.sheet_date <= $6::date)
            AND ($7::text IS NULL OR action_station.id = $7)`
        const inboxValues = [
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
          JSON.stringify(grants),
        ]
        const { rows: countRows } = await tx.query<{ candidate_count: number; filtered_count: number; flagged_count: number }>(
          `SELECT count(*)::int AS candidate_count,
                  count(*) FILTER (WHERE ($12::boolean IS NULL OR candidate.has_flags = $12::boolean)
                    AND ($13::boolean IS NULL OR candidate.has_changes = $13::boolean))::int AS filtered_count,
                  count(*) FILTER (WHERE candidate.has_flags)::int AS flagged_count
             FROM (${candidateSql}) candidate`,
          [...inboxValues, query.flagged ?? null, query.changed ?? null],
        )
        const counts = countRows[0] ?? { candidate_count: 0, filtered_count: 0, flagged_count: 0 }
        const batchPopulation = query.station_id && query.department_id && query.date_from && query.date_to
          ? await dailySheetBatchExpectedCount(tx, actor, query.station_id, {
              departmentId: query.department_id,
              dateFrom: query.date_from,
              dateTo: query.date_to,
            })
          : null
        const { rows: candidates } = await tx.query<{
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
          action_station_id: string
          action_station_ordinal: number
          acting_for_user_id: string | null
          delegation_id: string | null
          has_flags: boolean
          has_changes: boolean
          rejection_reason_code_id: string | null
          rejection_reason_ar: string | null
          rejection_note: string | null
          rejection_at: Date | null
          worker_count: number
          payable_seconds: number
        }>(
          `SELECT candidate.*
             FROM (${candidateSql}) candidate
            WHERE ($12::boolean IS NULL OR candidate.has_flags = $12::boolean)
              AND ($13::boolean IS NULL OR candidate.has_changes = $13::boolean)
            ORDER BY CASE candidate.state WHEN 'returned' THEN 0 ELSE 1 END,
                     candidate.current_station_since, candidate.sheet_date, candidate.daily_sheet_id,
                     candidate.action_station_ordinal DESC
            LIMIT $14 OFFSET $15`,
          [...inboxValues, query.flagged ?? null, query.changed ?? null, query.limit, (query.page - 1) * query.limit],
        )
        const sheetIds = candidates.map((row) => row.daily_sheet_id)
        const { rows: sheetRecords } = await tx.query<{
          daily_sheet_id: string
          attendance_record_id: string
          version: number
          legal_entity_id: string
          sheet_date: string
        }>(
          `SELECT ds.id AS daily_sheet_id, ar.id AS attendance_record_id, ar.version,
                  ds.legal_entity_id, ds.sheet_date
             FROM daily_sheet ds
             JOIN attendance_record ar
               ON ar.legal_entity_id = ds.legal_entity_id
              AND ar.department_id = ds.department_id AND ar.entry_date = ds.sheet_date
              AND NOT ar.voided_by_reattribution
            WHERE ds.id = ANY($1::text[])
            ORDER BY ds.id, ar.employment_contract_id, ar.id`,
          [sheetIds],
        )
        const flagsByRecord = await loadInboxFlags(tx, sheetRecords.map((row) => row.attendance_record_id), actor.actorId)
        const versionByRecord = new Map(sheetRecords.map((row) => [row.attendance_record_id, row.version]))
        const flaggedRecordsBySheet = new Map<string, number>()
        for (const record of sheetRecords) {
          if ((flagsByRecord.get(record.attendance_record_id)?.length ?? 0) > 0) {
            flaggedRecordsBySheet.set(record.daily_sheet_id, (flaggedRecordsBySheet.get(record.daily_sheet_id) ?? 0) + 1)
          }
        }
        const flaggedCount = Number(counts.flagged_count)

        const actorForIds = [...new Set(candidates.flatMap((item) => item.acting_for_user_id ? [item.acting_for_user_id] : []))]
        const namesByActor = new Map<string, string>()
        if (actorForIds.length > 0) {
          const { rows: names } = await tx.query<{ id: string; display_name: string }>(
            'SELECT id, display_name FROM user_account WHERE id = ANY($1::text[]) AND is_system = false',
            [actorForIds],
          )
          for (const name of names) namesByActor.set(name.id, name.display_name)
        }

        let viewReceiptId: string | null = null
        if (query.with_receipt) {
          viewReceiptId = ulid()
          await tx.query(
            `INSERT INTO station_view_receipt
               (id, legal_entity_id, station_id, actor_id, scope_ref, subject_count, flagged_count)
             VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)`,
            [
              viewReceiptId,
              actor.legalEntityId,
              query.station_id,
              actor.actorId,
              JSON.stringify({
                department_id: query.department_id,
                date_from: query.date_from,
                date_to: query.date_to,
              }),
              batchPopulation?.candidateCount ?? Number(counts.candidate_count),
              batchPopulation?.flaggedCount ?? flaggedCount,
            ],
          )
        }

        const pageEntries = candidates
        const pageInstanceIds = pageEntries.map((entry) => entry.instance_id)
        const pageSheetIds = pageEntries.map((entry) => entry.daily_sheet_id)
        const [paths, snapshots] = await Promise.all([
          loadApprovalPaths(tx, pageInstanceIds),
          loadDailySheetSnapshots(tx, pageSheetIds),
        ])
        // PD-673 R1, batched across the whole PAGE of sheets rather than per sheet: the inbox
        // is the one place where an N+1 would be felt by every user, every time they open it.
        // Keyed `${contract}|${date}` per sheet's own date, so two sheets of different dates
        // sharing a contract cannot cross-contaminate.
        const inboxContractIds = [
          ...new Set(
            pageSheetIds.flatMap(
              (id) => snapshots.get(id)?.rows.map((row) => row.employment_contract_id) ?? [],
            ),
          ),
        ]
        const inboxDateByContract = new Map<string, string>()
        for (const entry of pageEntries) {
          for (const worker of snapshots.get(entry.daily_sheet_id)?.rows ?? []) {
            inboxDateByContract.set(worker.employment_contract_id, entry.sheet_date)
          }
        }
        const inboxEntityId = sheetRecords[0]?.legal_entity_id ?? ''
        const inboxDates = [...inboxDateByContract.values()].sort()
        const [inboxSegments, inboxExemptVerdicts] = await Promise.all([
          loadEffectiveSegmentsForLegalEntity(
            inboxEntityId,
            inboxContractIds,
            inboxDates[0] ?? '',
            inboxDates.at(-1) ?? '',
          ),
          // PD-673 R9, batched across the PAGE for the same reason the segments are: the
          // inbox row's worker shape EXTENDS the sheet's own (`approvalInboxWorkerRowSchema`),
          // so the verdict rides both payloads and both must be filled from the one predicate.
          // Absent from the map is NOT exempt — «could not prove it» reads `false`.
          fixedPayExemptVerdicts(
            inboxContractIds,
            inboxDates[0] ?? '',
            inboxDates.at(-1) ?? '',
          ),
        ])
        const pageRows: ApprovalInboxResponse['rows'] = pageEntries.map((row) => ({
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
          action_station_id: row.action_station_id,
          acting_for_user_id: row.acting_for_user_id,
          acting_for_display_name: row.acting_for_user_id ? namesByActor.get(row.acting_for_user_id) ?? 'غير معروف' : null,
          latest_rejection: row.rejection_reason_code_id && row.rejection_at
            ? {
                reason_code_id: row.rejection_reason_code_id,
                reason_ar: row.rejection_reason_ar ?? row.rejection_reason_code_id,
                note: row.rejection_note,
                at: row.rejection_at.toISOString(),
              }
            : null,
          worker_count: row.worker_count,
          payable_seconds: row.payable_seconds,
          flagged_count: flaggedRecordsBySheet.get(row.daily_sheet_id) ?? 0,
          has_changes: row.has_changes,
          path: paths.get(row.instance_id) ?? [],
          workers: (snapshots.get(row.daily_sheet_id)?.rows ?? []).map((worker) => ({
            attendance_record_id: worker.attendance_record_id,
            person_id: worker.person_id,
            person_name_ar: worker.person_name_ar,
            employment_contract_id: worker.employment_contract_id,
            payable_seconds: worker.payable_seconds,
            first_in_at: worker.first_in_at ? new Date(worker.first_in_at).toISOString() : null,
            last_out_at: worker.last_out_at ? new Date(worker.last_out_at).toISOString() : null,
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
            version: versionByRecord.get(worker.attendance_record_id)!,
            flags: flagsByRecord.get(worker.attendance_record_id) ?? [],
            segments: inboxSegments.get(
              segmentKey(worker.employment_contract_id, row.sheet_date),
            ) ?? [],
            contract_exempt:
              inboxExemptVerdicts.get(segmentKey(worker.employment_contract_id, row.sheet_date))?.exempt ?? false,
          })),
        }))
        return {
          rows: pageRows,
          total_row_count: Number(counts.filtered_count),
          flagged_count: flaggedCount,
          batch_expected_count: batchPopulation?.expectedCount ?? null,
          view_receipt_id: viewReceiptId,
          totals: {},
        }
      })
    },

    async history(
      subjectKind: ApprovalSubjectKind,
      subjectRef: string,
      query: HistoryQuery,
      actor: ActorContext,
    ): Promise<HistoryResponse> {
      if (subjectKind !== 'daily_sheet') throw dailySheetNotFound(subjectRef)
      return withTransaction(async (tx) => {
        const sheet = await loadDailySheetForUpdate(tx, subjectRef, actor.legalEntityId, false)
        if (!sheet) throw dailySheetNotFound(subjectRef)
        await assertDailySheetActorClient(tx, sheet, actor)
        return pagedList<ApprovalActionHistoryRow, Record<string, never>>(tx, {
          select: 'aa.id, aa.legal_entity_id, aa.subject_kind, aa.subject_ref, aa.station_id, aa.actor_id, ' +
            'aa.acting_for_user_id, aa.delegation_id, aa.decision, aa.reason_code_id, aa.note, aa.at, ' +
            'aa.batch_id, aa.instance_id, aa.group_id, aa.carried, aa.from_station_id, aa.to_station_id, aa.subject_hours_snapshot, ' +
            "CASE WHEN actor.is_system THEN 'النظام' ELSE actor.display_name END AS actor_display_name, " +
            "CASE WHEN acting_for.is_system THEN 'النظام' ELSE acting_for.display_name END AS acting_for_display_name, " +
            'reason.name_ar AS reason_ar',
          from: 'approval_action aa JOIN user_account actor ON actor.id = aa.actor_id ' +
            'LEFT JOIN user_account acting_for ON acting_for.id = aa.acting_for_user_id ' +
            'LEFT JOIN reason_code reason ON reason.id = aa.reason_code_id AND reason.legal_entity_id = aa.legal_entity_id',
          where: 'aa.subject_kind = $1 AND aa.subject_ref = $2 AND aa.legal_entity_id = $3',
          values: [subjectKind, subjectRef, actor.legalEntityId],
          orderBy: ['at DESC', 'id DESC'],
          mapRow: (raw) => mapHistoryRow(raw as unknown as HistoryDbRow),
          mapTotals: () => ({}),
          page: pageOf(query),
        })
      })
    },


  }
}

/** Small T-4 drawer projection. The department and dated scope are checked before the
 * existing sheet read is invoked, so a by-param request outside the caller's dated
 * data scope is indistinguishable from a missing department. */
export async function readApprovalDayPath(
  query: ApprovalDayPathQuery,
  actor: ActorContext,
): Promise<ApprovalDayPathResponse> {
  const pool = appPool()
  const { rows: departments } = await pool.query<{ id: string }>(
    `SELECT d.id
       FROM department d
       JOIN site s ON s.id = d.site_id AND s.legal_entity_id = d.legal_entity_id
      WHERE d.id = $1 AND d.legal_entity_id = $2
        AND EXISTS (
          SELECT 1 FROM data_scope ds
           WHERE ds.user_account_id = $3 AND ds.withdrawn_at IS NULL
             AND ds.valid_from <= $4::date AND (ds.valid_to IS NULL OR $4::date < ds.valid_to)
             AND ((ds.scope_kind = 'department' AND ds.scope_ref = d.id)
               OR (ds.scope_kind = 'site' AND ds.scope_ref = d.site_id)
               OR (ds.scope_kind = 'client' AND ds.scope_ref = s.client_id)
               OR (ds.scope_kind = 'legal_entity' AND ds.scope_ref = d.legal_entity_id))
        )`,
    [query.department_id, actor.legalEntityId, actor.actorId, query.date],
  )
  if (!departments[0]) throw new Error(`department ${query.department_id} does not exist`)

  const { rows: sheets } = await pool.query<{ id: string }>(
    `SELECT id FROM daily_sheet
      WHERE legal_entity_id = $1 AND department_id = $2 AND sheet_date = $3::date
      ORDER BY id LIMIT 1`,
    [actor.legalEntityId, query.department_id, query.date],
  )
  const sheetId = sheets[0]?.id
  if (!sheetId) return { sheet: null }
  const detail = await createPgApprovalService().dailySheetApproval(sheetId, actor)
  return {
    sheet: {
      daily_sheet_id: detail.daily_sheet_id,
      instance_id: detail.instance_id,
      cycle: detail.cycle,
      state: detail.state,
      current_station_id: detail.current_station_id,
      current_station_since: detail.current_station_since,
      chain_stations: detail.chain_stations,
      unstaffed_client_station_ids: detail.unstaffed_client_station_ids,
      path: detail.path,
      change_events: detail.change_events,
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
  return undefined
}
