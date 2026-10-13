import { refreshMeasuredQueueEvidence } from '../queues/evidence.js'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { today } from '../../../platform/time.js'
import { periodBounds } from './grid-support.js'
import type { QueueRecheck } from '../queues/auto-close.js'
import {
  detectRosterMismatches,
  measureRosterMismatchMonth,
  orphanedRosterMismatches,
  settledRosterMismatchNote,
} from './roster-mismatch-detector.job.js'

/**
 * PD-546 — the production callers P3-T33's detector never had (PD-278 deferred the scheduler
 * in phase 3 and no later phase picked it up, so T-13's «طابور المراجعة» column was «—» for
 * every row). Two triggers, both entity-wide and both FINISHED MONTHS ONLY:
 *
 *   1. AFTER AN IMPORT COMMITS — `import.service.ts` hands the paid record ids of an import,
 *      a rerun or a badge reprocess to `scheduleRosterMismatchDetectionAfterImport`, which
 *      runs the detector for each finished month those records fall in, outside the request.
 *   2. A SWEEP — at boot and hourly, the most recent finished month of every legal entity.
 *      It catches what an import does not: the month rolling over, manual entries, an
 *      accepted out-of-roster day, a roster or declaration edit, classification finishing —
 *      and closes the items those settle. Older months' items are closed (never raised) by
 *      the shared queue sweep's `rosterMismatchRecheck`.
 *
 * WHY FINISHED MONTHS ONLY: the comparison sums the WHOLE month's roster against the actuals
 * recorded so far, so mid-month every contract is «short» by the days not yet worked and a
 * detector run then would open an item for nearly everyone — items no later data closes.
 *
 * Reruns are safe: the writer swallows a re-hit on an open subject, the detector skips a
 * contract-month a reviewer resolved with the same numbers, and closes the open item of a
 * contract-month now measured within its band. Both triggers are switched off by
 * `ROSTER_MISMATCH_AUTO_DETECT_DISABLED=1` (Vitest's setup sets it, as it does for the
 * classification drain); specs call `detectRosterMismatchesForPeriods` or the sweep directly.
 */

/** A month is finished when its last day is before `asOf` (Asia/Amman business date). */
export function finishedPeriods(periods: Iterable<string>, asOf: string = today()): string[] {
  return [...new Set(periods)].filter((period) => periodBounds(period).lastDay < asOf).toSorted()
}

/** The month before `asOf`'s — the most recent finished one. */
export function previousPeriod(asOf: string = today()): string {
  const [year, month] = asOf.split('-').map(Number) as [number, number]
  const date = new Date(Date.UTC(year, month - 2, 1))
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`
}

/** The whole-entity scope a background run reads through — the hook has no request
 *  principal, so it is built from the entity itself (`classification.module.ts`'s shape). */
function entityScope(legalEntityId: string, asOf: string): ScopeContext {
  return {
    principal: {
      userAccountId: 'system:roster-mismatch-detector',
      realm: 'staff',
      roles: [],
      permissions: [],
      legalEntityId,
    },
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    asOf,
  }
}

/** Runs the detector for each FINISHED period, one after another. Returns items raised. */
export async function detectRosterMismatchesForPeriods(
  legalEntityId: string,
  periods: Iterable<string>,
  asOf: string = today(),
): Promise<number> {
  let raised = 0
  for (const period of finishedPeriods(periods, asOf)) {
    raised += await detectRosterMismatches(entityScope(legalEntityId, asOf), period)
  }
  return raised
}

/** The sweep: every legal entity's most recent finished month — raised and closed. An OLDER
 *  month is not re-detected here: re-detecting raises too, and a month a person has long
 *  moved past would grow new items hourly from a tolerance edit or a late reclassification.
 *  Its open items close through `rosterMismatchRecheck`, the shared queue sweep's re-check,
 *  which measures and closes but never raises. Returns items raised. */
export async function sweepRosterMismatches(asOf: string = today()): Promise<number> {
  const { rows } = await appPool().query<{ id: string }>(`SELECT id FROM legal_entity ORDER BY id`)
  let raised = 0
  for (const { id } of rows) {
    raised += await detectRosterMismatchesForPeriods(id, [previousPeriod(asOf)], asOf)
  }
  return raised
}

/**
 * `roster_mismatch`'s registered re-check (`queues/auto-close.ts`): the detector's own
 * measurement, one run per entity-month the items name. An item whose contract is not in the
 * month's measured population (out of scope, exempt) is left open, unless its contract is not
 * employed in that month at all and has no attendance there (`orphanedRosterMismatches`).
 */
export const rosterMismatchRecheck: QueueRecheck = async (items, tx) => {
  const groups = new Map<string, { legalEntityId: string; period: string; ids: Map<string, string> }>()
  for (const item of items) {
    const period = item.subject_ref.period
    const contractId = item.subject_ref.employment_contract_id
    if (typeof period !== 'string' || typeof contractId !== 'string') continue
    // Mid-month every contract is «short» by the days not worked yet (see above): an
    // unfinished month is not a measurement.
    if (finishedPeriods([period]).length === 0) continue
    const key = `${item.legal_entity_id}|${period}`
    const group = groups.get(key) ?? { legalEntityId: item.legal_entity_id, period, ids: new Map() }
    group.ids.set(item.id, contractId)
    groups.set(key, group)
  }
  const cleared: { id: string; note: string }[] = []
  for (const group of groups.values()) {
    const { settled, beyond } = await measureRosterMismatchMonth(entityScope(group.legalEntityId, today()), group.period)
    const byContract = new Map(settled.map((entry) => [entry.row.employment_contract_id, entry]))
    const stillBeyond = new Map(beyond.map((entry) => [entry.row.employment_contract_id, entry]))
    await refreshMeasuredQueueEvidence(tx, items.flatMap((item) => {
      if (!group.ids.has(item.id)) return []
      const entry = stillBeyond.get(group.ids.get(item.id)!)
      if (!entry) return []
      return [{ legal_entity_id: item.legal_entity_id, kind: 'roster_mismatch' as const,
        subject_ref: item.subject_ref, evidence: {
          roster_seconds: entry.rosterSeconds, declared_seconds: entry.declaredSeconds,
          actual_seconds: entry.actualSeconds, deviation_vs_roster: entry.row.deviation_vs_roster.seconds,
          deviation_vs_declared: entry.row.deviation_vs_declared?.seconds ?? null,
          tolerance_seconds: entry.row.tolerance.seconds,
        } }]
    }))
    for (const [id, contractId] of group.ids) {
      const entry = byContract.get(contractId)
      if (entry) cleared.push({ id, note: settledRosterMismatchNote(entry) })
    }
    // G-59: a contract no longer employed in the month, with nothing recorded on it there.
    cleared.push(...(await orphanedRosterMismatches(group.legalEntityId, group.period, [...group.ids.keys()])))
  }
  return cleared
}

/* ────────────────────────────────────────── background scheduling */

let chain: Promise<void> = Promise.resolve()
let sweepTimer: ReturnType<typeof setInterval> | null = null

function autoDetectDisabled(): boolean {
  return process.env.ROSTER_MISMATCH_AUTO_DETECT_DISABLED === '1'
}

function reportBackgroundError(error: unknown, operation: string): void {
  // eslint-disable-next-line no-console
  console.error(`roster mismatch ${operation} failed`, error)
}

/** Queue one background job behind the previous one: runs never overlap, so two triggers
 *  never race the same subject, and a failure is logged without breaking the chain. */
function enqueue(operation: string, job: () => Promise<unknown>): void {
  chain = chain.then(job).then(
    () => undefined,
    (error: unknown) => reportBackgroundError(error, operation),
  )
}

/**
 * The import's post-commit hook. Never throws and never delays the import's response: the
 * months are read and the detector runs on the background chain.
 */
export function scheduleRosterMismatchDetectionAfterImport(
  recordIds: readonly string[],
  legalEntityId: string,
): void {
  if (autoDetectDisabled() || recordIds.length === 0) return
  enqueue('detection after import', async () => {
    const { rows } = await appPool().query<{ period: string }>(
      `SELECT DISTINCT to_char(entry_date, 'YYYY-MM') AS period
         FROM attendance_record
        WHERE id = ANY($1) AND legal_entity_id = $2`,
      [[...recordIds], legalEntityId],
    )
    await detectRosterMismatchesForPeriods(
      legalEntityId,
      rows.map((row) => row.period),
    )
  })
}

/** Boot sweep plus the hourly one, once per process (`AttendanceGridModule`). */
export function startRosterMismatchSweep(): void {
  if (autoDetectDisabled() || sweepTimer) return
  const intervalMs = Number(process.env.ROSTER_MISMATCH_SWEEP_MS ?? 3_600_000)
  if (Number.isFinite(intervalMs) && intervalMs > 0) {
    sweepTimer = setInterval(() => enqueue('sweep', () => sweepRosterMismatches()), intervalMs)
    sweepTimer.unref()
  }
  enqueue('boot sweep', () => sweepRosterMismatches())
}

/** Resolves once every queued background run has finished — for specs. */
export async function whenRosterMismatchDetectionIdle(): Promise<void> {
  // A job may enqueue behind the one awaited, so wait until the tail stops moving.
  let tail: Promise<void>
  do {
    tail = chain
    await tail
  } while (tail !== chain)
}
