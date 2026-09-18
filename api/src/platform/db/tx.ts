import { AsyncLocalStorage } from 'node:async_hooks'
import type pg from 'pg'
import { appPool } from './pool.js'

/**
 * One request, one transaction (AD-7). Every write a request makes — the row, its
 * audit_event, its resolution_trace, the exception_ledger_entry a trigger derives
 * from it — commits or rolls back together. A payslip line without its trace is not
 * a smaller problem than no payslip line.
 *
 * The transaction travels in AsyncLocalStorage rather than as a parameter so that
 * the repository base (repository.ts) can find it without every service method
 * threading a client through. `currentTx()` returning undefined is the signal that
 * a write is happening outside a request — which is a bug everywhere except in
 * seeds and tests, and those pass a client explicitly.
 */

export type Tx = pg.PoolClient

const storage = new AsyncLocalStorage<Tx>()

export function currentTx(): Tx | undefined {
  return storage.getStore()
}

export function requireTx(): Tx {
  const tx = currentTx()
  if (!tx) {
    throw new Error(
      'no transaction in scope: a write must run inside withTransaction() (platform/db/tx.ts)',
    )
  }
  return tx
}

/** Runs `fn` inside a transaction, committing on return and rolling back on throw. */
/**
 * Work that must happen only if the transaction COMMITS — an SSE push for a
 * notification row, say — and never for a row that was rolled back (P6-T08, spec
 * §2.11: a rolled-back batch pushes nothing). Registered per client, run after the
 * `COMMIT` returns, dropped on `ROLLBACK`. A callback's own failure is logged and
 * never turns a committed transaction into an error for the caller.
 */
const afterCommitByTx = new WeakMap<Tx, Array<() => void>>()

export function onCommit(tx: Tx, fn: () => void): void {
  const existing = afterCommitByTx.get(tx)
  if (existing) existing.push(fn)
  else afterCommitByTx.set(tx, [fn])
}

export async function withTransaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  const client = await appPool().connect()
  try {
    await client.query('BEGIN')
    const result = await storage.run(client, () => fn(client))
    await client.query('COMMIT')
    const callbacks = afterCommitByTx.get(client) ?? []
    afterCommitByTx.delete(client)
    for (const callback of callbacks) {
      try {
        callback()
      } catch (error) {
        // eslint-disable-next-line no-console
        console.error(error)
      }
    }
    return result
  } catch (error) {
    afterCommitByTx.delete(client)
    await client.query('ROLLBACK').catch(() => {})
    throw error
  } finally {
    afterCommitByTx.delete(client)
    client.release()
  }
}

/** Joins the transaction already in scope, or opens one. */
export async function inTransaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  const existing = currentTx()
  return existing ? fn(existing) : withTransaction(fn)
}
