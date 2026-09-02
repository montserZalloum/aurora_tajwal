import { Body, Controller, Get, Param, Post, Put, Query, Req } from '@nestjs/common'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  clonePriceListSchema,
  createPriceListSchema,
  priceListItemsSchema,
  updatePriceListSchema,
  type ClonePriceListInput,
  type CreatePriceListInput,
  type PriceListItemDiffRow,
  type PriceListItemRow,
  type PriceListItemsInput,
  type PriceListRow,
  type UpdatePriceListInput,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { stringParam, type ListResponse } from '../../platform/http/pagination.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import { createPriceListService, type PriceListWriteMode } from './index.js'
import { boolParam, notFoundOn404, writeContextFrom } from './support.js'

/**
 * A-4 «قوائم الأسعار» (spec §4, the price-lists row):
 *
 *   GET  /price-lists?contract=&as_of=
 *   GET  /price-lists/{id}
 *   GET  /price-lists/{id}/items
 *   POST /price-lists
 *   PUT  /price-lists/{id}
 *   POST /price-lists/{id}/clone   {valid_from, code?}
 *   PUT  /price-lists/{id}/items?preview=true
 *
 * **The preview is a query parameter, not a body field** (CONVENTIONS §4, and
 * `PRICE_LIST_WRITE_MODES` in this module's `index.ts`): the body of the bulk write is
 * the matrix and nothing else, so the same payload is posted twice — once to see the
 * diff and once to save it — and the two calls cannot differ in anything but the flag.
 * A mode field inside the body would be a field a client can forget to send, and the
 * default of a forgotten field is a bulk write nobody previewed.
 *
 * `PUT /price-lists/{id}` is not named in §4's table, but the interface's own doc comment
 * is why it is here: «There is no separate `activate`: `status` is a field on the update
 * payload, and setting it to `active` is the LAST write a list accepts.» Without the
 * route, a draft list could be built and never put into force. It carries the same
 * `org.price_list.update` code as the bulk item write — both are ways of changing a
 * price list, and `api/test/authz/matrix.ts` draws no line between them.
 *
 * Every write here can come back 409 `DatedRowStarted` from the service: an ACTIVE list
 * is immutable and the only route through is `clone`. The controller does not re-check
 * that — one rule, one place (`PgPriceListService`), or the two copies drift.
 */
@Controller('price-lists')
export class PriceListController {
  /**
   * `?contract=` is required rather than defaulted: `price_list.commercial_contract_id`
   * is NOT NULL, so "every price list in the estate" is not a screen A-4 has, and a
   * bare list would silently cross client boundaries.
   */
  @RequirePermission('org.price_list.read')
  @Get()
  async list(@Query() query: Record<string, string>): Promise<ListResponse<PriceListRow>> {
    const commercialContractId = stringParam(query, 'contract')
    if (commercialContractId === undefined) {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.ValidationFailed,
        status: 422,
        messageAr: 'يجب تحديد العقد التجاري لعرض قوائم الأسعار',
        messageEn: 'GET /price-lists requires ?contract=<commercial_contract_id>',
        details: { fields: [{ path: 'contract', code: 'required', message_en: 'required', message_ar: 'مطلوب' }] },
      })
    }

    const rows = await createPriceListService().list({
      commercialContractId,
      asOf: stringParam(query, 'as_of'),
    })
    // The whole filtered set, never a page (INV-9) — a contract has versions in the
    // dozens, and §4 gives this list no `page` parameter.
    return { rows, total_row_count: rows.length, totals: {} }
  }

  @RequirePermission('org.price_list.read')
  @Get(':id')
  async get(@Param('id') id: string): Promise<PriceListRow> {
    return await notFoundOn404(() => createPriceListService().get(id))
  }

  /** The A-4 matrix: billing title × grade × hour class → rate. Archived cells are gone from it. */
  @RequirePermission('org.price_list.read')
  @Get(':id/items')
  async items(@Param('id') id: string): Promise<ListResponse<PriceListItemRow>> {
    const rows = await notFoundOn404(() => createPriceListService().items(id))
    return { rows, total_row_count: rows.length, totals: {} }
  }

  @RequirePermission('org.price_list.create')
  @Post()
  async create(
    @Body(zodBody(createPriceListSchema)) body: CreatePriceListInput,
    @Req() req: HttpRequest,
  ): Promise<PriceListRow> {
    return await createPriceListService().create(body, writeContextFrom(req))
  }

  /** Draft lists only, and the only way to set `status = 'active'`. 409 on anything later. */
  @RequirePermission('org.price_list.update')
  @Put(':id')
  async update(
    @Param('id') id: string,
    @Body(zodBody(updatePriceListSchema)) body: UpdatePriceListInput,
    @Req() req: HttpRequest,
  ): Promise<PriceListRow> {
    return await notFoundOn404(() =>
      createPriceListService().update(id, body, writeContextFrom(req)),
    )
  }

  /** The only way to change an active list: a new draft at the requested `valid_from`. */
  @RequirePermission('org.price_list.clone')
  @Post(':id/clone')
  async clone(
    @Param('id') id: string,
    @Body(zodBody(clonePriceListSchema)) body: ClonePriceListInput,
    @Req() req: HttpRequest,
  ): Promise<PriceListRow> {
    return await notFoundOn404(() =>
      createPriceListService().clone(id, body, writeContextFrom(req)),
    )
  }

  /**
   * The whole matrix in one payload. `?preview=true` computes the diff and writes
   * nothing; without it the same computation is saved and the identical diff comes
   * back, so A-4 can show what it just did without asking again.
   */
  @RequirePermission('org.price_list.update')
  @Put(':id/items')
  async replaceItems(
    @Param('id') id: string,
    @Query() query: Record<string, string>,
    @Body(zodBody(priceListItemsSchema)) body: PriceListItemsInput,
    @Req() req: HttpRequest,
  ): Promise<PriceListItemsDiffResponse> {
    const mode: PriceListWriteMode = boolParam(query, 'preview') === true ? 'preview' : 'apply'
    const diff = await notFoundOn404(() =>
      createPriceListService().replaceItems(id, body, mode, writeContextFrom(req)),
    )

    const rows = [...diff.added, ...diff.changed, ...diff.removed]
    return {
      price_list_id: diff.priceListId,
      mode: diff.mode,
      rows,
      added: diff.added,
      changed: diff.changed,
      removed: diff.removed,
      // INV-9: the count spans the whole submitted matrix, not a page of it, and the
      // cells that did not move are stated rather than left to be inferred from a
      // difference the client would have to compute itself.
      total_row_count: rows.length,
      totals: {
        added: diff.added.length,
        changed: diff.changed.length,
        removed: diff.removed.length,
        unchanged: diff.unchangedCount,
      },
    }
  }
}

/**
 * The wire shape of `PUT /price-lists/{id}/items`, in BOTH modes.
 *
 * `{ rows, total_row_count, totals }` because CONVENTIONS §4 fixes that for anything
 * that reports over a set — and the three named arrays beside it because those three
 * counts are the sentence A-4's modal leads with, and a client that had to filter one
 * flat list on `change` to write «٣ تغييرات» would be recomputing what the server
 * already knows.
 *
 * The keys are snake_case here and camelCase on `PriceListItemsDiff` in `index.ts`:
 * this is the wire, that is the service layer, and neither is a typo to be "fixed" into
 * the other (the same split `index.ts` records for its own query types, and PD-30 for
 * `rowCount` / `total_row_count`).
 */
export type PriceListItemsDiffResponse = ListResponse<PriceListItemDiffRow> & {
  price_list_id: string
  mode: PriceListWriteMode
  added: PriceListItemDiffRow[]
  changed: PriceListItemDiffRow[]
  removed: PriceListItemDiffRow[]
}
