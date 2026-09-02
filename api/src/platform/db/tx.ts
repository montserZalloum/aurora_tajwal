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
export async function withTransaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  const client = await appPool().connect()
  try {
    await client.query('BEGIN')
    const result = await storage.run(client, () => fn(client))
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  } finally {
    client.release()
  }
}

/** Joins the transaction already in scope, or opens one. */
export async function inTransaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  const existing = currentTx()
  return existing ? fn(existing) : withTransaction(fn)
}
