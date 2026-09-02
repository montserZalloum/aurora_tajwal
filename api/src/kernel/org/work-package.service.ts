import { ulid } from 'ulid'
import type { CreateWorkPackageInput, UpdateWorkPackageInput, WorkPackageRow } from '@tajwal/contracts'
import { Repository, type WriteContext } from '../../platform/db/repository.js'
import { appPool } from '../../platform/db/pool.js'
import { inTransaction } from '../../platform/db/tx.js'
import type { WorkPackageListQuery, WorkPackageService } from './index.js'
import { onlyRow } from './support.js'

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

class WorkPackageRepository extends Repository<WorkPackageRow> {
  protected readonly table = 'work_package'

  async create(input: CreateWorkPackageInput, ctx: WriteContext): Promise<WorkPackageRow> {
    return this.writeAudited({ ...ctx, action: 'create' }, async (tx) => {
      const id = ulid()
      const { rows } = await tx.query<WorkPackageRow>(
        `INSERT INTO work_package
           (id, client_id, commercial_contract_id, po_number, name, valid_from, valid_to,
            status, budget, created_by)
         VALUES ($1, $2, $3, $4, $5, $6::date, $7::date, $8, $9, $10)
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
          WHERE id = $1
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
        ],
      )
      return onlyRow(rows, 'work package', id)
    })
  }
}

export class PgWorkPackageService implements WorkPackageService {
  private readonly repo = new WorkPackageRepository()

  async list(query: WorkPackageListQuery): Promise<WorkPackageRow[]> {
    const conditions: string[] = []
    const values: unknown[] = []
    if (query.clientId) {
      values.push(query.clientId)
      conditions.push(`client_id = $${values.length}`)
    }
    if (query.commercialContractId) {
      values.push(query.commercialContractId)
      conditions.push(`commercial_contract_id = $${values.length}`)
    }
    if (query.status) {
      values.push(query.status)
      conditions.push(`status = $${values.length}`)
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
    const { rows } = await appPool().query<WorkPackageRow>(
      `SELECT ${COLUMNS} FROM work_package ${where} ORDER BY created_at DESC, id`,
      values,
    )
    return rows
  }

  async get(id: string): Promise<WorkPackageRow> {
    const { rows } = await appPool().query<WorkPackageRow>(
      `SELECT ${COLUMNS} FROM work_package WHERE id = $1`,
      [id],
    )
    return onlyRow(rows, 'work package', id)
  }

  async create(input: CreateWorkPackageInput, ctx: WriteContext): Promise<WorkPackageRow> {
    return inTransaction(() => this.repo.create(input, ctx))
  }

  async update(id: string, input: UpdateWorkPackageInput, ctx: WriteContext): Promise<WorkPackageRow> {
    const before = await this.get(id)
    return inTransaction(() => this.repo.update(id, input, ctx, before))
  }
}
