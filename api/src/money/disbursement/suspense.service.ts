import type {
  HeldPaymentsQuery,
  HeldPaymentsResponse,
  SuspenseBalanceRow,
} from '@tajwal/contracts'
import { scoped, type ScopeContext } from '../../kernel/iam/index.js'
import { appPool } from '../../platform/db/pool.js'
import { pageOf, pagedList } from '../../platform/http/pagination.js'
import type { SuspenseBalanceService } from './index.js'
import { mapInstructionRow, mapSuspenseRow } from './support.js'

/**
 * T13 — `SuspenseBalanceService` (spec §1.7, §2.16; P-10, FR-PAY-17b).
 *
 * `held()` is P-10's held list: every «موقف» instruction with the suspense balance that parks
 * its money, so the amount is visible rather than sitting inside a total. `list()` is the
 * person's own suspense history. Both state a row count (INV-9) and both are scoped: a
 * foreign entity's held payment is a row that does not exist.
 */
export function createSuspenseBalanceService(): SuspenseBalanceService {
  return {
    async held(ctx: ScopeContext, query: HeldPaymentsQuery): Promise<HeldPaymentsResponse> {
      // P5-FIX-02(b): «موقف» states WHERE the money is, not that it is still parked. A
      // balance cleared by the فروقات path (cleared_at set) leaves the held list; a
      // «موقف» with no balance (a LEFT-JOIN miss, cleared_at NULL) stays, because its
      // money is not accounted for anywhere else.
      const conditions = [`pi.status = 'موقف'`, `sb.cleared_at IS NULL`]
      const values: unknown[] = []
      if (query.channel) {
        values.push(query.channel)
        conditions.push(`pi.channel = $${values.length}`)
      }
      // `scope` is P-10's surface filter and has no instruction column to narrow on; the
      // legal-entity predicate below is what actually scopes the list.
      const scopedQuery = scoped(
        {
          text: `SELECT pi.*,
                        sb.id AS sb_id, sb.legal_entity_id AS sb_legal_entity_id,
                        sb.person_id AS sb_person_id, sb.amount AS sb_amount,
                        sb.opened_at AS sb_opened_at, sb.reason AS sb_reason,
                        sb.source AS sb_source, sb.source_ref AS sb_source_ref,
                        sb.cleared_at AS sb_cleared_at, sb.cleared_by AS sb_cleared_by,
                        sb.cleared_to_ref AS sb_cleared_to_ref
                   FROM payment_instruction pi
                   LEFT JOIN suspense_balance sb ON sb.id = pi.suspense_balance_id
                  WHERE ${conditions.join(' AND ')}`,
          values,
        },
        ctx,
        { legal_entity: 'pi.legal_entity_id' },
      )
      const result = await pagedList<HeldPaymentsResponse['rows'][number], Record<string, never>>(appPool(), {
        select: 'held.*',
        from: '(' + scopedQuery.text + ') AS held',
        values: scopedQuery.values,
        orderBy: ['id DESC'],
        mapRow: (raw) => {
          const record = raw as Record<string, unknown>
          const suspense =
            record['sb_id'] === null || record['sb_id'] === undefined
              ? null
              : mapSuspenseRow({
                  id: record['sb_id'],
                  legal_entity_id: record['sb_legal_entity_id'],
                  person_id: record['sb_person_id'],
                  amount: record['sb_amount'],
                  opened_at: record['sb_opened_at'],
                  reason: record['sb_reason'],
                  source: record['sb_source'],
                  source_ref: record['sb_source_ref'],
                  cleared_at: record['sb_cleared_at'],
                  cleared_by: record['sb_cleared_by'],
                  cleared_to_ref: record['sb_cleared_to_ref'],
                })
          return { instruction: mapInstructionRow(record), suspense_balance: suspense }
        },
        mapTotals: () => ({}),
        page: pageOf(query),
      })
      return result
    },

    async list(ctx: ScopeContext, personId: string): Promise<SuspenseBalanceRow[]> {
      const query = scoped(
        {
          text: `SELECT * FROM suspense_balance WHERE person_id = $1`,
          values: [personId],
        },
        ctx,
        { legal_entity: 'legal_entity_id' },
      )
      const { rows } = await appPool().query(query.text, query.values)
      return rows
        .map((row) => mapSuspenseRow(row as Record<string, unknown>))
        .toSorted((a, b) => b.opened_at.localeCompare(a.opened_at) || a.id.localeCompare(b.id))
    },
  }
}
