import { Repository, type WriteContext } from '../../platform/db/repository.js'
import type { Tx } from '../../platform/db/tx.js'

/**
 * PD-571: the two reason-list kinds live in `reason_code`, one domain each, whose archive
 * column is `retired_at`. `scope` pins every UPDATE to that domain, so
 * `/lookups/ss-reasons/<an OT code's id>` finds no row instead of editing A-21's vocabulary.
 * Every other table passes nothing and keeps `archived_at` with no extra predicate.
 */
export type RowScope = {
  archivedColumn?: string
  scope?: { column: string; value: string }
}

/**
 * A tiny generic write path over ONE table, shared by every service in this module —
 * the six A-6 lookups, `job_title` and `grade`. `Repository.writeAudited`
 * (platform/db/repository.ts) is what makes the `audit_event` impossible to forget;
 * this class only supplies the table name and a column list, because every one of
 * those tables differs by nothing else — the same `id` / `archived_at` shape, the
 * same INSERT / UPDATE / archive statement with a different column list plugged in.
 * `kernel/lookups/index.ts`'s own note explains why one service, not six, covers the
 * six lookups; this is the same argument one layer down.
 *
 * Not shared with `kernel/org`'s price-list writes: module boundaries go through
 * each module's own `index.ts` (CONVENTIONS §1), so `kernel/org/price-list.service.ts`
 * carries its own copy of this same shape rather than importing across the boundary.
 */
export class RowRepository extends Repository<Record<string, unknown>> {
  constructor(
    protected readonly table: string,
    private readonly rowScope: RowScope = {},
  ) {
    super()
  }

  private get archivedColumn(): string {
    return this.rowScope.archivedColumn ?? 'archived_at'
  }

  /** `WHERE id = $1`, plus the scope predicate at `$next` when there is one. */
  private whereId(next: number): { sql: string; values: unknown[] } {
    const scope = this.rowScope.scope
    if (!scope) return { sql: 'WHERE id = $1', values: [] }
    return { sql: `WHERE id = $1 AND ${scope.column} = $${next}`, values: [scope.value] }
  }

  /**
   * `extra` covers the columns a caller supplies OUTSIDE the create payload —
   * `job_title.created_by` and `grade.job_title_id` (the title comes from the path,
   * never the body). Ordinary lookups pass `{}`.
   */
  async insert(
    id: string,
    columns: readonly string[],
    input: Record<string, unknown>,
    ctx: WriteContext,
    extra: Record<string, unknown> = {},
  ): Promise<Record<string, unknown>> {
    return this.writeAudited(
      { ...ctx, action: ctx.action ?? 'create', entityId: id },
      async (tx: Tx) => {
        const extraKeys = Object.keys(extra)
        const allColumns = ['id', ...columns, ...extraKeys]
        const values: unknown[] = [id, ...columns.map((column) => input[column] ?? null), ...extraKeys.map((key) => extra[key])]
        const placeholders = values.map((_, index) => `$${index + 1}`)
        const { rows } = await tx.query(
          `INSERT INTO ${this.table} (${allColumns.join(', ')})
           VALUES (${placeholders.join(', ')}) RETURNING *`,
          values,
        )
        const row = rows[0]
        if (!row) throw new Error(`${this.table} insert returned no row`)
        return row
      },
    )
  }

  async update(
    id: string,
    columns: readonly string[],
    input: Record<string, unknown>,
    ctx: WriteContext,
    before: Record<string, unknown> | null = null,
  ): Promise<Record<string, unknown>> {
    return this.writeAudited(
      { ...ctx, action: ctx.action ?? 'update', entityId: id, before },
      async (tx: Tx) => {
        const sets = columns.map((column, index) => `${column} = $${index + 2}`)
        const where = this.whereId(columns.length + 2)
        const values: unknown[] = [id, ...columns.map((column) => input[column] ?? null), ...where.values]
        const { rows } = await tx.query(
          `UPDATE ${this.table} SET ${sets.join(', ')} ${where.sql} RETURNING *`,
          values,
        )
        const row = rows[0]
        // Worded «does not exist» so `notFoundOn404` answers 404, not 500 (job-title.service.ts's note).
        if (!row) throw new Error(`${this.table} ${id} does not exist`)
        return row
      },
    )
  }

  /**
   * INV-10: sets `archived_at`, keeps the row, deletes nothing. `reason` is optional
   * on the six lookups (§5.8 does not list a lookup archive as sensitive) and
   * recorded when given — `ctx.reason` is what the audit event stores either way.
   */
  async archive(id: string, reason: string | null, ctx: WriteContext): Promise<Record<string, unknown>> {
    return this.writeAudited(
      { ...ctx, action: 'archive', entityId: id, reason: reason ?? ctx.reason },
      async (tx: Tx) => {
        const where = this.whereId(2)
        const { rows } = await tx.query(
          `UPDATE ${this.table} SET ${this.archivedColumn} = now() ${where.sql} RETURNING *`,
          [id, ...where.values],
        )
        const row = rows[0]
        // Worded «does not exist» so `notFoundOn404` answers 404, not 500 (job-title.service.ts's note).
        if (!row) throw new Error(`${this.table} ${id} does not exist`)
        return row
      },
    )
  }

  /**
   * The way back from `archive`. INV-10 cuts both ways: a row that was kept can be
   * restored, and clearing `archived_at` is the whole of it — nothing else was touched
   * on the way out. Audited as `activate`, the action `users.admin.service.ts` already
   * uses for the same reversal on an account, so the trail names a restore as a
   * restore and not as a corrected spelling.
   */
  async unarchive(id: string, reason: string | null, ctx: WriteContext): Promise<Record<string, unknown>> {
    return this.writeAudited(
      { ...ctx, action: 'activate', entityId: id, reason: reason ?? ctx.reason },
      async (tx: Tx) => {
        const where = this.whereId(2)
        const { rows } = await tx.query(
          `UPDATE ${this.table} SET ${this.archivedColumn} = NULL ${where.sql} RETURNING *`,
          [id, ...where.values],
        )
        const row = rows[0]
        // Worded «does not exist» so `notFoundOn404` answers 404, not 500 (job-title.service.ts's note).
        if (!row) throw new Error(`${this.table} ${id} does not exist`)
        return row
      },
    )
  }
}

/** `TIMESTAMPTZ` comes back as a JS `Date` from pg; every row on the wire is a string. */
export function dateOrNull(value: unknown): string | null {
  if (value === null || value === undefined) return null
  if (value instanceof Date) return value.toISOString()
  return String(value)
}
