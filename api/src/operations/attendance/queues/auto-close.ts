import {
  MEASURED_QUEUE_KINDS,
  QUEUE_KIND_LIFECYCLE,
  type MeasuredQueueKind,
  type QueueKind,
  type QueueKindOwner,
} from '@tajwal/contracts'
import { createAuditWriter } from '../../../kernel/audit/index.js'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'

/**
 * THE ONE WAY THE SYSTEM CLOSES A REVIEW-QUEUE ITEM WHOSE CONDITION HAS GONE.
 *
 * A `measured` queue kind (`QUEUE_KIND_LIFECYCLE`, contracts) is a finding the system
 * computed from data. When the data is corrected — from the queue, from another screen, by a
 * re-import, by a payroll re-run — the item has nothing left for a reviewer to do, and leaving
 * it open is how a stale «عدم تطابق مع الروستر» or a «صافي سالب» that no longer exists ends up
 * blocking a close nobody can explain. Each owning module therefore registers, at boot, a
 * RE-CHECK per measured kind it owns:
 *
 *     registerQueueRechecks('payroll', { negative_net: …, tax_brackets_missing: …, … })
 *
 * The map's type is every measured kind of that owner, so leaving one out does not compile;
 * `missingQueueRechecks()` (asserted by a boot spec) catches an owner that never registers.
 *
 * A re-check is a READ: given open items, it returns the ones whose condition it has
 * positively measured gone, each with an Arabic note naming the numbers that cleared it.
 * Anything it cannot measure — the subject deleted, out of scope, a frozen month it cannot
 * read — it leaves open: a missing measurement is not a settled one.
 *
 * `closeClearedQueueItems` writes the closure: `status = 'resolved'`, `resolution_kind =
 * 'condition_cleared'` (admissible to no person), `resolved_by = 'system'`, the note, and one
 * audit row per item with the before/after rows. It refuses a `decision` or `dormant` kind.
 * Deferred and escalated items close too — those states are about WHEN someone looks, and the
 * finding they were waiting on is gone.
 *
 * RAISERS: an item closed this way was never reviewed. A raiser that de-duplicates against
 * resolved items (rather than the open-subject `ON CONFLICT` of `raiseQueueItems`) must not
 * count a `condition_cleared` item, or a condition that comes back is never raised again.
 *
 * Event-driven closers that predate this module (pairing, badge mapping, attribution, the
 * classification coverage reconciler, …) stay where they are: they close at the moment of the
 * fix with their own meaningful resolution. The registered re-checks are the safety net the
 * hourly sweep runs over every open item, so a path those closers do not see is still caught.
 */

export const SYSTEM_ACTOR = 'system'

/** What a re-check reads about each open item. */
export type OpenQueueItem = {
  id: string
  legal_entity_id: string
  kind: QueueKind
  subject_ref: Record<string, unknown>
  evidence: Record<string, unknown>
  period: string | null
  person_id: string | null
  site_id: string | null
  department_id: string | null
  import_batch_id: string | null
  status: 'open' | 'deferred' | 'escalated'
  detected_at: Date
}

/** An item a re-check measured clear, with the Arabic note the closure carries. */
export type ClearedQueueItem = { id: string; note: string }

/**
 * Reads only. Returns the subset of `items` whose condition is measured gone. `tx` is the
 * transaction holding the items' row locks; a re-check may read through it or the pool.
 */
export type QueueRecheck = (items: readonly OpenQueueItem[], tx: Tx) => Promise<readonly ClearedQueueItem[]>

const registry = new Map<MeasuredQueueKind, QueueRecheck>()
const pending = new WeakSet<QueueRecheck>()

/**
 * A placeholder for a kind whose re-check is not written yet. It closes nothing, and
 * `missingQueueRechecks()` still reports the kind — so the boot spec stays red until it is
 * replaced. Never leave one in a merged tree.
 */
export function pendingQueueRecheck(): QueueRecheck {
  const recheck: QueueRecheck = async () => []
  pending.add(recheck)
  return recheck
}

/** Registered by each owning module at boot. A second registration replaces the first
 *  (`createTestApp()` compiles `AppModule` once per spec file). */
export function registerQueueRechecks<O extends QueueKindOwner>(
  owner: O,
  rechecks: { readonly [K in MeasuredQueueKind<O>]: QueueRecheck },
): void {
  for (const [kind, recheck] of Object.entries(rechecks) as [MeasuredQueueKind, QueueRecheck][]) {
    const lifecycle = QUEUE_KIND_LIFECYCLE[kind]
    if (lifecycle.lifecycle !== 'measured' || lifecycle.owner !== owner) {
      throw new Error(`registerQueueRechecks(${owner}): ${kind} is not a measured kind of ${owner}`)
    }
    registry.set(kind, recheck)
  }
}

/** Every measured kind with no re-check registered — empty once the app has booted. */
export function missingQueueRechecks(): MeasuredQueueKind[] {
  return MEASURED_QUEUE_KINDS.filter((kind) => {
    const recheck = registry.get(kind)
    return !recheck || pending.has(recheck)
  })
}

export function queueRecheckFor(kind: MeasuredQueueKind): QueueRecheck | undefined {
  return registry.get(kind)
}

/**
 * Closes `cleared` items of `kind` as the system. Only rows still unresolved are touched (a
 * person's resolution in the meantime wins). Returns the ids closed.
 */
export async function closeClearedQueueItems(
  tx: Tx,
  kind: QueueKind,
  cleared: readonly ClearedQueueItem[],
): Promise<string[]> {
  if (QUEUE_KIND_LIFECYCLE[kind].lifecycle !== 'measured') {
    throw new Error(`closeClearedQueueItems: ${kind} is a ${QUEUE_KIND_LIFECYCLE[kind].lifecycle} kind — the system never closes it`)
  }
  if (cleared.length === 0) return []

  const { rows: beforeRows } = await tx.query<{
    id: string
    legal_entity_id: string
    before: Record<string, unknown>
  }>(
    `SELECT q.id, q.legal_entity_id, to_jsonb(q) AS before
       FROM review_queue_item q
      WHERE q.id = ANY($1) AND q.kind = $2 AND q.status <> 'resolved'
      ORDER BY q.id
      FOR UPDATE OF q`,
    [cleared.map((item) => item.id), kind],
  )
  if (beforeRows.length === 0) return []

  const noteById = new Map(cleared.map((item) => [item.id, item.note]))
  const { rows: afterRows } = await tx.query<{ id: string; legal_entity_id: string; after: Record<string, unknown> }>(
    `UPDATE review_queue_item q
        SET status = 'resolved',
            resolution_kind = 'condition_cleared',
            resolution_ref = NULL,
            resolution_note = cleared.note,
            resolved_by = $3,
            resolved_at = now(),
            updated_at = now()
       FROM unnest($1::text[], $2::text[]) AS cleared(id, note)
      WHERE q.id = cleared.id AND q.status <> 'resolved'
      RETURNING q.id, q.legal_entity_id, to_jsonb(q) AS after`,
    [beforeRows.map((row) => row.id), beforeRows.map((row) => noteById.get(row.id) ?? ''), SYSTEM_ACTOR],
  )

  const beforeById = new Map(beforeRows.map((row) => [row.id, row.before]))
  await createAuditWriter().writeMany(
    afterRows.map((row) => ({
      actorId: SYSTEM_ACTOR,
      legalEntityId: row.legal_entity_id,
      actorRole: '',
      realm: 'staff' as const,
      entityType: 'review_queue_item',
      entityId: row.id,
      action: 'update' as const,
      before: beforeById.get(row.id) ?? null,
      after: row.after,
      reason: `A re-check measured the ${kind} condition gone and closed the open item.`,
      reasonCodeId: null,
      ip: null,
      station: null,
      requestId: null,
    })),
  )
  return afterRows.map((row) => row.id)
}

export type RecheckFilter = {
  kinds?: readonly MeasuredQueueKind[]
  legalEntityId?: string
  period?: string
  /** Items per transaction (default 200). */
  batchSize?: number
}

/**
 * Re-checks every unresolved item of the given measured kinds (all of them by default) and
 * closes the cleared ones. One transaction per batch, the batch's rows locked `SKIP LOCKED`
 * so a person resolving one at the same moment is never blocked or overwritten. A kind with
 * no re-check registered is reported and skipped, never guessed at. Returns items closed.
 */
export async function recheckQueueItems(filter: RecheckFilter = {}): Promise<number> {
  const kinds = filter.kinds ?? MEASURED_QUEUE_KINDS
  const batchSize = filter.batchSize ?? 200
  let closed = 0
  for (const kind of kinds) {
    const recheck = registry.get(kind)
    if (!recheck) {
      reportError(new Error(`no re-check registered for measured queue kind ${kind}`), 'recheck')
      continue
    }
    let after = ''
    for (;;) {
      const batch = await inTransaction(async (tx) => {
        const { rows } = await tx.query<OpenQueueItem>(
          `SELECT id, legal_entity_id, kind, subject_ref, evidence, period, person_id, site_id,
                  department_id, import_batch_id, status, detected_at
             FROM review_queue_item
            WHERE kind = $1 AND status <> 'resolved' AND id > $2
              AND ($3::text IS NULL OR legal_entity_id = $3)
              AND ($4::text IS NULL OR period = $4)
            ORDER BY id
            LIMIT $5
            FOR UPDATE SKIP LOCKED`,
          [kind, after, filter.legalEntityId ?? null, filter.period ?? null, batchSize],
        )
        if (rows.length === 0) return { last: null, closed: 0 }
        const known = new Set(rows.map((row) => row.id))
        const cleared = (await recheck(rows, tx)).filter((item) => known.has(item.id))
        const ids = await closeClearedQueueItems(tx, kind, cleared)
        return { last: rows.at(-1)!.id, closed: ids.length }
      })
      closed += batch.closed
      if (batch.last === null) break
      after = batch.last
    }
  }
  return closed
}

/* ────────────────────────────────────────── background scheduling */

let chain: Promise<void> = Promise.resolve()
let sweepTimer: ReturnType<typeof setInterval> | null = null

function sweepDisabled(): boolean {
  return process.env.QUEUE_RECHECK_SWEEP_DISABLED === '1'
}

function reportError(error: unknown, operation: string): void {
  // eslint-disable-next-line no-console
  console.error(`queue re-check ${operation} failed`, error)
}

/**
 * Queues a re-check behind the previous one, off the caller's request — for an event that
 * may have cleared items (a payroll run, a billing re-price). Never throws.
 */
export function scheduleQueueRecheck(filter: RecheckFilter): void {
  if (sweepDisabled()) return
  chain = chain.then(() => recheckQueueItems(filter)).then(
    () => undefined,
    (error: unknown) => reportError(error, 'after event'),
  )
}

/** Boot sweep plus the hourly one, once per process (`AttendanceQueueModule`). */
export function startQueueRecheckSweep(): void {
  if (sweepDisabled() || sweepTimer) return
  const intervalMs = Number(process.env.QUEUE_RECHECK_SWEEP_MS ?? 3_600_000)
  const sweep = (operation: string) => {
    chain = chain.then(() => recheckQueueItems()).then(
      () => undefined,
      (error: unknown) => reportError(error, operation),
    )
  }
  if (Number.isFinite(intervalMs) && intervalMs > 0) {
    sweepTimer = setInterval(() => sweep('sweep'), intervalMs)
    sweepTimer.unref()
  }
  // After boot, so every module has registered its re-checks first.
  setTimeout(() => sweep('boot sweep'), 0).unref()
}

/** Resolves once every queued re-check has finished — for specs. */
export async function whenQueueRecheckIdle(): Promise<void> {
  let tail: Promise<void>
  do {
    tail = chain
    await tail
  } while (tail !== chain)
}
