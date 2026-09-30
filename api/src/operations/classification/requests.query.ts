import { NotFoundException } from '@nestjs/common'
import type {
  ClassificationRequestListQuery,
  ClassificationRequestListResponse,
  ClassificationRequestRow,
  EnqueueClassificationRequestQuery,
} from '@tajwal/contracts'
import type { ScopeContext } from '../../kernel/iam/index.js'
import { scoped } from '../../kernel/iam/index.js'
import { appPool } from '../../platform/db/pool.js'
import { withTransaction } from '../../platform/db/tx.js'
import { enqueueClassificationRequestScopes } from '../attendance/index.js'
import { scheduleClassificationRequestDrain } from './request-drain.js'

/**
 * PD-542 — scoped reads and the permission-gated manual enqueue surface for
 * `classification_request`. The manual insert commits before its route schedules a drain,
 * so a runner can never observe an uncommitted queue row.
 */

const REQUEST_COLUMNS = `id, legal_entity_id, scope_kind, scope_ref, period::text AS period,
  status, source_kind, source_kinds, source_ref, attempts, not_before,
  last_error_code, last_error, run_id, requested_by, requested_at,
  started_at, finished_at`

type DbClassificationRequestRow = Omit<
  ClassificationRequestRow,
  'not_before' | 'requested_at' | 'started_at' | 'finished_at'
> & {
  not_before: Date | null
  requested_at: Date
  started_at: Date | null
  finished_at: Date | null
}

function iso(value: Date | null): string | null {
  return value?.toISOString() ?? null
}

function requestRowFromDb(row: DbClassificationRequestRow): ClassificationRequestRow {
  return {
    ...row,
    not_before: iso(row.not_before),
    requested_at: row.requested_at.toISOString(),
    started_at: iso(row.started_at),
    finished_at: iso(row.finished_at),
  }
}

export type ClassificationRequestService = {
  list(
    scope: ScopeContext,
    query: ClassificationRequestListQuery,
  ): Promise<ClassificationRequestListResponse>
  enqueueManual(
    scope: ScopeContext,
    query: EnqueueClassificationRequestQuery,
  ): Promise<ClassificationRequestRow>
}

export function createClassificationRequestService(): ClassificationRequestService {
  return {
    async list(
      scope: ScopeContext,
      query: ClassificationRequestListQuery,
    ): Promise<ClassificationRequestListResponse> {
      const values: unknown[] = [scope.principal.legalEntityId]
      const filters = ['cr.legal_entity_id = $1']
      if (query.batch) {
        values.push(query.batch)
        filters.push(`(cr.source_ref = $${values.length} OR $${values.length} = ANY(cr.source_refs))`)
      }
      if (query.department) {
        values.push(query.department)
        filters.push(`cr.scope_kind = 'department' AND cr.scope_ref = $${values.length}`)
      }
      if (query.period) {
        values.push(query.period)
        filters.push(`cr.period = $${values.length}`)
      }

      const scopedStatement = scoped(
        {
          text: `SELECT ${REQUEST_COLUMNS}
                   FROM classification_request cr
                  WHERE ${filters.join(' AND ')}`,
          values,
        },
        scope,
        { legal_entity: 'cr.legal_entity_id' },
      )
      const statement = {
        ...scopedStatement,
        text: `${scopedStatement.text} ORDER BY cr.requested_at DESC, cr.id DESC LIMIT 100`,
      }
      const { rows } = await appPool().query<DbClassificationRequestRow>(statement.text, statement.values)
      return { rows: rows.map(requestRowFromDb) }
    },

    async enqueueManual(
      scope: ScopeContext,
      query: EnqueueClassificationRequestQuery,
    ): Promise<ClassificationRequestRow> {
      const legalEntityId = scope.principal.legalEntityId
      const targetTable = query.scope === 'department' ? 'department' : 'employment_contract'
      const target = scoped(
        {
          text: `SELECT id FROM ${targetTable}
                  WHERE id = $1 AND legal_entity_id = $2`,
          values: [query.ref, legalEntityId],
        },
        scope,
        { legal_entity: 'legal_entity_id' },
      )
      const found = await appPool().query<{ id: string }>(target.text, target.values)
      if (!found.rows[0]) throw new NotFoundException(`classification request scope ${query.ref} does not exist`)

      const row = await withTransaction(async (tx) => {
        const [request] = await enqueueClassificationRequestScopes(
          tx,
          [{ scopeKind: query.scope, scopeRef: query.ref, period: query.period }],
          {
            sourceKind: 'manual',
            sourceRef: null,
            actorId: scope.principal.userAccountId,
            legalEntityId,
          },
        )
        return request?.requestId ?? null
      })
      if (!row) throw new Error('classification request manual enqueue returned no row')
      const { rows: requestRows } = await appPool().query<DbClassificationRequestRow>(
        `SELECT ${REQUEST_COLUMNS} FROM classification_request WHERE id = $1`,
        [row],
      )
      const request = requestRows[0]
      if (!request) throw new Error('classification request manual enqueue disappeared after commit')
      scheduleClassificationRequestDrain()
      return requestRowFromDb(request)
    },
  }
}
