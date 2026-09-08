import type { SyncOutboxReplayResponse, SyncResult } from '@tajwal/contracts'
import { api, ApiError } from '../api/client'
import { getDevice } from './device'
import {
  applyReceipts,
  emptyTotals,
  listOutbox,
  markAttemptFailed,
  recordAttempt,
} from './outbox'

/**
 * The replay loop (spec §2.15: «`POST /sync/outbox {device_client_id, commands[]}` applies in
 * order; each command is idempotent by key; the server is authoritative»).
 *
 * IMPLEMENTED in P3-T19 (lane A). The rules `outbox-survives-restart.spec.ts` asserts (all
 * sourced):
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
 *
 * This is NOT a hook: it runs from T-11's button or a background trigger alike, which is why
 * it posts through `api.post` rather than a TanStack mutation (`app/src/api/sync.ts:10-12`).
 *
 * DEBT (review, P3-T19): each batch POST carries a fresh `Idempotency-Key` header rather than a
 * key stable across retries of the same batch (`client.ts:9-11`). Per-command receipts make a
 * retry safe regardless; a stable batch key would only be a second line of defence, and a
 * naive one (first+last command key) collides when the middle of a batch was receipted and
 * its ends were not — so it is recorded rather than done.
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

/** One line for `last_error` / the attempt row — the server's own `code` leads when there is
 *  one, because T-11 renders it beside the command and «PermissionDenied» is actionable in a
 *  way «network unreachable» is not. */
function describeFailure(error: unknown): string {
  if (error instanceof ApiError) {
    return `${error.code}: ${error.messageEn || error.messageAr || `status ${error.status}`}`
  }
  if (error instanceof Error) return error.message
  return String(error)
}

export async function replayOutbox(): Promise<ReplayOutcome> {
  const started_at = new Date().toISOString()
  try {
    return await replay(started_at)
  } catch (error) {
    // A store failure (a closed database, a quota refusal) — not a network one. Nothing is
    // lost (Dexie rolled the write back; the server answers `duplicate` next time), but the
    // attempt log's one job is «آخر مزامنة ناجحة», so it must see this too.
    const errorText = describeFailure(error)
    try {
      await recordAttempt({
        started_at,
        finished_at: new Date().toISOString(),
        outcome: 'failed',
        sent: 0,
        cleared: 0,
        totals: null,
        synced_at: null,
        error: errorText,
      })
    } catch {
      // the store itself is down — there is nowhere left to record it
    }
    return { sent: 0, batches: 0, cleared: 0, totals: emptyTotals(), synced_at: null, failed: true, error: errorText }
  }
}

async function replay(started_at: string): Promise<ReplayOutcome> {
  const rows = await listOutbox()
  if (rows.length === 0) {
    // A no-op: nothing sent, NOTHING RECORDED — an attempt row per empty poll would bury
    // the attempt log's one job (reconciling «آخر مزامنة ناجحة») in noise.
    return {
      sent: 0,
      batches: 0,
      cleared: 0,
      totals: emptyTotals(),
      synced_at: null,
      failed: false,
      error: null,
    }
  }

  const device = await getDevice()
  const totals = emptyTotals()
  let sent = 0
  let batches = 0
  let cleared = 0
  let syncedAt: string | null = null
  let answeredAny = false
  let failed = false
  let errorText: string | null = null

  for (let offset = 0; offset < rows.length; offset += REPLAY_BATCH_MAX) {
    const batch = rows.slice(offset, offset + REPLAY_BATCH_MAX)
    const commands = batch.map((row) => row.command)
    // «Sent» counts what went ON THE WIRE: a refused connection carried the command even
    // though no receipt can ever come back for this attempt (sync.ts:120-131).
    sent += commands.length
    batches += 1

    let response: SyncOutboxReplayResponse
    try {
      response = await api.post<SyncOutboxReplayResponse>('/sync/outbox', {
        device_client_id: device.device_client_id,
        commands,
      })
    } catch (error) {
      // Offline, a non-2xx envelope, an HTML proxy page — all land here as one failure:
      // mark the batch's rows, record the attempt, STOP. Later batches are not sent past
      // a failure because the order is the guarantee (sync.ts:540-542).
      failed = true
      errorText = describeFailure(error)
      await markAttemptFailed(commands.map((command) => command.idempotency_key), errorText)
      break
    }

    answeredAny = true
    syncedAt = response.synced_at
    // ONLY receipts for commands THIS batch put on the wire clear anything: a receipt naming
    // a command from a later, unsent batch would delete it from the outbox without it ever
    // having been sent (found in review). Foreign keys count against the reply below.
    const inBatch = new Set(commands.map((command) => command.idempotency_key))
    const own = response.rows.filter((row) => inBatch.has(row.idempotency_key))
    const foreign = response.rows.length - own.length
    // Totals are derived from the receipts actually applied, never copied from the server's
    // aggregate — a truncated reply must not over-report on T-11.
    const seen = new Set<string>()
    for (const row of own) {
      if (seen.has(row.idempotency_key)) continue
      seen.add(row.idempotency_key)
      totals[row.result as SyncResult] += 1
    }
    cleared += await applyReceipts(own, response.synced_at)

    // INV-9 reconciliation (sync.ts:615-621): the reply must account for EVERY command sent —
    // a batch the server truncated is a lost day nobody is looking for. Whatever was receipted
    // stays cleared; the rest are marked and the replay stops here.
    const missing = commands.filter((command) => !seen.has(command.idempotency_key))
    if (response.total_row_count !== commands.length || missing.length > 0 || foreign > 0) {
      failed = true
      errorText =
        `TruncatedReplay: the server receipted ${seen.size} of ${commands.length} ` +
        `commands sent${foreign > 0 ? ` and named ${foreign} it was not sent` : ''} — the unreceipted rows stay in the outbox`
      await markAttemptFailed(
        missing.map((command) => command.idempotency_key),
        errorText,
      )
      break
    }
  }

  await recordAttempt({
    started_at,
    finished_at: new Date().toISOString(),
    outcome: failed ? 'failed' : 'ok',
    sent,
    cleared,
    totals: answeredAny ? totals : null,
    synced_at: syncedAt,
    error: errorText,
  })

  return { sent, batches, cleared, totals, synced_at: syncedAt, failed, error: errorText }
}
