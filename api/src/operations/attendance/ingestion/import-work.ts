import { appPool } from '../../../platform/db/pool.js'
import { currentTx } from '../../../platform/db/tx.js'

/** PD-339: reserve connections for nested readers; cap independent import workers at four. */
export function importWorkerLimit(poolCapacity: number): number {
  return Math.max(1, Math.min(4, Math.floor((poolCapacity - 1) / 2)))
}

/**
 * Process-wide permits, derived from the configured app pool capacity at acquisition time
 * (never frozen at module load, and no pool is created here — `appPool()` is called lazily,
 * on the non-transactional path only). One resolution worker holds a transaction client
 * while its kernel identity reader asks the pool for a SECOND connection, so a permit cap
 * of `importWorkerLimit(max)` keeps four busy workers inside the pool with headroom for
 * those nested reads — and, being process-wide, keeps three simultaneous imports from each
 * reserving four workers on their own (PD-339's multiplying-import deadlock).
 */
let activePermits = 0
const permitWaiters: Array<() => void> = []

/**
 * Resolves immediately when capacity is free; otherwise the caller queues and is resumed
 * by a later `releasePermit()`. The waiter resumes its OWN async continuation — the deferred
 * was created inside the waiter's request context, so AsyncLocalStorage (tenancy, and the
 * ambient-transaction store itself) follows the waiter, never the completing request that
 * happened to wake it. A callback is therefore never invoked from another request's
 * completion path (import-work.spec.ts's sixth test proves this with two live contexts).
 */
async function acquirePermit(): Promise<void> {
  while (activePermits >= importWorkerLimit(appPool().options.max)) {
    await new Promise<void>((resolve) => {
      permitWaiters.push(resolve)
    })
  }
  activePermits += 1
}

function releasePermit(): void {
  activePermits -= 1
  const next = permitWaiters.shift()
  if (next) next()
}

/**
 * PD-339: results retain input order. On failure, stop starting groups, wait for all
 * in-flight callbacks, then rethrow the first error. An ambient transaction forces
 * sequential execution so its single client is never shared between workers.
 * Non-transactional calls share process-wide permits derived from the app pool's
 * capacity. Acquire before starting a callback and preserve its originating async
 * context. maxWorkers is a positive integer supplied by validated internal callers.
 */
export async function runImportGroups<T, R>(
  groups: readonly T[],
  maxWorkers: number,
  work: (group: T, index: number) => Promise<R>,
): Promise<R[]> {
  // The caller already holds a connection: run every group on it, in order, and never
  // touch the shared permits. (Both HTTP entry points — upload and rerun — enter WITHOUT
  // an ambient transaction, so this fallback does not disable their concurrency; Astra
  // verified that on the landed tree.)
  if (currentTx() !== undefined) {
    const results: R[] = []
    for (let index = 0; index < groups.length; index += 1) {
      results.push(await work(groups[index] as T, index))
    }
    return results
  }

  const results: R[] = Array.from({ length: groups.length })
  let nextIndex = 0
  let failed = false
  let firstError: unknown

  const worker = async (): Promise<void> => {
    for (;;) {
      if (failed) return
      const index = nextIndex
      nextIndex += 1
      if (index >= groups.length) return
      // Acquire BEFORE the callback starts — the permit covers the whole callback,
      // including the transaction(s) it opens — and is released only after it settles.
      await acquirePermit()
      // A permit can arrive after another worker failed: never start a callback for a
      // request that has already failed.
      if (failed) {
        releasePermit()
        return
      }
      try {
        results[index] = await work(groups[index] as T, index)
      } catch (error) {
        // The FIRST error is the one the caller sees; later ones are observed here (this
        // catch) so no rejection is ever left unhandled.
        if (!failed) {
          failed = true
          firstError = error
        }
      } finally {
        releasePermit()
      }
    }
  }

  const workers: Promise<void>[] = []
  const workerCount = Math.min(maxWorkers, groups.length)
  for (let n = 0; n < workerCount; n += 1) workers.push(worker())
  // In-flight callbacks always run to their own settlement — a returned failure never
  // strands a write mid-callback, and no callback starts after the failure. Workers
  // themselves never reject (every error is caught above), so this all() cannot fail fast.
  await Promise.all(workers)
  if (failed) throw firstError
  return results
}
