import { ulid } from 'ulid'
import type { ClientRow, CreateClientInput, UpdateClientInput } from '@tajwal/contracts'
import { Repository, type WriteContext } from '../../platform/db/repository.js'
import { appPool } from '../../platform/db/pool.js'
import { inTransaction } from '../../platform/db/tx.js'
import { pagedList, type PageWindow } from '../../platform/http/pagination.js'
import type { ClientListQuery, ClientService } from './index.js'
import { onlyRow } from './support.js'

/**
 * `client` (PRD §3.2.1, migration 0101). No dated overlap here — `client` is the
 * reference row every other org entity hangs off, not itself a versioned one — so the
 * only lifecycle event this file guards is `archive()`: `archived_at` is set and the row
 * stays (INV-10), because A-1 still has to render the history of a client that ended.
 */

const COLUMNS = `id, legal_entity_id, code, name_ar, name_en, tags, status,
  archived_at::text AS archived_at, created_by, created_at::text AS created_at`

class ClientRepository extends Repository<ClientRow> {
  protected readonly table = 'client'

  async create(input: CreateClientInput, ctx: WriteContext): Promise<ClientRow> {
    return this.writeAudited({ ...ctx, action: 'create' }, async (tx) => {
      const id = ulid()
      const { rows } = await tx.query<ClientRow>(
        `INSERT INTO client (id, code, name_ar, name_en, tags, status, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING ${COLUMNS}`,
        [id, input.code, input.name_ar, input.name_en, input.tags, input.status, ctx.actorId],
      )
      return onlyRow(rows, 'client', id)
    })
  }

  async update(id: string, input: UpdateClientInput, ctx: WriteContext, before: ClientRow): Promise<ClientRow> {
    return this.writeAudited({ ...ctx, action: 'update', before }, async (tx) => {
      const { rows } = await tx.query<ClientRow>(
        `UPDATE client
            SET code = $2, name_ar = $3, name_en = $4, tags = $5, status = $6
          WHERE id = $1
          RETURNING ${COLUMNS}`,
        [id, input.code, input.name_ar, input.name_en, input.tags, input.status],
      )
      return onlyRow(rows, 'client', id)
    })
  }

  async archive(id: string, ctx: WriteContext, before: ClientRow): Promise<ClientRow> {
    return this.writeAudited({ ...ctx, action: 'archive', before }, async (tx) => {
      const { rows } = await tx.query<ClientRow>(
        `UPDATE client SET archived_at = now() WHERE id = $1 RETURNING ${COLUMNS}`,
        [id],
      )
      return onlyRow(rows, 'client', id)
    })
  }
}

export class PgClientService implements ClientService {
  private readonly repo = new ClientRepository()

  async list(query: ClientListQuery): Promise<ClientRow[]> {
    const conditions: string[] = []
    const values: unknown[] = []
    if (query.status) {
      values.push(query.status)
      conditions.push(`status = $${values.length}`)
    }
    if (!query.includeArchived) conditions.push('archived_at IS NULL')
    if (query.q) {
      values.push(`%${query.q}%`)
      conditions.push(`(code ILIKE $${values.length} OR name_ar ILIKE $${values.length} OR name_en ILIKE $${values.length})`)
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
    const { rows } = await appPool().query<ClientRow>(
      `SELECT ${COLUMNS} FROM client ${where} ORDER BY code`,
      values,
    )
    return rows
  }

  async listPage(
    query: ClientListQuery,
    page: PageWindow,
  ): Promise<{
    rows: ClientRow[]
    total_row_count: number
    totals: Record<string, never>
  }> {
    const conditions: string[] = []
    const values: unknown[] = []
    if (query.status) {
      values.push(query.status)
      conditions.push(`c.status = $${values.length}`)
    }
    if (!query.includeArchived) conditions.push('c.archived_at IS NULL')
    if (query.q) {
      values.push(`%${query.q}%`)
      conditions.push(`(c.code ILIKE $${values.length} OR c.name_ar ILIKE $${values.length} OR c.name_en ILIKE $${values.length})`)
    }
    const response = await pagedList<ClientRow>(appPool(), {
      select: COLUMNS,
      from: 'client c',
      where: conditions.join(' AND '),
      values,
      orderBy: ['code ASC', 'id ASC'],
      page,
    })
    return { rows: response.rows, total_row_count: response.total_row_count, totals: {} }
  }

  async get(id: string): Promise<ClientRow> {
    const { rows } = await appPool().query<ClientRow>(`SELECT ${COLUMNS} FROM client WHERE id = $1`, [id])
    return onlyRow(rows, 'client', id)
  }

  async create(input: CreateClientInput, ctx: WriteContext): Promise<ClientRow> {
    return inTransaction(() => this.repo.create(input, ctx))
  }

  async update(id: string, input: UpdateClientInput, ctx: WriteContext): Promise<ClientRow> {
    const before = await this.get(id)
    return inTransaction(() => this.repo.update(id, input, ctx, before))
  }

  async archive(id: string, ctx: WriteContext): Promise<ClientRow> {
    const before = await this.get(id)
    return inTransaction(() => this.repo.archive(id, ctx, before))
  }
}
