import type { AuditAction } from '../../kernel/audit/index.js'
import { createAuditWriter } from '../../kernel/audit/index.js'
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
  /** Known entity for in-process/system writes whose actor has no user_account row. */
  legalEntityId?: string
  /**
   * The rest of what kernel/audit needs to write a complete `audit_event`
   * alongside the write (spec §2.7) — optional additions to the original P0-T04
   * shape, so every caller built against the first seven fields keeps compiling.
   *
   * `action` defaults to `'update'`, the common case for a repository write; a
   * caller whose write is a create or an archive says so explicitly, because the
   * audit trail is wrong the moment two things it cannot tell apart share a
   * default. `entityId` defaults to the written row's own `id` column when that
   * is a string. `before` has no default: the base has no way to know a row's
   * prior state on its own, so a caller that wants it captured reads it before
   * calling `writeAudited` and passes it through here — exactly what
   * audit-spine.spec.ts does by hand for the case this method exists to cover.
   */
  action?: AuditAction
  entityId?: string | null
  before?: Record<string, unknown> | null
}

export abstract class Repository<Row extends EntityRow> {
  protected abstract readonly table: string

  protected tx(): Tx {
    return requireTx()
  }

  /**
   * P0-T06 implements: capture `before`, apply the change, capture `after`, insert
   * the audit_event, return the row. P0-T07 wraps the query in `scoped()`.
   *
   * `apply` runs on the transaction already in scope (`this.tx()` throws if there
   * is none — the write joins the request's transaction, it does not open its
   * own). The audit write goes through `createAuditWriter()`, which joins that
   * SAME ambient transaction (platform/db/tx.ts's AsyncLocalStorage is shared
   * with kernel/audit), so the row and its audit_event commit or roll back
   * together — the "impossible to forget" guarantee this file exists for.
   */
  protected async writeAudited(ctx: WriteContext, apply: (tx: Tx) => Promise<Row>): Promise<Row> {
    const tx = this.tx()
    const row = await apply(tx)
    const rowId = row['id']
    const entityId = ctx.entityId !== undefined ? ctx.entityId : typeof rowId === 'string' ? rowId : null
    const rowLegalEntityId = row['legal_entity_id']

    await createAuditWriter().write({
      actorId: ctx.actorId,
      legalEntityId: typeof rowLegalEntityId === 'string' ? rowLegalEntityId : ctx.legalEntityId,
      actorRole: ctx.actorRole,
      realm: ctx.realm,
      entityType: this.table,
      entityId,
      action: ctx.action ?? 'update',
      before: ctx.before ?? null,
      after: row,
      reason: ctx.reason ?? null,
      reasonCodeId: null,
      ip: ctx.ip ?? null,
      station: ctx.station ?? null,
      requestId: ctx.requestId,
    })

    return row
  }

  /**
   * P4-FIX-15 — the batched form of `writeAudited`: `apply` writes every row of one chunk
   * and returns each row with the `before` it replaced (absent/null for a create), and the
   * base writes ONE `audit_event` per row through `AuditWriter.writeMany` — one INSERT, one
   * `isSensitive` lookup per distinct `(entity_type, action)`, and the same
   * reason/scope/actor capture as `writeAudited`. The rows and their audit events commit or
   * roll back together in the same ambient transaction.
   *
   * The per-row `entityId` follows `writeAudited`'s rule exactly: `ctx.entityId` when the
   * caller supplied one, otherwise the row's own string `id`.
   */
  protected async writeAuditedMany(
    ctx: WriteContext,
    apply: (tx: Tx) => Promise<{ row: Row; before?: Record<string, unknown> | null }[]>,
  ): Promise<Row[]> {
    const tx = this.tx()
    const written = await apply(tx)

    await createAuditWriter().writeMany(
      written.map(({ row, before }) => {
        const rowId = row['id']
        const entityId =
          ctx.entityId !== undefined ? ctx.entityId : typeof rowId === 'string' ? rowId : null
        const rowLegalEntityId = row['legal_entity_id']
        return {
          actorId: ctx.actorId,
          legalEntityId: typeof rowLegalEntityId === 'string' ? rowLegalEntityId : ctx.legalEntityId,
          actorRole: ctx.actorRole,
          realm: ctx.realm,
          entityType: this.table,
          entityId,
          action: ctx.action ?? 'update',
          before: before ?? null,
          after: row,
          reason: ctx.reason ?? null,
          reasonCodeId: null,
          ip: ctx.ip ?? null,
          station: ctx.station ?? null,
          requestId: ctx.requestId,
        }
      }),
    )

    return written.map((entry) => entry.row)
  }
}
