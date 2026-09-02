import { DOMAIN_ERROR_CODES, DomainError } from '@tajwal/contracts'
import type {
  ClonePriceListInput,
  CreatePriceListInput,
  PriceListItemDiffRow,
  PriceListItemRow,
  PriceListItemsInput,
  PriceListRow,
  UpdatePriceListInput,
} from '@tajwal/contracts'
import { ulid } from 'ulid'
import { appPool } from '../../platform/db/pool.js'
import { Repository, type WriteContext } from '../../platform/db/repository.js'
import { inTransaction, type Tx } from '../../platform/db/tx.js'
import { createAuditWriter } from '../audit/index.js'
import type { PriceListItemsDiff, PriceListListQuery, PriceListService, PriceListWriteMode } from './index.js'

/**
 * `PriceListService` (`kernel/org/index.ts`) — price lists and their items
 * (migration `0102_lookups_and_price_lists.sql`).
 *
 * Lives OUTSIDE `kernel/org/index.ts` on purpose: two other lanes are editing that
 * file's other factories in this same working tree (P1-T03's five entities), and a
 * file both of them and this task touch is exactly where three lanes collide.
 * `createPriceListService()` here is the real one; `kernel/org/index.ts`'s own
 * export of the same name stays a throwing stub until the orchestrator wires this
 * file in — the report for this task says so explicitly.
 *
 * **Immutability has no database backstop.** 0102 puts no trigger on `price_list`,
 * deliberately (its own comment): every clause below is this service's to keep. An
 * ACTIVE (or superseded) list refuses `update()` and BOTH modes of `replaceItems()`
 * with 409 `DatedRowStarted` — the same code a started `commercial_contract` uses,
 * because it is the same rule: a dated row whose validity has begun is superseded,
 * never edited. The only route past it is `clone()`.
 *
 * **The bulk item write previews first** (CONVENTIONS §4). `replaceItems()` computes
 * the SAME added/changed/removed diff in `preview` and `apply` mode; `preview` reads
 * the table and writes nothing — the diff is computed from a plain `SELECT`, and
 * nothing between that read and the return touches the database.
 *
 * **Removing a cell without a DELETE grant.** `price_list_item` carries no
 * `archived_at` and the app role holds no DELETE on any business table (INV-10,
 * migration 0002). `apply` mode calls `price_list_apply_items()`
 * (migration `0108_price_list_item_apply.sql`), a SECURITY DEFINER function scoped to
 * exactly this table and this operation — see that migration's own comment for why a
 * new migration was the right call and how it leaves `inv-10.spec.ts` provably
 * unaffected (`has_table_privilege(app_role, 'price_list_item', 'DELETE')` stays
 * false). It is called only after this service has already confirmed the target list
 * is still `draft`.
 */

const PRICE_LIST_COLUMNS = `id, legal_entity_id, commercial_contract_id, code,
  valid_from::text AS valid_from, valid_to::text AS valid_to, status, cloned_from_id,
  created_by, created_at::text AS created_at`

const ITEM_COLUMNS = `price_list_id, billing_title_id, grade_id, hour_class,
  unit_rate::text AS unit_rate, uom`

/** `Repository.writeAudited` is `protected`; this exposes it to the service above. */
class PriceListWriter extends Repository<Record<string, unknown>> {
  protected readonly table = 'price_list'

  async write(
    ctx: WriteContext,
    apply: (tx: Tx) => Promise<Record<string, unknown>>,
  ): Promise<Record<string, unknown>> {
    return this.writeAudited(ctx, apply)
  }
}

function assertDraft(row: { id: string; status: string }): void {
  if (row.status !== 'draft') {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.DatedRowStarted,
      status: 409,
      messageAr: 'قائمة الأسعار هذه لم تعد مسودة، ولا يمكن تعديلها — استنسخها لتغيير سعر',
      messageEn: `price list ${row.id} is ${row.status} and immutable; clone it to change a rate`,
      details: { price_list_id: row.id, status: row.status },
    })
  }
}

function cellKey(item: { billing_title_id: string; grade_id: string; hour_class: string }): string {
  return `${item.billing_title_id}|${item.grade_id}|${item.hour_class}`
}

/**
 * The SAME computation for both modes — `preview` returns it without writing
 * anything, `apply` writes it and returns the identical shape, so a client that
 * called both in sequence can assert they agree (`price-list-preview-diff.spec.ts`).
 */
function computeDiff(
  priceListId: string,
  mode: PriceListWriteMode,
  existing: readonly PriceListItemRow[],
  payload: PriceListItemsInput,
): PriceListItemsDiff {
  const currentByKey = new Map(existing.map((row) => [cellKey(row), row]))
  const payloadByKey = new Map(payload.map((row) => [cellKey(row), row]))

  const added: PriceListItemDiffRow[] = []
  const changed: PriceListItemDiffRow[] = []
  const removed: PriceListItemDiffRow[] = []
  let unchangedCount = 0

  for (const [key, item] of payloadByKey) {
    const before = currentByKey.get(key)
    if (!before) {
      added.push({
        billing_title_id: item.billing_title_id,
        grade_id: item.grade_id,
        hour_class: item.hour_class,
        change: 'added',
        unit_rate_before: null,
        unit_rate_after: item.unit_rate,
      })
    } else if (before.unit_rate !== item.unit_rate || before.uom !== item.uom) {
      changed.push({
        billing_title_id: item.billing_title_id,
        grade_id: item.grade_id,
        hour_class: item.hour_class,
        change: 'changed',
        unit_rate_before: before.unit_rate,
        unit_rate_after: item.unit_rate,
      })
    } else {
      unchangedCount += 1
    }
  }

  for (const [key, before] of currentByKey) {
    if (!payloadByKey.has(key)) {
      removed.push({
        billing_title_id: before.billing_title_id,
        grade_id: before.grade_id,
        hour_class: before.hour_class,
        change: 'removed',
        unit_rate_before: before.unit_rate,
        unit_rate_after: null,
      })
    }
  }

  return { priceListId, mode, added, changed, removed, unchangedCount }
}

export class PgPriceListService implements PriceListService {
  async list(query: PriceListListQuery): Promise<PriceListRow[]> {
    const conditions = ['commercial_contract_id = $1']
    const values: unknown[] = [query.commercialContractId]
    if (query.asOf) {
      values.push(query.asOf)
      conditions.push(`valid_from <= $2::date AND (valid_to IS NULL OR $2::date < valid_to)`)
    }
    const { rows } = await appPool().query<PriceListRow>(
      `SELECT ${PRICE_LIST_COLUMNS} FROM price_list
        WHERE ${conditions.join(' AND ')}
        ORDER BY valid_from DESC`,
      values,
    )
    return rows
  }

  async get(id: string): Promise<PriceListRow> {
    const { rows } = await appPool().query<PriceListRow>(
      `SELECT ${PRICE_LIST_COLUMNS} FROM price_list WHERE id = $1`,
      [id],
    )
    const row = rows[0]
    if (!row) throw new Error(`price list ${id} not found`)
    return row
  }

  async items(id: string): Promise<PriceListItemRow[]> {
    const { rows } = await appPool().query<PriceListItemRow>(
      `SELECT ${ITEM_COLUMNS} FROM price_list_item
        WHERE price_list_id = $1 AND archived_at IS NULL
        ORDER BY billing_title_id, grade_id, hour_class`,
      [id],
    )
    return rows
  }

  async create(input: CreatePriceListInput, ctx: WriteContext): Promise<PriceListRow> {
    const id = ulid()
    return inTransaction(async (tx) => {
      const writer = new PriceListWriter()
      const raw = await writer.write({ ...ctx, action: 'create', entityId: id }, async () => {
        const { rows } = await tx.query(
          `INSERT INTO price_list (id, commercial_contract_id, code, valid_from, valid_to, status, created_by)
           VALUES ($1, $2, $3, $4::date, $5::date, $6, $7)
           RETURNING ${PRICE_LIST_COLUMNS}`,
          [id, input.commercial_contract_id, input.code, input.valid_from, input.valid_to, input.status, ctx.actorId],
        )
        const row = rows[0]
        if (!row) throw new Error('price_list insert returned no row')
        return row
      })
      return raw as unknown as PriceListRow
    })
  }

  /** Draft lists only — a full-body replacement, refused with `DatedRowStarted` otherwise. */
  async update(id: string, input: UpdatePriceListInput, ctx: WriteContext): Promise<PriceListRow> {
    const current = await this.get(id)
    assertDraft(current)

    return inTransaction(async (tx) => {
      const writer = new PriceListWriter()
      const raw = await writer.write(
        { ...ctx, action: 'update', entityId: id, before: current as unknown as Record<string, unknown> },
        async () => {
          // `AND status = 'draft'` closes the race the upfront check cannot: nothing
          // may flip a list to active and slip an update through between the two.
          const { rows } = await tx.query(
            `UPDATE price_list
                SET commercial_contract_id = $2, code = $3, valid_from = $4::date,
                    valid_to = $5::date, status = $6
              WHERE id = $1 AND status = 'draft'
              RETURNING ${PRICE_LIST_COLUMNS}`,
            [id, input.commercial_contract_id, input.code, input.valid_from, input.valid_to, input.status],
          )
          const row = rows[0]
          if (!row) {
            throw new DomainError({
              code: DOMAIN_ERROR_CODES.DatedRowStarted,
              status: 409,
              messageAr: 'قائمة الأسعار هذه لم تعد مسودة، ولا يمكن تعديلها',
              messageEn: `price list ${id} is no longer a draft`,
              details: { price_list_id: id },
            })
          }
          return row
        },
      )
      return raw as unknown as PriceListRow
    })
  }

  /** The only way to change an ACTIVE list: a new draft, at the requested `valid_from`. */
  async clone(id: string, input: ClonePriceListInput, ctx: WriteContext): Promise<PriceListRow> {
    const source = await this.get(id)
    const newId = ulid()

    return inTransaction(async (tx) => {
      const writer = new PriceListWriter()
      const created = await writer.write({ ...ctx, action: 'create', entityId: newId }, async () => {
        const { rows } = await tx.query(
          `INSERT INTO price_list
             (id, commercial_contract_id, code, valid_from, valid_to, status, cloned_from_id, created_by)
           VALUES ($1, $2, $3, $4::date, NULL, 'draft', $5, $6)
           RETURNING ${PRICE_LIST_COLUMNS}`,
          [newId, source.commercial_contract_id, input.code ?? source.code, input.valid_from, id, ctx.actorId],
        )
        const row = rows[0]
        if (!row) throw new Error('price_list clone insert returned no row')
        return row
      })

      // Every item copied — an empty clone would silently price the next period at
      // nothing, and phase 7 reports a missing cell as a billing gap, never a zero.
      await tx.query(
        `INSERT INTO price_list_item
           (id, price_list_id, billing_title_id, grade_id, hour_class, unit_rate, uom)
           SELECT md5($2 || ':' || billing_title_id || ':' || grade_id || ':' || hour_class),
                  $2, billing_title_id, grade_id, hour_class, unit_rate, uom
             FROM price_list_item
            WHERE price_list_id = $1 AND archived_at IS NULL`,
        [id, newId],
      )

      return created as unknown as PriceListRow
    })
  }

  async replaceItems(
    id: string,
    items: PriceListItemsInput,
    mode: PriceListWriteMode,
    ctx: WriteContext,
  ): Promise<PriceListItemsDiff> {
    const current = await this.get(id)
    assertDraft(current)

    const existing = await this.items(id)
    const diff = computeDiff(id, mode, existing, items)

    if (mode !== 'apply') return diff

    await inTransaction(async (tx) => {
      // Re-checked and locked inside the transaction: the upfront `assertDraft` closes
      // the ordinary case, `FOR UPDATE` closes the race against a concurrent activate().
      const { rows } = await tx.query<{ status: string }>(
        'SELECT status FROM price_list WHERE id = $1 FOR UPDATE',
        [id],
      )
      const status = rows[0]?.status
      if (status !== 'draft') {
        throw new DomainError({
          code: DOMAIN_ERROR_CODES.DatedRowStarted,
          status: 409,
          messageAr: 'قائمة الأسعار هذه لم تعد مسودة، ولا يمكن تعديل بنودها',
          messageEn: `price list ${id} is no longer a draft`,
          details: { price_list_id: id },
        })
      }

      // Three ordinary app-role statements and no DELETE anywhere (migration 0108).
      //
      // `price_list_item` carries a surrogate `id` and an `archived_at`, with a PARTIAL
      // unique index on the business key WHERE `archived_at IS NULL` — the same "live
      // row" idiom `person_national_id_live` uses in 0103. A cell the operator drops is
      // stamped rather than removed, which is what INV-10 has always asked for and what
      // phase 7 needs: an invoice raised last month must still be explicable by the cell
      // that priced it.
      //
      // The earlier attempt here was a SECURITY DEFINER function performing the DELETE
      // with the owner's privileges. It was refused on review for the reason its own
      // comment gave away — `has_table_privilege(app_role, …, 'DELETE')` would have
      // stayed false and `inv-10.spec.ts` would have gone on passing while exactly the
      // forbidden thing happened. `inv-10.spec.ts` now fails on any SECURITY DEFINER
      // routine in `public`, so that road is closed rather than merely not taken.

      // `PriceListItemDiffRow` carries the rates but not the `uom` — the diff is about
      // what CHANGED, and a unit of measure that did not change is not part of it. The
      // value to write comes from the payload the operator actually submitted.
      const cellKey = (c: { billing_title_id: string; grade_id: string; hour_class: string }): string =>
        `${c.billing_title_id}\u0000${c.grade_id}\u0000${c.hour_class}`
      const submitted = new Map(items.map((item) => [cellKey(item), item]))
      const uomOf = (c: { billing_title_id: string; grade_id: string; hour_class: string }): string => {
        const item = submitted.get(cellKey(c))
        if (!item) throw new Error(`price list ${id}: no submitted cell for ${cellKey(c)}`)
        return item.uom
      }

      for (const added of diff.added) {
        await tx.query(
          `INSERT INTO price_list_item
             (id, price_list_id, billing_title_id, grade_id, hour_class, unit_rate, uom)
           VALUES ($1, $2, $3, $4, $5, $6::numeric, $7)`,
          [
            ulid(),
            id,
            added.billing_title_id,
            added.grade_id,
            added.hour_class,
            added.unit_rate_after,
            uomOf(added),
          ],
        )
      }

      for (const changed of diff.changed) {
        await tx.query(
          `UPDATE price_list_item
              SET unit_rate = $5::numeric, uom = $6
            WHERE price_list_id = $1 AND billing_title_id = $2 AND grade_id = $3
              AND hour_class = $4 AND archived_at IS NULL`,
          [id, changed.billing_title_id, changed.grade_id, changed.hour_class, changed.unit_rate_after, uomOf(changed)],
        )
      }

      for (const removed of diff.removed) {
        await tx.query(
          `UPDATE price_list_item
              SET archived_at = now()
            WHERE price_list_id = $1 AND billing_title_id = $2 AND grade_id = $3
              AND hour_class = $4 AND archived_at IS NULL`,
          [id, removed.billing_title_id, removed.grade_id, removed.hour_class],
        )
      }

      await createAuditWriter().write({
        actorId: ctx.actorId,
        actorRole: ctx.actorRole,
        realm: ctx.realm,
        entityType: 'price_list',
        entityId: id,
        action: 'update',
        before: { unchanged_count: diff.unchangedCount },
        after: {
          added: diff.added.length,
          changed: diff.changed.length,
          removed: diff.removed.length,
        },
        reason: ctx.reason ?? null,
        reasonCodeId: null,
        ip: ctx.ip ?? null,
        station: ctx.station ?? null,
        requestId: ctx.requestId,
      })
    })

    return diff
  }
}
