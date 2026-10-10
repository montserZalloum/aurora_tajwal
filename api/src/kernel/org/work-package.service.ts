import { ulid } from 'ulid'
import type {
  CreateWorkPackageInput,
  UpdateWorkPackageInput,
  WorkPackageListTotals,
  WorkPackageRow,
} from '@tajwal/contracts'
import { Repository, type WriteContext } from '../../platform/db/repository.js'
import { appPool } from '../../platform/db/pool.js'
import { inTransaction } from '../../platform/db/tx.js'
import { pagedList, type ListResponse, type PageWindow } from '../../platform/http/pagination.js'
import type { ScopeContext } from '../iam/index.js'
import type { WorkPackageListQuery, WorkPackageService } from './index.js'
import { appendOrgEntityScope, onlyRow } from './support.js'
import { commercialContractLabelSql } from './contract-label.js'

/**
 * `work_package` (FR-BIL-9, migration 0101). No `gist EXCLUDE` on this table — a
 * client can run several packages at once, and the CHECK the migration DOES carry
 * (`valid_to IS NULL OR valid_from < valid_to`) is the database's own concern, not
 * this file's. `budget` is a decimal STRING like every other money field (INV-5); the
 * `NUMERIC` type-parser override in `platform/db/pool.ts` is what keeps it one without
 * an explicit cast here.
 */

const COLUMNS = `id, legal_entity_id, client_id, commercial_contract_id, po_number, name,
  valid_from::text AS valid_from, valid_to::text AS valid_to, status, budget,
  created_by, created_at::text AS created_at`

const LIST_COLUMNS = `wp.id, wp.legal_entity_id, wp.client_id, wp.commercial_contract_id, wp.po_number, wp.name,
  wp.name AS name_ar, cl.name_ar AS client_name_ar, ${commercialContractLabelSql('cc', 'cl')} AS commercial_contract_code,
  cc.valid_from::text AS commercial_contract_valid_from, cc.valid_to::text AS commercial_contract_valid_to,
  wp.valid_from::text AS valid_from, wp.valid_to::text AS valid_to, wp.status, wp.budget,
  wp.created_by, wp.created_at::text AS created_at`

class WorkPackageRepository extends Repository<WorkPackageRow> {
  protected readonly table = 'work_package'

  async create(input: CreateWorkPackageInput, ctx: WriteContext): Promise<WorkPackageRow> {
    return this.writeAudited({ ...ctx, action: 'create' }, async (tx) => {
      const id = ulid()
      const { rows } = await tx.query<WorkPackageRow>(
        `INSERT INTO work_package
           (id, legal_entity_id, client_id, commercial_contract_id, po_number, name, valid_from, valid_to,
            status, budget, created_by)
         SELECT $1, c.legal_entity_id, $2, $3, $4, $5, $6::date, $7::date, $8, $9, $10
           FROM client c WHERE c.id = $2 AND c.legal_entity_id = COALESCE($11::text, default_legal_entity_id())
             AND ($3::text IS NULL OR EXISTS (
               SELECT 1 FROM commercial_contract cc WHERE cc.id = $3 AND cc.client_id = c.id
                 AND cc.legal_entity_id = c.legal_entity_id))
         RETURNING ${COLUMNS}`,
        [
          id,
          input.client_id,
          input.commercial_contract_id,
          input.po_number,
          input.name,
          input.valid_from,
          input.valid_to,
          input.status,
          input.budget,
          ctx.actorId,
          ctx.legalEntityId ?? null,
        ],
      )
      return onlyRow(rows, 'work package', id)
    })
  }

  async update(
    id: string,
    input: UpdateWorkPackageInput,
    ctx: WriteContext,
    before: WorkPackageRow,
  ): Promise<WorkPackageRow> {
    return this.writeAudited({ ...ctx, action: 'update', before }, async (tx) => {
      const { rows } = await tx.query<WorkPackageRow>(
        `UPDATE work_package
            SET client_id = $2, commercial_contract_id = $3, po_number = $4, name = $5,
                valid_from = $6::date, valid_to = $7::date, status = $8, budget = $9
          WHERE id = $1 AND legal_entity_id = COALESCE($10::text, default_legal_entity_id())
            AND EXISTS (SELECT 1 FROM client c WHERE c.id = $2 AND c.legal_entity_id = work_package.legal_entity_id)
            AND ($3::text IS NULL OR EXISTS (SELECT 1 FROM commercial_contract cc
              WHERE cc.id = $3 AND cc.client_id = $2 AND cc.legal_entity_id = work_package.legal_entity_id))
          RETURNING ${COLUMNS}`,
        [
          id,
          input.client_id,
          input.commercial_contract_id,
          input.po_number,
          input.name,
          input.valid_from,
          input.valid_to,
          input.status,
          input.budget,
          ctx.legalEntityId ?? null,
        ],
      )
      return onlyRow(rows, 'work package', id)
    })
  }
}

export class PgWorkPackageService implements WorkPackageService {
  private readonly repo = new WorkPackageRepository()

  async list(
    query: WorkPackageListQuery,
    page: PageWindow,
    scope?: ScopeContext,
  ): Promise<ListResponse<WorkPackageRow, WorkPackageListTotals>> {
    const conditions: string[] = []
    const values: unknown[] = []
    if (query.clientId) {
      values.push(query.clientId)
      conditions.push(`wp.client_id = $${values.length}`)
    }
    if (query.commercialContractId) {
      values.push(query.commercialContractId)
      conditions.push(`wp.commercial_contract_id = $${values.length}`)
    }
    if (query.status) {
      values.push(query.status)
      conditions.push(`wp.status = $${values.length}`)
    }
    if (query.q) {
      values.push(`%${query.q}%`)
      conditions.push(
        `(wp.name ILIKE $${values.length} OR wp.po_number ILIKE $${values.length} OR cc.contract_number ILIKE $${values.length} OR cl.name_ar ILIKE $${values.length})`,
      )
    }
    appendOrgEntityScope(conditions, values, scope, 'wp.legal_entity_id')

    const where = conditions.length > 0 ? conditions.join(' AND ') : undefined

    return await pagedList<WorkPackageRow, WorkPackageListTotals>(appPool(), {
      select: LIST_COLUMNS,
      from: 'work_package wp LEFT JOIN commercial_contract cc ON cc.id = wp.commercial_contract_id JOIN client cl ON cl.id = wp.client_id',
      where,
      values,
      orderBy: ['created_at DESC', 'id'],
      aggregates: {
        budget_total: `COALESCE(sum(budget), 0)::numeric(18,4)`,
        /* Phase 7 computes consumption; the column does not exist yet. Keeping the
         * zero in SQL preserves the budget's NUMERIC(18,4) scale and keeps the full-set
         * aggregate honest until that phase owns the calculation. */
        consumed_total: `0::numeric(18,4)`,
        remaining_total: `COALESCE(sum(budget), 0)::numeric(18,4)`,
        by_client: `COALESCE((
          SELECT jsonb_object_agg(client_id, jsonb_build_object(
            'count', package_count,
            'budget_total', budget_total,
            'consumed_total', '0.0000'
          ))
          FROM (
            SELECT client_id,
                   count(*)::int AS package_count,
                   to_char(COALESCE(sum(budget), 0)::numeric(18,4), 'FM99999999999990.0000') AS budget_total
              FROM filtered
             GROUP BY client_id
          ) AS client_totals
        ), '{}'::jsonb)`,
      },
      mapRow: (raw) => raw as unknown as WorkPackageRow,
      mapTotals: (raw) => ({
        budget_total: String(raw.budget_total ?? '0.0000'),
        consumed_total: String(raw.consumed_total ?? '0.0000'),
        remaining_total: String(raw.remaining_total ?? '0.0000'),
        by_client: (raw.by_client ?? {}) as WorkPackageListTotals['by_client'],
      }),
      page,
    })
  }

  async get(id: string, scope?: ScopeContext): Promise<WorkPackageRow> {
    const values: unknown[] = [id]
    const conditions = ['id = $1']
    appendOrgEntityScope(conditions, values, scope, 'legal_entity_id')
    const { rows } = await appPool().query<WorkPackageRow>(
      `SELECT ${COLUMNS} FROM work_package WHERE ${conditions.join(' AND ')}`,
      values,
    )
    return onlyRow(rows, 'work package', id)
  }

  async create(input: CreateWorkPackageInput, ctx: WriteContext): Promise<WorkPackageRow> {
    return inTransaction(() => this.repo.create(input, ctx))
  }

  async update(id: string, input: UpdateWorkPackageInput, ctx: WriteContext): Promise<WorkPackageRow> {
    const before = await this.get(id)
    if (ctx.legalEntityId && before.legal_entity_id !== ctx.legalEntityId) throw new Error(`work package ${id} does not exist`)
    return inTransaction(() => this.repo.update(id, input, ctx, before))
  }
}
