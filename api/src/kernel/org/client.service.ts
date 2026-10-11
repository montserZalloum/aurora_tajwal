import { ulid } from 'ulid'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  type ClientRow,
  type CreateClientInput,
  type UpdateClientInput,
} from '@tajwal/contracts'
import { Repository, type WriteContext } from '../../platform/db/repository.js'
import { appPool } from '../../platform/db/pool.js'
import { inTransaction } from '../../platform/db/tx.js'
import { pagedList, type PageWindow } from '../../platform/http/pagination.js'
import type { ScopeContext } from '../iam/index.js'
import type { ClientListQuery, ClientService } from './index.js'
import { appendOrgEntityScope, isUniqueViolation, onlyRow } from './support.js'

/** A live Arabic name is unique within its legal entity; archived names may be reused. */
function clientNameExistsError(name: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ClientNameExists,
    status: 409,
    messageAr: `اسم العميل «${name}» مستخدم من قبل`,
    messageEn: `client name "${name}" is already in use`,
    details: { name },
  })
}

/**
 * `client` (PRD §3.2.1, migration 0101). No dated overlap here — `client` is the
 * reference row every other org entity hangs off, not itself a versioned one — so the
 * only lifecycle events this file guards are `archive()` and its way back `unarchive()`:
 * `archived_at` is set and the row stays (INV-10), because A-1 still has to render the
 * history of a client that ended; clearing it brings the client back to every default
 * list, with an `activate` audit row so the trail tells the two moves apart.
 */

const COLUMNS = `id, legal_entity_id, name_ar, name_en, tags, status,
  archived_at::text AS archived_at, created_by, created_at::text AS created_at`

class ClientRepository extends Repository<ClientRow> {
  protected readonly table = 'client'

  async create(input: CreateClientInput, ctx: WriteContext): Promise<ClientRow> {
    return this.writeAudited({ ...ctx, action: 'create' }, async (tx) => {
      const id = ulid()
      const { rows } = await tx.query<ClientRow>(
        `INSERT INTO client (id, legal_entity_id, name_ar, name_en, tags, status, created_by)
         VALUES ($1, COALESCE($7::text, default_legal_entity_id()), $2, $3, $4, $5, $6)
         RETURNING ${COLUMNS}`,
        [id, input.name_ar, input.name_en, input.tags, input.status, ctx.actorId, ctx.legalEntityId ?? null],
      )
      return onlyRow(rows, 'client', id)
    })
  }

  async update(id: string, input: UpdateClientInput, ctx: WriteContext, before: ClientRow): Promise<ClientRow> {
    return this.writeAudited({ ...ctx, action: 'update', before }, async (tx) => {
      const { rows } = await tx.query<ClientRow>(
        `UPDATE client
            SET name_ar = $2, name_en = $3, tags = $4, status = $5
          WHERE id = $1 AND legal_entity_id = COALESCE($6::text, default_legal_entity_id())
          RETURNING ${COLUMNS}`,
        [id, input.name_ar, input.name_en, input.tags, input.status, ctx.legalEntityId ?? null],
      )
      return onlyRow(rows, 'client', id)
    })
  }

  async archive(id: string, ctx: WriteContext, before: ClientRow): Promise<ClientRow> {
    return this.writeAudited({ ...ctx, action: 'archive', before }, async (tx) => {
      const { rows } = await tx.query<ClientRow>(
        `UPDATE client SET archived_at = now() WHERE id = $1 AND legal_entity_id = COALESCE($2::text, default_legal_entity_id()) RETURNING ${COLUMNS}`,
        [id, ctx.legalEntityId ?? null],
      )
      return onlyRow(rows, 'client', id)
    })
  }

  async unarchive(id: string, ctx: WriteContext, before: ClientRow): Promise<ClientRow> {
    return this.writeAudited({ ...ctx, action: 'activate', before }, async (tx) => {
      const { rows } = await tx.query<ClientRow>(
        `UPDATE client SET archived_at = NULL WHERE id = $1 AND legal_entity_id = COALESCE($2::text, default_legal_entity_id()) RETURNING ${COLUMNS}`,
        [id, ctx.legalEntityId ?? null],
      )
      return onlyRow(rows, 'client', id)
    })
  }
}

export class PgClientService implements ClientService {
  private readonly repo = new ClientRepository()

  async listPage(
    query: ClientListQuery,
    page: PageWindow,
    scope?: ScopeContext,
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
      conditions.push(`(c.name_ar ILIKE $${values.length} OR c.name_en ILIKE $${values.length})`)
    }
    appendOrgEntityScope(conditions, values, scope, 'c.legal_entity_id')
    const response = await pagedList<ClientRow>(appPool(), {
      select: COLUMNS,
      from: 'client c',
      where: conditions.join(' AND '),
      values,
      orderBy: ['name_ar ASC', 'id ASC'],
      page,
    })
    return { rows: response.rows, total_row_count: response.total_row_count, totals: {} }
  }

  async get(id: string, scope?: ScopeContext): Promise<ClientRow> {
    const values: unknown[] = [id]
    const conditions = ['id = $1']
    appendOrgEntityScope(conditions, values, scope, 'legal_entity_id')
    const { rows } = await appPool().query<ClientRow>(
      `SELECT ${COLUMNS} FROM client WHERE ${conditions.join(' AND ')}`, values,
    )
    return onlyRow(rows, 'client', id)
  }

  async create(input: CreateClientInput, ctx: WriteContext): Promise<ClientRow> {
    // Caught outside `inTransaction`, as `site.service.ts` does: the transaction that hit
    // `23505` has already rolled back by the time this runs.
    try {
      return await inTransaction(() => this.repo.create(input, ctx))
    } catch (error) {
      if (isUniqueViolation(error, 'client_live_name_ar_key')) throw clientNameExistsError(input.name_ar)
      throw error
    }
  }

  async update(id: string, input: UpdateClientInput, ctx: WriteContext): Promise<ClientRow> {
    const before = await this.get(id)
    if (ctx.legalEntityId && before.legal_entity_id !== ctx.legalEntityId) throw new Error(`client ${id} does not exist`)
    try {
      return await inTransaction(() => this.repo.update(id, input, ctx, before))
    } catch (error) {
      if (isUniqueViolation(error, 'client_live_name_ar_key')) throw clientNameExistsError(input.name_ar)
      throw error
    }
  }

  async archive(id: string, ctx: WriteContext): Promise<ClientRow> {
    const before = await this.get(id)
    if (ctx.legalEntityId && before.legal_entity_id !== ctx.legalEntityId) throw new Error(`client ${id} does not exist`)
    return inTransaction(() => this.repo.archive(id, ctx, before))
  }

  async unarchive(id: string, ctx: WriteContext): Promise<ClientRow> {
    const before = await this.get(id)
    if (ctx.legalEntityId && before.legal_entity_id !== ctx.legalEntityId) throw new Error(`client ${id} does not exist`)
    try {
      return await inTransaction(() => this.repo.unarchive(id, ctx, before))
    } catch (error) {
      if (isUniqueViolation(error, 'client_live_name_ar_key')) throw clientNameExistsError(before.name_ar)
      throw error
    }
  }
}
