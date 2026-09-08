import { useLiveQuery } from 'dexie-react-hooks'
import type { SyncCommandInput, SyncOutboxResult, SyncResult } from '@tajwal/contracts'
import { SYNC_RESULTS } from '@tajwal/contracts'
import {
  outboxDb,
  type OutboxCommandRow,
  type OutboxReceiptRow,
  type SyncAttemptRow,
} from './db'

/**
 * The outbox store (spec §2.15: «Outbox written first, synced first; cache disposable»).
 *
 * Pure table operations over `db.ts`'s `tajwal-outbox`. The replay LOOP — batching,
 * sequencing, the network — is `replay.ts`; the command BUILDER is `capture.ts`. This file
 * knows nothing about either: it writes rows in order, lists them in order, and clears the
 * ones a receipt names.
 */

/**
 * Writes the commands in ONE transaction, in the array's order — `seq` is auto-incremented
 * per row inside the transaction, so a sign-off's entries and its `sheet_sign` land as one
 * contiguous, ordered run and a crash mid-way writes none of them (a sheet signed over half
 * its rows is exactly the artefact §2.15 forbids).
 */
export async function enqueueCommands(commands: readonly SyncCommandInput[]): Promise<number> {
  if (commands.length === 0) return 0
  const enqueued_at = new Date().toISOString()
  return outboxDb.transaction('rw', outboxDb.commands, async () => {
    for (const command of commands) {
      await outboxDb.commands.add({
        idempotency_key: command.idempotency_key,
        kind: command.kind,
        command,
        enqueued_at,
        attempts: 0,
        last_error: null,
      })
    }
    return commands.length
  })
}

/** Oldest first — the order the server will apply them (`sync.ts:537-542`). */
export async function listOutbox(): Promise<OutboxCommandRow[]> {
  return outboxDb.commands.orderBy('seq').toArray()
}

export async function outboxDepth(): Promise<number> {
  return outboxDb.commands.count()
}

/** Pending `sheet_sign` commands — «كشوف بانتظار المزامنة» on T-10 counts SHEETS. */
export async function pendingSheetCount(): Promise<number> {
  return outboxDb.commands.where('kind').equals('sheet_sign').count()
}

/**
 * Stores the receipts and deletes the rows they name, in one transaction. ALL FOUR results
 * clear the row (`sync.ts:590-594`) — «a command left in the outbox after any receipt is a
 * command the tablet will send forever». A receipt naming a key this outbox does not hold is
 * stored and otherwise ignored. Returns how many rows were cleared.
 */
export async function applyReceipts(
  results: readonly SyncOutboxResult[],
  syncedAt: string,
): Promise<number> {
  if (results.length === 0) return 0
  const stored_at = new Date().toISOString()
  return outboxDb.transaction('rw', outboxDb.commands, outboxDb.receipts, async () => {
    let cleared = 0
    for (const result of results) {
      const row = await outboxDb.commands.where('idempotency_key').equals(result.idempotency_key).first()
      // The kind comes from the command row, or from the receipt that already cleared it (a
      // key receipted twice in one reply) — never fabricated (found in review).
      const earlier = row ? null : await outboxDb.receipts.get(result.idempotency_key)
      const receipt: OutboxReceiptRow = {
        ...result,
        kind: row?.kind ?? earlier?.kind ?? null,
        stored_at,
        synced_at: syncedAt,
      }
      await outboxDb.receipts.put(receipt)
      if (row?.seq !== undefined) {
        await outboxDb.commands.delete(row.seq)
        cleared += 1
      }
    }
    return cleared
  })
}

/** Marks the rows an attempt carried without a receipt — «still here, and here is why». */
export async function markAttemptFailed(keys: readonly string[], error: string): Promise<void> {
  if (keys.length === 0) return
  await outboxDb.transaction('rw', outboxDb.commands, async () => {
    for (const key of keys) {
      const row = await outboxDb.commands.where('idempotency_key').equals(key).first()
      if (row?.seq === undefined) continue
      await outboxDb.commands.update(row.seq, { attempts: row.attempts + 1, last_error: error })
    }
  })
}

export async function recordAttempt(attempt: Omit<SyncAttemptRow, 'id'>): Promise<number> {
  return outboxDb.attempts.add(attempt)
}

export async function listAttempts(limit = 20): Promise<SyncAttemptRow[]> {
  return outboxDb.attempts.orderBy('id').reverse().limit(limit).toArray()
}

export async function listReceipts(limit = 100): Promise<OutboxReceiptRow[]> {
  const rows = await outboxDb.receipts.toArray()
  return rows.sort((a, b) => (a.stored_at < b.stored_at ? 1 : -1)).slice(0, limit)
}

/** Every `SyncResult` key present, always — a fifth result in `enums.ts` is a compile error
 *  here (`satisfies`), and a missing key would read as zero in one screen and «unknown» in
 *  the next (`sync.ts:628-634`). */
export function emptyTotals(): Record<SyncResult, number> {
  const totals = {} as Record<SyncResult, number>
  for (const result of SYNC_RESULTS) totals[result] = 0
  return totals
}

// ── live views for the screens ─────────────────────────────────────────────────────────────

/** `undefined` until the first read settles; then the rows, oldest first. */
export function useOutbox(): OutboxCommandRow[] | undefined {
  return useLiveQuery(() => listOutbox(), [])
}

export function useOutboxDepth(): number | undefined {
  return useLiveQuery(() => outboxDepth(), [])
}

export function usePendingSheetCount(): number | undefined {
  return useLiveQuery(() => pendingSheetCount(), [])
}

export function useSyncAttempts(limit = 20): SyncAttemptRow[] | undefined {
  return useLiveQuery(() => listAttempts(limit), [limit])
}

export function useReceipts(limit = 100): OutboxReceiptRow[] | undefined {
  return useLiveQuery(() => listReceipts(limit), [limit])
}
