import type { FlipEventRow, ListFlipsQuery } from '@tajwal/contracts'
import { scoped, type ScopeContext } from '../../kernel/iam/index.js'
import { appPool } from '../../platform/db/pool.js'
import { pageOf, pagedList } from '../../platform/http/pagination.js'
import type { WriteContext } from '../../platform/db/repository.js'
import { confirmFlip } from './flip/confirm.js'
import { createApprovalReopenSource } from './flip/approval-reopen-source.js'
import { createPayImpactEvaluator } from './flip/pay-impact.js'
import { previewFlip } from './flip/preview.js'
import type { FlipService, ListResult } from './index.js'
import type { RowIdSource } from './row-ids.js'

/** P2-T10 owns this file: the flip preview, the confirm and the transition-day rules. */

const FLIP_EVENT_COLUMNS = `
  id, legal_entity_id, actor_id, authorised_role, decided_at::text AS decided_at,
  effective_from::text AS effective_from, scope_kind, scope_ref, new_pattern_id,
  transition_day_rule_applied, reason, to_char(cutover_moment, 'HH24:MI') AS cutover_moment,
  preview_report, affected_contract_ids, compensation_allowance_rule_id,
  created_at::text AS created_at
`

const SCOPE_COLUMNS = { legal_entity: 'legal_entity_id' } as const

/**
 * `overrides` is passed by `pnpm db:seed` and by nothing else. Spec §6 has the seed open its
 * second assignment segments THROUGH THIS SERVICE, which needs two things no HTTP caller
 * does: ids that are reproducible from scratch (`ids`, PD-100) and a forward-only guard
 * that compares against the date being reconstructed rather than the clock (`asOf`, PD-101 —
 * the seeded flip is dated 2026-06-16 and the demo machine's clock is not). Every HTTP
 * caller omits both and gets ULIDs and `today()`.
 */
export function createFlipService(overrides?: { ids?: RowIdSource; asOf?: string }): FlipService {
  const deps = {
    approvals: createApprovalReopenSource(),
    payImpact: createPayImpactEvaluator(),
    ...(overrides?.ids ? { ids: overrides.ids } : {}),
    ...(overrides?.asOf ? { asOf: overrides.asOf } : {}),
  }

  return {
    async preview(input, ctx: WriteContext) {
      return previewFlip(
        {
          scope_kind: input.scope_kind,
          scope_ref: input.scope_ref,
          effective_from: input.effective_from,
          new_pattern_id: input.new_pattern_id,
          transition_day_rule: input.transition_day_rule,
          compensation_allowance_rule_id: input.compensation_allowance_rule_id,
        },
        ctx,
        deps,
      )
    },

    async confirm(previewId: string, reason: string, ctx: WriteContext) {
      return confirmFlip(previewId, reason, ctx, deps)
    },

    async list(ctx: ScopeContext, query: ListFlipsQuery): Promise<ListResult<FlipEventRow>> {
      const clauses: string[] = []
      const values: unknown[] = []

      if (query['scope_kind']) {
        values.push(query['scope_kind'])
        clauses.push(`scope_kind = $${values.length}`)
      }
      if (query['scope_ref']) {
        values.push(query['scope_ref'])
        clauses.push(`scope_ref = $${values.length}`)
      }
      if (query['period']) {
        values.push(`${query['period']}-01`)
        const i = values.length
        clauses.push(
          `effective_from >= $${i}::date AND effective_from < ($${i}::date + INTERVAL '1 month')::date`,
        )
      }

      const base = {
        text: `SELECT ${FLIP_EVENT_COLUMNS} FROM flip_event${
          clauses.length > 0 ? ` WHERE ${clauses.join(' AND ')}` : ''
        }`,
        values,
      }
      const scopedQuery = scoped(base, ctx, SCOPE_COLUMNS)
      return await pagedList<FlipEventRow>(appPool(), {
        select: 'flips.*',
        from: `(${scopedQuery.text}) AS flips`,
        values: scopedQuery.values,
        orderBy: ['decided_at DESC', 'id'],
        mapRow: (raw) => raw as unknown as FlipEventRow,
        page: pageOf(query),
      })
    },

    async get(id: string, ctx: ScopeContext): Promise<FlipEventRow> {
      const base = { text: `SELECT ${FLIP_EVENT_COLUMNS} FROM flip_event WHERE id = $1`, values: [id] }
      const scopedQuery = scoped(base, ctx, SCOPE_COLUMNS)
      const { rows } = await appPool().query<FlipEventRow>(scopedQuery.text, scopedQuery.values)
      const row = rows[0]
      if (!row) throw new Error(`flip_event ${id} does not exist`)
      return row
    },
  }
}
