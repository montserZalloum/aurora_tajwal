import { ulid } from 'ulid'
import type { CreateSiteInput, SiteRow, UpdateSiteInput } from '@tajwal/contracts'
import { Repository, type WriteContext } from '../../platform/db/repository.js'
import { appPool } from '../../platform/db/pool.js'
import { inTransaction } from '../../platform/db/tx.js'
import type { SiteListQuery, SiteService } from './index.js'
import { onlyRow } from './support.js'

/**
 * `site` (PRD §3.2.1, migration 0101). No dated overlap: a site is a place, not a
 * version — `client`'s own note applies here too. `geo_lat`/`geo_lng` come back as
 * decimal STRINGS with no extra cast: the `NUMERIC` type-parser override in
 * `platform/db/pool.ts` already does that globally (INV-5), unlike the `DATE` and
 * `TIMESTAMPTZ` columns below, which pg would otherwise hand back as JS `Date`s.
 */

const COLUMNS = `id, legal_entity_id, client_id, code, name_ar, name_en,
  geo_label, geo_lat, geo_lng, timezone, profile_id, tone,
  archived_at::text AS archived_at, created_by, created_at::text AS created_at`

class SiteRepository extends Repository<SiteRow> {
  protected readonly table = 'site'

  async create(input: CreateSiteInput, ctx: WriteContext): Promise<SiteRow> {
    return this.writeAudited({ ...ctx, action: 'create' }, async (tx) => {
      const id = ulid()
      const { rows } = await tx.query<SiteRow>(
        `INSERT INTO site
           (id, client_id, code, name_ar, name_en, geo_label, geo_lat, geo_lng, timezone,
            profile_id, tone, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         RETURNING ${COLUMNS}`,
        [
          id,
          input.client_id,
          input.code,
          input.name_ar,
          input.name_en,
          input.geo_label,
          input.geo_lat,
          input.geo_lng,
          input.timezone,
          input.profile_id,
          input.tone,
          ctx.actorId,
        ],
      )
      return onlyRow(rows, 'site', id)
    })
  }

  async update(id: string, input: UpdateSiteInput, ctx: WriteContext, before: SiteRow): Promise<SiteRow> {
    return this.writeAudited({ ...ctx, action: 'update', before }, async (tx) => {
      const { rows } = await tx.query<SiteRow>(
        `UPDATE site
            SET code = $2, name_ar = $3, name_en = $4, geo_label = $5, geo_lat = $6,
                geo_lng = $7, timezone = $8, profile_id = $9, tone = $10
          WHERE id = $1
          RETURNING ${COLUMNS}`,
        [
          id,
          input.code,
          input.name_ar,
          input.name_en,
          input.geo_label,
          input.geo_lat,
          input.geo_lng,
          input.timezone,
          input.profile_id,
          input.tone,
        ],
      )
      return onlyRow(rows, 'site', id)
    })
  }

  async archive(id: string, ctx: WriteContext, before: SiteRow): Promise<SiteRow> {
    return this.writeAudited({ ...ctx, action: 'archive', before }, async (tx) => {
      const { rows } = await tx.query<SiteRow>(
        `UPDATE site SET archived_at = now() WHERE id = $1 RETURNING ${COLUMNS}`,
        [id],
      )
      return onlyRow(rows, 'site', id)
    })
  }
}

export class PgSiteService implements SiteService {
  private readonly repo = new SiteRepository()

  async list(query: SiteListQuery): Promise<SiteRow[]> {
    const conditions: string[] = []
    const values: unknown[] = []
    if (query.clientId) {
      values.push(query.clientId)
      conditions.push(`client_id = $${values.length}`)
    }
    if (!query.includeArchived) conditions.push('archived_at IS NULL')
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
    const { rows } = await appPool().query<SiteRow>(`SELECT ${COLUMNS} FROM site ${where} ORDER BY code`, values)
    return rows
  }

  async get(id: string): Promise<SiteRow> {
    const { rows } = await appPool().query<SiteRow>(`SELECT ${COLUMNS} FROM site WHERE id = $1`, [id])
    return onlyRow(rows, 'site', id)
  }

  async create(input: CreateSiteInput, ctx: WriteContext): Promise<SiteRow> {
    return inTransaction(() => this.repo.create(input, ctx))
  }

  async update(id: string, input: UpdateSiteInput, ctx: WriteContext): Promise<SiteRow> {
    const before = await this.get(id)
    return inTransaction(() => this.repo.update(id, input, ctx, before))
  }

  async archive(id: string, ctx: WriteContext): Promise<SiteRow> {
    const before = await this.get(id)
    return inTransaction(() => this.repo.archive(id, ctx, before))
  }
}
