import type { SyncResult } from '@tajwal/contracts'

/**
 * The replay loop (spec §2.15: «`POST /sync/outbox {device_client_id, commands[]}` applies in
 * order; each command is idempotent by key; the server is authoritative»).
 *
 * OWED BY P3-T19 (lane A). The contract is fixed here so `app/test/pwa/outbox-survives-restart.spec.ts`
 * has a shape to be red against; the body is the lane's.
 *
 * What the spec asserts (all sourced):
 *   · reads `listOutbox()` (oldest first) and POSTs `/sync/outbox` through `api.post` with the
 *     device's own `device_client_id` (`device.ts`) and the commands in that order.
 *   · batches of at most `REPLAY_BATCH_MAX` (= `syncOutboxSchema.commands.max(1000)`,
 *     `sync.ts:583`), SEQUENTIAL, never in parallel (`sync.ts:540-542`); the next batch is not
 *     sent until the previous one answered.
 *   · every receipt clears its row (`applyReceipts`) — all four results (`sync.ts:590-594`).
 *   · a rejected fetch (`ApiError.status === 0`), a non-2xx, or a response whose `rows` do not
 *     account for every command sent (`total_row_count` reconciliation, `sync.ts:618-621`)
 *     leaves the unreceipted rows in place, marks them (`markAttemptFailed`), records a
 *     `failed` attempt, and STOPS — later batches are not sent past a failure, because the
 *     order is the guarantee.
 *   · an attempt row is recorded either way (`recordAttempt`), with the server's `synced_at` of
 *     the last batch that answered.
 *   · an empty outbox is a no-op that records nothing.
 */

export const REPLAY_BATCH_MAX = 1000

export type ReplayOutcome = {
  /** Commands put on the wire, over every batch sent. */
  sent: number
  batches: number
  cleared: number
  totals: Record<SyncResult, number>
  /** The server's `synced_at` of the last batch that answered; null when none did. */
  synced_at: string | null
  failed: boolean
  error: string | null
}

export async function replayOutbox(): Promise<ReplayOutcome> {
  throw new Error('replayOutbox is owed by P3-T19 (lane A) — app/src/pwa/replay.ts')
}
