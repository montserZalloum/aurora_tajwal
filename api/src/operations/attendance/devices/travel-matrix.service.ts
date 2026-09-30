import type {
  PutTravelMatrixInput,
  TravelMatrixQuery,
  TravelMatrixResponse,
  TravelMatrixRow,
  TravelMatrixSource,
  TravelMatrixWriteResult,
} from '@tajwal/contracts'
import { createAuditWriter } from '../../../kernel/audit/index.js'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'
import type { TravelMatrixService } from '../index.js'
import { scopedByLegalEntity } from './devices-support.js'

/**
 * PgTravelMatrixService - PUT /travel-matrix (A-20, PD-222, PD-223) and GET /travel-matrix
 * (A-20's grid, P3-T31, PD-216/PD-331).
 *
 * legalEntityId threads the caller's own entity into put(), which the shared
 * TravelMatrixService interface (operations/attendance/index.ts) types as a plain
 * WriteContext - the same optional-field widening queues/queue-support.ts's
 * QueueWriteContext uses, and for the identical reason: WriteContext
 * (platform/db/repository.ts) itself carries no legal entity at all. Any real WriteContext
 * a caller builds (travel-matrix.controller.ts) satisfies this type trivially, since the
 * added field is optional.
 */
export type TravelMatrixWriteContext = WriteContext & { legalEntityId?: string }

type OrderedPair = { siteA: string; siteB: string; minimumMinutes: number }

const PAIR_KEY_SEPARATOR = String.fromCharCode(0)

function pairKey(siteA: string, siteB: string): string {
  return siteA + PAIR_KEY_SEPARATOR + siteB
}

/** Ordered the way travel_time_matrix_ordered_pair (0304:195) requires - never the
 *  caller's own order (PD-114). putTravelMatrixSchema's superRefine has already refused a
 *  body naming both directions of one pair, so no dedupe is needed here. */
function orderedPairsOf(input: PutTravelMatrixInput): OrderedPair[] {
  return input.pairs.map((pair) => {
    const [siteA, siteB]: [string, string] =
      pair.site_a < pair.site_b ? [pair.site_a, pair.site_b] : [pair.site_b, pair.site_a]
    return { siteA, siteB, minimumMinutes: pair.minimum_minutes }
  })
}

/**
 * travel_time_matrix carries no legal_entity_id of its own (0304:183-196) -
 * site.legal_entity_id (0101_org.sql:107) is the only scope this table has (PD-223). A site
 * id that does not exist and a site id that belongs to another entity answer IDENTICALLY:
 * 404 through notFoundOn404, never a 422 and never a hint which of the two it was (a hint
 * would let a caller enumerate another entity's site ids by trial).
 */
async function assertSitesInEntity(
  tx: Tx,
  siteIds: readonly string[],
  legalEntityId: string | undefined,
): Promise<void> {
  const unique = [...new Set(siteIds)]
  const { rows } = await tx.query<{ id: string }>(
    `SELECT id FROM site WHERE id = ANY($1::text[]) AND legal_entity_id = $2`,
    [unique, legalEntityId ?? null],
  )
  const found = new Set(rows.map((row) => row.id))
  const missing = unique.find((id) => !found.has(id))
  if (missing !== undefined) throw new Error(`site ${missing} does not exist`)
}

/** The BEFORE state for every pair in the request, read once, inside the same transaction
 *  the write (if any) runs in - never a second row-by-row round trip per pair.
 *
 *  Carries no scope of its own (the same unscoped-read shape `grid/grid.service.ts:302-305`
 *  justifies for an identical reason): it is safe only because `put()` always calls
 *  `assertSitesInEntity` first, in the same transaction, so every id reaching this query has
 *  already been proven to resolve inside the caller's own entity. Reordering the two calls
 *  in `put()` would let a foreign pair's existing row leak into the response before the scope
 *  check ever runs. */
async function existingMinutesFor(
  tx: Tx,
  pairs: readonly OrderedPair[],
): Promise<Map<string, number>> {
  if (pairs.length === 0) return new Map()
  const values: string[] = []
  const placeholders = pairs
    .map((pair) => {
      values.push(pair.siteA, pair.siteB)
      const base = values.length - 2
      return `($${base + 1}, $${base + 2})`
    })
    .join(', ')
  const { rows } = await tx.query<{
    site_a_id: string
    site_b_id: string
    minimum_minutes: number
  }>(
    `SELECT site_a_id, site_b_id, minimum_minutes FROM travel_time_matrix
      WHERE (site_a_id, site_b_id) IN (${placeholders})`,
    values,
  )
  return new Map(rows.map((row) => [pairKey(row.site_a_id, row.site_b_id), row.minimum_minutes]))
}

type TravelMatrixRowDb = {
  site_a_id: string
  site_b_id: string
  site_a_name_ar: string
  site_b_name_ar: string
  minimum_minutes: number
  source: TravelMatrixSource
  updated_by: string | null
  updated_at: Date
}

function mapTravelMatrixRow(row: TravelMatrixRowDb): TravelMatrixRow {
  return {
    site_a_id: row.site_a_id,
    site_b_id: row.site_b_id,
    site_a_name_ar: row.site_a_name_ar,
    site_b_name_ar: row.site_b_name_ar,
    minimum_minutes: row.minimum_minutes,
    source: row.source,
    updated_by: row.updated_by,
    updated_at: row.updated_at.toISOString(),
  }
}

const MATRIX_ROW_TEXT = `SELECT m.site_a_id, m.site_b_id, sa.name_ar AS site_a_name_ar,
         sb.name_ar AS site_b_name_ar, m.minimum_minutes, m.source, m.updated_by, m.updated_at
    FROM travel_time_matrix m
    JOIN site sa ON sa.id = m.site_a_id
    JOIN site sb ON sb.id = m.site_b_id`

export class PgTravelMatrixService implements TravelMatrixService {
  /**
   * `GET /travel-matrix` (PD-331). No `legal_entity_id` on the table itself (0304:183-196) —
   * scope is `site.legal_entity_id` on BOTH joins (PD-223). `?site=` is a pure filter on
   * `rows`; `totals` are ENTITY-WIDE and computed from a SEPARATE, unfiltered execution of
   * the same scoped text (INV-9) plus a scoped read of the entity's LIVE sites.
   */
  async get(ctx: ScopeContext, query: TravelMatrixQuery): Promise<TravelMatrixResponse> {
    return inTransaction(async (tx) => {
      let base = { text: MATRIX_ROW_TEXT, values: [] as unknown[] }
      base = scopedByLegalEntity(base, ctx, 'sa.legal_entity_id')
      base = scopedByLegalEntity(base, ctx, 'sb.legal_entity_id')

      // `rows`: the site filter and ORDER BY are appended OUTSIDE the scoped text, at
      // execution time — never inside what `scoped()` sees (PD-331/tasks.md P3-T26 F4).
      let rowsText = base.text
      const rowsValues = [...base.values]
      if (query.site) {
        rowsValues.push(query.site)
        rowsText += ` AND (m.site_a_id = $${rowsValues.length} OR m.site_b_id = $${rowsValues.length})`
      }
      const { rows: rowsDb } = await tx.query<TravelMatrixRowDb>(
        `${rowsText} ORDER BY sa.name_ar, sb.name_ar, m.site_a_id, m.site_b_id`,
        rowsValues,
      )
      const rows = rowsDb.map(mapTravelMatrixRow)

      // `totals`: entity-wide, never narrowed by the rows the caller asked to see (INV-9).
      // When `?site=` did NOT narrow `rowsDb`, it already IS the entity-wide set (`rowsText`
      // is `base.text` plus only an ORDER BY, which does not change which rows come back) —
      // reused rather than re-executing the byte-identical base query a second time. Only a
      // real `?site=` filter needs a second, unfiltered execution.
      const entityRows = query.site ? (await tx.query<TravelMatrixRowDb>(base.text, base.values)).rows : rowsDb

      let siteQuery = { text: 'SELECT id, geo_lat, geo_lng FROM site WHERE archived_at IS NULL', values: [] as unknown[] }
      siteQuery = scopedByLegalEntity(siteQuery, ctx, 'legal_entity_id')
      const { rows: liveSites } = await tx.query<{ id: string; geo_lat: string | null; geo_lng: string | null }>(
        siteQuery.text,
        siteQuery.values,
      )

      const liveSiteIds = new Set(liveSites.map((site) => site.id))
      const rowsWithBothLive = entityRows.filter(
        (row) => liveSiteIds.has(row.site_a_id) && liveSiteIds.has(row.site_b_id),
      ).length
      const n = liveSites.length
      const pairsPossible = (n * (n - 1)) / 2

      return {
        rows,
        total_row_count: rows.length,
        totals: {
          computed: entityRows.filter((row) => row.source === 'computed').length,
          edited: entityRows.filter((row) => row.source === 'edited').length,
          pairs_possible: pairsPossible,
          pairs_not_evaluated: pairsPossible - rowsWithBothLive,
          sites_without_geo: liveSites.filter((site) => site.geo_lat === null || site.geo_lng === null).length,
        },
      }
    })
  }

  async put(input: PutTravelMatrixInput, ctx: WriteContext): Promise<TravelMatrixWriteResult> {
    const writeCtx: TravelMatrixWriteContext = ctx
    const pairs = orderedPairsOf(input)

    return inTransaction(async (tx) => {
      await assertSitesInEntity(
        tx,
        pairs.flatMap((pair) => [pair.siteA, pair.siteB]),
        writeCtx.legalEntityId,
      )

      const existing = await existingMinutesFor(tx, pairs)

      const rows = pairs.map((pair) => {
        const previous = existing.get(pairKey(pair.siteA, pair.siteB)) ?? null
        const outcome: 'created' | 'updated' | 'unchanged' =
          previous === null
            ? 'created'
            : previous === pair.minimumMinutes
              ? 'unchanged'
              : 'updated'
        return {
          site_a_id: pair.siteA,
          site_b_id: pair.siteB,
          outcome,
          previous_minimum_minutes: previous,
          minimum_minutes: pair.minimumMinutes,
        }
      })

      const totals = {
        created: rows.filter((row) => row.outcome === 'created').length,
        updated: rows.filter((row) => row.outcome === 'updated').length,
        unchanged: rows.filter((row) => row.outcome === 'unchanged').length,
      }

      // CONVENTIONS §4 ("no bulk change without a preview"): preview:true runs every check
      // above and returns the identical shape with applied:false - and WRITES NOTHING
      // (device.ts:550-556; travel-matrix-symmetric.spec.ts:380-392 asserts both the flag
      // AND a count(*) = 0 on the sorted pair).
      if (!input.preview) {
        // `unchanged` pairs are skipped entirely: an unconditional UPSERT would silently
        // strip a `computed` row's own provenance (source/updated_by/updated_at) the moment
        // an operator re-submits the seed's own numbers, while the response still reports
        // "nothing changed" - the row and the response would disagree about whether a write
        // happened at all.
        for (const row of rows.filter((candidate) => candidate.outcome !== 'unchanged')) {
          await tx.query(
            `INSERT INTO travel_time_matrix (site_a_id, site_b_id, minimum_minutes, source, updated_by, updated_at)
             VALUES ($1, $2, $3, 'edited', $4, now())
             ON CONFLICT (site_a_id, site_b_id) DO UPDATE
                SET minimum_minutes = EXCLUDED.minimum_minutes,
                    source          = 'edited',
                    updated_by      = EXCLUDED.updated_by,
                    updated_at      = now()`,
            [row.site_a_id, row.site_b_id, row.minimum_minutes, writeCtx.actorId],
          )
        }

        // ONE event for the whole write - kernel/org/price-list.service.ts's own precedent
        // for a bulk write over many rows (its own price_list_item diff), never one per
        // pair, which is what travel-matrix-symmetric.spec.ts's exact toHaveLength(1) on
        // audit_event guards against. No ruling names a single id this write's entity_id
        // should carry (a composite-keyed table has none), so the row is found by
        // actor_id, as that spec's own header records.
        await createAuditWriter().write({
          actorId: writeCtx.actorId,
          legalEntityId: writeCtx.legalEntityId,
          actorRole: writeCtx.actorRole,
          realm: writeCtx.realm,
          entityType: 'travel_time_matrix',
          entityId: null,
          action: 'update',
          before: null,
          after: { rows, totals },
          reason: writeCtx.reason ?? null,
          reasonCodeId: null,
          ip: writeCtx.ip ?? null,
          station: writeCtx.station ?? null,
          requestId: writeCtx.requestId,
        })
      }

      return {
        applied: !input.preview,
        rows,
        total_row_count: rows.length,
        totals,
      }
    })
  }
}
