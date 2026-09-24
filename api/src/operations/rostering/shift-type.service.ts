import { ulid } from 'ulid'
import { offsetSeconds, type CreateShiftTypeInput, type ListShiftTypesQuery, type ShiftTypeRow } from '@tajwal/contracts'
import type { ScopeContext } from '../../kernel/iam/index.js'
import { appPool } from '../../platform/db/pool.js'
import { Repository, type WriteContext } from '../../platform/db/repository.js'
import { inTransaction } from '../../platform/db/tx.js'
import { pageOf, pagedList } from '../../platform/http/pagination.js'
import { onlyRow, scopedByLegalEntity } from './generator-support.js'
import type { ListResult, ShiftTypeService } from './index.js'

/**
 * `shift_type` (FR-ROS-3a, phase-2 spec §1.1, migration 0200). A window and a handover
 * moment, and nothing about the boundary day is stored anywhere else — `generator/
 * boundary.ts` reads exactly these columns.
 *
 * `crosses_midnight` and `nominal_seconds` are DERIVED here from `window_start`/
 * `window_end`, with the SAME arithmetic (`offsetSeconds`, packages/contracts) the database
 * CHECKs the row against (`shift_offset_seconds` in 0200) — so a row this service writes
 * can never be one migration 0200 would have refused.
 */

const SHIFT_TYPE_COLUMNS = `
  id, legal_entity_id, site_id, code, name_ar, name_en,
  window_start::text AS window_start, window_end::text AS window_end, crosses_midnight,
  nominal_seconds, handover_moment::text AS handover_moment, retired_at::text AS retired_at,
  created_by, created_at::text AS created_at
`

const USAGE_COUNT_SUBQUERY = `
  (SELECT count(DISTINCT rp.id)::int
     FROM roster_pattern rp
     JOIN cycle_definition cd ON cd.id = rp.generated_from_cycle_id
    WHERE rp.retired_at IS NULL
      AND EXISTS (
            SELECT 1 FROM jsonb_array_elements(cd.shift_sequence) seg
             WHERE seg ->> 'shift_type_id' = shift_type.id
          )) AS usage_count
`

class ShiftTypeRepository extends Repository<ShiftTypeRow> {
  protected readonly table = 'shift_type'

  async create(input: CreateShiftTypeInput, ctx: WriteContext): Promise<ShiftTypeRow> {
    return this.writeAudited({ ...ctx, action: 'create' }, async (tx) => {
      const id = ulid()
      const nominalSeconds = offsetSeconds(input.window_start, input.window_end)
      const crossesMidnight = input.window_end <= input.window_start
      const { rows } = await tx.query<ShiftTypeRow>(
        `INSERT INTO shift_type
           (id, site_id, code, name_ar, name_en, window_start, window_end, crosses_midnight,
            nominal_seconds, handover_moment, created_by)
         VALUES ($1, $2, $3, $4, $5, $6::time, $7::time, $8, $9, $10::time, $11)
         RETURNING ${SHIFT_TYPE_COLUMNS}, 0 AS usage_count`,
        [
          id,
          input.site_id,
          input.code,
          input.name_ar,
          input.name_en,
          input.window_start,
          input.window_end,
          crossesMidnight,
          nominalSeconds,
          input.handover_moment,
          ctx.actorId,
        ],
      )
      return onlyRow(rows, 'shift_type', id)
    })
  }

  async update(id: string, input: CreateShiftTypeInput, ctx: WriteContext, before: ShiftTypeRow): Promise<ShiftTypeRow> {
    return this.writeAudited({ ...ctx, action: 'update', before }, async (tx) => {
      const nominalSeconds = offsetSeconds(input.window_start, input.window_end)
      const crossesMidnight = input.window_end <= input.window_start
      const { rows } = await tx.query<ShiftTypeRow>(
        `UPDATE shift_type
            SET site_id = $2, code = $3, name_ar = $4, name_en = $5, window_start = $6::time,
                window_end = $7::time, crosses_midnight = $8, nominal_seconds = $9,
                handover_moment = $10::time
          WHERE id = $1
          RETURNING ${SHIFT_TYPE_COLUMNS}, ${USAGE_COUNT_SUBQUERY}`,
        [
          id,
          input.site_id,
          input.code,
          input.name_ar,
          input.name_en,
          input.window_start,
          input.window_end,
          crossesMidnight,
          nominalSeconds,
          input.handover_moment,
        ],
      )
      return onlyRow(rows, 'shift_type', id)
    })
  }

  async retire(id: string, ctx: WriteContext, before: ShiftTypeRow): Promise<ShiftTypeRow> {
    return this.writeAudited({ ...ctx, action: 'archive', before }, async (tx) => {
      const { rows } = await tx.query<ShiftTypeRow>(
        `UPDATE shift_type SET retired_at = now() WHERE id = $1
         RETURNING ${SHIFT_TYPE_COLUMNS}, ${USAGE_COUNT_SUBQUERY}`,
        [id],
      )
      return onlyRow(rows, 'shift_type', id)
    })
  }

  /**
   * The way back from `retire`, under the SAME permission — the authority that may
   * retire a shift type may reinstate it (`job-title.controller.ts`'s `unarchive` rule).
   * Clears `retired_at`; nothing else was touched on the way out, so nothing else changes
   * on the way back. Audited as `activate`, the action every other archive-family reversal
   * in this codebase already uses, so the trail names a reinstatement as a reinstatement.
   */
  async unretire(id: string, ctx: WriteContext, before: ShiftTypeRow): Promise<ShiftTypeRow> {
    return this.writeAudited({ ...ctx, action: 'activate', before }, async (tx) => {
      const { rows } = await tx.query<ShiftTypeRow>(
        `UPDATE shift_type SET retired_at = NULL WHERE id = $1
         RETURNING ${SHIFT_TYPE_COLUMNS}, ${USAGE_COUNT_SUBQUERY}`,
        [id],
      )
      return onlyRow(rows, 'shift_type', id)
    })
  }
}

/** Unscoped — the same convention `kernel/org`'s services use for a row a caller already named. */
async function readShiftTypeRow(id: string): Promise<ShiftTypeRow> {
  const { rows } = await appPool().query<ShiftTypeRow>(
    `SELECT ${SHIFT_TYPE_COLUMNS}, ${USAGE_COUNT_SUBQUERY} FROM shift_type WHERE id = $1`,
    [id],
  )
  return onlyRow(rows, 'shift_type', id)
}

export class PgShiftTypeService implements ShiftTypeService {
  private readonly repo = new ShiftTypeRepository()

  async list(
    ctx: ScopeContext,
    query: ListShiftTypesQuery,
  ): Promise<ListResult<ShiftTypeRow>> {
    const conditions: string[] = []
    const values: unknown[] = []
    if (query.site !== undefined) {
      values.push(query.site)
      conditions.push(`site_id = $${values.length}`)
    }
    if (query.include_retired !== true) {
      conditions.push('retired_at IS NULL')
    }
    const base = {
      // Always a real `WHERE`, even with no filter: `scoped()` decides its own connector
      // by scanning `query.text` for the word "WHERE", and `USAGE_COUNT_SUBQUERY` embeds
      // one inside the SELECT list — an empty `conditions` here left no top-level WHERE
      // but that scan still matched, so `scoped()` appended `AND` onto a WHERE-less query
      // (`include_retired=true` with no `site`, "syntax error at or near \"AND\"").
      text: `SELECT ${SHIFT_TYPE_COLUMNS}, ${USAGE_COUNT_SUBQUERY}
               FROM shift_type
               WHERE ${conditions.length > 0 ? conditions.join(' AND ') : 'TRUE'}`,
      values,
    }
    const scopedQuery = scopedByLegalEntity(base, ctx)
    return await pagedList<ShiftTypeRow>(appPool(), {
      select: 'shift_types.*',
      from: `(${scopedQuery.text}) AS shift_types`,
      values: scopedQuery.values,
      orderBy: ['code ASC', 'id'],
      mapRow: (raw) => raw as unknown as ShiftTypeRow,
      page: pageOf(query),
    })
  }

  async get(id: string, ctx: ScopeContext): Promise<ShiftTypeRow> {
    const query = scopedByLegalEntity(
      { text: `SELECT ${SHIFT_TYPE_COLUMNS}, ${USAGE_COUNT_SUBQUERY} FROM shift_type WHERE id = $1`, values: [id] },
      ctx,
    )
    const { rows } = await appPool().query<ShiftTypeRow>(query.text, query.values)
    return onlyRow(rows, 'shift_type', id)
  }

  async create(input: CreateShiftTypeInput, ctx: WriteContext): Promise<ShiftTypeRow> {
    return inTransaction(() => this.repo.create(input, ctx))
  }

  async update(id: string, input: CreateShiftTypeInput, ctx: WriteContext): Promise<ShiftTypeRow> {
    const before = await readShiftTypeRow(id)
    return inTransaction(() => this.repo.update(id, input, ctx, before))
  }

  async retire(id: string, ctx: WriteContext): Promise<ShiftTypeRow> {
    const before = await readShiftTypeRow(id)
    return inTransaction(() => this.repo.retire(id, ctx, before))
  }

  async unretire(id: string, ctx: WriteContext): Promise<ShiftTypeRow> {
    const before = await readShiftTypeRow(id)
    return inTransaction(() => this.repo.unretire(id, ctx, before))
  }
}
