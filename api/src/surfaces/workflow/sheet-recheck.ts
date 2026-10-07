import { ulid } from 'ulid'
import { DOMAIN_ERROR_CODES, DomainError } from '@tajwal/contracts'
import type { Tx } from '../../platform/db/tx.js'
import { findFrozenPeriods } from '../../platform/periods/frozen-periods.js'
import {
  buildSheetFingerprint,
  loadDailySheetSnapshots,
  normalizePersistedSheetSnapshotRows,
  sheetFingerprintsMatch,
  type PersistedSheetSnapshotRow,
  type SheetSnapshotRow,
} from './sheet-fingerprint.js'
import { createChainService } from './chain.factories.js'
import { loadStationsForChain } from './chain.service.js'
import { createNotificationRouter } from './notifications.factories.js'
import { dailySheetApprovalNotificationLink } from './notification-links.js'
import { recipientsForRoleWithinScope } from './approval.service.js'

/**
 * Workflow lock order is daily_sheet → approval_instance. Approval transitions read current
 * attendance snapshots but never lock or write attendance_record rows; the temporary record
 * projection and act-to-record write are retired.
 * Writers can already own attendance_record rows when their change hook runs, so this
 * module never waits for either workflow lock: it first checks for a live instance without
 * locks, then takes sheet/instance locks with SKIP LOCKED. A skipped sheet is deliberately
 * left for the reconciliation sweep, which runs after the writer commits. This keeps phase
 * 4's nonblocking retry scheme without a record → sheet wait edge.
 */

export type ApprovalSheetKey = { departmentId: string; sheetDate: string }

export type SheetRecheckAttribution = {
  actorId: string | null
  source: 'user' | 'job'
  reasonCodeId?: string | null
  reasonCodeIds?: readonly string[]
  workflowEdit?: { instanceId: string; cycle: number; actingForUserId: string | null } | null
}

export type SheetRecheckCause = SheetRecheckAttribution & {
  legalEntityId: string
  sheetCauses?: readonly {
    departmentId: string
    sheetDate: string
    cause: SheetRecheckAttribution
  }[]
}

type DailySheetRow = {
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

type ApprovalInstanceRow = {
  id: string
  daily_sheet_id: string
  legal_entity_id: string
  chain_id: string
  cycle: number
  state: 'at_station' | 'returned' | 'completed' | 'superseded'
  current_station_id: string | null
  submitted_fingerprint: string
  approved_fingerprint: string | null
  started_by: string
}

type LatestSnapshot = { action_id: string; fingerprint: string; rows: PersistedSheetSnapshotRow[] }
type ChangedWorker = {
  attendance_record_id: string
  person_id: string
  person_name_ar: string
  before: SheetSnapshotRow | null
  after: SheetSnapshotRow | null
}
type CurrentStation = { id: string; role_id: string; station_kind: string; is_external: boolean }

function parseStoredRows(value: PersistedSheetSnapshotRow[] | string): PersistedSheetSnapshotRow[] {
  const parsed = typeof value === 'string' ? JSON.parse(value) as unknown : value
  if (!Array.isArray(parsed)) throw new Error('approval_sheet_snapshot.rows is not an array')
  return parsed as PersistedSheetSnapshotRow[]
}

async function latestSnapshot(
  tx: Tx,
  instanceId: string,
  preferredActionId?: string | null,
): Promise<LatestSnapshot | null> {
  const { rows } = await tx.query<{ action_id: string; fingerprint: string; rows: PersistedSheetSnapshotRow[] | string }>(
    'SELECT action_id, fingerprint, rows FROM approval_sheet_snapshot WHERE instance_id = $1 ' +
      'ORDER BY ($2::text IS NOT NULL AND action_id = $2) DESC, captured_at DESC, action_id DESC LIMIT 1',
    [instanceId, preferredActionId ?? null],
  )
  const row = rows[0]
  return row ? { action_id: row.action_id, fingerprint: row.fingerprint, rows: parseStoredRows(row.rows) } : null
}

function changedWorkers(before: readonly SheetSnapshotRow[], after: readonly SheetSnapshotRow[]): ChangedWorker[] {
  const beforeById = new Map(before.map((row) => [row.attendance_record_id, row]))
  const afterById = new Map(after.map((row) => [row.attendance_record_id, row]))
  const ids = [...new Set([...beforeById.keys(), ...afterById.keys()])].sort()
  const changed: ChangedWorker[] = []
  for (const id of ids) {
    const beforeRow = beforeById.get(id) ?? null
    const afterRow = afterById.get(id) ?? null
    if (beforeRow && afterRow && buildSheetFingerprint([beforeRow]) === buildSheetFingerprint([afterRow])) continue
    const displayRow = afterRow ?? beforeRow
    if (!displayRow) continue
    changed.push({
      attendance_record_id: id,
      person_id: displayRow.person_id,
      person_name_ar: displayRow.person_name_ar,
      before: beforeRow,
      after: afterRow,
    })
  }
  return changed
}

async function monthIsLocked(tx: Tx, sheet: DailySheetRow): Promise<boolean> {
  const frozen = await findFrozenPeriods(tx, {
    departmentIds: [sheet.department_id],
    from: sheet.sheet_date,
    to: sheet.sheet_date,
  })
  return frozen.length > 0
}

async function readCurrentStation(tx: Tx, stationId: string): Promise<CurrentStation | null> {
  const { rows } = await tx.query<CurrentStation>(
    'SELECT id, role_id, station_kind, is_external FROM approval_station WHERE id = $1',
    [stationId],
  )
  return rows[0] ?? null
}

async function alreadyRecorded(
  tx: Tx,
  input: { instanceId: string; cycle: number; eventType: string; baselineActionId: string | null; afterFingerprint: string },
): Promise<boolean> {
  const { rows } = await tx.query<{ exists: boolean }>(
    "SELECT EXISTS (SELECT 1 FROM approval_instance_event WHERE instance_id = $1 AND cycle = $2 " +
      "AND event_type = $3 AND details->>'baseline_action_id' IS NOT DISTINCT FROM $4 " +
      "AND details->>'after_fingerprint' = $5) AS exists",
    [input.instanceId, input.cycle, input.eventType, input.baselineActionId, input.afterFingerprint],
  )
  return rows[0]?.exists ?? false
}

async function insertEvent(
  tx: Tx,
  input: {
    legalEntityId: string
    instanceId: string
    cycle: number
    eventType: 'changed_after_submit' | 'returned_holder_edit' | 'change_reconciled' | 'approval_invalidated'
    cause: SheetRecheckCause
    reasonCodeId: string | null
    details: Record<string, unknown>
  },
): Promise<void> {
  await tx.query(
    'INSERT INTO approval_instance_event ' +
      '(id, legal_entity_id, instance_id, cycle, event_type, actor_id, source, reason_code_id, details) ' +
      'VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)',
    [
      ulid(), input.legalEntityId, input.instanceId, input.cycle, input.eventType,
      input.cause.actorId, input.cause.source, input.reasonCodeId, JSON.stringify(input.details),
    ],
  )
}

async function notifyPool(
  tx: Tx,
  sheet: DailySheetRow,
  station: CurrentStation,
  input: {
    dedupeKey: string
    titleAr: string
    bodyAr: string
    instanceId: string
    cycle: number
    excludeActorId: string | null
  },
): Promise<void> {
  const recipientRealm = station.station_kind === 'client_rep' ? 'external' : 'staff'
  const recipients = (await recipientsForRoleWithinScope(tx, station.role_id, {
    departmentId: sheet.department_id,
    siteId: sheet.site_id,
    clientId: sheet.client_id,
    legalEntityId: sheet.legal_entity_id,
  }, recipientRealm)).filter((recipientId) => recipientId !== input.excludeActorId)
  if (recipients.length === 0) return
  await createNotificationRouter().notify({
    kind: 'approval_changed',
    severity: 'warning',
    entity: { type: 'daily_sheet', id: sheet.id },
    recipients: { userIds: recipients },
    titleAr: input.titleAr,
    bodyAr: input.bodyAr,
    link: dailySheetApprovalNotificationLink(sheet, recipientRealm),
    dedupeKey: input.dedupeKey,
    sourceRef: { instance_id: input.instanceId, cycle: input.cycle },
  }, tx)
}

function reasonCodeFor(cause: SheetRecheckCause): string | null {
  if (cause.reasonCodeId) return cause.reasonCodeId
  return cause.reasonCodeIds?.length === 1 ? cause.reasonCodeIds[0] ?? null : null
}

async function restartCompleted(
  tx: Tx,
  sheet: DailySheetRow,
  instance: ApprovalInstanceRow,
  current: { rows: SheetSnapshotRow[]; fingerprint: string },
  snapshot: LatestSnapshot | null,
  cause: SheetRecheckCause,
): Promise<void> {
  const resolution = await createChainService().resolve({
    legalEntityId: sheet.legal_entity_id,
    departmentId: sheet.department_id,
    siteId: sheet.site_id,
    clientId: sheet.client_id,
    entryDate: sheet.sheet_date,
  }, tx, true).catch((error: unknown) => {
    if (error instanceof DomainError && error.code === DOMAIN_ERROR_CODES.ChainNotResolved) return null
    throw error
  })
  const stations = [...(resolution?.stations ?? [])].sort((a, b) => a.sequence - b.sequence)
  const preparer = stations[0]
  const final = stations.at(-1)
  const validChain = resolution !== null && preparer?.station_kind === 'preparer' &&
    preparer.required && final?.required === true

  const changed = changedWorkers(
    normalizePersistedSheetSnapshotRows(snapshot?.rows ?? []),
    current.rows,
  )
  const totalSeconds = current.rows.reduce((sum, row) => sum + row.payable_seconds, 0)
  const details = {
    previous_instance_id: instance.id,
    previous_cycle: instance.cycle,
    previous_baseline_action_id: snapshot?.action_id ?? null,
    before_fingerprint: instance.approved_fingerprint,
    after_fingerprint: current.fingerprint,
    ...(changed.length > 0 ? { rows: changed } : {}),
  }

  // Retain completed_at and approved_fingerprint on the superseded evidence row.
  await tx.query(
    "UPDATE approval_instance SET state = 'superseded', current_station_id = NULL, " +
      'current_station_since = NULL, escalated_at = NULL WHERE id = $1 AND state = \'completed\'',
    [instance.id],
  )

  const reasonCodeId = reasonCodeFor(cause)
  if (!validChain || !resolution || !preparer) {
    const reasonAr = 'بلا سلسلة اعتماد'
    await tx.query(
      `UPDATE daily_sheet
          SET status = 'open', supervisor_signed_by = NULL, supervisor_signed_at = NULL,
              supervisor_signed_title_ar = NULL, client_signed_by = NULL, client_signed_at = NULL,
              client_signed_title_ar = NULL, updated_at = now()
        WHERE id = $1 AND legal_entity_id = $2`,
      [sheet.id, sheet.legal_entity_id],
    )
    await insertEvent(tx, {
      legalEntityId: sheet.legal_entity_id,
      instanceId: instance.id,
      cycle: instance.cycle,
      eventType: 'approval_invalidated',
      cause,
      reasonCodeId,
      details: {
        ...details,
        reason_ar: reasonAr,
        daily_sheet_status_before: sheet.status,
        daily_sheet_status_after: 'open',
      },
    })
    return
  }

  const reasonAr = 'تغيّر بعد اكتمال الاعتماد'
  const newInstanceId = ulid()
  const actionId = ulid()
  const groupId = ulid()
  const actionActorId = cause.source === 'job' ? 'system' : cause.actorId
  const startedBy = cause.source === 'job' ? 'system' : cause.actorId ?? instance.started_by
  const cycle = instance.cycle + 1
  await tx.query(
    "INSERT INTO approval_instance (id, legal_entity_id, daily_sheet_id, chain_id, cycle, state, " +
      'current_station_id, current_station_since, submitted_fingerprint, approved_fingerprint, started_by, completed_at) ' +
      "VALUES ($1, $2, $3, $4, $5, 'returned', $6, now(), $7, NULL, $8, NULL)",
    [newInstanceId, sheet.legal_entity_id, sheet.id, resolution.chain.id, cycle,
      preparer.id, current.fingerprint, startedBy],
  )
  await tx.query(
    "INSERT INTO approval_action (id, legal_entity_id, subject_kind, subject_ref, station_id, actor_id, " +
      'acting_for_user_id, delegation_id, decision, reason_code_id, note, from_station_id, to_station_id, ' +
      'subject_hours_snapshot, instance_id, group_id, carried, batch_id) ' +
      "VALUES ($1, $2, 'daily_sheet', $3, $4, $5, NULL, NULL, 'reopen', NULL, $6, NULL, $4, $7, $8, $9, false, NULL)",
    [actionId, sheet.legal_entity_id, sheet.id, preparer.id, actionActorId, reasonAr,
      totalSeconds, newInstanceId, groupId],
  )
  await tx.query(
    'INSERT INTO approval_instance_step ' +
      '(instance_id, legal_entity_id, ordinal, station_id, group_id, entered_by_action_id) ' +
      'VALUES ($1, $2, 1, $3, $4, $5)',
    [newInstanceId, sheet.legal_entity_id, preparer.id, groupId, actionId],
  )
  await tx.query(
    'INSERT INTO approval_sheet_snapshot (instance_id, action_id, legal_entity_id, fingerprint, rows) ' +
      'VALUES ($1, $2, $3, $4, $5::jsonb)',
    [newInstanceId, actionId, sheet.legal_entity_id, current.fingerprint, JSON.stringify(current.rows)],
  )

  await insertEvent(tx, {
    legalEntityId: sheet.legal_entity_id,
    instanceId: instance.id,
    cycle: instance.cycle,
    eventType: 'approval_invalidated',
    cause,
    reasonCodeId,
    details: { ...details, reason_ar: reasonAr, new_instance_id: newInstanceId },
  })
  await insertEvent(tx, {
    legalEntityId: sheet.legal_entity_id,
    instanceId: newInstanceId,
    cycle,
    eventType: 'change_reconciled',
    cause,
    reasonCodeId,
    details: { ...details, baseline_action_id: actionId, reason_ar: reasonAr },
  })
  if (changed.length > 0) {
    await notifyPool(tx, sheet, {
      id: preparer.id, role_id: preparer.role_id,
      station_kind: preparer.station_kind, is_external: preparer.is_external,
    }, {
      dedupeKey: 'approval-restarted:' + sheet.id + ':' + cycle + ':' + current.fingerprint,
      titleAr: 'أُعيد كشف بعد تغيّر بياناته',
      bodyAr: reasonAr + ' — عاد كشف ' + sheet.department_name_ar + ' بتاريخ ' +
        sheet.sheet_date + ' إلى المُعِدّ، وتغيّرت بيانات ' + changed.length + ' عامل.',
      instanceId: newInstanceId,
      cycle,
      excludeActorId: actionActorId,
    })
  }
}

async function recheckInstance(
  tx: Tx,
  sheet: DailySheetRow,
  instance: ApprovalInstanceRow,
  current: { rows: SheetSnapshotRow[]; fingerprint: string },
  cause: SheetRecheckCause,
): Promise<boolean> {
  if (instance.state === 'superseded') return false
  const baseline = instance.state === 'completed' ? instance.approved_fingerprint : instance.submitted_fingerprint
  if (baseline === null || baseline === current.fingerprint) return false
  let currentPathActionId: string | null = null
  if (instance.current_station_id !== null) {
    const { rows } = await tx.query<{ entered_by_action_id: string }>(
      `SELECT entered_by_action_id FROM approval_instance_step
        WHERE instance_id = $1 AND popped_at IS NULL
        ORDER BY ordinal DESC LIMIT 1`,
      [instance.id],
    )
    currentPathActionId = rows[0]?.entered_by_action_id ?? null
  }
  const snapshot = await latestSnapshot(tx, instance.id, currentPathActionId)
  if (instance.state === 'completed' && snapshot && sheetFingerprintsMatch(baseline, current.rows, snapshot)) {
    return false
  }
  if (instance.state === 'completed') {
    const stations = await loadStationsForChain(tx, instance.chain_id)
    if (stations.at(-1)?.station_kind === 'client_rep') {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.DailySheetImmutable,
        status: 409,
        messageAr: 'اعتمد العميل هذا الكشف نهائياً، ولا يمكن تعديل بيانات الحضور بعد الاعتماد.',
        messageEn: 'attendance is immutable after final client approval',
        details: { daily_sheet_id: sheet.id },
      })
    }
    await restartCompleted(tx, sheet, instance, current, snapshot, cause)
    return true
  }

  const eventType = instance.state === 'returned' ? 'returned_holder_edit' : 'changed_after_submit'
  const changed = changedWorkers(
    normalizePersistedSheetSnapshotRows(snapshot?.rows ?? []),
    current.rows,
  )
  // A fingerprint mismatch without any per-worker diff is not a meaningful event. This can
  // occur if a historical snapshot is missing a field now excluded from the row shape.
  if (changed.length === 0) return false
  if (await alreadyRecorded(tx, {
    instanceId: instance.id,
    cycle: instance.cycle,
    eventType,
    baselineActionId: snapshot?.action_id ?? null,
    afterFingerprint: current.fingerprint,
  })) return false

  const reasonCodeId = reasonCodeFor(cause)
  const batch = await tx.query<{ batch_id: string }>('SELECT txid_current()::text AS batch_id')
  const batchId = batch.rows[0]?.batch_id ?? 'unknown'
  const details: Record<string, unknown> = {
    change_batch_id: batchId,
    baseline_action_id: snapshot?.action_id ?? null,
    baseline_fingerprint: baseline,
    before_fingerprint: snapshot?.fingerprint ?? baseline,
    after_fingerprint: current.fingerprint,
    rows: changed,
    reason_code_ids: cause.reasonCodeIds ?? (reasonCodeId ? [reasonCodeId] : []),
    ...(eventType === 'returned_holder_edit' ? { reason_ar: 'عُدِّل بعد الإرجاع' } : {}),
  }
  const station = instance.current_station_id ? await readCurrentStation(tx, instance.current_station_id) : null
  if (eventType === 'returned_holder_edit') {
    details.holder_station_id = instance.current_station_id
    details.acting_for_user_id = cause.workflowEdit?.actingForUserId ?? null
  }
  await insertEvent(tx, {
    legalEntityId: sheet.legal_entity_id,
    instanceId: instance.id,
    cycle: instance.cycle,
    eventType,
    cause,
    reasonCodeId,
    details,
  })
  if (station && changed.length > 0) {
    const returned = eventType === 'returned_holder_edit'
    await notifyPool(tx, sheet, station, {
      dedupeKey: (returned ? 'approval-returned-edit:' : 'approval-changed:') +
        instance.id + ':' + instance.cycle + ':' + (snapshot?.action_id ?? 'none') + ':' + batchId,
      titleAr: returned ? 'تغيّر كشف معاد' : 'تغيّر كشف بعد إرساله',
      bodyAr: returned
        ? 'عُدِّل كشف ' + sheet.department_name_ar + ' بتاريخ ' + sheet.sheet_date +
          ' أثناء الإرجاع. تغيّرت بيانات ' + changed.length + ' عامل.'
        : 'تغيّرت بيانات ' + changed.length + ' عامل في كشف ' + sheet.department_name_ar +
          ' بتاريخ ' + sheet.sheet_date + ' بعد إرساله. بقي الكشف في المحطة الحالية.',
      instanceId: instance.id,
      cycle: instance.cycle,
      excludeActorId: cause.actorId,
    })
  }
  return true
}

/** Recompute live sheet fingerprints for the touched (department, date) pairs. */
export async function recheckSheets(
  tx: Tx,
  sheetKeys: readonly ApprovalSheetKey[],
  cause: SheetRecheckCause,
): Promise<number> {
  const uniqueKeys = [...new Map(sheetKeys.map((key) => [key.departmentId + '|' + key.sheetDate, key])).values()]
  if (uniqueKeys.length === 0) return 0
  // This unlocked, indexed lookup returns only touched sheets with a live instance.
  // Unsigned sheets therefore pay this one batched existence read and no locks, snapshots,
  // or fingerprint work even when another sheet in the same batch is active.
  const { rows: liveSheetRows } = await tx.query<{
    id: string
    department_id: string
    sheet_date: string
  }>(
    'SELECT DISTINCT ds.id, ds.department_id, ds.sheet_date::text AS sheet_date ' +
      'FROM unnest($1::text[], $2::date[]) AS touched(department_id, sheet_date) ' +
      'JOIN daily_sheet ds ON ds.department_id = touched.department_id AND ds.sheet_date = touched.sheet_date ' +
      'JOIN approval_instance ai ON ai.daily_sheet_id = ds.id AND ai.legal_entity_id = ds.legal_entity_id ' +
      "WHERE ds.legal_entity_id = $3 AND ai.state IN ('at_station', 'returned', 'completed') ORDER BY ds.id",
    [uniqueKeys.map((key) => key.departmentId), uniqueKeys.map((key) => key.sheetDate), cause.legalEntityId],
  )
  if (liveSheetRows.length === 0) return 0
  const { rows: sheets } = await tx.query<DailySheetRow>(
    'SELECT ds.id, ds.legal_entity_id, ds.site_id, ds.department_id, d.name_ar AS department_name_ar, ' +
      'ds.sheet_date::text AS sheet_date, ds.status, s.client_id, c.name_ar AS client_name_ar, s.name_ar AS site_name_ar ' +
      'FROM daily_sheet ds ' +
      'JOIN department d ON d.id = ds.department_id AND d.legal_entity_id = ds.legal_entity_id ' +
      'JOIN site s ON s.id = ds.site_id AND s.legal_entity_id = ds.legal_entity_id ' +
      'JOIN client c ON c.id = s.client_id AND c.legal_entity_id = ds.legal_entity_id ' +
      'WHERE ds.legal_entity_id = $2 AND ds.id = ANY($1::text[]) ' +
      'ORDER BY ds.id FOR UPDATE OF ds SKIP LOCKED',
    [liveSheetRows.map((row) => row.id), cause.legalEntityId],
  )
  if (sheets.length === 0) return 0
  const { rows: instances } = await tx.query<ApprovalInstanceRow>(
    "SELECT id, daily_sheet_id, legal_entity_id, chain_id, cycle, state, current_station_id, " +
      'submitted_fingerprint, approved_fingerprint, started_by FROM approval_instance ' +
      "WHERE legal_entity_id = $1 AND daily_sheet_id = ANY($2::text[]) " +
      "AND state IN ('at_station', 'returned', 'completed') " +
      'ORDER BY daily_sheet_id, cycle DESC FOR UPDATE SKIP LOCKED',
    [cause.legalEntityId, sheets.map((sheet) => sheet.id)],
  )
  if (instances.length === 0) return 0
  const liveSheetIds = [...new Set(instances.map((instance) => instance.daily_sheet_id))]
  const currentBySheet = await loadDailySheetSnapshots(tx, liveSheetIds)
  const sheetById = new Map(sheets.map((sheet) => [sheet.id, sheet]))
  const baseAttribution: SheetRecheckAttribution = {
    actorId: cause.actorId,
    source: cause.source,
    reasonCodeId: cause.reasonCodeId,
    reasonCodeIds: cause.reasonCodeIds,
    workflowEdit: cause.workflowEdit,
  }
  const attributionByKey = new Map(cause.sheetCauses?.map((entry) => [
    entry.departmentId + '|' + entry.sheetDate,
    entry.cause,
  ]))
  let changedCount = 0
  for (const instance of instances) {
    const sheet = sheetById.get(instance.daily_sheet_id)
    const current = currentBySheet.get(instance.daily_sheet_id)
    if (!sheet || !current || await monthIsLocked(tx, sheet)) continue
    const sheetCause: SheetRecheckCause = {
      legalEntityId: cause.legalEntityId,
      ...(attributionByKey.get(sheet.department_id + '|' + sheet.sheet_date) ?? baseAttribution),
    }
    if (await recheckInstance(tx, sheet, instance, current, sheetCause)) changedCount += 1
  }
  return changedCount
}

/** Bounded, idempotent catch-up for writes that bypassed application hooks. */
export async function reconcileLiveApprovalSheets(tx: Tx, limit = 250): Promise<number> {
  const boundedLimit = Math.max(1, Math.min(1000, Math.trunc(limit)))
  await tx.query(
    `INSERT INTO approval_reconciliation_checkpoint (id)
     VALUES ('attendance_sheet_instances') ON CONFLICT (id) DO NOTHING`,
  )
  const { rows: checkpointRows } = await tx.query<{
    last_sheet_date: string | null
    last_department_id: string | null
    last_instance_id: string | null
  }>(
    "SELECT last_sheet_date::text AS last_sheet_date, last_department_id, last_instance_id " +
      "FROM approval_reconciliation_checkpoint WHERE id = 'attendance_sheet_instances' FOR UPDATE",
  )
  const checkpoint = checkpointRows[0]
  if (!checkpoint) throw new Error('approval reconciliation checkpoint row is missing')
  const hasCursor = checkpoint.last_sheet_date !== null
  const cursorClause = hasCursor
    ? 'AND (ds.sheet_date, ds.department_id, ai.id) > ($2::date, $3::text, $4::text) '
    : ''
  const values: unknown[] = hasCursor
    ? [boundedLimit, checkpoint.last_sheet_date, checkpoint.last_department_id, checkpoint.last_instance_id]
    : [boundedLimit]
  const { rows } = await tx.query<{
    legal_entity_id: string
    department_id: string
    sheet_date: string
    instance_id: string
  }>(
    'SELECT ai.id AS instance_id, ai.legal_entity_id, ds.department_id, ds.sheet_date::text AS sheet_date ' +
      'FROM approval_instance ai JOIN daily_sheet ds ' +
      'ON ds.id = ai.daily_sheet_id AND ds.legal_entity_id = ai.legal_entity_id ' +
      "WHERE ai.state IN ('at_station', 'returned', 'completed') AND NOT EXISTS (" +
      'SELECT 1 FROM accounting_period ap WHERE ap.legal_entity_id = ai.legal_entity_id ' +
      "AND ap.department_id = ds.department_id AND ap.year_month = to_char(ds.sheet_date, 'YYYY-MM') " +
      "AND ap.status IN ('proposed', 'closed')) " +
      cursorClause + 'ORDER BY ds.sheet_date, ds.department_id, ai.id LIMIT $1',
    values,
  )
  if (rows.length === 0) {
    await tx.query(
      `UPDATE approval_reconciliation_checkpoint
          SET last_sheet_date = NULL, last_department_id = NULL, last_instance_id = NULL,
              updated_at = now()
        WHERE id = 'attendance_sheet_instances'`,
    )
    return 0
  }
  let changedCount = 0
  for (const [index, row] of rows.entries()) {
    const savepoint = `approval_recheck_item_${index}`
    await tx.query(`SAVEPOINT ${savepoint}`)
    try {
      changedCount += await recheckSheets(tx, [
        { departmentId: row.department_id, sheetDate: row.sheet_date },
      ], { legalEntityId: row.legal_entity_id, actorId: null, source: 'job' })
      await tx.query(`RELEASE SAVEPOINT ${savepoint}`)
    } catch (error) {
      await tx.query(`ROLLBACK TO SAVEPOINT ${savepoint}`)
      await tx.query(`RELEASE SAVEPOINT ${savepoint}`)
      // One malformed instance must not poison the rest of this bounded page. The cursor
      // still advances below; this error is visible to the job log for targeted repair.
      // eslint-disable-next-line no-console
      console.error('approval reconciliation item failed', {
        event: 'approval_reconciliation_item_failed',
        instanceId: row.instance_id,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }
  const last = rows.at(-1)!
  const reachedEnd = rows.length < boundedLimit
  await tx.query(
    `UPDATE approval_reconciliation_checkpoint
        SET last_sheet_date = $1::date, last_department_id = $2, last_instance_id = $3,
            updated_at = now()
      WHERE id = 'attendance_sheet_instances'`,
    reachedEnd ? [null, null, null] : [last.sheet_date, last.department_id, last.instance_id],
  )
  return changedCount
}
