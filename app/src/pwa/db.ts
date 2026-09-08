import Dexie, { type Table } from 'dexie'
import type {
  SyncCommandInput,
  SyncOutboxResult,
  SyncReferenceSliceResponse,
  SyncResult,
} from '@tajwal/contracts'

/**
 * The two IndexedDB databases of the PWA (spec §2.15, §7; `sync.ts:33-36`, PRD §7.2) — P3-T19.
 *
 * THE OUTBOX IS SACRED AND THE CACHE IS DISPOSABLE, and they are TWO DATABASES, not two
 * tables of one: iPadOS evicts PWA storage under pressure, and a slice that vanished costs a
 * refresh while a command that vanished costs a man his day (`sync.ts:33-36`). Keeping them
 * apart is what lets the cache be dropped — by the OS or by T-11's refresh — without the
 * outbox being in the same transaction, the same file, or the same eviction decision.
 *
 * WHAT LIVES WHERE, and why:
 *
 *   `tajwal-outbox`
 *     `commands`   one row per offline command, in capture order (`seq`, auto-incremented at
 *                  insert — the array order `POST /sync/outbox` applies, `sync.ts:537-542`).
 *                  Keyed uniquely by `idempotency_key` because that key is the PRIMARY KEY of
 *                  `sync_outbox_receipt` on the server and «a RETRY is a retry» (`sync.ts:49-58`).
 *     `receipts`   what cleared each row — kept locally so T-11 can render a `rejected`
 *                  command's `rejection_reason` beside it (`sync.ts:608-612`) after the row is
 *                  gone from `commands`. ALL FOUR results clear the row (`sync.ts:590-594`).
 *     `attempts`   the local attempt log — including the attempts the server never saw
 *                  (`sync.ts:648-651, 668-669`): «آخر مزامنة ناجحة» is the server's
 *                  `last_synced_at` reconciled against this.
 *     `device`     the tablet's own `device_client_id` (`sync.ts:60-66`), generated on first
 *                  run and persisted BESIDE THE OUTBOX so a cache eviction cannot orphan a
 *                  device from its receipts — the reason it is in this database and not the
 *                  other. Also carries the site the tablet was provisioned for.
 *
 *   `tajwal-cache`
 *     `slices`     `GET /sync/reference-data` responses, keyed by `reference_slice_id`, with
 *                  the (site, department) they were cut for. Disposable: `readSlice()` answering
 *                  null is a refresh, never a refusal.
 *
 * Nothing here is a React hook and nothing here decides staleness or builds a command —
 * `outbox.ts`, `cache.ts`, `staleness.ts`, `capture.ts` and `replay.ts` do, over these tables.
 */

export const OUTBOX_DB_NAME = 'tajwal-outbox'
export const CACHE_DB_NAME = 'tajwal-cache'

export type OutboxCommandRow = {
  /** Auto-incremented at insert: the capture order, and the replay order. */
  seq?: number
  /** Copied out of `command` so it can be a unique index; never differs from it. */
  idempotency_key: string
  kind: SyncCommandInput['kind']
  command: SyncCommandInput
  /** The device clock when the row was written — for T-11's «وقت الالتقاط» column. */
  enqueued_at: string
  /** How many replay attempts have carried this row without a receipt arriving. */
  attempts: number
  last_error: string | null
}

export type OutboxReceiptRow = SyncOutboxResult & {
  /** Null when the receipt names a key this outbox never held (nothing to read the kind from). */
  kind: SyncCommandInput['kind'] | null
  /** The device clock when the receipt was stored, NOT the server's `received_at`. */
  stored_at: string
  /** `SyncOutboxReplayResponse.synced_at` of the replay that answered it. */
  synced_at: string
}

export type SyncAttemptRow = {
  id?: number
  started_at: string
  finished_at: string
  outcome: 'ok' | 'failed'
  /** Commands put on the wire in this attempt, over all its batches. */
  sent: number
  /** Rows cleared by receipts in this attempt. */
  cleared: number
  totals: Record<SyncResult, number> | null
  /** The server's `synced_at` of the LAST batch that answered — null when none did. */
  synced_at: string | null
  error: string | null
}

export type DeviceRow = {
  /** Always `'device'` — a one-row table. */
  key: 'device'
  device_client_id: string
  /** The site this tablet is provisioned for (`docs/ops/tablet-provisioning.md`). */
  site_id: string | null
  created_at: string
}

export type CachedSliceRow = {
  reference_slice_id: string
  site_id: string
  /** Null = the whole site's slice (`sync.ts:107-108`). */
  department_id: string | null
  stored_at: string
  slice: SyncReferenceSliceResponse
}

export type OutboxDatabase = Dexie & {
  commands: Table<OutboxCommandRow, number>
  receipts: Table<OutboxReceiptRow, string>
  attempts: Table<SyncAttemptRow, number>
  device: Table<DeviceRow, string>
}

export type CacheDatabase = Dexie & {
  slices: Table<CachedSliceRow, string>
}

function openOutbox(): OutboxDatabase {
  const db = new Dexie(OUTBOX_DB_NAME) as OutboxDatabase
  db.version(1).stores({
    commands: '++seq, &idempotency_key, kind',
    receipts: 'idempotency_key, result',
    attempts: '++id, started_at',
    device: 'key',
  })
  return db
}

function openCache(): CacheDatabase {
  const db = new Dexie(CACHE_DB_NAME) as CacheDatabase
  db.version(1).stores({
    slices: 'reference_slice_id, site_id, [site_id+department_id], stored_at',
  })
  return db
}

/** The one outbox handle the app shares. Dexie opens lazily on first use. */
export const outboxDb: OutboxDatabase = openOutbox()
/** The one cache handle the app shares — a separate database on purpose (above). */
export const cacheDb: CacheDatabase = openCache()
