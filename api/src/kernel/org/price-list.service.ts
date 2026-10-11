import { DOMAIN_ERROR_CODES, DomainError, Money } from '@tajwal/contracts'
import type {
  ClonePriceListInput,
  CreatePriceListInput,
  PriceListItemDiffRow,
  PriceListItemListTotals,
  PriceListItemRow,
  PriceListItemsInput,
  PriceListRow,
  UpdatePriceListInput,
} from '@tajwal/contracts'
import { ulid } from 'ulid'
import { appPool } from '../../platform/db/pool.js'
import { Repository, type WriteContext } from '../../platform/db/repository.js'
import { inTransaction, type Tx } from '../../platform/db/tx.js'
import { pagedList, type PageWindow } from '../../platform/http/pagination.js'
import { createAuditWriter } from '../audit/index.js'
import type { ScopeContext } from '../iam/index.js'
import { appendOrgEntityScope, onlyRow } from './support.js'
import type {
  PriceListAcceptanceInput,
  PriceListItemsDiff,
  PriceListListQuery,
  PriceListService,
  PriceListWriteMode,
} from './index.js'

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
 * with 409 `DatedRowStarted` — the same refusal family a started `commercial_contract` uses,
 * because it is the same rule: a dated row whose validity has begun is superseded,
 * never edited. The only route past it is `clone()`.
 *
 * **The bulk item write previews first** (CONVENTIONS §4). `replaceItems()` computes
 * the SAME added/changed/removed diff in `preview` and `apply` mode; `preview` reads
 * the table and writes nothing — the diff is computed from a plain `SELECT`, and
 * nothing between that read and the return touches the database.
 *
 * **Removing a cell without a DELETE grant.** The app role holds no DELETE on any
 * business table (INV-10, migration 0002), so a cell the operator drops from the
 * matrix is ARCHIVED rather than destroyed: migration
 * `0108_price_list_item_lifecycle.sql` gave `price_list_item` a surrogate `id`, an
 * `archived_at`, and a PARTIAL unique index on the business key
 * `WHERE archived_at IS NULL` — the same "live row" idiom `person_national_id_live`
 * uses in 0103. `apply` is then three ordinary app-role statements: insert the added,
 * update the changed, stamp `archived_at` on the removed. Every read path in this file
 * filters `archived_at IS NULL`, so the live matrix is exactly what was last applied,
 * and a cell removed and later restored inserts cleanly because the archived row sits
 * outside the index.
 *
 * 0108's own header records the road NOT taken and why (a SECURITY DEFINER function
 * doing the DELETE with the owner's privileges, which would have left
 * `has_table_privilege(app_role, …, 'DELETE')` false and INV-10's test green while
 * exactly the forbidden thing went on happening). Do not reopen it here.
 */

const PRICE_LIST_COLUMNS = `id, legal_entity_id, commercial_contract_id, series_id, name_ar,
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

function priceListNotFound(id: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 404,
    messageAr: 'قائمة الأسعار غير موجودة',
    messageEn: `price list ${id} does not exist`,
    details: { price_list_id: id },
  })
}

function commercialContractNotFound(id: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 404,
    messageAr: 'العقد التجاري غير موجود',
    messageEn: `commercial contract ${id} does not exist`,
    details: { commercial_contract_id: id },
  })
}

/**
 * Close the predecessor of an activating clone. Both A-4 activation and quotation
 * acceptance use this helper so a version can never become active while leaving its
 * predecessor open (R-24, and `kernel/org/index.ts`'s A-4 contract).
 */
async function supersedePriceListSource(
  tx: Tx,
  sourceId: string,
  legalEntityId: string,
  newValidFrom: string,
): Promise<void> {
  const { rows } = await tx.query<PriceListRow>(
    `SELECT ${PRICE_LIST_COLUMNS}
       FROM price_list
      WHERE id = $1 AND legal_entity_id = $2
      FOR UPDATE`,
    [sourceId, legalEntityId],
  )
  const source = rows[0]
  if (!source) throw priceListNotFound(sourceId)
  if (source.status === 'draft') {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.DatedRowStarted,
      status: 409,
      messageAr: 'لا يمكن تفعيل نسخة قائمة أسعار مصدرها مسودة',
      messageEn: `price list ${sourceId} is a draft and cannot be superseded by an active version`,
      details: { source_price_list_id: sourceId, status: source.status },
    })
  }
  if (
    source.valid_from >= newValidFrom ||
    (source.valid_to !== null && newValidFrom >= source.valid_to)
  ) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.DatedRowStarted,
      status: 409,
      messageAr: 'يجب أن تبدأ نسخة قائمة الأسعار الجديدة بعد النسخة المصدر وهي سارية',
      messageEn:
        `price list ${sourceId} must be in force and have valid_from strictly before ` +
        `${newValidFrom}`,
      details: {
        source_price_list_id: sourceId,
        source_valid_from: source.valid_from,
        source_valid_to: source.valid_to,
        new_valid_from: newValidFrom,
      },
    })
  }

  const updated = await tx.query(
    `UPDATE price_list
        SET valid_to = $2::date, status = 'superseded'
      WHERE id = $1 AND legal_entity_id = $3 AND status <> 'draft'
        AND valid_from < $2::date
        AND (valid_to IS NULL OR $2::date < valid_to)
      RETURNING id`,
    [sourceId, newValidFrom, legalEntityId],
  )
  if (!updated.rows[0]) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.DatedRowStarted,
      status: 409,
      messageAr: 'لم تعد قائمة الأسعار المصدر متاحة للتبديل',
      messageEn: `price list ${sourceId} changed before its active successor was committed`,
      details: { source_price_list_id: sourceId, new_valid_from: newValidFrom },
    })
  }
}

/** Validate and activate a single non-overlapping version in a price-list series. */
async function supersedeSeriesPredecessor(
  tx: Tx,
  seriesId: string,
  legalEntityId: string,
  priceListId: string,
  newValidFrom: string,
  newValidTo: string | null,
  requiredSourceId: string | null = null,
): Promise<void> {
  // All service paths that create an active version serialize by series so a concurrent
  // create cannot pass the overlap check against the same pre-insert snapshot.
  await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`price-list-series:${seriesId}`])

  const { rows: predecessors } = await tx.query<{ id: string; valid_from: string }>(
    `SELECT id, valid_from::text AS valid_from FROM price_list
      WHERE series_id = $1 AND legal_entity_id = $2 AND status <> 'draft'
        AND id <> $3
        AND valid_from <= $4::date AND (valid_to IS NULL OR $4::date < valid_to)
      ORDER BY valid_from DESC, id DESC FOR UPDATE`,
    [seriesId, legalEntityId, priceListId, newValidFrom],
  )
  if (predecessors.length > 1) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.DatedRowStarted,
      status: 409,
      messageAr: 'توجد أكثر من قائمة سارية في هذه المجموعة؛ راجع تواريخ السريان قبل اعتماد الإصدار الجديد',
      messageEn: `price-list series ${seriesId} has more than one live predecessor at ${newValidFrom}`,
      details: { series_id: seriesId, valid_from: newValidFrom },
    })
  }

  const predecessor = predecessors[0]
  if (predecessor && newValidFrom <= predecessor.valid_from) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.DatedRowStarted,
      status: 409,
      messageAr: 'يجب أن تبدأ نسخة قائمة الأسعار الجديدة بعد النسخة المصدر وهي سارية',
      messageEn: `a new price-list version must start after its in-force predecessor`,
      details: {
        source_price_list_id: predecessor.id,
        source_valid_from: predecessor.valid_from,
        new_valid_from: newValidFrom,
      },
    })
  }

  // Clones and quotation acceptance keep the old source-in-force check: their source
  // must be non-draft and cover the requested start date before it can be superseded.
  const predecessorToClose = requiredSourceId ?? predecessor?.id
  if (predecessorToClose) {
    await supersedePriceListSource(tx, predecessorToClose, legalEntityId, newValidFrom)
  }

  const { rows: remainingOverlaps } = await tx.query<{ id: string }>(
    `SELECT id FROM price_list
      WHERE series_id = $1 AND legal_entity_id = $2 AND status <> 'draft'
        AND id <> $3
        AND daterange(valid_from, valid_to, '[)') && daterange($4::date, $5::date, '[)')
      ORDER BY valid_from, id FOR UPDATE`,
    [seriesId, legalEntityId, priceListId, newValidFrom, newValidTo],
  )
  if (remainingOverlaps.length > 0) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.DatedRowStarted,
      status: 409,
      messageAr: 'تتداخل مدة الإصدار الجديد مع إصدار آخر في مجموعة قائمة الأسعار',
      messageEn: `price-list version overlaps another non-draft version in series ${seriesId}`,
      details: { series_id: seriesId, valid_from: newValidFrom, overlapping_price_list_ids: remainingOverlaps.map((row) => row.id) },
    })
  }
}

function cellKey(item: { billing_title_id: string; grade_id: string | null; hour_class: string }): string {
  return `${item.billing_title_id}|${item.grade_id ?? ''}|${item.hour_class}`
}

/**
 * Two spellings of one rate are one rate. `price_list_item.unit_rate` is NUMERIC(18,4)
 * and comes back from the driver at the column's scale — "2.5000" — while
 * `positiveMoneyString` accepts one to four decimals, so an operator (or A-4 re-posting
 * the matrix it just read from a form that trimmed the zeros) can legally send "2.5" for
 * the cell that already says "2.5000". Compared as TEXT those differ, and the diff
 * reports a rate change that never happened: `totals.unchanged` collapses to zero, the
 * modal tells the operator that every rate moved, and the apply-mode audit event — whose
 * whole purpose is that «the event alone explains what the matrix used to say» — records
 * the same fiction against the rows phase 7 prices invoices from. A preview that cannot
 * tell a change from a no-op is not a preview.
 *
 * So: compare as MONEY, through the repo's one decimal type, and state the rate back at
 * the scale the column stores it at. `Money.of` rejects a JS number outright, `eq` is
 * exact-decimal, and neither rounds — nothing here is arithmetic (INV-5, INV-6).
 */
function sameRate(before: string, after: string): boolean {
  return Money.of(before).eq(Money.of(after))
}

/** The rate as the column holds it, so the diff row and a later GET agree character for character. */
function rateAsStored(rate: string): string {
  return Money.of(rate, 4).toString()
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
        unit_rate_after: rateAsStored(item.unit_rate),
      })
    } else if (!sameRate(before.unit_rate, item.unit_rate) || before.uom !== item.uom) {
      changed.push({
        billing_title_id: item.billing_title_id,
        grade_id: item.grade_id,
        hour_class: item.hour_class,
        change: 'changed',
        unit_rate_before: before.unit_rate,
        unit_rate_after: rateAsStored(item.unit_rate),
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
  async listPage(
    query: PriceListListQuery,
    page: PageWindow,
    scope?: ScopeContext,
  ): Promise<{
    rows: PriceListRow[]
    total_row_count: number
    totals: Record<string, never>
  }> {
    const conditions = ['p.commercial_contract_id = $1']
    const values: unknown[] = [query.commercialContractId]
    if (query.asOf) {
      values.push(query.asOf)
      conditions.push('p.valid_from <= $2::date AND (p.valid_to IS NULL OR $2::date < p.valid_to)')
    }
    appendOrgEntityScope(conditions, values, scope, 'p.legal_entity_id')
    const response = await pagedList<PriceListRow>(appPool(), {
      select: PRICE_LIST_COLUMNS,
      from: 'price_list p',
      where: conditions.join(' AND '),
      values,
      orderBy: ['valid_from DESC', 'id DESC'],
      page,
    })
    return { rows: response.rows, total_row_count: response.total_row_count, totals: {} }
  }

  async get(id: string, scope?: ScopeContext): Promise<PriceListRow> {
    const values: unknown[] = [id]
    const conditions = ['id = $1']
    appendOrgEntityScope(conditions, values, scope, 'legal_entity_id')
    const { rows } = await appPool().query<PriceListRow>(
      `SELECT ${PRICE_LIST_COLUMNS} FROM price_list WHERE ${conditions.join(' AND ')}`,
      values,
    )
    // "does not exist" is the phrase `notFoundOn404` (support.ts) turns into a 404 —
    // the same contract every other service in this module keeps with its controller.
    return onlyRow(rows, 'price list', id)
  }

  async items(id: string): Promise<PriceListItemRow[]> {
    const { rows } = await appPool().query<PriceListItemRow>(
      // R-9: the A-4 matrix is the TITLE rows only. A person-specific item
      // (`price_list_item.person_id`, migration 0707) is a real rate but it is not a cell
      // of the matrix, so it is filtered out here — otherwise A-4 would show it as a
      // duplicate of the title cell and an apply would archive it.
      `SELECT ${ITEM_COLUMNS} FROM price_list_item
        WHERE price_list_id = $1 AND person_id IS NULL AND archived_at IS NULL
        ORDER BY billing_title_id, grade_id, hour_class`,
      [id],
    )
    return rows
  }

  async itemsPage(
    id: string,
    page: PageWindow,
    scope?: ScopeContext,
  ): Promise<{
    rows: PriceListItemRow[]
    total_row_count: number
    totals: PriceListItemListTotals
  }> {
    if (scope) await this.get(id, scope)
    const response = await pagedList<PriceListItemRow, PriceListItemListTotals>(appPool(), {
      select: `i.id, i.price_list_id, i.billing_title_id, i.grade_id, i.hour_class,
        i.unit_rate::text AS unit_rate, i.uom`,
      from: 'price_list_item i',
      where: 'i.price_list_id = $1 AND i.person_id IS NULL AND i.archived_at IS NULL',
      values: [id],
      orderBy: ['billing_title_id ASC', 'grade_id ASC', 'hour_class ASC', 'id ASC'],
      aggregates: {
        inversion_count: `(SELECT count(*)::int FROM (
          SELECT basic.billing_title_id, basic.grade_id
          FROM filtered basic
          WHERE basic.hour_class = 'regular'
            AND EXISTS (
              SELECT 1
              FROM filtered premium
              WHERE premium.billing_title_id = basic.billing_title_id
                AND premium.grade_id = basic.grade_id
                AND premium.hour_class IN ('overtime', 'overtime_holiday', 'rest_pay', 'holiday_unworked')
                AND premium.unit_rate::numeric < basic.unit_rate::numeric
            )
        ) AS inverted_rows)`,
      },
      mapRow: (raw) => {
        const { id: _id, ...row } = raw
        return row as PriceListItemRow
      },
      mapTotals: (raw) => ({ inversion_count: Number(raw['inversion_count'] ?? 0) }),
      page,
    })
    return response
  }

  async create(input: CreatePriceListInput, ctx: WriteContext): Promise<PriceListRow> {
    const id = ulid()
    return inTransaction(async (tx) => {
      const writer = new PriceListWriter()
      const raw = await writer.write({ ...ctx, action: 'create', entityId: id }, async () => {
        const { rows } = await tx.query(
          `INSERT INTO price_list (id, series_id, legal_entity_id, commercial_contract_id, name_ar, valid_from, valid_to, status, created_by)
           SELECT $1, $3, cc.legal_entity_id, $2, $4, $5::date, $6::date, $7, $8
             FROM commercial_contract cc WHERE cc.id = $2
               AND cc.legal_entity_id = COALESCE($9::text, default_legal_entity_id())
               AND ($3 = $1 OR EXISTS (SELECT 1 FROM price_list existing
                 WHERE existing.series_id = $3 AND existing.commercial_contract_id = cc.id))
           RETURNING ${PRICE_LIST_COLUMNS}`,
          [id, input.commercial_contract_id, input.series_id ?? id, input.name_ar ?? 'قائمة أسعار', input.valid_from, input.valid_to, input.status, ctx.actorId, ctx.legalEntityId ?? null],
        )
        const row = rows[0]
        if (!row) throw new Error(`commercial contract ${input.commercial_contract_id} does not exist`)
        if (row.status === 'active') {
          await supersedeSeriesPredecessor(
            tx,
            row.series_id,
            row.legal_entity_id,
            row.id,
            row.valid_from,
            row.valid_to,
          )
        }
        return row
      })
      return raw as unknown as PriceListRow
    })
  }

  /** Draft lists only — a full-body replacement, refused with `DatedRowStarted` otherwise. */
  async update(id: string, input: UpdatePriceListInput, ctx: WriteContext): Promise<PriceListRow> {
    const current = await this.get(id)
    if (ctx.legalEntityId && current.legal_entity_id !== ctx.legalEntityId) throw priceListNotFound(id)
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
                SET name_ar = $2, valid_from = $3::date,
                    valid_to = $4::date, status = $5
              WHERE id = $1 AND status = 'draft'
                AND legal_entity_id = COALESCE($6::text, default_legal_entity_id())
              RETURNING ${PRICE_LIST_COLUMNS}`,
            [id, input.name_ar, input.valid_from, input.valid_to, input.status, ctx.legalEntityId ?? null],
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
          if (input.status === 'active') {
            await supersedeSeriesPredecessor(
              tx,
              current.series_id,
              current.legal_entity_id,
              id,
              input.valid_from,
              input.valid_to,
              current.cloned_from_id,
            )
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
    if (ctx.legalEntityId && source.legal_entity_id !== ctx.legalEntityId) throw priceListNotFound(id)
    const newId = ulid()

    return inTransaction(async (tx) => {
      const writer = new PriceListWriter()
      const created = await writer.write({ ...ctx, action: 'create', entityId: newId }, async () => {
        const { rows } = await tx.query(
          `INSERT INTO price_list
             (id, series_id, legal_entity_id, commercial_contract_id, name_ar, valid_from, valid_to, status, cloned_from_id, created_by)
           VALUES ($1, $8, $7, $2, $3, $4::date, NULL, 'draft', $5, $6)
           RETURNING ${PRICE_LIST_COLUMNS}`,
          [newId, source.commercial_contract_id, input.name_ar ?? source.name_ar, input.valid_from, id, ctx.actorId, source.legal_entity_id, source.series_id],
        )
        const row = rows[0]
        if (!row) throw new Error('price_list clone insert returned no row')
        return row
      })

      // Every item copied — an empty clone would silently price the next period at
      // nothing, and phase 7 reports a missing cell as a billing gap, never a zero.
      // R-9: `person_id` travels in BOTH the row and the md5 primary key, so a
      // person-specific item is copied beside its title cell without a key collision
      // (the live index is NULLS NOT DISTINCT over the five columns, 0707).
      await tx.query(
        `INSERT INTO price_list_item
           (id, price_list_id, billing_title_id, grade_id, hour_class, person_id, unit_rate, uom)
           SELECT md5($2 || ':' || billing_title_id || ':' || COALESCE(grade_id, '') || ':' || hour_class
                      || ':' || COALESCE(person_id, '')),
                  $2, billing_title_id, grade_id, hour_class, person_id, unit_rate, uom
             FROM price_list_item
            WHERE price_list_id = $1 AND archived_at IS NULL`,
        [id, newId],
      )

      return created as unknown as PriceListRow
    })
  }

  /**
   * Quotation acceptance's A-4 seam (spec §2.11, PD-494, R-24). The source is read under
   * the caller's legal entity, the new ACTIVE dated version is audited, all live source
   * rows are copied (including person rows), and the quotation's rows are applied before
   * the source is superseded in the same transaction. A null source creates the contract's
   * first version. The ordinary matrix methods remain person-blind.
   */
  async cloneAndApply(
    id: string | null,
    input: PriceListAcceptanceInput,
    ctx: WriteContext,
  ): Promise<PriceListRow> {
    const entityId = (ctx as WriteContext & { legalEntityId?: string }).legalEntityId ?? null
    const newId = ulid()

    return inTransaction(async (tx) => {
      let source: PriceListRow | null = null
      let legalEntityId: string
      let commercialContractId: string
      let seriesId: string
      let nameAr: string

      if (id !== null) {
        const { rows: sourceRows } = await tx.query<PriceListRow>(
          `SELECT ${PRICE_LIST_COLUMNS}
             FROM price_list
            WHERE id = $1
              AND legal_entity_id = COALESCE($2::text, default_legal_entity_id())
            FOR SHARE`,
          [id, entityId],
        )
        source = sourceRows[0] ?? null
        if (!source) throw priceListNotFound(id)
        legalEntityId = source.legal_entity_id
        commercialContractId = source.commercial_contract_id
        seriesId = source.series_id
        nameAr = source.name_ar
      } else {
        if (!input.commercial_contract_id) {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 422,
            messageAr: 'بيانات قائمة الأسعار الأولى غير مكتملة',
            messageEn: 'a first price-list version needs a commercial contract',
            details: { commercial_contract_id: input.commercial_contract_id ?? null },
          })
        }
        const { rows: contractRows } = await tx.query<{ id: string; legal_entity_id: string; client_name_ar: string }>(
          `SELECT cc.id, cc.legal_entity_id, c.name_ar AS client_name_ar
             FROM commercial_contract cc
             JOIN client c ON c.id = cc.client_id
            WHERE cc.id = $1
              AND cc.legal_entity_id = COALESCE($2::text, default_legal_entity_id())
              AND ($3::text IS NULL OR EXISTS (SELECT 1 FROM price_list existing
                WHERE existing.series_id = $3 AND existing.commercial_contract_id = cc.id))
            FOR SHARE`,
          [input.commercial_contract_id, entityId, input.series_id ?? null],
        )
        const contract = contractRows[0]
        if (!contract) throw commercialContractNotFound(input.commercial_contract_id)
        legalEntityId = contract.legal_entity_id
        commercialContractId = contract.id
        seriesId = input.series_id ?? newId
        nameAr = `قائمة أسعار ${contract.client_name_ar}`
      }

      const writer = new PriceListWriter()
      const created = await writer.write({ ...ctx, action: 'create', entityId: newId }, async () => {
        const { rows } = await tx.query(
          `INSERT INTO price_list
             (id, series_id, legal_entity_id, commercial_contract_id, name_ar, valid_from, valid_to,
              status, cloned_from_id, created_by)
           VALUES ($1, $2, $3, $4, $5, $6::date, $7::date, 'active', $8, $9)
           RETURNING ${PRICE_LIST_COLUMNS}`,
          [
            newId,
            seriesId,
            legalEntityId,
            commercialContractId,
            nameAr,
            input.valid_from,
            input.valid_to,
            source?.id ?? null,
            ctx.actorId,
          ],
        )
        const row = rows[0]
        if (!row) throw new Error('price list acceptance clone returned no row')
        return row
      })

      if (source !== null) {
        await tx.query(
          `INSERT INTO price_list_item
             (id, price_list_id, billing_title_id, grade_id, hour_class, person_id,
              unit_rate, uom, unconfirmed)
           SELECT md5($2 || ':' || billing_title_id || ':' || COALESCE(grade_id, '') || ':' || hour_class
                      || ':' || COALESCE(person_id, '')),
                  $2, billing_title_id, grade_id, hour_class, person_id, unit_rate, uom,
                  unconfirmed
             FROM price_list_item
            WHERE price_list_id = $1 AND archived_at IS NULL`,
          [source.id, newId],
        )
      }

      for (const item of input.items) {
        await tx.query(
          `INSERT INTO price_list_item
           (id, price_list_id, billing_title_id, grade_id, hour_class, person_id,
            unit_rate, uom, unconfirmed)
           VALUES (
             md5($1 || ':' || $2 || ':' || COALESCE($3, '') || ':' || $4 || ':' || COALESCE($5, '')),
             $1, $2, $3, $4, $5, $6::numeric, $7, false)
           ON CONFLICT (price_list_id, billing_title_id, grade_id, hour_class, person_id)
             WHERE archived_at IS NULL
           DO UPDATE SET unit_rate = EXCLUDED.unit_rate,
                         uom = EXCLUDED.uom,
                         unconfirmed = false`,
          [
            newId,
            item.billing_title_id,
            item.grade_id,
            item.hour_class,
            item.person_id,
            item.unit_rate,
            item.uom,
          ],
        )
      }

      await supersedeSeriesPredecessor(
        tx,
        seriesId,
        legalEntityId,
        newId,
        input.valid_from,
        input.valid_to,
        source?.id ?? null,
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
    if (ctx.legalEntityId && current.legal_entity_id !== ctx.legalEntityId) throw priceListNotFound(id)
    assertDraft(current)

    const existing = await this.items(id)
    const diff = computeDiff(id, mode, existing, items)

    if (mode !== 'apply') return diff

    await inTransaction(async (tx) => {
      // Re-checked and locked inside the transaction: the upfront `assertDraft` closes
      // the ordinary case, `FOR UPDATE` closes the race against a concurrent activate().
      const { rows } = await tx.query<{ status: string }>(
        'SELECT status FROM price_list WHERE id = $1 AND legal_entity_id = COALESCE($2::text, default_legal_entity_id()) FOR UPDATE',
        [id, ctx.legalEntityId ?? null],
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
      const cellKey = (c: { billing_title_id: string; grade_id: string | null; hour_class: string }): string =>
        `${c.billing_title_id}\u0000${c.grade_id ?? ''}\u0000${c.hour_class}`
      const submitted = new Map(items.map((item) => [cellKey(item), item]))
      const uomOf = (c: { billing_title_id: string; grade_id: string | null; hour_class: string }): string => {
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
          // R-9: `person_id IS NULL` so an A-4 apply never rewrites a person-specific
          // item that happens to share the title × grade × hour-class of a matrix cell.
          `UPDATE price_list_item
              SET unit_rate = $5::numeric, uom = $6
            WHERE price_list_id = $1 AND billing_title_id = $2 AND grade_id IS NOT DISTINCT FROM $3::text
              AND hour_class = $4 AND person_id IS NULL AND archived_at IS NULL`,
          [id, changed.billing_title_id, changed.grade_id, changed.hour_class, changed.unit_rate_after, uomOf(changed)],
        )
      }

      for (const removed of diff.removed) {
        await tx.query(
          // R-9: the same predicate on the archive write — a removed matrix cell must not
          // archive a person row standing beside it.
          `UPDATE price_list_item
              SET archived_at = now()
            WHERE price_list_id = $1 AND billing_title_id = $2 AND grade_id IS NOT DISTINCT FROM $3::text
              AND hour_class = $4 AND person_id IS NULL AND archived_at IS NULL`,
          [id, removed.billing_title_id, removed.grade_id, removed.hour_class],
        )
      }

      await createAuditWriter().write({
        actorId: ctx.actorId,
        legalEntityId: current.legal_entity_id,
        actorRole: ctx.actorRole,
        realm: ctx.realm,
        entityType: 'price_list',
        entityId: id,
        action: 'update',
        // The DIFF rows, not three integers: a `changed` row carries both rates, so
        // the event alone explains what the matrix used to say — which is the whole
        // point of auditing a bulk write that phase 7 will price invoices off.
        before: { item_count: existing.length },
        after: {
          item_count: items.length,
          unchanged_count: diff.unchangedCount,
          added: diff.added,
          changed: diff.changed,
          removed: diff.removed,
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
