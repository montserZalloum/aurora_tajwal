import { NotFoundException } from '@nestjs/common'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  type QueueKind,
  type SyncCommandInput,
  type SyncCommandKind,
  type SyncOutboxInput,
  type SyncOutboxReplayResponse,
  type SyncOutboxResult,
  type SyncReferenceSliceResponse,
  type SyncResult,
  type SyncStatusResponse,
} from '@tajwal/contracts'
import { createAuthService, type AuthService, type ScopeContext } from '../../kernel/iam/index.js'
import {
  applyOfflineAdjustment,
  applyOfflineManualEntry,
  raiseQueueItems,
  resolveQueueSlaForEntity,
  type OfflineCaptureContext,
  type QueueItemSla,
  type QueueItemWrite,
} from '../../operations/attendance/index.js'
import { suggestedSeconds } from '../../operations/rostering/index.js'
import { appPool } from '../../platform/db/pool.js'
import type { WriteContext } from '../../platform/db/repository.js'
import { inTransaction, type Tx } from '../../platform/db/tx.js'
import type { SyncService } from './index.js'
import { scopedByLegalEntity } from './sync-support.js'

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
 * refusals — `SyncCommandRejected` below, thrown only for a shape the server can never apply
 * (a `to_seconds` adjustment, an unimplemented `sheet_sign`) — into a `rejected` receipt,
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
}

async function loadDevice(deviceClientId: string, scope: ScopeContext): Promise<DeviceInfo> {
  const query = scopedByLegalEntity(
    {
      text: `SELECT sdc.id, sdc.legal_entity_id, le.code AS legal_entity_code,
                    le.sync_staleness_window_days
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
  }>(query.text, query.values)
  const row = rows[0]
  if (!row) throw new NotFoundException(`sync_device_client ${deviceClientId} does not exist`)
  return {
    id: row.id,
    legalEntityId: row.legal_entity_id,
    legalEntityCode: row.legal_entity_code,
    stalenessWindowDays: row.sync_staleness_window_days,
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
}

/** Bare column list — used for `RETURNING` on the receipt's own table, no alias needed. */
const RECEIPT_COLUMNS =
  `idempotency_key, device_client_id, command_kind, received_at::text AS received_at, ` +
  `applied_at::text AS applied_at, result, conflict_queue_item_id, attendance_record_id, ` +
  `daily_sheet_id, captured_at::text AS captured_at, reference_slice_id, rejection_reason`

/** The SAME columns, `sor.`-qualified — for the JOINed, scoped read below, where an
 *  unqualified `SELECT *`-style list would be ambiguous against `sync_device_client`'s own
 *  columns of the same name (`id`, `legal_entity_id`). */
const RECEIPT_COLUMNS_QUALIFIED =
  `sor.idempotency_key, sor.device_client_id, sor.command_kind, ` +
  `sor.received_at::text AS received_at, sor.applied_at::text AS applied_at, sor.result, ` +
  `sor.conflict_queue_item_id, sor.attendance_record_id, sor.daily_sheet_id, ` +
  `sor.captured_at::text AS captured_at, sor.reference_slice_id, sor.rejection_reason`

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
  conflictQueueItemId: string | null
  capturedAt: string
  referenceSliceId: string | null
  /** `sync_outbox_receipt_rejected_has_reason` (0305:194-195): required, and ONLY legal,
   *  on `result: 'rejected'` — every other path passes `null`. */
  rejectionReason: string | null
}

/** One row, one command, forever (0305:170-207's own comment). `applied_at` is set from
 *  `now()` — frozen for the whole surrounding transaction, so it agrees with whatever the
 *  same transaction wrote to `attendance_record.synced_at` — never a second JS clock read. */
async function insertReceipt(tx: Tx, input: NewReceipt): Promise<StoredReceiptRow> {
  const { rows } = await tx.query<StoredReceiptRow>(
    `INSERT INTO sync_outbox_receipt
       (idempotency_key, device_client_id, command_kind, applied_at, result,
        conflict_queue_item_id, attendance_record_id, captured_at, reference_slice_id,
        rejection_reason)
     VALUES ($1, $2, $3, CASE WHEN $4::boolean THEN now() ELSE NULL END, $5, $6, $7,
             $8::timestamptz, $9, $10)
     RETURNING ${RECEIPT_COLUMNS}`,
    [
      input.idempotencyKey,
      input.deviceClientId,
      input.commandKind,
      input.applied,
      input.result,
      input.conflictQueueItemId,
      input.attendanceRecordId,
      input.capturedAt,
      input.referenceSliceId,
      input.rejectionReason,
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
 */
async function selectSliceGeneratedAt(
  tx: Tx,
  sliceId: string,
  deviceId: string,
  legalEntityId: string,
): Promise<string> {
  const { rows } = await tx.query<{ generated_at: string }>(
    `SELECT generated_at::text AS generated_at
       FROM sync_reference_slice
      WHERE id = $1 AND legal_entity_id = $2 AND issued_to = $3`,
    [sliceId, legalEntityId, deviceId],
  )
  const row = rows[0]
  if (!row) throw new NotFoundException(`sync_reference_slice ${sliceId} does not exist`)
  return row.generated_at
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
  status: string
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
  status: string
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
    status: row.status,
    payableSeconds: row.payable_seconds,
    deviceSeconds: row.device_seconds,
    entryDate: row.entry_date,
  }
}

const CONFLICT_ROW_SELECT =
  `id, version, person_id, site_id, department_id, updated_at::text AS updated_at, ` +
  `status, payable_seconds, device_seconds, entry_date::text AS entry_date`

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
        offline: offlineEvidence,
        server: {
          version: existing.version,
          updated_at: existing.updatedAt,
          status: existing.status,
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

/* --------------------------------------------------------------------- manual_entry */

async function processManualEntry(
  command: Extract<SyncCommandInput, { kind: 'manual_entry' }>,
  device: DeviceInfo,
  ctx: WriteContext,
): Promise<SyncOutboxResult> {
  return inTransaction(async (tx) => {
    // ITEM 1a — PREVENTED, NOT CAUGHT. A plain INSERT here for a person-day that already
    // has a record would hit attendance_record's own UNIQUE (person_id,
    // employment_contract_id, entry_date) and raise 23505 from INSIDE
    // applyOfflineManualEntry's own transaction — a 500 with no receipt, ever (the tablet
    // has nothing to clear its outbox with, so it resends forever). Checked and raised
    // BEFORE the write, inside this SAME transaction, exactly as `adjustment`'s version
    // mismatch already is below.
    const existing = await selectExistingRecordForContractDay(
      tx,
      command.payload.contract_id,
      command.payload.entry_date,
      device.legalEntityId,
    )
    if (existing) {
      const item = await raiseManualEntryConflict(tx, device, existing, command)
      // sync_outbox_receipt_conflict_applied_nothing (0305:198-199): applied_at and
      // attendance_record_id BOTH stay null. Nothing about the record moves.
      const receipt = await insertReceipt(tx, {
        idempotencyKey: command.idempotency_key,
        deviceClientId: device.id,
        commandKind: 'manual_entry',
        applied: false,
        result: 'conflict_queued',
        attendanceRecordId: null,
        conflictQueueItemId: item.id,
        capturedAt: command.captured_at,
        referenceSliceId: command.reference_slice_id,
        rejectionReason: null,
      })
      return replyFromReceipt(receipt)
    }

    const sliceGeneratedAt = await selectSliceGeneratedAt(
      tx,
      command.reference_slice_id,
      device.id,
      device.legalEntityId,
    )
    const staleReference = isStale(command.captured_at, sliceGeneratedAt, device.stalenessWindowDays)

    const offline: OfflineCaptureContext = {
      channel: 'offline',
      deviceClientId: device.id,
      legalEntityId: device.legalEntityId,
      referenceSliceId: command.reference_slice_id,
      capturedAt: command.captured_at,
      staleReference,
    }
    const applied = await applyOfflineManualEntry(command.payload, offline, ctx)

    // PD-182: gated on the SLICE'S AGE, never on `roster_version_hash` — nothing on the
    // server produces a second hash to compare against. A fresh capture is never
    // re-validated.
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
        'a payable-target correction (to_seconds) cannot be applied through the offline ' +
          'replay — payable_seconds moves only through the payable layer ' +
          '(attendance_payable_only_by_layer, 0301), and that layer does not exist yet ' +
          '(P3-T08). Resend as a from-to correction (in_at/out_at) instead.',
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
    const applied = await applyOfflineAdjustment(
      command.attendance_record_id,
      command.payload,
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
      conflictQueueItemId: null,
      capturedAt: command.captured_at,
      referenceSliceId: command.reference_slice_id,
      rejectionReason: null,
    })
    return replyFromReceipt(receipt)
  })
}

/* --------------------------------------------------------------------------- dispatch */

/**
 * Item 1c's ENUMERATED SET, in full — thrown ONLY from a condition decidable from the
 * command's own already-validated shape, in memory, with no I/O in the decision itself, so
 * it can never fire on a transient failure:
 *
 *   1. `processAdjustment` — a `to_seconds` (payable-target) correction. Deterministic:
 *      `command.payload.to_seconds !== undefined` is a pure shape check.
 *   2. `dispatchCommand` — a `sheet_sign` command. Deterministic: `command.kind ===
 *      'sheet_sign'` is a pure shape check; `createDailySheetService()` throwing (PD-179) is
 *      not IO either, it is "this feature does not exist yet."
 *
 * `replayOutbox`'s loop catches ONLY `instanceof SyncCommandRejected` around the dispatch
 * call — a pool timeout, a deadlock, a serialisation failure or a statement timeout throws
 * a plain `Error`/pg error instead and propagates untouched, 500ing the request so the
 * tablet retries, exactly as today. Not exported: both throw sites live in this file.
 */
class SyncCommandRejected extends Error {
  constructor(public readonly rejectionReason: string) {
    super(rejectionReason)
    this.name = 'SyncCommandRejected'
  }
}

/**
 * PD-210/PD-211: the route door admits a session holding EITHER `attendance.
 * attendance_record.manage` or `attendance.adjustment.create` (`sync.controller.ts`'s own
 * header), exactly the flip/paste pattern (`flip.controller.ts:44-52`, `paste.controller.ts:
 * 81-94`) — an OR at the door, an AND per command. `manual_entry` is a CAPTURE
 * (`manage`, T-10's own code); `adjustment` is the from-to correction PUT `/attendance/{id}`
 * would demand online (`adjustment.create`, PD-210). `sheet_sign` needs neither ADDITIONAL
 * code today — it is unconditionally rejected by `dispatchCommand` for PD-179 (not
 * implemented) before any permission question could matter, and stays gated by the route's
 * own OR alone, same as it is today.
 */
function requiredPermissionCodeFor(kind: SyncCommandKind): string | null {
  switch (kind) {
    case 'manual_entry':
      return 'attendance.attendance_record.manage'
    case 'adjustment':
      return 'attendance.adjustment.create'
    case 'sheet_sign':
      return null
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
    const requiredCode = requiredPermissionCodeFor(command.kind)
    if (requiredCode !== null) requirePermission(auth, scope, requiredCode)
  }
}

function dispatchCommand(
  command: SyncCommandInput,
  device: DeviceInfo,
  ctx: WriteContext,
): Promise<SyncOutboxResult> {
  switch (command.kind) {
    case 'manual_entry':
      return processManualEntry(command, device, ctx)
    case 'adjustment':
      return processAdjustment(command, device, ctx)
    case 'sheet_sign':
      // PD-179: the signed daily sheet is P3-T26/T27's, and `createDailySheetService()`
      // throws whole. No spec anywhere sends a `sheet_sign` command through this route.
      // Item 1c: the second enumerated deterministic refusal — see `SyncCommandRejected`.
      throw new SyncCommandRejected(
        'sheet_sign commands are not implemented yet — P3-T26/T27 own the daily sheet ' +
          '(PD-145/PD-179)',
      )
    default: {
      const exhaustive: never = command
      throw new Error(`sync.service: unrecognised command kind ${JSON.stringify(exhaustive)}`)
    }
  }
}

/**
 * Item 1c: writes the `rejected` receipt for one of the two enumerated deterministic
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
): Promise<SyncOutboxResult> {
  const receipt = await inTransaction((tx) =>
    insertReceipt(tx, {
      idempotencyKey: command.idempotency_key,
      deviceClientId: device.id,
      commandKind: command.kind,
      applied: false,
      result: 'rejected',
      attendanceRecordId: null,
      conflictQueueItemId: null,
      capturedAt: command.captured_at,
      referenceSliceId: command.reference_slice_id,
      rejectionReason: reason,
    }),
  )
  return replyFromReceipt(receipt)
}

/* ------------------------------------------------------------------------- the service */

export class PgSyncService implements SyncService {
  async referenceSlice(): Promise<SyncReferenceSliceResponse> {
    return owedBy('SyncService.referenceSlice', 'P3-T26')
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
        // Item 1c: wrap ONLY the dispatch — the duplicate lookup above stays outside it.
        try {
          row = await dispatchCommand(command, device, ctx)
        } catch (error) {
          if (error instanceof SyncCommandRejected) {
            row = await writeRejectedReceipt(command, device, error.rejectionReason)
          } else {
            throw error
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

  async status(): Promise<SyncStatusResponse> {
    return owedBy('SyncService.status', 'P3-T27')
  }
}

/** Matches `sync.factories.ts`'s own `owedBy` — a phase-3 method with no implementation yet
 *  THROWS and names the task that owes it, rather than returning a plausible empty value. */
function owedBy(service: string, task: string): never {
  throw new Error(`${service} is not implemented yet — ${task} owes it`)
}
