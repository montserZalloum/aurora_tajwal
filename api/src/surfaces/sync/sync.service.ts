import { NotFoundException } from '@nestjs/common'
import {
  DEFAULT_STALENESS_WARNING_DAYS,
  DOMAIN_ERROR_CODES,
  DomainError,
  type AttendanceType,
  type AdjustRecordInput,
  type QueueKind,
  type SliceContract,
  type SliceEmployee,
  type SliceLeaveDay,
  type SliceReasonCode,
  type SliceRosterDay,
  type SyncCommandInput,
  type SyncCommandKind,
  type SyncOutboxInput,
  type SyncOutboxReceiptRow,
  type SyncOutboxRejectionDetails,
  type SyncOutboxReplayResponse,
  type SyncOutboxResult,
  type SyncReferenceDataQuery,
  type SyncReferenceSliceResponse,
  type SyncResult,
  type SyncStatusQuery,
  type SyncStatusResponse,
} from '@tajwal/contracts'
import { ulid } from 'ulid'
import { createAuthService, type AuthService, type ScopeContext } from '../../kernel/iam/index.js'
import {
  applyOfflineAdjustment,
  applyOfflineManualEntry,
  checkManualWrite,
  manualWriteRefusalText,
  raiseQueueItems,
  resolveQueueSlaForEntity,
  suggestedSegmentsForDate,
  type OfflineCaptureContext,
  type QueueItemSla,
  type QueueItemWrite,
  type SuggestedSegmentsForDay,
} from '../../operations/attendance/index.js'
import { drainClassificationRequestsForDailySheet } from '../../operations/classification/index.js'
import { rosterDays, suggestedSeconds } from '../../operations/rostering/index.js'
// PD-673 R9: the offline slice's own exempt signal. The SAME batched predicate T-9's print
// reads (`daily-sheet.service.ts:597-610`) and the grid reads (`grid.service.ts:209`), reached
// through the attendance index — one predicate, three surfaces, no second spelling.
import { fixedPayExemptVerdicts } from '../../operations/attendance/facts/fixed-pay-exempt.js'
import { segmentKey } from '../../operations/attendance/segments/effective-segments.js'
import { appPool } from '../../platform/db/pool.js'
import type { WriteContext } from '../../platform/db/repository.js'
import { inTransaction, type Tx } from '../../platform/db/tx.js'
import { pageOf } from '../../platform/http/pagination.js'
import { createLocalVolumeObjectStore } from '../../platform/object-store/index.js'
import { today } from '../../platform/time.js'
import {
  DailySheetAlreadySignedRefusal,
  signDailySheetRow,
  UnknownSignerRefusal,
  type DailySheetDbRow,
} from './daily-sheet.service.js'
import { dailySheetSignedHooks } from './sign-hooks.js'
import type { SyncService } from './index.js'
import {
  deriveDayKind,
  hoursOf,
  rosterHashVersion,
  rosterVersionHashFor,
  scopedByLegalEntity,
  sliceHashIsCurrent,
  sliceStaleness,
} from './sync-support.js'

/**
 * `POST /api/sync/outbox` — §2.15's replay, its receipts, the conflict that is never
 * last-writer-wins, and stale re-validation (P3-T13).
 *
 * THE ONE INVARIANT THIS FILE PROTECTS: `sync_outbox_receipt.idempotency_key` is the
 * PRIMARY KEY (0305:171), so idempotency is enforced PER COMMAND — every command in a batch
 * is looked up, applied and receipted independently, and one command's outcome never decides
 * another's. A conflict on command 4 of 7 must not stop commands 5, 6 and 7 from applying
 * (sync.ts:557-558's «one contested day does not cost the other 455 men their week»).
 *
 * REWORK (review round, P3-T13): the per-command loop had no error boundary of its own —
 * every command runs in its own transaction (`inTransaction` inside each `process*`), so a
 * throwing command rolled its OWN work back but the throw still escaped the loop and failed
 * the WHOLE request (500), leaving every later command in the batch unattempted and every
 * earlier command's receipt already committed — a tablet that resends gets `duplicate` for
 * those and the same 500 for the poisoned one, forever. `replayOutbox`'s loop now wraps ONLY
 * `dispatchCommand` in a `try/catch` and converts a narrow, ENUMERATED set of deterministic
 * refusals — `SyncCommandRejected` below, thrown only for deterministic decisions such as
 * a `to_seconds` adjustment or an unready `sheet_sign` — into a `rejected` receipt,
 * written in a FRESH transaction because the failed command's own has already rolled back.
 * Nothing else is caught: a transient failure (a pool timeout, a deadlock, a serialisation
 * failure) must still 500 and let the tablet retry, because `rejection_reason` is write-once
 * forever (`idempotency_key` is the PRIMARY KEY and the app role has no DELETE) — receipting
 * a transient failure as `rejected` would permanently destroy a supervisor's captured day.
 *
 * THE RECORD-WRITING ITSELF LIVES IN `operations/attendance/offline/offline-capture.ts`
 * (PD-180), reached through that module's own `index.ts` (CONVENTIONS §1) — never composed
 * here, because `manual_entry`'s payload IS `manualEntrySchema` and `adjustment`'s IS
 * `adjustRecordSchema`, the exact inputs `GridService.manualEntry`/`.adjust` take ONLINE
 * (P3-T11, next sub-wave). This file's job is everything an online call does not need: the
 * device the command claims, the slice it was captured against, the conflict check by
 * `attendance_record.version`, the review-queue items a conflict or a stale disagreement
 * raises, and the one receipt row every outcome writes exactly once.
 *
 * TENANCY (review round): `sync_outbox_receipt` has no `legal_entity_id` of its own, but
 * every OTHER table this file and `offline-capture.ts` touch does — `sync_reference_slice`,
 * `attendance_record`, `employment_contract`. `loadDevice`/`findExistingReceipt` already
 * scoped through `scopedByLegalEntity` (the CALLING SESSION's own `ScopeContext`); the reads
 * this file and `offline-capture.ts` make of a command's OWN ids (`reference_slice_id`,
 * `attendance_record_id`, `contract_id`) did not, so a device in one legal entity could name
 * another entity's row by id and read or rewrite it. The fix compares against the OWNING
 * DEVICE's `legal_entity_id` (`DeviceInfo.legalEntityId`, itself already scoped by
 * `loadDevice`) directly — `OfflineCaptureContext` is widened with `legalEntityId` so
 * `offline-capture.ts`'s own three offline INSERTs (`attendance_record`, both `punch_pair`s)
 * bind it explicitly instead of letting the column DEFAULT silently supply it.
 */

/* ------------------------------------------------------------------------- the device */

type DeviceInfo = {
  id: string
  legalEntityId: string
  /** `legal_entity.code` — what `resolveQueueSlaForEntity` (a rules-engine scope key) wants,
   *  never the id. */
  legalEntityCode: string
  /** `legal_entity.sync_staleness_window_days`, read PER REQUEST (PD-181) — never
   *  `sync.ts`'s `DEFAULT_STALENESS_WINDOW_DAYS`, which is a client-side fallback constant
   *  only, not this server's configuration. */
  stalenessWindowDays: number
  retiredAt: Date | null
}

async function loadDevice(deviceClientId: string, scope: ScopeContext): Promise<DeviceInfo> {
  const query = scopedByLegalEntity(
    {
      text: `SELECT sdc.id, sdc.legal_entity_id, le.code AS legal_entity_code,
                    le.sync_staleness_window_days, sdc.retired_at
               FROM sync_device_client sdc
               JOIN legal_entity le ON le.id = sdc.legal_entity_id
              WHERE sdc.id = $1`,
      values: [deviceClientId],
    },
    scope,
  )
  const { rows } = await appPool().query<{
    id: string
    legal_entity_id: string
    legal_entity_code: string
    sync_staleness_window_days: number
    retired_at: Date | null
  }>(query.text, query.values)
  const row = rows[0]
  if (!row) throw new NotFoundException(`sync_device_client ${deviceClientId} does not exist`)
  return {
    id: row.id,
    legalEntityId: row.legal_entity_id,
    legalEntityCode: row.legal_entity_code,
    stalenessWindowDays: row.sync_staleness_window_days,
    retiredAt: row.retired_at,
  }
}

/* --------------------------------------------------------------------- the receipt row */

type StoredReceiptRow = {
  idempotency_key: string
  device_client_id: string
  command_kind: SyncCommandKind
  received_at: string
  applied_at: string | null
  result: SyncResult
  conflict_queue_item_id: string | null
  attendance_record_id: string | null
  daily_sheet_id: string | null
  captured_at: string
  reference_slice_id: string | null
  rejection_reason: string | null
  rejection_details: SyncOutboxRejectionDetails | null
}

/** Bare column list — used for `RETURNING` on the receipt's own table, no alias needed. */
const RECEIPT_COLUMNS =
  `idempotency_key, device_client_id, command_kind, received_at::text AS received_at, ` +
  `applied_at::text AS applied_at, result, conflict_queue_item_id, attendance_record_id, ` +
  `daily_sheet_id, captured_at::text AS captured_at, reference_slice_id, rejection_reason, rejection_details`

/** The SAME columns, `sor.`-qualified — for the JOINed, scoped read below, where an
 *  unqualified `SELECT *`-style list would be ambiguous against `sync_device_client`'s own
 *  columns of the same name (`id`, `legal_entity_id`). */
const RECEIPT_COLUMNS_QUALIFIED =
  `sor.idempotency_key, sor.device_client_id, sor.command_kind, ` +
  `sor.received_at::text AS received_at, sor.applied_at::text AS applied_at, sor.result, ` +
  `sor.conflict_queue_item_id, sor.attendance_record_id, sor.daily_sheet_id, ` +
  `sor.captured_at::text AS captured_at, sor.reference_slice_id, sor.rejection_reason, sor.rejection_details`

/** `sync_outbox_receipt` has no `legal_entity_id` of its own — scoped by joining
 *  `sync_device_client` (`sync-support.ts`'s own doc comment). */
async function findExistingReceipt(
  idempotencyKey: string,
  scope: ScopeContext,
): Promise<StoredReceiptRow | null> {
  const query = scopedByLegalEntity(
    {
      text: `SELECT ${RECEIPT_COLUMNS_QUALIFIED}
               FROM sync_outbox_receipt sor
               JOIN sync_device_client sdc ON sdc.id = sor.device_client_id
              WHERE sor.idempotency_key = $1`,
      values: [idempotencyKey],
    },
    scope,
  )
  const { rows } = await appPool().query<StoredReceiptRow>(query.text, query.values)
  return rows[0] ?? null
}

type NewReceipt = {
  idempotencyKey: string
  deviceClientId: string
  commandKind: SyncCommandKind
  applied: boolean
  result: SyncResult
  attendanceRecordId: string | null
  /** The `daily_sheet` an applied `sheet_sign` names (0305:201-206's own CHECK: a
   *  `sheet_sign` receipt carries no `attendance_record_id`, every other kind carries no
   *  `daily_sheet_id` — every OTHER command kind passes `null` here). */
  dailySheetId: string | null
  conflictQueueItemId: string | null
  capturedAt: string
  referenceSliceId: string | null
  /** `sync_outbox_receipt_rejected_has_reason` (0305:194-195): required, and ONLY legal,
   *  on `result: 'rejected'` — every other path passes `null`. */
  rejectionReason: string | null
  /** Structured readiness blockers for the offline `DailySheetNotReady` refusal. */
  rejectionDetails?: SyncOutboxRejectionDetails | null
}

/** One row, one command, forever (0305:170-207's own comment). `applied_at` is set from
 *  `now()` — frozen for the whole surrounding transaction, so it agrees with whatever the
 *  same transaction wrote to `attendance_record.synced_at` — never a second JS clock read. */
async function insertReceipt(tx: Tx, input: NewReceipt): Promise<StoredReceiptRow> {
  const { rows } = await tx.query<StoredReceiptRow>(
    `INSERT INTO sync_outbox_receipt
       (idempotency_key, device_client_id, command_kind, applied_at, result,
        conflict_queue_item_id, attendance_record_id, daily_sheet_id, captured_at,
        reference_slice_id, rejection_reason, rejection_details)
     VALUES ($1, $2, $3, CASE WHEN $4::boolean THEN now() ELSE NULL END, $5, $6, $7, $8,
             $9::timestamptz, $10, $11, $12::jsonb)
     RETURNING ${RECEIPT_COLUMNS}`,
    [
      input.idempotencyKey,
      input.deviceClientId,
      input.commandKind,
      input.applied,
      input.result,
      input.conflictQueueItemId,
      input.attendanceRecordId,
      input.dailySheetId,
      input.capturedAt,
      input.referenceSliceId,
      input.rejectionReason,
      input.rejectionDetails ?? null,
    ],
  )
  const row = rows[0]
  if (!row) throw new Error('sync.service: sync_outbox_receipt insert returned no row')
  return row
}

/**
 * ONE function turns any stored receipt row into the wire shape, fresh or replayed —
 * `sync-replay-idempotent.spec.ts`'s PROPERTY 2: a resend's reply is the FIRST reply with
 * only `result` flipped, and building both from the SAME row (never recomputed from the
 * command) is what makes that true by construction rather than by two code paths that
 * happen to agree today. Optional fields are OMITTED, never `null` (a conditional spread,
 * never `field: x ?? null`) — the conflict case's `record_id` must read `undefined`, which a
 * JSON `null` would fail.
 */
function replyFromReceipt(receipt: StoredReceiptRow, resultOverride?: SyncResult): SyncOutboxResult {
  return {
    idempotency_key: receipt.idempotency_key,
    result: resultOverride ?? receipt.result,
    ...(receipt.attendance_record_id !== null ? { record_id: receipt.attendance_record_id } : {}),
    ...(receipt.daily_sheet_id !== null ? { daily_sheet_id: receipt.daily_sheet_id } : {}),
    ...(receipt.conflict_queue_item_id !== null
      ? { conflict_item_id: receipt.conflict_queue_item_id }
      : {}),
    ...(receipt.rejection_reason !== null ? { rejection_reason: receipt.rejection_reason } : {}),
    ...(receipt.rejection_details !== null ? { rejection_details: receipt.rejection_details } : {}),
  }
}

/* ------------------------------------------------------------------------- staleness */

/**
 * PD-181: `command.captured_at − slice.generated_at` against
 * `legal_entity.sync_staleness_window_days` — NEVER `now() − generated_at`, which would make
 * every offline record stale merely by sitting in a batch waiting for the connection this
 * whole design exists to tolerate.
 */
function isStale(capturedAt: string, sliceGeneratedAt: string, windowDays: number): boolean {
  const ageMs = Date.parse(capturedAt) - Date.parse(sliceGeneratedAt)
  return ageMs > windowDays * 24 * 60 * 60 * 1000
}

/**
 * TENANCY + IDENTITY (review round, items 2 and 7a). Two predicates the bare `WHERE id = $1`
 * this used to run did not have: `legal_entity_id = $2` (a device in one entity must not be
 * able to read another entity's slice by naming its id) and `issued_to = $3` (the contract's
 * own words: the client does not get to assert its own freshness by naming a slice it was
 * never given — a fresh slice issued to a DIFFERENT device must not make this device's stale
 * capture read as fresh). Both are checked against the DEVICE this batch was addressed to,
 * already scoped once by `loadDevice`.
 *
 * `roster_version_hash` came back with `generated_at` in PD-673 R11, and for one reason
 * only: a slice written under an older HASH RULE is not a slice this build can re-validate a
 * capture against, whatever its age. `processManualEntry` is the consumer; `processSheetSign`
 * calls this for the tenancy check and reads neither field.
 */
async function selectIssuedSlice(
  tx: Tx,
  sliceId: string,
  deviceId: string,
  legalEntityId: string,
): Promise<{ generatedAt: string; rosterVersionHash: string }> {
  const { rows } = await tx.query<{ generated_at: string; roster_version_hash: string }>(
    `SELECT generated_at::text AS generated_at, roster_version_hash
       FROM sync_reference_slice
      WHERE id = $1 AND legal_entity_id = $2 AND issued_to = $3`,
    [sliceId, legalEntityId, deviceId],
  )
  const row = rows[0]
  if (!row) throw new NotFoundException(`sync_reference_slice ${sliceId} does not exist`)
  return { generatedAt: row.generated_at, rosterVersionHash: row.roster_version_hash }
}

/* ---------------------------------------------------------------- the review-queue seam */

/** `raiseQueueItems`'s SLA argument, resolved through the shared seam (constraint list item
 *  14) — never a hand-rolled `due_at: null`, which would make the item invisible to the
 *  escalation job, T-7's «متأخر» KPI and phase 5's close, forever and silently. */
async function queueItemSlaFor(legalEntityCode: string, kind: QueueKind): Promise<QueueItemSla> {
  const resolved = await resolveQueueSlaForEntity(legalEntityCode, kind)
  return {
    dueAfterHours: resolved?.sla.due_after_hours ?? null,
    escalatesToRoleId: resolved ? await roleIdForCode(resolved.sla.escalates_to_role) : null,
    blocksClose: resolved?.sla.blocks_close ?? false,
    queueSlaRuleId: resolved?.ruleId ?? null,
  }
}

/** `cleaning/pairing.service.ts`'s own private helper, replicated (CONVENTIONS §1: no
 *  shared `operations/attendance/support.ts` this wave). */
async function roleIdForCode(code: string): Promise<string | null> {
  const { rows } = await appPool().query<{ id: string }>('SELECT id FROM role WHERE code = $1', [
    code,
  ])
  return rows[0]?.id ?? null
}

/* --------------------------------------------------------------- the conflict row shape */

/** What both conflict paths (`adjustment`'s version mismatch and `manual_entry`'s
 *  pre-existing-record check, item 1a) need of the row already on the server: its identity
 *  (`id`, review-queue routing) and everything `sync_conflict`'s `evidence.server` shows
 *  side by side with the offline value. `entryDate` is read off the row rather than assumed
 *  from the command — `adjustment`'s payload carries no `entry_date` at all — and is what
 *  both conflict raisers use to fill `review_queue_item.period` (item 6). */
type RecordForConflict = {
  id: string
  version: number
  personId: string
  siteId: string
  departmentId: string | null
  updatedAt: string
  payableSeconds: number
  deviceSeconds: number
  entryDate: string
}

type ConflictRow = {
  id: string
  version: number
  person_id: string
  site_id: string
  department_id: string | null
  updated_at: string
  payable_seconds: number
  device_seconds: number
  entry_date: string
}

function mapConflictRow(row: ConflictRow): RecordForConflict {
  return {
    id: row.id,
    version: row.version,
    personId: row.person_id,
    siteId: row.site_id,
    departmentId: row.department_id,
    updatedAt: row.updated_at,
    payableSeconds: row.payable_seconds,
    deviceSeconds: row.device_seconds,
    entryDate: row.entry_date,
  }
}

const CONFLICT_ROW_SELECT =
  `id, version, person_id, site_id, department_id, updated_at::text AS updated_at, ` +
  `payable_seconds, device_seconds, entry_date::text AS entry_date`

/** `adjustment`'s own conflict-check read — the record `payload.attendance_record_id`
 *  names, scoped to the device's OWN legal entity (item 2: a bare `WHERE id = $1` let a
 *  device in one entity read and later rewrite another entity's record by naming its id). */
async function selectRecordForConflictCheck(
  tx: Tx,
  recordId: string,
  legalEntityId: string,
): Promise<RecordForConflict | null> {
  const { rows } = await tx.query<ConflictRow>(
    `SELECT ${CONFLICT_ROW_SELECT}
       FROM attendance_record WHERE id = $1 AND legal_entity_id = $2`,
    [recordId, legalEntityId],
  )
  const row = rows[0]
  return row ? mapConflictRow(row) : null
}

/**
 * `manual_entry`'s own conflict-check read (item 1a) — NOT by id (a CREATE names no
 * existing record), by the same three columns `attendance_record`'s own UNIQUE constraint
 * keys on (`person_id, employment_contract_id, entry_date`, 0301:99): `employment_contract_id`
 * determines `person_id`, so `(contract, entry_date)` alone is exactly the row the UNIQUE
 * index would refuse a second INSERT for.
 */
async function selectExistingRecordForContractDay(
  tx: Tx,
  contractId: string,
  entryDate: string,
  legalEntityId: string,
): Promise<RecordForConflict | null> {
  const { rows } = await tx.query<ConflictRow>(
    `SELECT ${CONFLICT_ROW_SELECT}
       FROM attendance_record
      WHERE employment_contract_id = $1 AND entry_date = $2::date AND legal_entity_id = $3`,
    [contractId, entryDate, legalEntityId],
  )
  const row = rows[0]
  return row ? mapConflictRow(row) : null
}

/**
 * Raises the ONE `sync_conflict` item both conflict paths share — `subject_ref` keyed by the
 * idempotency key (PD-113: one open item per subject, so a resend never raises a second one),
 * `evidence` holding both versions side by side (sync.ts:560-565), and `period` derived from
 * the record's own `entry_date` (item 6 — a `sync_conflict`/`stale_reference_disagreement`
 * item with `period` NULL is invisible to every per-month view of the queue, including
 * phase 5's close).
 */
async function raiseSyncConflictItem(
  tx: Tx,
  device: DeviceInfo,
  existing: RecordForConflict,
  idempotencyKey: string,
  offlineEvidence: Record<string, unknown>,
): Promise<{ id: string }> {
  const sla = await queueItemSlaFor(device.legalEntityCode, 'sync_conflict')
  const items: [QueueItemWrite<'sync_conflict'>] = [
    {
      kind: 'sync_conflict',
      subjectRef: { idempotency_key: idempotencyKey },
      evidence: {
        // PD-337 closes PD-324's debt: the subject stays the idempotency key, but the
        // daily-sheet card cannot recover the conflict's exact day from it, so the writer
        // persists the record day as evidence (`existing.entryDate` is `entry_date::text`
        // — already the 'YYYY-MM-DD' the count predicate compares against).
        entry_date: existing.entryDate,
        offline: offlineEvidence,
        server: {
          version: existing.version,
          updated_at: existing.updatedAt,
          payable_seconds: existing.payableSeconds,
          device_seconds: existing.deviceSeconds,
        },
      },
      personId: existing.personId,
      siteId: existing.siteId,
      departmentId: existing.departmentId,
      legalEntityId: device.legalEntityId,
      period: existing.entryDate.slice(0, 7),
    },
  ]
  await raiseQueueItems(tx, items, () => sla)

  const { rows } = await tx.query<{ id: string }>(
    `SELECT id FROM review_queue_item
      WHERE kind = 'sync_conflict' AND subject_ref ->> 'idempotency_key' = $1
        AND legal_entity_id = $2`,
    [idempotencyKey, device.legalEntityId],
  )
  const row = rows[0]
  if (!row) {
    throw new Error(
      `sync.service: sync_conflict item for idempotency_key ${idempotencyKey} not ` +
        'found after raiseQueueItems — PD-113 promises one open item per subject',
    )
  }
  return { id: row.id }
}

/**
 * §2.15's conflict rule, in full: the version the tablet last saw (`payload.
 * expected_version`) versus the version the row holds NOW. A mismatch means a central edit
 * (one of PD-156's seven watched columns) landed after the slice was cut — the command is
 * NOT applied, and a `sync_conflict` item holds both versions, keyed by the idempotency key
 * (PD-113: one open item per subject, so a bad-connection resend never raises a second one —
 * the resend never reaches this function at all, see `PgSyncService.replayOutbox`).
 */
async function findOrRaiseSyncConflict(
  tx: Tx,
  device: DeviceInfo,
  record: RecordForConflict,
  command: Extract<SyncCommandInput, { kind: 'adjustment' }>,
): Promise<{ id: string }> {
  // BOTH versions, side by side (sync.ts:560-565) — the offline value with its captured
  // instant and the payload it carried, the server value with its updated_at and its own
  // state, filled in by `raiseSyncConflictItem`.
  return raiseSyncConflictItem(tx, device, record, command.idempotency_key, {
    expected_version: command.payload.expected_version,
    captured_at: command.captured_at,
    reference_slice_id: command.reference_slice_id,
    device_client_id: device.id,
    payload: command.payload,
  })
}

/**
 * Item 1a: a SECOND `manual_entry` for a person-day that already has an `attendance_record`
 * is NOT a rejection — it is exactly the conflict §2.15 describes, a person-day edited
 * centrally since the slice was cut, and it gets the SAME treatment as `adjustment`'s
 * version mismatch: a `sync_conflict` item and a `conflict_queued` receipt, applying
 * nothing. There is no `expected_version` on a CREATE, so the evidence carries the payload
 * and the offline capture's own identity instead.
 */
async function raiseManualEntryConflict(
  tx: Tx,
  device: DeviceInfo,
  existing: RecordForConflict,
  command: Extract<SyncCommandInput, { kind: 'manual_entry' }>,
): Promise<{ id: string }> {
  return raiseSyncConflictItem(tx, device, existing, command.idempotency_key, {
    captured_at: command.captured_at,
    reference_slice_id: command.reference_slice_id,
    device_client_id: device.id,
    payload: command.payload,
  })
}

/**
 * The CONTRACT a queue item is filed under, by id and inside the DEVICE's legal entity — the
 * only way a `sync_conflict` about a day with no record can name a person, a site and a
 * department (`review_queue_item`'s own NOT NULLs). Scoped the way `checkManualWrite` scopes
 * its read, so a command naming a foreign contract cannot file an item into another entity's
 * queue by id alone.
 */
async function selectContractForQueueItem(
  tx: Tx,
  contractId: string,
  legalEntityId: string,
): Promise<{ person_id: string; site_id: string; department_id: string | null } | null> {
  const { rows } = await tx.query<{
    person_id: string
    site_id: string
    department_id: string | null
  }>(
    `SELECT person_id, site_id, department_id
       FROM employment_contract
      WHERE id = $1 AND legal_entity_id = $2`,
    [contractId, legalEntityId],
  )
  return rows[0] ?? null
}

/**
 * PD-673 R11's legacy outbox arm: a queued `seconds` capture is PARKED as a `sync_conflict`,
 * and the rest of the batch replays.
 *
 * WHY A CONFLICT AND NOT A REJECTION, which is the whole shape of this decision:
 *   · `rejected` is a PERMANENT verdict on a command the server can never apply, and it burns
 *     the key (PD-283). True of `to_seconds` and of an unimplemented `sheet_sign`; false here.
 *   · a 400 would fail EVERY command in the batch, and one tablet that queued a total on
 *     Monday would then lose Tuesday's captures too. The batch is per-command precisely so
 *     this cannot happen.
 *   · `conflict_queued` says what is actually true: this capture cannot be applied, a human
 *     has to look at it, and the device may stop carrying it. It is also the outcome a
 *     supervisor can RESOLVE — re-capture the day with segments, or accept the queued figure
 *     through T-6 — where a rejection leaves a queue item nothing can be done with.
 *
 * THE SERVER SIDE IS `null` AND THAT IS THE POINT. `raiseSyncConflictItem` fills the item
 * with the record's live values, and here there is no record: this arm writes NOTHING, so
 * there is no version to compare and no hours to show. A fabricated `server` block would be a
 * worse lie than an absent one — a reviewer must be able to see that nothing was compared
 * because nothing existed.
 *
 * THE DAY GATES ALREADY RAN, so the contract is expected to exist and to carry a department
 * (PD-309 excludes department-less contracts from the slice a tablet could capture from).
 * A contract that does not resolve anyway is a command that can never be filed under anybody,
 * and that is `SyncCommandRejected`'s own case — a per-command `rejected` receipt, never a
 * batch failure.
 */
async function parkLegacySecondsCommand(
  tx: Tx,
  device: DeviceInfo,
  command: Extract<SyncCommandInput, { kind: 'manual_entry' }>,
): Promise<{ id: string }> {
  const contract = await selectContractForQueueItem(
    tx,
    command.payload.contract_id,
    device.legalEntityId,
  )
  if (!contract) {
    throw new SyncCommandRejected(
      `employment contract ${command.payload.contract_id} does not exist — a legacy seconds ` +
        'capture cannot be parked against a day belonging to nobody',
    )
  }

  const sla = await queueItemSlaFor(device.legalEntityCode, 'sync_conflict')
  const items: [QueueItemWrite<'sync_conflict'>] = [
    {
      kind: 'sync_conflict',
      // PD-113, unchanged: one open item per subject, so a resend raises no second one — and
      // a resend never reaches here anyway, `replayOutbox` answers it `duplicate`.
      subjectRef: { idempotency_key: command.idempotency_key },
      evidence: {
        // PD-337's day, so the daily-sheet card can name the day this item is about.
        entry_date: command.payload.entry_date,
        offline: {
          captured_at: command.captured_at,
          reference_slice_id: command.reference_slice_id,
          device_client_id: device.id,
          payload: command.payload,
        },
        // NOTHING WAS WRITTEN, SO NOTHING WAS COMPARED — and no record existed to compare
        // against. The arms are `null` rather than a zeroed record on purpose.
        server: { version: null, updated_at: null, payable_seconds: null, device_seconds: null },
        // The one line a reviewer needs, and the reason this is not an ordinary sync_conflict.
        parked_because: 'legacy_seconds_arm',
        parked_reason_ar: 'أمر قديم بإجمالي ساعات فقط — لا يحدّد وقت الحضور؛ أعد الإدخال بأوقات الدخول والخروج',
        parked_reason_en:
          'queued before the segment model: a total cannot say WHEN. Re-capture this day with ' +
          'in/out times (or accept a queued figure through T-6).',
      },
      personId: contract.person_id,
      siteId: contract.site_id,
      departmentId: contract.department_id,
      legalEntityId: device.legalEntityId,
      // item 6, the same derivation the other two conflict paths use: a `sync_conflict` with a
      // null period is invisible to every per-month view of the queue, including phase 5's close.
      period: command.payload.entry_date.slice(0, 7),
    },
  ]
  await raiseQueueItems(tx, items, () => sla)

  const { rows } = await tx.query<{ id: string }>(
    `SELECT id FROM review_queue_item
      WHERE kind = 'sync_conflict' AND subject_ref ->> 'idempotency_key' = $1
        AND legal_entity_id = $2`,
    [command.idempotency_key, device.legalEntityId],
  )
  const row = rows[0]
  if (!row) {
    throw new Error(
      `sync.service: sync_conflict item for idempotency_key ${command.idempotency_key} not ` +
        'found after raiseQueueItems — PD-113 promises one open item per subject',
    )
  }
  return { id: row.id }
}

/* --------------------------------------------------------------------- manual_entry */

async function processManualEntry(
  command: Extract<SyncCommandInput, { kind: 'manual_entry' }>,
  device: DeviceInfo,
  ctx: WriteContext,
  scope: ScopeContext,
): Promise<SyncOutboxResult> {
  return inTransaction(async (tx) => {
    const slice = await selectIssuedSlice(
      tx,
      command.reference_slice_id,
      device.id,
      device.legalEntityId,
    )
    const sliceGeneratedAt = slice.generatedAt
    // PD-182, WIDENED BY ONE TERM IN PD-673 R11. Age is the first question and still the
    // ordinary one, but a slice written under an older HASH RULE is not re-validatable at any
    // age: version 1 carried a total per day and no segments, so a capture taken against it
    // was decided against a shorter answer than this build compares, and a fresh-looking
    // timestamp says nothing about that. Treating it as «must refresh» is the conservative
    // honest option the lane chose (`sync-support.ts`'s own comment says why it is not
    // «equal»): the capture still applies, PD-182's re-walk below runs against the
    // authoritative roster, and a disagreement is queued instead of being absorbed.
    const staleReference =
      isStale(command.captured_at, sliceGeneratedAt, device.stalenessWindowDays) ||
      !sliceHashIsCurrent(slice.rosterVersionHash)

    const interval = command.payload.in_at !== undefined && command.payload.out_at !== undefined
      ? { in_at: command.payload.in_at, out_at: command.payload.out_at }
      : undefined
    const verdicts = await checkManualWrite(tx, scope, {
      contract_id: command.payload.contract_id,
      entry_date: command.payload.entry_date,
      mode: 'create',
      interval,
      seconds: command.payload.seconds?.seconds,
      reason_code_id: command.payload.reason_code_id,
      note: command.payload.note,
      accepted_suggestion: command.payload.accepted_suggestion,
      stale_reference: staleReference,
    })
    const firstRefusal = verdicts[0]
    const conflictReceipt = async (existing: RecordForConflict): Promise<SyncOutboxResult> => {
      const item = await raiseManualEntryConflict(tx, device, existing, command)
      const receipt = await insertReceipt(tx, {
        idempotencyKey: command.idempotency_key,
        deviceClientId: device.id,
        commandKind: 'manual_entry',
        applied: false,
        result: 'conflict_queued',
        attendanceRecordId: null,
        dailySheetId: null,
        conflictQueueItemId: item.id,
        capturedAt: command.captured_at,
        referenceSliceId: command.reference_slice_id,
        rejectionReason: null,
      })
      return replyFromReceipt(receipt)
    }
    if (firstRefusal?.code === DOMAIN_ERROR_CODES.AttendanceRecordExists) {
      const existing = await selectExistingRecordForContractDay(
        tx,
        command.payload.contract_id,
        command.payload.entry_date,
        device.legalEntityId,
      )
      if (existing) return conflictReceipt(existing)
    }
    if (firstRefusal) throw new SyncCommandRejected(manualWriteRefusalText(firstRefusal))

    // PD-673 R11 / §14 (`POST /attendance/manual`: the online `seconds` arm is removed; the
    // outbox retains its legacy parse arm and parks it as `sync_conflict`). Parked HERE, after
    // the day gates and before any write, for two reasons that are the same reason:
    //   · a closed month is still `rejected` (RE-012 pins it) — that refusal is about the DAY,
    //     and a queue item for a day nobody may write would be a task with no possible finish;
    //   · a day that already holds a record is still the item-1a conflict above — again about
    //     the DAY, and §2.15's answer to it is the conflict, not a second opinion about the
    //     payload.
    // Compatibility read only: an older offline tablet may still have a `seconds` command.
    // Keep parsing it so `parkLegacySecondsCommand` records `sync_conflict`; never apply the
    // total as attendance, and let later commands in the batch keep replaying.
    //
    // Every command with `seconds` is parked, including one that also carries segments. The
    // online schema rejects that combination; sync preserves old envelope parsing and asks for
    // a human decision instead of choosing which of two attendance claims to apply.
    //
    // A from-to payload says WHEN and is normalized to one segment by the ordinary write path.
    if (command.payload.seconds !== undefined) {
      const item = await parkLegacySecondsCommand(tx, device, command)
      const receipt = await insertReceipt(tx, {
        idempotencyKey: command.idempotency_key,
        deviceClientId: device.id,
        commandKind: 'manual_entry',
        // `sync_outbox_receipt_conflict_applied_nothing` (0305:198-199), by the same
        // reasoning the other two conflict paths use: `applied_at` and `attendance_record_id`
        // both stay null, and the tablet is told to stop carrying the command.
        applied: false,
        result: 'conflict_queued',
        attendanceRecordId: null,
        dailySheetId: null,
        conflictQueueItemId: item.id,
        capturedAt: command.captured_at,
        referenceSliceId: command.reference_slice_id,
        rejectionReason: null,
      })
      return replyFromReceipt(receipt)
    }

    const offline: OfflineCaptureContext = {
      channel: 'offline',
      deviceClientId: device.id,
      legalEntityId: device.legalEntityId,
      referenceSliceId: command.reference_slice_id,
      capturedAt: command.captured_at,
      staleReference,
    }
    // The manual POST and a tablet replay can both observe a shell before either revives it.
    // The shell row lock serializes their writes, but the loser can wake after the winner has
    // cleared the shell flag and attempt the unique contract-day INSERT. Recover only that
    // expected 23505 with a savepoint, then emit the same conflict_queued receipt as the
    // ordinary pre-existing-record path. A different 23505 with no winning record still fails.
    await tx.query('SAVEPOINT sync_manual_entry_shell_race')
    let applied: Awaited<ReturnType<typeof applyOfflineManualEntry>>
    try {
      applied = await applyOfflineManualEntry(command.payload, offline, ctx)
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === '23505') {
        await tx.query('ROLLBACK TO SAVEPOINT sync_manual_entry_shell_race')
        const winner = await selectExistingRecordForContractDay(
          tx,
          command.payload.contract_id,
          command.payload.entry_date,
          device.legalEntityId,
        )
        if (winner) return conflictReceipt(winner)
      }
      throw error
    }
    await tx.query('RELEASE SAVEPOINT sync_manual_entry_shell_race')

    // PD-182, AS WIDENED BY PD-673 R11: the gate is the SLICE'S AGE, never a comparison of
    // two `roster_version_hash` values — nothing on the server produces a second hash to
    // compare against, so there is no equality to test and a fresh capture is never
    // re-validated. The one addition is the HASH RULE'S VERSION, which is not a comparison
    // but a statement about what the device was shown: a version-1 slice carried a total per
    // day and no segments, so a capture decided against it is re-validated whatever its age.
    //
    // WHAT IS COMPARED, PD-673 R5: the SUGGESTION the device was shown against the suggestion
    // the roster gives now. `suggested_seconds` is that answer for the deprecated total arm
    // and for every slice written before R11, so it is the pair this comparison reads; the
    // SEGMENT answer is compared where the server itself holds both sides — the online create
    // (`manual-entry.service.ts`'s `segmentsEqualFreshSuggestion`, the accepted-suggestion
    // rule §2.10 names), which a queued segment capture now goes through rather than past.
    //
    // ITEM 4 (review round): nullness is an ANSWER, not an absence. `cached` and `fresh`
    // are both `number | null` — a rest day the device cached (`suggested_seconds: null`)
    // that has since become a work day (`fresh` a real number) is EXACTLY the disagreement
    // this walk exists to catch, and the direction that matters most: hours appearing from
    // nowhere. The old guard treated `cached === null` as "nothing to compare against" and
    // skipped the walk entirely, silently absorbing that roster change. Comparing `fresh
    // !== cached` on both `number | null` sides means agreement (both null — a rest day
    // that is STILL a rest day) still queues nothing, and disagreement in EITHER direction
    // queues exactly once.
    if (staleReference) {
      const cached = command.payload.suggested_seconds?.seconds ?? null
      const fresh = await suggestedSeconds(command.payload.contract_id, command.payload.entry_date, tx)
      if (fresh !== cached) {
        const sla = await queueItemSlaFor(device.legalEntityCode, 'stale_reference_disagreement')
        const items: [QueueItemWrite<'stale_reference_disagreement'>] = [
          {
            kind: 'stale_reference_disagreement',
            subjectRef: { attendance_record_id: applied.recordId },
            evidence: {
              cached_suggested_seconds: cached,
              fresh_suggested_seconds: fresh,
              contract_id: command.payload.contract_id,
              entry_date: command.payload.entry_date,
              reference_slice_id: command.reference_slice_id,
              // WHY THIS ITEM EXISTS, in the two numbers a reviewer needs: the version the
              // device captured against and the rule this build writes. `null` is the
              // pre-version hash, which is why a capture on it was re-validated at all.
              reference_slice_roster_version: rosterHashVersion(slice.rosterVersionHash),
              slice_generated_at: sliceGeneratedAt,
              captured_at: command.captured_at,
            },
            personId: applied.personId,
            siteId: applied.siteId,
            departmentId: applied.departmentId,
            legalEntityId: device.legalEntityId,
            // Item 6: derived from the command's own entry_date, one-liner, the same idiom
            // `pairing.service.ts` already uses — without it the item is invisible to every
            // per-month view of the queue, including phase 5's close.
            period: command.payload.entry_date.slice(0, 7),
          },
        ]
        await raiseQueueItems(tx, items, () => sla)
      }
    }

    const receipt = await insertReceipt(tx, {
      idempotencyKey: command.idempotency_key,
      deviceClientId: device.id,
      commandKind: 'manual_entry',
      applied: true,
      result: 'applied',
      attendanceRecordId: applied.recordId,
      dailySheetId: null,
      conflictQueueItemId: null,
      capturedAt: command.captured_at,
      referenceSliceId: command.reference_slice_id,
      rejectionReason: null,
    })
    return replyFromReceipt(receipt)
  })
}

/* ---------------------------------------------------------------------- adjustment */

async function processAdjustment(
  command: Extract<SyncCommandInput, { kind: 'adjustment' }>,
  device: DeviceInfo,
  ctx: WriteContext,
  scope: ScopeContext,
): Promise<SyncOutboxResult> {
  return inTransaction(async (tx) => {
    const record = await selectRecordForConflictCheck(
      tx,
      command.attendance_record_id,
      device.legalEntityId,
    )
    if (!record) {
      throw new NotFoundException(`attendance_record ${command.attendance_record_id} does not exist`)
    }

    const { rows: writeRows } = await tx.query<{ employment_contract_id: string; entry_date: string }>(
      `SELECT employment_contract_id, entry_date::text AS entry_date
         FROM attendance_record WHERE id = $1 AND legal_entity_id = $2`,
      [command.attendance_record_id, device.legalEntityId],
    )
    const writeRecord = writeRows[0]
    if (!writeRecord) throw new NotFoundException(`attendance_record ${command.attendance_record_id} does not exist`)
    const interval = command.payload.in_at !== undefined && command.payload.out_at !== undefined
      ? { in_at: command.payload.in_at, out_at: command.payload.out_at }
      : undefined
    const verdicts = await checkManualWrite(tx, scope, {
      contract_id: writeRecord.employment_contract_id,
      entry_date: writeRecord.entry_date,
      mode: 'adjust',
      record_id: command.attendance_record_id,
      interval,
      reason_code_id: command.payload.reason_code_id,
      note: command.payload.note,
    })
    const firstRefusal = verdicts[0]
    if (firstRefusal) throw new SyncCommandRejected(manualWriteRefusalText(firstRefusal))

    if (record.version !== command.payload.expected_version) {
      const item = await findOrRaiseSyncConflict(tx, device, record, command)
      // sync_outbox_receipt_conflict_applied_nothing (0305:198-199): applied_at and
      // attendance_record_id BOTH stay null. Nothing about the record moves.
      const receipt = await insertReceipt(tx, {
        idempotencyKey: command.idempotency_key,
        deviceClientId: device.id,
        commandKind: 'adjustment',
        applied: false,
        result: 'conflict_queued',
        attendanceRecordId: null,
        dailySheetId: null,
        conflictQueueItemId: item.id,
        capturedAt: command.captured_at,
        referenceSliceId: command.reference_slice_id,
        rejectionReason: null,
      })
      return replyFromReceipt(receipt)
    }

    // ITEM 1c — the first of the two ENUMERATED deterministic refusals (see the module
    // header and `SyncCommandRejected` below), checked ONLY AFTER the version check above:
    // `sync-conflict-never-lww.spec.ts` sends a `to_seconds` adjustment whose `expected_
    // version` is ALREADY stale, and that command must still come back `conflict_queued`,
    // never `rejected` — a version mismatch is decided first regardless of payload shape,
    // exactly as it was before this rework (offline-capture.ts's own throw used to sit
    // AFTER this same version check, deep inside `applyOfflineAdjustment`, for the same
    // reason). Checked from the PAYLOAD SHAPE alone — never from catching
    // `applyOfflineAdjustment`'s own internal throw, which stays exactly as it was (kept as
    // a defense-in-depth guard for a future direct caller, e.g. P3-T11's online
    // `GridService.adjust` — see offline-capture.ts's own updated header, item 7b). A
    // `to_seconds` correction is a payable-target write, and moving `payable_seconds`
    // outside the payable layer is refused by `attendance_payable_only_by_layer()` (0301)
    // unconditionally — this can never be a transient failure, only a shape the server does
    // not implement yet (P3-T08).
    if (command.payload.to_seconds !== undefined) {
      throw new SyncCommandRejected(
        'a payable-target correction (to_seconds) was queued before the segment model — ' +
          'payable_seconds moves only through the payable layer ' +
          '(attendance_payable_only_by_layer, 0301), and a total cannot say WHEN. Resend as a ' +
          'from-to correction (in_at/out_at) or an adjustment on ' +
          'POST /attendance/{id}/adjustments instead.',
      )
    }
    // PD-673 R8 retires `correction` for new rows, so a queued one is refused here rather
    // than written: a correction of WHAT HAPPENED is a segment change (R8), and this route
    // re-times a day. Same per-command `rejected` receipt as the arm above, never a
    // batch-level 400 — that is why `adjustRecordSyncSchema` still parses the shape.
    if (command.payload.kind === 'correction') {
      throw new SyncCommandRejected(
        "kind 'correction' was retired by PD-673 R8 — a correction of what happened is a " +
          'segment change. Resend as a from-to correction (in_at/out_at) instead.',
      )
    }

    const offline: OfflineCaptureContext = {
      channel: 'offline',
      deviceClientId: device.id,
      legalEntityId: device.legalEntityId,
      referenceSliceId: command.reference_slice_id,
      capturedAt: command.captured_at,
      // An adjustment corrects an EXISTING record; staleness is a manual_entry-only concept
      // tied to CREATING one against a cached slice (PD-181/182 are both about the record's
      // own creation). Nothing here reads this field.
      staleReference: false,
    }
    // The two refusals above are the ONLY way to reach this line, so the retired
    // payable-target arm is destructured away rather than passed down. The cast is the
    // price of `adjustRecordSyncSchema` accepting the arm (so a pre-cut-over command gets
    // its own receipt instead of failing the batch); the runtime narrowing is the guards.
    const { to_seconds: _retiredPayableTarget, ...payload } = command.payload
    const applied = await applyOfflineAdjustment(
      command.attendance_record_id,
      payload as AdjustRecordInput,
      offline,
      ctx,
    )

    const receipt = await insertReceipt(tx, {
      idempotencyKey: command.idempotency_key,
      deviceClientId: device.id,
      commandKind: 'adjustment',
      applied: true,
      result: 'applied',
      attendanceRecordId: applied.recordId,
      dailySheetId: null,
      conflictQueueItemId: null,
      capturedAt: command.captured_at,
      referenceSliceId: command.reference_slice_id,
      rejectionReason: null,
    })
    return replyFromReceipt(receipt)
  })
}

/* -------------------------------------------------------------------------- sheet_sign */

/**
 * PD-323 b / PD-326's offline half — the OTHER act that may create a `daily_sheet` (list's
 * creating READ, `daily-sheet.service.ts`, is the first). The slice is validated FIRST, the
 * same way `processManualEntry`/`processAdjustment` validate it (`selectIssuedSlice`,
 * uncaught — a batch-level 404, not a `rejected` receipt). The department is then resolved
 * under the DEVICE's legal entity (never the session's `ScopeContext`, which
 * `dispatchCommand` does not carry at all) — an unknown or foreign department reads exactly
 * the same way, `SyncCommandRejected`, nothing written. Once resolved, the row is
 * created-or-found by `(department_id, sheet_date)` and locked, then `signDailySheetRow`
 * (`daily-sheet.service.ts`) is the SAME signer the online route calls — one signer, two
 * doors. Its two refusal classes are domain facts read successfully this transaction (a
 * status, an absent account), never a failure to read one, so turning them into a permanent
 * `rejected` receipt does not risk receipting a transient failure — the property item 1c's
 * `SyncCommandRejected` exists to protect.
 */
async function processSheetSign(
  command: Extract<SyncCommandInput, { kind: 'sheet_sign' }>,
  device: DeviceInfo,
  ctx: WriteContext,
): Promise<SyncOutboxResult> {
  // Match the online signer: pending classification must be materialized before readiness
  // evaluates this day. Validate the device slice and department first so an invalid offline
  // command cannot drain work for a target it was not issued to address.
  await inTransaction(async (tx) => {
    await selectIssuedSlice(tx, command.reference_slice_id, device.id, device.legalEntityId)
    const { rows: departmentRows } = await tx.query<{ id: string }>(
      'SELECT id FROM department WHERE id = $1 AND legal_entity_id = $2',
      [command.department_id, device.legalEntityId],
    )
    if (!departmentRows[0]) {
      throw new SyncCommandRejected(`department ${command.department_id} does not exist`)
    }
  })
  await drainClassificationRequestsForDailySheet({
    legalEntityId: device.legalEntityId,
    departmentId: command.department_id,
    date: command.sheet_date,
  })

  return inTransaction(async (tx) => {
    // The slice is a CLAIM the server checks the SAME way for every command kind
    // (`processManualEntry`/`processAdjustment`'s own `selectIssuedSlice`): an unknown
    // `reference_slice_id`, or one issued to a DIFFERENT device, throws `NotFoundException`
    // here — UNCAUGHT (the catch below recognises only the two signing refusals), so it
    // propagates past `dispatchCommand` and out of `replayOutbox`'s loop entirely, answering
    // 404 for the WHOLE batch exactly as the siblings do. Checked FIRST: without this, an
    // unknown slice id reached `insertReceipt` below and failed on the FK instead (a 500),
    // and a slice issued to another device was silently accepted — «the client does not get
    // to assert its own freshness by naming a slice it was never given» applies here too.
    await selectIssuedSlice(tx, command.reference_slice_id, device.id, device.legalEntityId)

    const { rows: departmentRows } = await tx.query<{ id: string; site_id: string }>(
      'SELECT id, site_id FROM department WHERE id = $1 AND legal_entity_id = $2',
      [command.department_id, device.legalEntityId],
    )
    const department = departmentRows[0]
    if (!department) {
      throw new SyncCommandRejected(`department ${command.department_id} does not exist`)
    }

    await tx.query(
      `INSERT INTO daily_sheet (id, legal_entity_id, site_id, department_id, sheet_date, status)
       VALUES ($1, $2, $3, $4, $5::date, 'open')
       ON CONFLICT (department_id, sheet_date) DO NOTHING`,
      [ulid(), device.legalEntityId, department.site_id, command.department_id, command.sheet_date],
    )
    const { rows: sheetRows } = await tx.query<DailySheetDbRow>(
      `SELECT id, legal_entity_id, site_id, department_id, sheet_date::text AS sheet_date,
              template_id, status, supervisor_signed_by, supervisor_signed_at,
              client_signed_by, client_signed_at, document_key, note, created_at, updated_at
         FROM daily_sheet WHERE department_id = $1 AND sheet_date = $2::date FOR UPDATE`,
      [command.department_id, command.sheet_date],
    )
    const sheet = sheetRows[0]
    if (!sheet) {
      throw new Error(
        `processSheetSign: daily_sheet (${command.department_id}, ${command.sheet_date}) ` +
          'missing immediately after INSERT … ON CONFLICT DO NOTHING',
      )
    }

    try {
      const { row: after, readiness } = await signDailySheetRow(
        tx,
        sheet,
        command.payload,
        command.captured_at,
        device.legalEntityId,
        ctx,
      )
      const { rows: recordRows } = await tx.query<{ id: string }>(
        `SELECT id FROM attendance_record
          WHERE legal_entity_id = $1 AND department_id = $2 AND entry_date = $3::date`,
        [after.legal_entity_id, after.department_id, after.sheet_date],
      )
      await dailySheetSignedHooks.run({
        legalEntityId: after.legal_entity_id,
        dailySheetId: after.id,
        departmentId: after.department_id,
        entryDate: after.sheet_date,
        attendanceRecordIds: recordRows.map((row) => row.id),
        route: command.payload.route ?? [],
        actor: ctx,
        tx,
        readiness,
      })
      const receipt = await insertReceipt(tx, {
        idempotencyKey: command.idempotency_key,
        deviceClientId: device.id,
        commandKind: 'sheet_sign',
        applied: true,
        result: 'applied',
        attendanceRecordId: null,
        dailySheetId: after.id,
        conflictQueueItemId: null,
        capturedAt: command.captured_at,
        referenceSliceId: command.reference_slice_id,
        rejectionReason: null,
      })
      return replyFromReceipt(receipt)
    } catch (error) {
      if (error instanceof DailySheetAlreadySignedRefusal) {
        throw new SyncCommandRejected(`daily_sheet ${sheet.id} is already ${error.details.status}`)
      }
      if (error instanceof UnknownSignerRefusal) {
        throw new SyncCommandRejected(
          `signed_by ${error.signedBy} does not name an active staff user_account in this legal entity`,
        )
      }
      // PD-651: workflow refusals are deterministic command outcomes; roll back the
      // signature and instance, then write a per-command rejected receipt so later
      // offline commands in this batch still replay.
      if (error instanceof DomainError) {
        throw new SyncCommandRejected(
          `${error.code}: ${error.messageAr}`,
          error.code === DOMAIN_ERROR_CODES.DailySheetNotReady
            ? { code: 'DailySheetNotReady', details: error.details as SyncOutboxRejectionDetails['details'] }
            : null,
        )
      }
      throw error
    }
  })
}

/* --------------------------------------------------------------------------- dispatch */

/**
 * Item 1c's ENUMERATED SET, in full — thrown ONLY from a condition DECIDED (never merely
 * attempted) this transaction, so it can never fire on a transient failure:
 *
 *   1. `processAdjustment` — a `to_seconds` (payable-target) correction. Deterministic:
 *      `command.payload.to_seconds !== undefined` is a pure shape check, no I/O at all.
 *   2. `processSheetSign` (PD-326/PD-683) — an unknown/foreign department (a successfully-
 *      answered scoped read that found no row), an already-signed sheet, an unresolvable
 *      `signed_by` (`DailySheetAlreadySignedRefusal`/`UnknownSignerRefusal`), or an
 *      unready department-day (`DailySheetNotReady`, whose blockers are kept on the receipt).
 *      Each is a domain fact this transaction's own reads answered definitely; a pool timeout
 *      or a deadlock during one of those reads throws a plain pg error instead, caught by none
 *      of this, and 500s exactly like every other transient failure below.
 *
 * `replayOutbox`'s loop catches ONLY `instanceof SyncCommandRejected` around the dispatch
 * call — a pool timeout, a deadlock, a serialisation failure or a statement timeout throws
 * a plain `Error`/pg error instead and propagates untouched, 500ing the request so the
 * tablet retries, exactly as today. Not exported: every throw site lives in this file or in
 * `daily-sheet.service.ts`'s shared signer, caught here before it can escape as one.
 */
class SyncCommandRejected extends Error {
  constructor(
    public readonly rejectionReason: string,
    public readonly rejectionDetails: SyncOutboxRejectionDetails | null = null,
  ) {
    super(rejectionReason)
    this.name = 'SyncCommandRejected'
  }
}

/**
 * PD-210/PD-211/PD-283/PD-322: the route door admits a session holding EITHER `attendance.
 * attendance_record.manage` or `attendance.adjustment.create` (`sync.controller.ts`'s own
 * header), exactly the flip/paste pattern (`flip.controller.ts:44-52`, `paste.controller.ts:
 * 81-94`) — an OR at the door, an AND per command. `manual_entry` is a CAPTURE
 * (`manage`, T-10's own code); `adjustment` is the from-to correction PUT `/attendance/{id}`
 * would demand online (`adjustment.create`, PD-210). `sheet_sign` demands `manage` ALONE
 * (PD-322 — the same code the ONLINE sign is gated on; `attendance.signed_sheet.read` reads
 * and prints but never signs, online or off), so an `adjustment.create`-only session is
 * refused as a WHOLE by the pre-scan below before any command in the batch is dispatched.
 */
function requiredPermissionCodeFor(kind: SyncCommandKind): string {
  switch (kind) {
    case 'manual_entry':
      return 'attendance.attendance_record.manage'
    case 'adjustment':
      return 'attendance.adjustment.create'
    case 'sheet_sign':
      return 'attendance.attendance_record.manage'
    default: {
      const exhaustive: never = kind
      throw new Error(`sync.service: unrecognised command kind ${JSON.stringify(exhaustive)}`)
    }
  }
}

/** The SAME `PermissionDenied` shape `PermissionGuard` raises (`permission.guard.ts`'s own
 *  private class) — copied rather than imported, CONVENTIONS §1: module boundaries go
 *  through each module's own `index.ts`, and the guard exports neither the class nor a
 *  standalone check function. Matches `paste.controller.ts`'s and `flip.controller.ts`'s own
 *  copies of the same shape, byte for byte. */
function requirePermission(auth: AuthService, ctx: ScopeContext, code: string): void {
  if (auth.can(ctx.principal, code)) return
  throw new DomainError({
    code: DOMAIN_ERROR_CODES.PermissionDenied,
    status: 403,
    messageAr: 'ليست لديك صلاحية لهذا الإجراء',
    messageEn: `this action requires one of: ${code}`,
    details: { required: [code] },
  })
}

/**
 * PD-283: the whole batch is PRE-SCANNED for a permission gap — before ANY command is
 * dispatched and before any write. Walks every command in `input.commands` order; a command
 * whose `idempotency_key` already has a receipt is an idempotent replay and is answered by
 * that receipt (PD-178), never re-checked here. For every other command, `requiredPermission
 * CodeFor` names the code it needs and `requirePermission` throws the SAME 403 the route
 * door would have, the FIRST time a command names a code the session lacks — no receipt is
 * written for that command or any other in the batch (item 1c's `SyncCommandRejected`/
 * `writeRejectedReceipt` path is reserved for shape-decidable refusals, `:723-742`; a grant
 * is neither shape-derived nor immutable, and receipting a permission refusal would burn the
 * command's write-once key, PD-283, `sync.controller.ts`'s own header).
 */
async function permissionPreScan(
  commands: readonly SyncCommandInput[],
  scope: ScopeContext,
  auth: AuthService,
): Promise<void> {
  for (const command of commands) {
    const existing = await findExistingReceipt(command.idempotency_key, scope)
    if (existing) continue
    requirePermission(auth, scope, requiredPermissionCodeFor(command.kind))
  }
}

function dispatchCommand(
  command: SyncCommandInput,
  device: DeviceInfo,
  ctx: WriteContext,
  scope: ScopeContext,
): Promise<SyncOutboxResult> {
  switch (command.kind) {
    case 'manual_entry':
      return processManualEntry(command, device, ctx, scope)
    case 'adjustment':
      return processAdjustment(command, device, ctx, scope)
    case 'sheet_sign':
      return processSheetSign(command, device, ctx)
    default: {
      const exhaustive: never = command
      throw new Error(`sync.service: unrecognised command kind ${JSON.stringify(exhaustive)}`)
    }
  }
}

/**
 * Item 1c: writes the `rejected` receipt for an enumerated deterministic
 * refusals. A FRESH transaction — the failed command's own has already rolled back
 * (`withTransaction`'s own catch: ROLLBACK, release, rethrow) by the time `dispatchCommand`'s
 * rejection reaches the loop, so `inTransaction` here opens a brand new one rather than
 * joining a dead one. `applied_at`, `attendance_record_id` and `conflict_queue_item_id` all
 * stay null (item 1b): a rejection applies nothing and settles nothing.
 */
async function writeRejectedReceipt(
  command: SyncCommandInput,
  device: DeviceInfo,
  reason: string,
  rejectionDetails: SyncOutboxRejectionDetails | null = null,
): Promise<SyncOutboxResult> {
  const receipt = await inTransaction((tx) =>
    insertReceipt(tx, {
      idempotencyKey: command.idempotency_key,
      deviceClientId: device.id,
      commandKind: command.kind,
      applied: false,
      result: 'rejected',
      attendanceRecordId: null,
      dailySheetId: null,
      conflictQueueItemId: null,
      capturedAt: command.captured_at,
      referenceSliceId: command.reference_slice_id,
      rejectionReason: reason,
      rejectionDetails,
    }),
  )
  return replyFromReceipt(receipt)
}

/* ------------------------------------------------------------------ the reference slice */

/**
 * `GET /sync/reference-data` (§2.15:414, §4:469; P3-T26, PD-305/PD-306; PD-445 for
 * enrolment). Every request cuts a FRESH slice: one `sync_reference_slice` row
 * (`issued_to` null only when the query carries no device id — PD-445) and one
 * `stored_object` in bucket `sync-slices` holding the five collections as JSON, so a
 * tablet can later be handed exactly the bytes it was handed before (sync.ts:96-100). No
 * re-serve of an earlier slice this phase — the query offers no way to ask for one, and a
 * row per request is what makes `reference_slice_id` on a command name one fixed thing.
 *
 * NOTHING IS WRITTEN before the site (and department, when given) checks pass, NOR before
 * the device check when `device_client_id` is present (PD-445 — `enrolSliceDevice`, a
 * THIRD by-id check run the same way): the route WRITES a row naming the site (and,
 * when given, upserts a row naming the device), so a site the caller cannot see, a
 * department outside the named site, a device id in another entity, or a retired device
 * is a refusal in the envelope, never an empty 200 or a 409 that wrote something
 * (PD-305; unlike `suggest`, which is a pure query filter and answers empty).
 */

/** `yyyy-MM-dd` plus n days, as a business date. `rostering/generator/cycle.ts:78`'s own
 *  `addDays` is not exported through `operations/rostering/index.ts`, and CONVENTIONS §1
 *  lets nothing reach into that module's internals — so the two lines live here. */
function addBusinessDays(date: string, days: number): string {
  const at = new Date(`${date}T00:00:00Z`)
  at.setUTCDate(at.getUTCDate() + days)
  return at.toISOString().slice(0, 10)
}

async function loadSliceSite(siteId: string, ctx: ScopeContext): Promise<{ id: string }> {
  const query = scopedByLegalEntity(
    { text: 'SELECT s.id FROM site s WHERE s.id = $1', values: [siteId] },
    ctx,
    's.legal_entity_id',
  )
  const { rows } = await appPool().query<{ id: string }>(query.text, query.values)
  const row = rows[0]
  // A FOREIGN site reads exactly like a missing one (PD-305): the scoped read returns no
  // row either way, and the 404 must not leak the difference. Same shape `loadDevice`
  // uses above.
  if (!row) throw new NotFoundException(`site ${siteId} does not exist`)
  return row
}

async function loadSliceDepartment(
  departmentId: string,
  siteId: string,
  ctx: ScopeContext,
): Promise<{ id: string }> {
  const query = scopedByLegalEntity(
    {
      text: 'SELECT d.id, d.site_id FROM department d WHERE d.id = $1',
      values: [departmentId],
    },
    ctx,
    'd.legal_entity_id',
  )
  const { rows } = await appPool().query<{ id: string; site_id: string }>(query.text, query.values)
  const row = rows[0]
  // A department outside the named site is the same 404 as one nobody has (PD-305) —
  // thrown, like the site's own check, BEFORE anything is written.
  if (!row || row.site_id !== siteId) {
    throw new NotFoundException(`department ${departmentId} does not exist`)
  }
  return row
}

/**
 * PD-445: the tablet enrols on first contact. Unlike `loadSliceSite`/`loadSliceDepartment`,
 * the SELECT below is deliberately NOT entity-scoped — the tenancy probe (CASE 3 of
 * `sync-enrolment.spec.ts`) needs to know whether the id exists in ANOTHER legal entity, and
 * a scoped read would return no row either way, which would upsert this entity's site onto a
 * tablet another entity already owns. An id in another entity is 404 in the envelope (never
 * 403 — a 403 would leak that the id exists somewhere); a retired id (INV-10: retired, never
 * deleted) is 409 `DeviceRetired` so a tablet cannot quietly re-enrol itself by refreshing.
 * Both throw BEFORE the upsert, and the upsert itself runs before the slice's object-store
 * write (PD-305 — see the section comment above `referenceSlice`).
 */
async function enrolSliceDevice(
  deviceClientId: string,
  label: string | undefined,
  siteId: string,
  departmentId: string | null,
  ctx: ScopeContext,
): Promise<void> {
  const { rows } = await appPool().query<{ legal_entity_id: string; retired_at: string | null; label: string }>(
    'SELECT legal_entity_id, retired_at, label FROM sync_device_client WHERE id = $1',
    [deviceClientId],
  )
  const existing = rows[0]
  if (existing) {
    if (existing.legal_entity_id !== ctx.principal.legalEntityId) {
      throw new NotFoundException(`sync_device_client ${deviceClientId} does not exist`)
    }
    if (existing.retired_at !== null) {
      const deviceLabel = existing.label !== deviceClientId ? existing.label : 'المسجّل'
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.DeviceRetired,
        status: 409,
        messageAr: `الجهاز اللوحي ${deviceLabel} متقاعد ولا يمكن أن يُسجِّل نفسه من جديد`,
        messageEn: `the tablet ${deviceLabel} is retired and cannot re-enrol itself`,
        details: { device_client_id: deviceClientId, retired_at: existing.retired_at },
      })
    }
  }
  // INSERT on first contact, UPDATE on every later one — one row per tablet, ever
  // (`enrolled_at` is never touched again). `label` keeps the enrolled value when a later
  // contact omits it (CASE 2); `$5` seeds the INSERT's label with the query's label or, when
  // none is given, the id itself, so `label` (NOT NULL, 0305:112) is never empty.
  await appPool().query(
    `INSERT INTO sync_device_client (id, legal_entity_id, site_id, department_id, label, last_seen_at)
     VALUES ($1, $2, $3, $4, $5, now())
     ON CONFLICT (id) DO UPDATE
       SET site_id = EXCLUDED.site_id,
           department_id = EXCLUDED.department_id,
           last_seen_at = now(),
           label = COALESCE($6, sync_device_client.label)`,
    [
      deviceClientId,
      ctx.principal.legalEntityId,
      siteId,
      departmentId,
      label ?? deviceClientId,
      label ?? null,
    ],
  )
}

type SliceContractDbRow = {
  employment_contract_id: string
  person_id: string
  department_id: string
  site_id: string
  attendance_type: AttendanceType
  person_name_ar: string
  job_no: string
  job_title_name_ar: string
  department_name_ar: string
  /** `::text` business dates — the row loop skips (contract, date) pairs outside them. */
  effective_from: string
  effective_to: string | null
}

async function loadSliceContracts(
  ctx: ScopeContext,
  siteId: string,
  departmentId: string | null,
  coversFrom: string,
  coversTo: string,
): Promise<SliceContractDbRow[]> {
  const filters = [
    'ec.site_id = $1',
    // Effective on ANY day of the window (PD-306): half-open validity against the
    // INCLUSIVE [covers_from, covers_to] the walk reads.
    'ec.effective_from <= $2',
    '(ec.effective_to IS NULL OR ec.effective_to > $3)',
    // PD-309 — EXPLICIT EXCLUSION, never a widening: `SliceContract.department_id` stays
    // non-null because T-10 captures onto a `daily_sheet` keyed `(department_id,
    // sheet_date)`, and a department-less contract has no sheet to be signed on (online
    // is the same: `suggest` and the grid are department-scoped). A department-less
    // contract therefore cannot be captured offline this phase and is excluded from the
    // slice, deliberately, rather than left for the INNER JOIN below to drop silently.
    // The debt is recorded in STATUS.md by the orchestrator.
    'ec.department_id IS NOT NULL',
  ]
  const values: unknown[] = [siteId, coversTo, coversFrom]
  if (departmentId !== null) {
    values.push(departmentId)
    filters.push(`ec.department_id = $${values.length}`)
  }
  // ORDER BY wraps the scoped inner query — `scoped()` appends its predicate at the
  // literal end of the text, so an ORDER BY inside it is a 42601 (`suggest.service.ts:
  // 35-51`'s own shape; the same trap tasks.md P3-T26 records for the queue list).
  // `department` stays an INNER join (PD-309 above is the ruling; the join then only ever
  // drops what was already excluded).
  const contractsInner = scopedByLegalEntity(
    {
      text: `
        SELECT ec.id AS employment_contract_id, ec.person_id, ec.department_id, ec.site_id,
               ec.attendance_type,
               ec.effective_from::text AS effective_from, ec.effective_to::text AS effective_to,
               p.name_ar AS person_name_ar, p.master_job_number AS job_no,
               jt.name_ar AS job_title_name_ar,
               d.name_ar AS department_name_ar
          FROM employment_contract ec
          JOIN person p ON p.id = ec.person_id
          JOIN job_title jt ON jt.id = ec.job_title_id
          JOIN department d ON d.id = ec.department_id
         WHERE ${filters.join(' AND ')}
      `,
      values,
    },
    ctx,
    'ec.legal_entity_id',
  )
  const contractsQuery = {
    text: `SELECT * FROM (${contractsInner.text}) contracts ORDER BY person_name_ar, employment_contract_id`,
    values: contractsInner.values,
  }
  const { rows } = await appPool().query<SliceContractDbRow>(contractsQuery.text, contractsQuery.values)
  return rows
}

/** The `attendance_record` rows of the window, keyed `contract|date` — what makes an
 *  offline adjustment possible at all (sync.ts:252-268): `record_id` AND `version` ride
 *  on the roster row, null/null exactly where no record exists. */
async function loadSliceRecords(
  ctx: ScopeContext,
  contractIds: readonly string[],
  coversFrom: string,
  coversTo: string,
): Promise<Map<string, { id: string; version: number }>> {
  const byContractDate = new Map<string, { id: string; version: number }>()
  if (contractIds.length === 0) return byContractDate
  const query = scopedByLegalEntity(
    {
      text: `SELECT employment_contract_id, entry_date::text AS entry_date, id, version
               FROM attendance_record
              WHERE employment_contract_id = ANY($1) AND entry_date BETWEEN $2 AND $3`,
      values: [[...contractIds], coversFrom, coversTo],
    },
    ctx,
    'legal_entity_id',
  )
  const { rows } = await appPool().query<{
    employment_contract_id: string
    entry_date: string
    id: string
    version: number
  }>(query.text, query.values)
  for (const row of rows) {
    byContractDate.set(`${row.employment_contract_id}|${row.entry_date}`, {
      id: row.id,
      version: row.version,
    })
  }
  return byContractDate
}

/** Every non-retired `reason_code` of the caller's legal entity; `applies_to: [domain]`
 *  because `0004_audit.sql:22-34` has `domain`, `retired_at` and nothing else to narrow
 *  on, and the tablet narrows by `applies_to` (sync.ts:298-303). */
async function loadSliceReasonCodes(ctx: ScopeContext): Promise<SliceReasonCode[]> {
  const scopedReasons = scopedByLegalEntity(
    {
      text: 'SELECT id, code, name_ar, domain, requires_note FROM reason_code WHERE retired_at IS NULL',
      values: [],
    },
    ctx,
    'legal_entity_id',
  )
  // ORDER BY appended AFTER the scoping — the same `scoped()` end-of-text rule as the
  // contracts query above.
  const { rows } = await appPool().query<{ id: string; code: string; name_ar: string; domain: string; requires_note: boolean }>(
    `${scopedReasons.text} ORDER BY domain, code`,
    scopedReasons.values,
  )
  return rows.map((row) => ({ id: row.id, code: row.code, name_ar: row.name_ar, applies_to: [row.domain], requires_note: row.requires_note }))
}

/* ---------------------------------------------------------------------- the status read */

/** `GET /sync/status`'s own receipt row — instants RAW (`Date`), never the replay's `::text`
 *  (`RECEIPT_COLUMNS`), per PD-321 §2. */
type StatusReceiptDbRow = {
  idempotency_key: string
  device_client_id: string
  command_kind: SyncCommandKind
  received_at: Date
  applied_at: Date | null
  result: SyncResult
  conflict_queue_item_id: string | null
  attendance_record_id: string | null
  daily_sheet_id: string | null
  captured_at: Date
  reference_slice_id: string | null
  rejection_reason: string | null
  rejection_details: SyncOutboxRejectionDetails | null
}

function mapStatusReceiptRow(row: StatusReceiptDbRow): SyncOutboxReceiptRow {
  return {
    idempotency_key: row.idempotency_key,
    device_client_id: row.device_client_id,
    command_kind: row.command_kind,
    received_at: row.received_at.toISOString(),
    applied_at: row.applied_at ? row.applied_at.toISOString() : null,
    result: row.result,
    conflict_queue_item_id: row.conflict_queue_item_id,
    attendance_record_id: row.attendance_record_id,
    daily_sheet_id: row.daily_sheet_id,
    captured_at: row.captured_at.toISOString(),
    reference_slice_id: row.reference_slice_id,
    rejection_reason: row.rejection_reason,
    ...(row.rejection_details !== null ? { rejection_details: row.rejection_details } : {}),
  }
}

/* ------------------------------------------------------------------------- the service */

export class PgSyncService implements SyncService {
  async referenceSlice(
    ctx: ScopeContext,
    query: SyncReferenceDataQuery,
  ): Promise<SyncReferenceSliceResponse> {
    // The window: `as_of` defaults to today in Asia/Amman (sync.ts:196); `covers_to` is
    // INCLUSIVE, the way `rosterDays(from, to)` reads its range (`roster-day.ts:82-91`).
    const coversFrom = query.as_of ?? today()
    const coversTo = addBusinessDays(coversFrom, query.covers_days - 1)

    // The two by-id checks run BEFORE anything is written (PD-305 — see the section
    // comment): a foreign or unknown site, or a department outside it, is a 404 that
    // wrote no row and no object.
    const site = await loadSliceSite(query.site, ctx)
    const departmentId =
      query.department !== undefined
        ? (await loadSliceDepartment(query.department, site.id, ctx)).id
        : null

    // PD-445: a THIRD by-id check, run in the same place and for the same reason (PD-305
    // — nothing written before a by-id check passes). Without `device_client_id` this is a
    // no-op and PD-306's shape stands unchanged (CASE 4).
    if (query.device_client_id !== undefined) {
      await enrolSliceDevice(query.device_client_id, query.label, site.id, departmentId, ctx)
    }

    const contracts = await loadSliceContracts(ctx, site.id, departmentId, coversFrom, coversTo)
    const contractIds = contracts.map((row) => row.employment_contract_id)
    const dates: string[] = []
    for (let date = coversFrom; date <= coversTo; date = addBusinessDays(date, 1)) dates.push(date)

    // PD-118: the walk is phase 2's, read through `rosterDays()` — ONCE for the whole
    // window. The suggested seconds come from that ONE result (`day.day_kind === 'work'
    // ? day.roster_seconds : null` — `roster-day.ts:170-172`'s own derivation, verbatim):
    // a second `suggestedSecondsFor()` fan-out would re-read the roster once per date,
    // non-transactionally, and a roster edit between reads could put `kind: 'راحة'`
    // beside `suggested_seconds: 43200` — the hash would then name a roster that never
    // existed. One walk, one version.
    const [roster, recordByContractDate] = await Promise.all([
      rosterDays(contractIds, coversFrom, coversTo, 'payroll'),
      loadSliceRecords(ctx, contractIds, coversFrom, coversTo),
    ])

    const rosterByContractDate = new Map(
      roster.map((day) => [`${day.employment_contract_id}|${day.date}`, day]),
    )
    // PD-308: each row is built EXACTLY as `suggest.service.ts:123-136` builds a
    // `SuggestedFillRow` — over the CONTRACTS, looking the walk up by (contract, date) —
    // through this module's own verbatim copies of `deriveDayKind`/`hoursOf`
    // (sync-support.ts), plus the slice's `date` and `version` (sync.ts:252-268). A rest
    // day or public holiday is a row with `suggested_seconds: null`, and a day the roster
    // does not cover is a `source: 'none'`/`kind: 'خارج الروستر'` row — KEPT, never
    // dropped: a man whose day the roster does not cover is on the sheet with no
    // suggestion, never absent from it («degrade, never refuse»).
    //
    // OUTSIDE EMPLOYMENT THERE IS NO ROW. `suggest` selects its contracts PER DATE
    // (`suggest.service.ts:26-27`'s `effective_from <= date AND (effective_to IS NULL OR
    // effective_to > date)`), so it answers no row for a (contract, date) before
    // `effective_from` or on/after `effective_to` — and neither does the slice: the
    // `continue` below skips exactly those pairs, which is also the only (contract, date)
    // the walk itself can miss (`rostering_day()` expands the walk's full-month breakdown
    // (0299:64-75 — `CROSS JOIN LATERAL jsonb_array_elements(w.breakdown)`), and the walk
    // generates that breakdown one entry per day of each period clamped to the contract's
    // employment (`0204:107-115` — `generate_series(GREATEST(period-01, effective_from),
    // LEAST(period-end, effective_to - 1), '1 day')`)). Anything else the lookup misses
    // gets the same `source: 'none'` row the online shape carries, so one (contract,
    // date) inside employment is exactly one row.
    const rosterDayRows: SliceRosterDay[] = []

    // PD-673 R5 / R11, §14's Sync row: the slice carries SUGGESTED SEGMENTS per contract-day.
    // The source is WS-A's `suggestedSegmentsForDate` — the ONE derivation, the same function
    // `POST /attendance/suggest` reads — reached through this module's own boundary rather
    // than re-derived here, because a second implementation of «what clocks does the roster
    // name» is exactly the drift PD-588 exists to prevent.
    //
    // ONE CALL PER DATE, NOT PER CONTRACT: the function is already batched over the contracts
    // of a date (it feeds both SQL functions the way the online endpoint does,
    // `suggest.service.ts:118-125`), so a per-contract call would re-read the roster per man.
    // It is a SECOND walk of the window `rosterDays` already made above, and that duplication
    // is the price of one derivation instead of two: a roster edited between the two reads can
    // put a work day beside six hours and no expressible window. That pair is HONEST rather
    // than wrong — `suggest.service.ts:131-135` says so in the same words — and the hash below
    // covers both answers, so a slice cut across such an edit hashes differently from either
    // clean cut and the next one disagrees out loud.
    const suggestionKeyed = contracts.map((contract) => ({
      employment_contract_id: contract.employment_contract_id,
      person_id: contract.person_id,
    }))
    const suggestedByDate = new Map<string, Map<string, SuggestedSegmentsForDay>>()
    for (const date of dates) {
      suggestedByDate.set(date, await suggestedSegmentsForDate(suggestionKeyed, date))
    }

    // PD-673 R9, and the reason T-10 can grey a row out rather than offering it a clock: the
    // slice now carries the same dated, per-contract verdict the grid and the signed print read.
    // BATCHED over the same population, for the same reason as `grid.service.ts:209` — the naive
    // spelling asks once per contract-day and re-reads the contract and the policy every time,
    // which on a seven-day tablet slice is hundreds of round trips for a boolean.
    const exemptVerdicts = await fixedPayExemptVerdicts(
      contracts.map((contract) => contract.employment_contract_id),
      dates[0] ?? '',
      dates[dates.length - 1] ?? '',
    )

    for (const contract of contracts) {
      for (const date of dates) {
        if (
          date < contract.effective_from ||
          (contract.effective_to !== null && date >= contract.effective_to)
        ) {
          continue
        }
        const day = rosterByContractDate.get(`${contract.employment_contract_id}|${date}`) ?? null
        const suggested = day !== null && day.day_kind === 'work' ? day.roster_seconds : null
        const record = recordByContractDate.get(`${contract.employment_contract_id}|${date}`) ?? null
        // A day OUTSIDE employment is skipped above, so a missing entry here means the roster
        // names no clocks — which is `null`, never an empty array. `suggestedSegmentsForDate`
        // answers for EVERY contract it was handed, so a missing map entry is a bug in this
        // file rather than an answer, and a slice that guessed here would be inventing a
        // suggestion nobody refused.
        const offered = suggestedByDate.get(date)?.get(contract.employment_contract_id)
        if (offered === undefined) {
          throw new Error(
            `referenceSlice: suggestedSegmentsForDate answered no row for contract ` +
              `${contract.employment_contract_id} on ${date} — it was handed that contract`,
          )
        }
        rosterDayRows.push({
          employment_contract_id: contract.employment_contract_id,
          person_id: contract.person_id,
          name_ar: contract.person_name_ar,
          suggested_seconds: suggested !== null ? { seconds: suggested } : null,
          suggested_hours: suggested !== null ? hoursOf(suggested) : null,
          // The OFFLINE NAME for the answer `SuggestedFillRow.segments` carries online; the
          // rename is the decision WS-D took, not an accident (`SliceRosterDay`'s own comment).
          suggested_segments: offered.segments,
          kind: deriveDayKind(day?.day_kind ?? null, false, date),
          pattern_code: day?.pattern_code ?? null,
          pattern_name_ar: day?.pattern_name_ar ?? null,
          source: day?.source ?? 'none',
          record_id: record?.id ?? null,
          date,
          version: record?.version ?? null,
          // Absent from the map is NOT exempt: «could not prove it» reads as `false`, the same
          // rule the grid and the print follow (`daily-sheet.service.ts:655-658`).
          contract_exempt:
            exemptVerdicts.get(segmentKey(contract.employment_contract_id, date))?.exempt ?? false,
        })
      }
    }

    // `employees` is one row per PERSON, `contracts` one per CONTRACT (sync.ts:217-222) —
    // both off the same ordered contract rows, so a person with two contracts in scope
    // takes the FIRST one's job title and attendance type (the order `suggest` fills in).
    const employees: SliceEmployee[] = []
    const seenPersons = new Set<string>()
    for (const contract of contracts) {
      if (seenPersons.has(contract.person_id)) continue
      seenPersons.add(contract.person_id)
      employees.push({
        person_id: contract.person_id,
        name_ar: contract.person_name_ar,
        job_no: contract.job_no,
        job_title_ar: contract.job_title_name_ar,
        attendance_type: contract.attendance_type,
      })
    }
    const patternByContract = new Map<string, { code: string; name_ar: string | null }>()
    for (const day of roster) {
      if (day.pattern_code !== null && !patternByContract.has(day.employment_contract_id)) {
        patternByContract.set(day.employment_contract_id, {
          code: day.pattern_code,
          name_ar: day.pattern_name_ar,
        })
      }
    }
    const sliceContracts: SliceContract[] = contracts.map((contract) => ({
      employment_contract_id: contract.employment_contract_id,
      person_id: contract.person_id,
      department_id: contract.department_id,
      site_id: contract.site_id,
      department_name_ar: contract.department_name_ar,
      // The pattern of the contract's FIRST roster day in the window that carries one
      // (the walk returns contract-then-date order), else null.
      pattern_code: patternByContract.get(contract.employment_contract_id)?.code ?? null,
      pattern_name_ar: patternByContract.get(contract.employment_contract_id)?.name_ar ?? null,
      // No site-level exempt profile exists in this slice: the API declares false rather than
      // inventing a profile lookup against data the schema does not carry.
    }))

    const reasonCodes = await loadSliceReasonCodes(ctx)
    // Leave storage exists from migration 0506, but this reference-slice response does not yet
    // project dated leave requests. Keep the declared field empty until this surface owns that
    // projection rather than inventing leave days from a different slice.
    const leaveDays: SliceLeaveDay[] = []

    // PD-306's canonical roster hash, and the whole of the rule — including the segment column
    // and the rule's version — lives in `rosterVersionHashFor` (`sync-support.ts`), so the one
    // thing a reviewer has to check about a versioned hash is readable in one place and
    // testable without a database.
    const rosterVersionHash = rosterVersionHashFor(rosterDayRows)

    // The payload object is written FIRST: the slice row's `payload_key` REFERENCES
    // `stored_object(key)`, so the bytes exist before the row that names them.
    const sliceId = ulid()
    const stored = await createLocalVolumeObjectStore().put({
      bucket: 'sync-slices',
      file: {
        bytes: new TextEncoder().encode(
          JSON.stringify({
            employees,
            contracts: sliceContracts,
            roster_days: rosterDayRows,
            reason_codes: reasonCodes,
            leave_days: leaveDays,
          }),
        ),
        contentType: 'application/json',
        originalName: `${sliceId}.json`,
      },
      uploadedBy: ctx.principal.userAccountId,
    })
    // A single statement on `appPool()` — no transaction needed. The app role holds
    // INSERT on this table through 0002's `ALTER DEFAULT PRIVILEGES … GRANT SELECT,
    // INSERT, UPDATE, REFERENCES ON TABLES` (0305's own GRANT block revokes only
    // DELETE/TRUNCATE, and the outbox's receipt INSERT — landed in this same file — is
    // the running proof).
    //
    // PD-445: `issued_to` is `query.device_client_id ?? null` — null only when the query
    // carries no device id (CASE 4, PD-306's original shape); `enrolSliceDevice` above has
    // already upserted that id's `sync_device_client` row by this point.
    const { rows: inserted } = await appPool().query<{ generated_at: Date }>(
      `INSERT INTO sync_reference_slice
         (id, legal_entity_id, site_id, department_id, payload_key, roster_version_hash,
          employee_count, covers_from, covers_to, issued_to)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING generated_at`,
      [
        sliceId,
        ctx.principal.legalEntityId,
        site.id,
        departmentId,
        stored.key,
        rosterVersionHash,
        employees.length,
        coversFrom,
        coversTo,
        query.device_client_id ?? null,
      ],
    )
    const generatedAt = inserted[0]?.generated_at
    if (!generatedAt) throw new Error('referenceSlice: the slice INSERT returned no generated_at')

    // `legal_entity.sync_staleness_window_days`, read PER REQUEST (PD-181) — never
    // `DEFAULT_STALENESS_WINDOW_DAYS`, which is a client-side fallback constant only.
    const { rows: entityRows } = await appPool().query<{ sync_staleness_window_days: number }>(
      'SELECT sync_staleness_window_days FROM legal_entity WHERE id = $1',
      [ctx.principal.legalEntityId],
    )
    const stalenessWindowDays = entityRows[0]?.sync_staleness_window_days
    if (stalenessWindowDays === undefined) {
      throw new Error(`referenceSlice: no legal_entity row for id ${ctx.principal.legalEntityId}`)
    }

    const now = new Date()
    const staleness = sliceStaleness(generatedAt, now, stalenessWindowDays)

    return {
      reference_slice_id: sliceId,
      site_id: site.id,
      department_id: departmentId,
      covers_from: coversFrom,
      covers_to: coversTo,
      generated_at: generatedAt.toISOString(),
      roster_version_hash: rosterVersionHash,
      server_time: now.toISOString(),
      age: staleness.age,
      age_days: staleness.age_days,
      staleness_window_days: stalenessWindowDays,
      // PD-306: no column carries the warning age — it is the contract's constant.
      warning_at_days: DEFAULT_STALENESS_WARNING_DAYS,
      stale: staleness.stale,
      employees,
      contracts: sliceContracts,
      roster_days: rosterDayRows,
      reason_codes: reasonCodes,
      leave_days: leaveDays,
      // INV-9 in its offline form (sync.ts:365-373): over the FULL collections.
      counts: {
        employees: employees.length,
        contracts: sliceContracts.length,
        roster_days: rosterDayRows.length,
        reason_codes: reasonCodes.length,
        leave_days: leaveDays.length,
      },
    }
  }

  /**
   * §2.15's replay. Idempotency is enforced PER COMMAND, never per request
   * (`sync_outbox_receipt.idempotency_key` is the primary key, 0305:171): each command in
   * `input.commands` is looked up, applied/conflicted/rejected and receipted independently,
   * and the array's own order is the order they are applied and the order the reply's
   * `rows` come back in.
   *
   * ITEM 3 (review round): `idempotency_key` is a GLOBAL primary key, not one scoped per
   * device — `findExistingReceipt` deliberately does NOT filter by `device_client_id` (see
   * its own call site below): with the key as the PK, a device-filtered miss would dispatch
   * the command, write the record, then die on 23505 inside the receipt INSERT itself
   * (record rolled back, batch 500, tablet retrying forever), and no `rejected` row could
   * ever be written for that key afterwards either, because the PK already belongs to the
   * OTHER device. So the lookup stays on the bare key and the comparison against THIS
   * request's device happens HERE, in the caller, once a row comes back. A collision (two
   * tablets choosing the same key — a client bug, not a resend) can be answered neither by
   * a 500 (the tablet would retry forever on an error that will never resolve) nor by
   * echoing the other device's `record_id` (a straight cross-tenant/cross-device data
   * leak). Nothing can be WRITTEN for it either: the PK already belongs to the other
   * device, and the app role has no DELETE. The answer here is a `rejected` reply built
   * in-memory, never persisted under this key — the closest of the four fixed
   * `SyncResult` values to the truth ("this key will never apply for you"), naming neither
   * the other device nor its record. See `open_points` in this rework's report for the
   * reasoning in full.
   *
   * `trace_id` is a placeholder here (`ctx.requestId`) — the controller overwrites it with
   * `req.traceId` before the response leaves the process (CONVENTIONS §4:74), since
   * `WriteContext` carries no trace id of its own.
   */
  async replayOutbox(
    input: SyncOutboxInput,
    ctx: WriteContext,
    scope: ScopeContext,
  ): Promise<SyncOutboxReplayResponse> {
    const device = await loadDevice(input.device_client_id, scope)

    // PD-283: one `AuthService` for the whole request — the pre-scan below and nothing
    // else needs it, so it is created once here rather than per command.
    const auth = createAuthService()
    await permissionPreScan(input.commands, scope, auth)

    const rows: SyncOutboxResult[] = []
    const totals: Record<SyncResult, number> = {
      applied: 0,
      duplicate: 0,
      conflict_queued: 0,
      rejected: 0,
    }

    for (const command of input.commands) {
      const existing = await findExistingReceipt(command.idempotency_key, scope)

      let row: SyncOutboxResult
      if (existing) {
        if (existing.device_client_id !== device.id) {
          // Item 3 — see the method's own doc comment above.
          row = {
            idempotency_key: command.idempotency_key,
            result: 'rejected',
            rejection_reason:
              'idempotency_key already used by a different device_client_id — resend under a new key',
          }
        } else {
          row = replyFromReceipt(existing, 'duplicate')
        }
      } else {
        if (device.retiredAt !== null) {
          // Keep prior receipts readable, but retirement closes the door to fresh commands.
          row = await writeRejectedReceipt(command, device, DOMAIN_ERROR_CODES.DeviceRetired)
        } else {
          // Item 1c: wrap ONLY the dispatch — the duplicate lookup above stays outside it.
          try {
            row = await dispatchCommand(command, device, ctx, scope)
          } catch (error) {
            if (error instanceof SyncCommandRejected) {
              row = await writeRejectedReceipt(command, device, error.rejectionReason, error.rejectionDetails)
            } else {
              throw error
            }
          }
        }
      }

      rows.push(row)
      totals[row.result] += 1
    }

    return {
      device_client_id: input.device_client_id,
      rows,
      total_row_count: rows.length,
      totals,
      synced_at: new Date().toISOString(),
      trace_id: ctx.requestId,
    }
  }

  /**
   * `GET /sync/status` (PD-327). The device is a BY-ID read (`loadDevice`, above) — unknown
   * or foreign is 404, never an empty 200. `rows` is `since`/`page`/`limit`-narrowed; `total_row_count`
   * and every `totals` count (including `open_conflicts`) are over the device's WHOLE
   * history, so they run as SEPARATE queries against `device_client_id` alone rather than
   * being derived from the (possibly capped, possibly narrowed) `rows` page. Every instant
   * is fetched RAW and rendered `toISOString()` (PD-321 §2) — `RECEIPT_COLUMNS`'s `::text`
   * renderings are for the replay's own reply shape and are not reused here.
   */
  async status(ctx: ScopeContext, query: SyncStatusQuery): Promise<SyncStatusResponse> {
    const device = await loadDevice(query.device_client_id, ctx)

    const rowFilters = ['device_client_id = $1']
    const rowValues: unknown[] = [device.id]
    if (query.since !== undefined) {
      rowValues.push(query.since)
      rowFilters.push(`received_at >= $${rowValues.length}::timestamptz`)
    }
    const page = pageOf(query)
    rowValues.push(page.limit, page.offset)
    const { rows: receiptRows } = await appPool().query<StatusReceiptDbRow>(
      `SELECT idempotency_key, device_client_id, command_kind, received_at, applied_at, result,
              conflict_queue_item_id, attendance_record_id, daily_sheet_id, captured_at,
              reference_slice_id, rejection_reason, rejection_details
         FROM sync_outbox_receipt
        WHERE ${rowFilters.join(' AND ')}
        ORDER BY received_at DESC, idempotency_key DESC
        LIMIT $${rowValues.length - 1} OFFSET $${rowValues.length}`,
      rowValues,
    )

    const { rows: totalsRows } = await appPool().query<{
      total_row_count: number
      applied: number
      duplicate: number
      conflict_queued: number
      rejected: number
      last_synced_at: Date | null
    }>(
      `SELECT COUNT(*)::int AS total_row_count,
              COUNT(*) FILTER (WHERE result = 'applied')::int AS applied,
              COUNT(*) FILTER (WHERE result = 'duplicate')::int AS duplicate,
              COUNT(*) FILTER (WHERE result = 'conflict_queued')::int AS conflict_queued,
              COUNT(*) FILTER (WHERE result = 'rejected')::int AS rejected,
              MAX(received_at) AS last_synced_at
         FROM sync_outbox_receipt WHERE device_client_id = $1`,
      [device.id],
    )
    const totals = totalsRows[0]
    if (!totals) throw new Error(`PgSyncService.status: totals query answered no row for device ${device.id}`)

    // PD-327: BOTH sync kinds count, joined through THIS device's own receipts — a second
    // device's conflict item must not bleed in, and a resolved item must not count.
    const { rows: conflictRows } = await appPool().query<{ open_conflicts: number }>(
      `SELECT COUNT(DISTINCT rqi.id)::int AS open_conflicts
         FROM review_queue_item rqi
         JOIN sync_outbox_receipt sor ON sor.conflict_queue_item_id = rqi.id
        WHERE sor.device_client_id = $1 AND rqi.status <> 'resolved'`,
      [device.id],
    )
    const openConflicts = conflictRows[0]?.open_conflicts ?? 0

    // The freshest slice ISSUED TO THIS DEVICE — `issued_to NULL` (every slice PD-306's
    // route cuts today) and other devices' slices are excluded by the join column itself.
    const { rows: sliceRows } = await appPool().query<{
      id: string
      generated_at: Date
      roster_version_hash: string
      covers_from: string
      covers_to: string
    }>(
      `SELECT id, generated_at, roster_version_hash,
              covers_from::text AS covers_from, covers_to::text AS covers_to
         FROM sync_reference_slice
        WHERE issued_to = $1
        ORDER BY generated_at DESC, id DESC
        LIMIT 1`,
      [device.id],
    )
    const sliceRow = sliceRows[0]

    const now = new Date()
    return {
      device_client_id: device.id,
      rows: receiptRows.map(mapStatusReceiptRow),
      total_row_count: totals.total_row_count,
      totals: {
        applied: totals.applied,
        duplicate: totals.duplicate,
        conflict_queued: totals.conflict_queued,
        rejected: totals.rejected,
        open_conflicts: openConflicts,
      },
      last_synced_at: totals.last_synced_at ? totals.last_synced_at.toISOString() : null,
      server_time: now.toISOString(),
      latest_reference_slice: sliceRow
        ? {
            reference_slice_id: sliceRow.id,
            generated_at: sliceRow.generated_at.toISOString(),
            roster_version_hash: sliceRow.roster_version_hash,
            covers_from: sliceRow.covers_from,
            covers_to: sliceRow.covers_to,
            ...sliceStaleness(sliceRow.generated_at, now, device.stalenessWindowDays),
          }
        : null,
      staleness_window_days: device.stalenessWindowDays,
      warning_at_days: DEFAULT_STALENESS_WARNING_DAYS,
    }
  }
}
