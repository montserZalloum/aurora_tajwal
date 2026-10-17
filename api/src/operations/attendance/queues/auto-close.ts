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
 * A re-check measures open items, may refresh their current evidence, and returns the ones whose condition it has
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
 * And a raiser that decides «already open, nothing to raise» must decide it under a row lock
 * (`raiseQueueItems` does; so does `person-day.ts`): the sweep holds the item from its
 * measurement to its commit, and an unlocked read of «open» in that window swallows a
 * condition that came back a moment after it was measured gone.
 *
 * NOT RE-CHECKED (`excludedFromRecheckSql`): a legacy finding the opening-balance cutover
 * carried over, and an item whose department-month is proposed or closed.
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
 * Returns the subset of `items` whose condition is measured gone; current measured evidence
 * may be refreshed through `refreshMeasuredQueueEvidence`. `tx` is the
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
  personIds?: readonly string[]
  /** Items per transaction (default 200). */
  batchSize?: number
}

/**
 * Items the shared sweep never re-checks, as a SQL predicate over the queue row `q`:
 *
 *   · A LEGACY finding the opening-balance cutover carried over (`evidence.plan_id`). It was
 *     measured by the old system, not by any data this one holds, so «not found here» is not
 *     «gone» — a person settles it.
 *   · An item of a FROZEN month — its department-month `proposed` or `closed`. Nothing in a
 *     frozen month changes but configuration (a span ceiling, the travel matrix, a tolerance
 *     rule), and a closed month's findings are not rewritten by today's settings. The
 *     department is the item's own, else its subject contract's, else that of the person's
 *     attendance records on the subject date; the month is the item's `period`, else its subject's
 *     `period`, else the subject date's.
 */
export function excludedFromRecheckSql(q: string): string {
  return `(${q}.evidence ? 'plan_id'
     OR EXISTS (
       SELECT 1 FROM accounting_period ap
        WHERE ap.status IN ('proposed', 'closed')
          AND ap.legal_entity_id = ${q}.legal_entity_id
          AND trim(ap.year_month) = COALESCE(${q}.period, ${q}.subject_ref->>'period',
                                              left(${q}.subject_ref->>'entry_date', 7))
          AND ap.department_id IN (
                SELECT ${q}.department_id
                UNION ALL
                SELECT ec.department_id FROM employment_contract ec
                 WHERE ec.id = ${q}.subject_ref->>'employment_contract_id'
                   AND ec.legal_entity_id = ${q}.legal_entity_id
                UNION ALL
                SELECT ec.department_id
                  FROM attendance_record ar
                  JOIN employment_contract ec ON ec.id = ar.employment_contract_id
                 WHERE ${q}.person_id IS NOT NULL AND ${q}.subject_ref ? 'entry_date'
                   AND ar.legal_entity_id = ${q}.legal_entity_id AND ar.person_id = ${q}.person_id
                   AND to_char(ar.entry_date, 'YYYY-MM-DD') = ${q}.subject_ref->>'entry_date')))`
}

/**
 * Re-checks every unresolved item of the given measured kinds (all of them by default) and
 * closes the cleared ones. One transaction per batch, the batch's rows locked `SKIP LOCKED`:
 * two sweeps never measure the same item, and a person's resolve waits for the batch (it
 * locks the row without SKIP LOCKED) and then finds it resolved — or the sweep skips a row
 * the person already holds. The lock spans the measurement ON PURPOSE: a raiser re-hitting
 * the open item waits for it (`raiseQueueItems`), so a condition that comes back while it
 * is being measured is raised again rather than swallowed by the closure.
 *
 * Batches go in (entity, month) order so a re-check that measures a whole month (roster
 * mismatch) meets that month's items together. A batch whose re-check or closure throws is
 * reported and skipped — its items stay open for the next sweep — and the sweep goes on with
 * the next batch and the other kinds. A kind with no re-check registered is reported and
 * skipped, never guessed at. Returns items closed.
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
    let after: { legalEntityId: string; period: string; id: string } = { legalEntityId: '', period: '', id: '' }
    for (;;) {
      let last = null as typeof after | null
      try {
        closed += await inTransaction(async (tx) => {
          const { rows } = await tx.query<OpenQueueItem & { period_key: string }>(
            `SELECT q.id, q.legal_entity_id, q.kind, q.subject_ref, q.evidence, q.period, q.person_id,
                    q.site_id, q.department_id, q.import_batch_id, q.status, q.detected_at,
                    COALESCE(q.period, '') AS period_key
               FROM review_queue_item q
              WHERE q.kind = $1 AND q.status <> 'resolved'
                AND (q.legal_entity_id, COALESCE(q.period, ''), q.id) > ($2, $3, $4)
                AND ($5::text IS NULL OR q.legal_entity_id = $5)
                AND ($6::text IS NULL OR q.period = $6)
                AND ($7::text[] IS NULL OR q.person_id = ANY($7::text[]))
                AND NOT ${excludedFromRecheckSql('q')}
              ORDER BY q.legal_entity_id, COALESCE(q.period, ''), q.id
              LIMIT $8
              FOR UPDATE OF q SKIP LOCKED`,
            [kind, after.legalEntityId, after.period, after.id, filter.legalEntityId ?? null, filter.period ?? null, filter.personIds ? [...new Set(filter.personIds)].sort() : null, batchSize],
          )
          const tail = rows.at(-1)
          if (!tail) return 0
          last = { legalEntityId: tail.legal_entity_id, period: tail.period_key, id: tail.id }
          const items = rows.map(({ period_key: _periodKey, ...item }) => item)
          const known = new Set(items.map((row) => row.id))
          // A failed measurement/projection aborts the whole transaction; the
          // savepoint keeps one re-check's failure from taking the batch's locks with it.
          await tx.query('SAVEPOINT queue_recheck')
          let cleared: readonly ClearedQueueItem[]
          try {
            cleared = (await recheck(items, tx)).filter((item) => known.has(item.id))
          } catch (error) {
            await tx.query('ROLLBACK TO SAVEPOINT queue_recheck')
            reportError(error, `recheck of ${kind}`)
            return 0
          }
          await tx.query('RELEASE SAVEPOINT queue_recheck')
          return (await closeClearedQueueItems(tx, kind, cleared)).length
        })
      } catch (error) {
        reportError(error, `closure of ${kind}`)
      }
      if (last === null) break
      after = last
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

/** Boot sweep plus the hourly one, once per process. `AttendanceQueueModule` calls it from
 *  `onApplicationBootstrap`, after every module's constructor has registered its re-checks. */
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
  sweep('boot sweep')
}

/** Resolves once every queued re-check has finished — for specs. */
export async function whenQueueRecheckIdle(): Promise<void> {
  let tail: Promise<void>
  do {
    tail = chain
    await tail
  } while (tail !== chain)
}
