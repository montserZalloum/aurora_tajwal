import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ulid } from 'ulid'
import {
  syncCommandSchema,
  syncOutboxSchema,
  type SyncCommandInput,
  type SyncOutboxReplayResponse,
  type SyncOutboxResult,
  type SyncReferenceSliceResponse,
} from '@tajwal/contracts'
import {
  CACHE_DB_NAME,
  OUTBOX_DB_NAME,
  REPLAY_BATCH_MAX,
  applyReceipts,
  cacheDb,
  emptyTotals,
  enqueueCommands,
  evictCache,
  getDevice,
  listAttempts,
  listOutbox,
  listReceipts,
  outboxDb,
  readSlice,
  replayOutbox,
  storeSlice,
} from '../../src/pwa'

/**
 * The outbox survives a restart, and the replay clears it only on a receipt (spec §2.15;
 * `sync.ts:33-36, 120-131, 535-594`; `gate.md:143` item 11 «capture a day offline, kill and
 * reopen the app → the outbox still holds it»). OWNER: **P3-T19** (`tasks.md`'s «PWA: T-10,
 * T-11» row; this file is named there and in `t10.spec.tsx`'s and `t11.spec.tsx`'s boundary
 * notes as the file that owns the MECHANISM those two decline to re-prove).
 *
 * ## What is red, what is green, and why each is which
 *
 * `app/src/pwa/` was written by the orchestrator as the wave's shared surface (ORCHESTRATION
 * §2.3): the two Dexie databases (`db.ts`), the device row (`device.ts`), the outbox and cache
 * table operations (`outbox.ts`, `cache.ts`). Those are REAL, so the tests in §1–§3 below
 * are green today by construction and are here as the regression guard for the property the
 * gate names — the same discipline `t11.spec.tsx` applies to «already shipped, guarded».
 * `replayOutbox()` (`replay.ts`) is a THROWING STUB owed by the lane, so every test in §4–§8
 * is red for exactly one reason — `replayOutbox is owed by P3-T19` — and turns green
 * untouched when the loop lands. None asserts today's throw.
 *
 * ## «Survives a restart» in jsdom, honestly
 *
 * A vitest worker cannot kill and reopen a browser. What it CAN prove is the thing a restart
 * tests: that the rows are in IndexedDB and not in JavaScript memory. §1 therefore reads them
 * back through the RAW `indexedDB` API — a second, independent connection to the same named
 * database, opened without Dexie — and separately closes and reopens the Dexie handle.
 * `fake-indexeddb` (test/setup.ts) is a full IndexedDB implementation, not a mock, so a row
 * that comes back through the raw connection was durably written by the store's own
 * transaction semantics.
 *
 * ## Golden numbers
 *
 * None from the corpus. Seconds values (`28_800` = 8 h) are this file's own inputs and are
 * never asserted as hours. `REPLAY_BATCH_MAX` is `syncOutboxSchema.commands.max(1000)`
 * (`sync.ts:583`) and is imported, never retyped. Every command this file enqueues is built
 * through `syncCommandSchema.parse` so a shape the contract refuses cannot reach the store.
 *
 * ## The boundary
 *
 * Nothing here renders a screen (`t10.spec.tsx`, `t11.spec.tsx`), decides staleness or builds
 * a command from a capture (`degrade-not-refuse.spec.ts`), or proves the SERVER's conflict,
 * idempotency or re-validation rules (`api/test/gates/p3/sync-*.spec.ts`,
 * `offline-week.spec.ts`, landed). The fetch stub answers with whatever receipt shape a test
 * needs; it is not a server.
 */

const SLICE_ID = 'SLICE-RESTART-1'

function manualEntry(key = ulid()): SyncCommandInput {
  return syncCommandSchema.parse({
    idempotency_key: key,
    kind: 'manual_entry',
    captured_at: '2026-08-26T15:10:00+03:00',
    reference_slice_id: SLICE_ID,
    payload: {
      contract_id: 'CNT-RESTART-1',
      entry_date: '2026-08-26',
      seconds: { seconds: 28_800 },
      accepted_suggestion: true,
      suggested_seconds: { seconds: 28_800 },
    },
  })
}

function sheetSign(key = ulid()): SyncCommandInput {
  return syncCommandSchema.parse({
    idempotency_key: key,
    kind: 'sheet_sign',
    captured_at: '2026-08-26T15:12:00+03:00',
    reference_slice_id: SLICE_ID,
    department_id: 'DEPT-RESTART-1',
    sheet_date: '2026-08-26',
    payload: { signed_by: null, note: null },
  })
}

function slice(): SyncReferenceSliceResponse {
  return {
    reference_slice_id: SLICE_ID,
    site_id: 'JPMC',
    department_id: null,
    covers_from: '2026-08-26',
    covers_to: '2026-08-26',
    generated_at: '2026-08-26T06:00:00+03:00',
    roster_version_hash: 'RVH-RESTART-1',
    server_time: '2026-08-26T06:00:00+03:00',
    age: { seconds: 0 },
    age_days: 0,
    staleness_window_days: 7,
    warning_at_days: 5,
    stale: false,
    employees: [],
    contracts: [],
    roster_days: [],
    reason_codes: [],
    leave_days: [],
    counts: { employees: 0, contracts: 0, roster_days: 0, reason_codes: 0, leave_days: 0 },
  }
}

/** A second, Dexie-free connection to the named database — «is it really in IndexedDB». */
function rawReadAll(dbName: string, store: string): Promise<unknown[]> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(dbName)
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      try {
        const tx = db.transaction(store, 'readonly')
        const all = tx.objectStore(store).getAll()
        all.onsuccess = () => {
          db.close()
          resolve(all.result as unknown[])
        }
        all.onerror = () => reject(all.error)
      } catch (error) {
        db.close()
        reject(error)
      }
    }
  })
}

// ── the fetch stub (PD-164 — no msw; the same shape as t10/t11's) ─────────────────────────

type Sent = { url: string; method: string; body: unknown; headers: Record<string, string> }
let sent: Sent[] = []
let answer: (call: Sent, index: number) => Promise<Response>

function replyFor(commands: readonly SyncCommandInput[], overrides: Partial<SyncOutboxResult>[] = []): SyncOutboxReplayResponse {
  const rows = commands.map((command, i) => ({
    idempotency_key: command.idempotency_key,
    result: 'applied' as const,
    ...(overrides[i] ?? {}),
  }))
  const totals = emptyTotals()
  for (const row of rows) totals[row.result] += 1
  return {
    device_client_id: 'ignored-by-the-client',
    rows,
    total_row_count: rows.length,
    totals,
    synced_at: `2026-08-27T09:00:0${Math.min(9, sent.length)}+03:00`,
    trace_id: `TRACE-${sent.length}`,
  }
}

function json(body: unknown, status = 201): Promise<Response> {
  return Promise.resolve(
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }),
  )
}

beforeEach(async () => {
  sent = []
  answer = (call) => json(replyFor((call.body as { commands: SyncCommandInput[] }).commands))
  vi.stubGlobal(
    'fetch',
    vi.fn((input: unknown, init: RequestInit = {}) => {
      const headers = Object.fromEntries(
        Object.entries((init.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]),
      )
      const call: Sent = {
        url: String(input),
        method: (init.method ?? 'GET').toUpperCase(),
        body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
        headers,
      }
      sent.push(call)
      return answer(call, sent.length - 1)
    }),
  )
  await outboxDb.open()
  await cacheDb.open()
  await Promise.all([
    outboxDb.commands.clear(),
    outboxDb.receipts.clear(),
    outboxDb.attempts.clear(),
    cacheDb.slices.clear(),
  ])
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const OUTBOX_URL = /^\/api\/sync\/outbox$/
const outboxPosts = () => sent.filter((c) => c.method === 'POST' && OUTBOX_URL.test(c.url))

// ═══════════════════════════════════════════════════════════════════════════════════════════
// 1. the outbox is in IndexedDB, in capture order — green by construction, guarded
// ═══════════════════════════════════════════════════════════════════════════════════════════

describe('the outbox is durable and ordered (spec §2.15 «outbox written first»; gate.md:143)', () => {
  it('writes commands to the tajwal-outbox database so a raw, Dexie-free connection reads them back in capture order', async () => {
    const first = manualEntry()
    const second = manualEntry()
    const sign = sheetSign()
    await enqueueCommands([first, second, sign])

    const raw = (await rawReadAll(OUTBOX_DB_NAME, 'commands')) as Array<{ idempotency_key: string; seq: number }>
    expect(
      raw.map((row) => row.idempotency_key),
      'the rows a second IndexedDB connection reads are not the rows enqueued, in order — the ' +
        'outbox is living in JavaScript memory, which a restart empties',
    ).toEqual([first.idempotency_key, second.idempotency_key, sign.idempotency_key])
    expect(raw.map((row) => row.seq)).toEqual([...raw.map((row) => row.seq)].sort((a, b) => a - b))
  })

  it('answers the same rows in the same order after the Dexie handle is closed and reopened', async () => {
    const commands = [manualEntry(), manualEntry(), sheetSign()]
    await enqueueCommands(commands)

    outboxDb.close()
    await outboxDb.open()

    const rows = await listOutbox()
    expect(rows.map((row) => row.command)).toEqual(commands)
    expect(rows.every((row) => row.attempts === 0 && row.last_error === null)).toBe(true)
  })

  it('refuses the same idempotency_key twice — «a RETRY is a retry» (sync.ts:49-58), never a second row', async () => {
    const one = manualEntry()
    await enqueueCommands([one])
    await expect(enqueueCommands([{ ...one }])).rejects.toBeTruthy()
    expect(await listOutbox()).toHaveLength(1)
  })

  it('writes a sign-off atomically: a batch with one refused key writes none of its rows', async () => {
    const one = manualEntry()
    await enqueueCommands([one])
    const fresh = manualEntry()
    await expect(enqueueCommands([fresh, { ...one }, sheetSign()])).rejects.toBeTruthy()
    expect(
      (await listOutbox()).map((row) => row.idempotency_key),
      'a sheet_sign or an entry landed without the rest of its sign-off — the write is not one transaction',
    ).toEqual([one.idempotency_key])
  })
})

// ═══════════════════════════════════════════════════════════════════════════════════════════
// 2. the device id lives beside the outbox, not in the cache — green, guarded
// ═══════════════════════════════════════════════════════════════════════════════════════════

describe('device_client_id is generated once and persisted in the OUTBOX database (sync.ts:60-66)', () => {
  it('answers the same id on every call, at least 8 characters, stored in tajwal-outbox and nowhere in tajwal-cache', async () => {
    const a = await getDevice()
    const b = await getDevice()
    expect(a.device_client_id).toBe(b.device_client_id)
    expect(a.device_client_id.length).toBeGreaterThanOrEqual(8)

    const rawDevice = (await rawReadAll(OUTBOX_DB_NAME, 'device')) as Array<{ device_client_id: string }>
    expect(rawDevice.map((row) => row.device_client_id)).toEqual([a.device_client_id])

    await storeSlice(slice())
    const cacheStores = await new Promise<string[]>((resolve, reject) => {
      const open = indexedDB.open(CACHE_DB_NAME)
      open.onerror = () => reject(open.error)
      open.onsuccess = () => {
        const names = Array.from(open.result.objectStoreNames)
        open.result.close()
        resolve(names)
      }
    })
    expect(cacheStores, 'the device row must not live in the disposable database').not.toContain('device')
  })
})

// ═══════════════════════════════════════════════════════════════════════════════════════════
// 3. the cache is disposable and the outbox is not — green, guarded
// ═══════════════════════════════════════════════════════════════════════════════════════════

describe('evicting the cache leaves the outbox and the device untouched (sync.ts:33-36)', () => {
  it('after evictCache(): readSlice() is null, listOutbox() is unchanged, getDevice() is unchanged', async () => {
    const device = await getDevice()
    await storeSlice(slice())
    const commands = [manualEntry(), sheetSign()]
    await enqueueCommands(commands)
    expect(await readSlice('JPMC')).not.toBeNull()

    await evictCache()

    expect(await readSlice('JPMC'), 'the slice should be gone — that is what eviction means').toBeNull()
    expect((await listOutbox()).map((row) => row.command)).toEqual(commands)
    expect((await getDevice()).device_client_id).toBe(device.device_client_id)
  })
})

// ═══════════════════════════════════════════════════════════════════════════════════════════
// 4. the replay posts the outbox, oldest first, as this device — RED until replay.ts lands
// ═══════════════════════════════════════════════════════════════════════════════════════════

describe('replayOutbox() sends POST /api/sync/outbox {device_client_id, commands[]} oldest first (sync.ts:535-542)', () => {
  it('posts every pending command in seq order under the persisted device_client_id, and the body parses with syncOutboxSchema', async () => {
    const device = await getDevice()
    const commands = [manualEntry(), manualEntry(), sheetSign()]
    await enqueueCommands(commands)

    const outcome = await replayOutbox()

    const posts = outboxPosts()
    expect(posts, 'no POST /api/sync/outbox was sent').toHaveLength(1)
    const body = posts[0]!.body as { device_client_id: string; commands: SyncCommandInput[] }
    expect(syncOutboxSchema.safeParse(body).success, 'the request body does not parse with syncOutboxSchema').toBe(true)
    expect(body.device_client_id).toBe(device.device_client_id)
    expect(body.commands).toEqual(commands)
    expect(posts[0]!.headers['idempotency-key'], 'CONVENTIONS §4: every non-GET carries an Idempotency-Key').toBeTruthy()

    expect(outcome.sent).toBe(3)
    expect(outcome.batches).toBe(1)
    expect(outcome.failed).toBe(false)
  })

  it('sends nothing and records no attempt when the outbox is empty', async () => {
    const outcome = await replayOutbox()
    expect(outboxPosts()).toHaveLength(0)
    expect(outcome.sent).toBe(0)
    expect(await listAttempts()).toHaveLength(0)
  })
})

// ═══════════════════════════════════════════════════════════════════════════════════════════
// 5. every receipt clears its row — all four results (sync.ts:590-594) — RED
// ═══════════════════════════════════════════════════════════════════════════════════════════

describe('a receipt — applied, duplicate, conflict_queued or rejected — clears the row; nothing else does', () => {
  it('clears all four, keeps the receipts (with rejection_reason and conflict_item_id) for T-11, and records an ok attempt with the server synced_at', async () => {
    const commands = [manualEntry(), manualEntry(), manualEntry(), manualEntry()]
    await enqueueCommands(commands)
    answer = (call) =>
      json(
        replyFor((call.body as { commands: SyncCommandInput[] }).commands, [
          { result: 'applied', record_id: 'REC-1' },
          { result: 'duplicate' },
          { result: 'conflict_queued', conflict_item_id: 'RQI-CONFLICT-1' },
          { result: 'rejected', rejection_reason: 'closed period' },
        ]),
      )

    const outcome = await replayOutbox()

    expect(await listOutbox(), 'a receipted command is still in the outbox — it will be sent forever').toHaveLength(0)
    expect(outcome.cleared).toBe(4)
    expect(outcome.totals).toEqual({ applied: 1, duplicate: 1, conflict_queued: 1, rejected: 1 })
    expect(outcome.synced_at).toBeTruthy()

    const receipts = await listReceipts()
    const byKey = new Map(receipts.map((r) => [r.idempotency_key, r]))
    expect(byKey.get(commands[3]!.idempotency_key)?.rejection_reason).toBe('closed period')
    expect(byKey.get(commands[2]!.idempotency_key)?.conflict_item_id).toBe('RQI-CONFLICT-1')

    const attempts = await listAttempts()
    expect(attempts).toHaveLength(1)
    expect(attempts[0]).toMatchObject({ outcome: 'ok', sent: 4, cleared: 4, synced_at: outcome.synced_at })
  })

  it('applyReceipts() itself ignores a receipt for a key this outbox never held', async () => {
    const one = manualEntry()
    await enqueueCommands([one])
    const cleared = await applyReceipts(
      [{ idempotency_key: ulid(), result: 'applied' }, { idempotency_key: one.idempotency_key, result: 'applied' }],
      '2026-08-27T09:00:00+03:00',
    )
    expect(cleared).toBe(1)
    expect(await listOutbox()).toHaveLength(0)
  })
})

// ═══════════════════════════════════════════════════════════════════════════════════════════
// 6. batches of at most REPLAY_BATCH_MAX, strictly sequential (sync.ts:540-542, 577-583) — RED
// ═══════════════════════════════════════════════════════════════════════════════════════════

describe('an outbox larger than the cap goes as SEQUENTIAL batches, never in parallel', () => {
  it(`splits ${REPLAY_BATCH_MAX + 1} commands into two requests, the second sent only after the first answered, preserving order across the seam`, async () => {
    const commands = Array.from({ length: REPLAY_BATCH_MAX + 1 }, () => manualEntry())
    await enqueueCommands(commands)

    let firstAnswered = false
    let secondSentBeforeFirstAnswered = false
    answer = (call, index) => {
      const body = call.body as { commands: SyncCommandInput[] }
      if (index === 0) {
        return new Promise((resolve) =>
          setTimeout(() => {
            firstAnswered = true
            resolve(json(replyFor(body.commands)))
          }, 30),
        )
      }
      if (!firstAnswered) secondSentBeforeFirstAnswered = true
      return json(replyFor(body.commands))
    }

    const outcome = await replayOutbox()

    const posts = outboxPosts()
    expect(posts).toHaveLength(2)
    expect(secondSentBeforeFirstAnswered, 'the second batch left before the first was answered — ordering is now the TCP stack\'s').toBe(false)
    const firstKeys = (posts[0]!.body as { commands: SyncCommandInput[] }).commands.map((c) => c.idempotency_key)
    const secondKeys = (posts[1]!.body as { commands: SyncCommandInput[] }).commands.map((c) => c.idempotency_key)
    expect(firstKeys).toEqual(commands.slice(0, REPLAY_BATCH_MAX).map((c) => c.idempotency_key))
    expect(secondKeys).toEqual([commands[REPLAY_BATCH_MAX]!.idempotency_key])
    expect(outcome.batches).toBe(2)
    expect(outcome.sent).toBe(REPLAY_BATCH_MAX + 1)
    expect(await listOutbox()).toHaveLength(0)
  })
})

// ═══════════════════════════════════════════════════════════════════════════════════════════
// 7. a refused network changes nothing in the outbox (sync.ts:120-125) — RED
// ═══════════════════════════════════════════════════════════════════════════════════════════

describe('a rejected fetch leaves every row in place, marks the attempt on the rows, and records a failed attempt', () => {
  it('after fetch rejects: listOutbox() unchanged, attempts=1 and last_error set on each row, one failed attempt row, outcome.failed', async () => {
    const commands = [manualEntry(), sheetSign()]
    await enqueueCommands(commands)
    answer = () => Promise.reject(new TypeError('network unreachable — ما فيها بث'))

    const outcome = await replayOutbox()

    expect(outcome.failed).toBe(true)
    expect(outcome.cleared).toBe(0)
    expect(outcome.synced_at).toBeNull()
    const rows = await listOutbox()
    expect(rows.map((row) => row.command)).toEqual(commands)
    expect(rows.every((row) => row.attempts === 1 && row.last_error !== null)).toBe(true)
    const attempts = await listAttempts()
    expect(attempts).toHaveLength(1)
    expect(attempts[0]).toMatchObject({ outcome: 'failed', sent: 2, cleared: 0 })
    expect(attempts[0]!.error).toBeTruthy()
  })

  it('a store failure inside the replay is a failed attempt with an error, never a rejection at the button', async () => {
    await enqueueCommands([manualEntry()])
    outboxDb.close()
    let outcome: Awaited<ReturnType<typeof replayOutbox>> | null = null
    try {
      outcome = await replayOutbox()
    } finally {
      await outboxDb.open()
    }
    expect(outcome?.failed).toBe(true)
    expect(outcome?.error).toBeTruthy()
    expect(await listOutbox()).toHaveLength(1)
  })

  it('a non-2xx envelope is the same: nothing cleared, the row keeps the server\'s Arabic message as its last_error', async () => {
    await enqueueCommands([manualEntry()])
    answer = () =>
      json(
        { code: 'PermissionDenied', message_ar: 'غير مصرّح', message_en: 'missing attendance.adjustment.create', trace_id: 'T' },
        403,
      )

    const outcome = await replayOutbox()

    expect(outcome.failed).toBe(true)
    const rows = await listOutbox()
    expect(rows).toHaveLength(1)
    expect(rows[0]!.last_error).toBe('غير مصرّح')
    expect(rows[0]!.last_error).not.toContain('PermissionDenied')
  })
})

// ═══════════════════════════════════════════════════════════════════════════════════════════
// 8. the reply is reconciled against what was sent (sync.ts:615-621) — RED
// ═══════════════════════════════════════════════════════════════════════════════════════════

describe('a reply that does not account for every command sent clears only what it receipted', () => {
  it('two sent, one receipted: one cleared, one kept and marked, the attempt is failed', async () => {
    const commands = [manualEntry(), manualEntry()]
    await enqueueCommands(commands)
    answer = (call) => {
      const body = call.body as { commands: SyncCommandInput[] }
      return json(replyFor([body.commands[0]!]))
    }

    const outcome = await replayOutbox()

    expect(outcome.cleared).toBe(1)
    expect(outcome.failed).toBe(true)
    const rows = await listOutbox()
    expect(rows.map((row) => row.idempotency_key)).toEqual([commands[1]!.idempotency_key])
    expect(rows[0]!.attempts).toBe(1)
    expect((await listAttempts())[0]).toMatchObject({ outcome: 'failed', sent: 2, cleared: 1 })
  })

  it('first batch receipted, second batch refused: the first is cleared, the second stays, THE THIRD IS NEVER SENT, synced_at is the first\'s', async () => {
    // Three batches, failing on the SECOND — so «stops past a failure» is distinguishable
    // from «continues» (a failure on the last batch cannot tell them apart; found in review).
    const commands = Array.from({ length: 2 * REPLAY_BATCH_MAX + 1 }, () => manualEntry())
    await enqueueCommands(commands)
    let firstSyncedAt: string | null = null
    answer = (call, index) => {
      if (index === 0) {
        const reply = replyFor((call.body as { commands: SyncCommandInput[] }).commands)
        firstSyncedAt = reply.synced_at
        return json(reply)
      }
      return Promise.reject(new TypeError('dropped on the road'))
    }

    const outcome = await replayOutbox()

    expect(outboxPosts(), 'a third batch was sent past a failed second — the order is the guarantee').toHaveLength(2)
    expect(outcome.failed).toBe(true)
    expect(outcome.cleared).toBe(REPLAY_BATCH_MAX)
    expect(outcome.synced_at).toBe(firstSyncedAt)
    const rows = await listOutbox()
    expect(rows.map((row) => row.idempotency_key)).toEqual(commands.slice(REPLAY_BATCH_MAX).map((c) => c.idempotency_key))
  })

  it('a receipt naming a command from a LATER, UNSENT batch clears nothing of that batch — the command was never on the wire', async () => {
    const commands = Array.from({ length: REPLAY_BATCH_MAX + 2 }, () => manualEntry())
    await enqueueCommands(commands)
    const victim = commands[REPLAY_BATCH_MAX + 1]!
    answer = (call, index) => {
      const body = call.body as { commands: SyncCommandInput[] }
      if (index === 0) {
        const reply = replyFor(body.commands)
        return json({ ...reply, rows: [...reply.rows, { idempotency_key: victim.idempotency_key, result: 'applied' as const }] })
      }
      return json(replyFor(body.commands))
    }

    const outcome = await replayOutbox()

    // The first batch's own thousand are cleared; the reply that also named a command it was
    // not sent is reconciled as a failure, so the second batch is not attempted and the victim
    // is still in the outbox, unsent.
    expect(outcome.cleared).toBe(REPLAY_BATCH_MAX)
    expect(outcome.failed).toBe(true)
    const rows = await listOutbox()
    expect(rows.map((row) => row.idempotency_key), 'the never-sent command was deleted by a foreign receipt').toContain(victim.idempotency_key)
    expect(rows).toHaveLength(2)
  })

  it('totals are derived from the receipts applied, never copied from the server\'s aggregate', async () => {
    await enqueueCommands([manualEntry(), manualEntry()])
    answer = (call) => {
      const body = call.body as { commands: SyncCommandInput[] }
      const reply = replyFor([body.commands[0]!])
      return json({ ...reply, totals: { ...reply.totals, applied: 2 } })
    }
    const outcome = await replayOutbox()
    expect(outcome.totals.applied).toBe(1)
    expect(outcome.cleared).toBe(1)
    expect(outcome.failed).toBe(true)
  })
})
