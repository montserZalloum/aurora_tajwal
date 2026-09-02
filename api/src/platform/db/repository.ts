import { requireTx, type Tx } from './tx.js'

/**
 * The repository base — the single write path (spec §2.7).
 *
 * Every business write goes through here so that three things are impossible to
 * forget rather than merely required:
 *
 *   - the write joins the request's transaction (tx.ts);
 *   - an `audit_event` with `before`/`after`, actor, role, realm, reason, station,
 *     ip and request id is written in the same transaction (P0-T06);
 *   - the query carries its `ScopeContext` predicate, and a call without one throws
 *     `MissingScopeContext` (P0-T07).
 *
 * This file is the seam those three tasks fill. It is deliberately small: the audit
 * capture belongs to kernel/audit and the scope predicate to kernel/iam, and the
 * base only guarantees they are both on the path.
 */

export type EntityRow = Record<string, unknown>

export type WriteContext = {
  /** Who is writing. Filled from the session by the auth guard (P0-T07). */
  actorId: string
  actorRole: string
  realm: 'staff' | 'external'
  requestId: string
  /** Mandatory when the permission being exercised is `is_sensitive` (P0-T06). */
  reason?: string
  ip?: string
  station?: string
}

export abstract class Repository<Row extends EntityRow> {
  protected abstract readonly table: string

  protected tx(): Tx {
    return requireTx()
  }

  /**
   * P0-T06 implements: capture `before`, apply the change, capture `after`, insert
   * the audit_event, return the row. P0-T07 wraps the query in `scoped()`.
   */
  protected async writeAudited(_ctx: WriteContext, _apply: (tx: Tx) => Promise<Row>): Promise<Row> {
    throw new Error('Repository.writeAudited is implemented by P0-T06 (audit spine)')
  }
}
