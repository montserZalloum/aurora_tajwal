import { ulid } from 'ulid'
import { DOMAIN_ERROR_CODES, DomainError, type CreateSiteInput, type SiteRow, type UpdateSiteInput } from '@tajwal/contracts'
import { Repository, type WriteContext } from '../../platform/db/repository.js'
import { appPool } from '../../platform/db/pool.js'
import { inTransaction } from '../../platform/db/tx.js'
import { pagedList, type PageWindow } from '../../platform/http/pagination.js'
import type { ScopeContext } from '../iam/index.js'
import type { SiteListQuery, SiteService } from './index.js'
import { appendOrgEntityScope, isUniqueViolation, onlyRow } from './support.js'

/**
 * `POST /sites` and `PUT /sites/{id}`: `site.code` is UNIQUE across every client
 * (0101:108, constraint `site_code_key`), so the refusal names the code and not the
 * client that holds it — `DOMAIN_ERROR_CODES.SiteCodeExists`'s own doc comment
 * (contracts/errors.ts:100-106), the same shape as `DeviceSerialExists`
 * (`operations/attendance/devices/registry.ts`).
 */
function siteCodeExistsError(code: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.SiteCodeExists,
    status: 409,
    messageAr: `رمز الموقع «${code}» مستخدم من قبل لموقع آخر`,
    messageEn: `site code "${code}" is already used by another site`,
    details: { code },
  })
}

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
           (id, legal_entity_id, client_id, code, name_ar, name_en, geo_label, geo_lat, geo_lng, timezone,
            profile_id, tone, created_by)
         SELECT $1, c.legal_entity_id, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12
           FROM client c WHERE c.id = $2 AND c.legal_entity_id = COALESCE($13::text, default_legal_entity_id())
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
          ctx.legalEntityId ?? null,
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
          WHERE id = $1 AND legal_entity_id = COALESCE($11::text, default_legal_entity_id())
            AND EXISTS (SELECT 1 FROM client c WHERE c.id = site.client_id AND c.legal_entity_id = site.legal_entity_id)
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
          ctx.legalEntityId ?? null,
        ],
      )
      return onlyRow(rows, 'site', id)
    })
  }

  async archive(id: string, ctx: WriteContext, before: SiteRow): Promise<SiteRow> {
    return this.writeAudited({ ...ctx, action: 'archive', before }, async (tx) => {
      const { rows } = await tx.query<SiteRow>(
        `UPDATE site SET archived_at = now() WHERE id = $1 AND legal_entity_id = COALESCE($2::text, default_legal_entity_id()) RETURNING ${COLUMNS}`,
        [id, ctx.legalEntityId ?? null],
      )
      return onlyRow(rows, 'site', id)
    })
  }
}

export class PgSiteService implements SiteService {
  private readonly repo = new SiteRepository()

  async listPage(
    query: SiteListQuery,
    page: PageWindow,
    scope?: ScopeContext,
  ): Promise<{
    rows: SiteRow[]
    total_row_count: number
    totals: Record<string, never>
  }> {
    const conditions: string[] = []
    const values: unknown[] = []
    if (query.clientId) {
      values.push(query.clientId)
      conditions.push(`s.client_id = $${values.length}`)
    }
    if (!query.includeArchived) conditions.push('s.archived_at IS NULL')
    appendOrgEntityScope(conditions, values, scope, 's.legal_entity_id')
    const response = await pagedList<SiteRow>(appPool(), {
      select: COLUMNS,
      from: 'site s',
      where: conditions.join(' AND '),
      values,
      orderBy: ['code ASC', 'id ASC'],
      page,
    })
    return { rows: response.rows, total_row_count: response.total_row_count, totals: {} }
  }

  async get(id: string, scope?: ScopeContext): Promise<SiteRow> {
    const values: unknown[] = [id]
    const conditions = ['id = $1']
    appendOrgEntityScope(conditions, values, scope, 'legal_entity_id')
    const { rows } = await appPool().query<SiteRow>(`SELECT ${COLUMNS} FROM site WHERE ${conditions.join(' AND ')}`, values)
    return onlyRow(rows, 'site', id)
  }

  async create(input: CreateSiteInput, ctx: WriteContext): Promise<SiteRow> {
    // Caught OUTSIDE `inTransaction`, the way `support.ts`'s `withOverlapMapped` catches
    // around its own `write()`: by the time this runs, the transaction that hit `23505`
    // has already rolled back (`tx.ts`'s `withTransaction` catch), so the DomainError
    // thrown here replaces a failed write rather than racing it.
    try {
      return await inTransaction(() => this.repo.create(input, ctx))
    } catch (error) {
      if (isUniqueViolation(error, 'site_code_key')) throw siteCodeExistsError(input.code)
      throw error
    }
  }

  async update(id: string, input: UpdateSiteInput, ctx: WriteContext): Promise<SiteRow> {
    const before = await this.get(id)
    if (ctx.legalEntityId && before.legal_entity_id !== ctx.legalEntityId) throw new Error(`site ${id} does not exist`)
    try {
      return await inTransaction(() => this.repo.update(id, input, ctx, before))
    } catch (error) {
      if (isUniqueViolation(error, 'site_code_key')) throw siteCodeExistsError(input.code)
      throw error
    }
  }

  async archive(id: string, ctx: WriteContext): Promise<SiteRow> {
    const before = await this.get(id)
    if (ctx.legalEntityId && before.legal_entity_id !== ctx.legalEntityId) throw new Error(`site ${id} does not exist`)
    return inTransaction(() => this.repo.archive(id, ctx, before))
  }
}
