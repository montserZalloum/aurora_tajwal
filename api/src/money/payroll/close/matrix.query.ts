import type {
  PayrollPeriodBlocking,
  PayrollPeriodListTotals,
  PayrollPeriodRow,
  PayrollPeriodsQuery,
  PayrollPeriodsResponse,
  QueueKind,
} from '@tajwal/contracts'
import { scoped, type ScopeContext } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { pageOf } from '../../../platform/http/pagination.js'
import type { PeriodMatrixQuery } from '../index.js'
import { daysLate, monthRange, QueueSlaResolver } from './support.js'

/**
 * P5-T15 — `PeriodMatrixQuery` (spec §4 `GET /payroll/periods?site=&from=&to=`, P-1).
 *
 * The matrix is the entity's departments (filtered by site) × the months in `[from, to]`.
 * A month with no `accounting_period` row yet is reported `open` — a read NEVER creates the
 * row; the first run's `start()` or a `proposeClose` does (§1.1). The target day is the
 * period's own `target_day_of_month`, else the setting's `close_target_day`; the alert is
 * `days_late > 0 && status <> 'closed'` and is never a lock (§5.5.9, FR-WFL-4).
 *
 * `blocking` groups the OPEN `review_queue_item`s of the department × month by kind with the
 * count and the kind's resolved `escalates_to_role` (A-19), through the same
 * `resolveQueueSla()` PD-122 keeps as the one place the fallback is applied.
 */

const DEFAULT_TARGET_DAY = 5

export function createPeriodMatrixQuery(): PeriodMatrixQuery {
  return {
    async matrix(ctx: ScopeContext, query: PayrollPeriodsQuery): Promise<PayrollPeriodsResponse> {
      const months = monthRange(query.from, query.to)

      const deptValues: unknown[] = []
      const deptConditions = ['TRUE']
      if (query.site) {
        deptValues.push(query.site)
        deptConditions.push(`site_id = $${deptValues.length}`)
      }
      // No `ORDER BY` in the base text: `scoped()` appends its predicate at the END of
      // the statement, and a trailing ORDER BY would leave the scope clause after it.
      const deptQuery = scoped(
        {
          text: `SELECT id FROM department WHERE ${deptConditions.join(' AND ')}`,
          values: deptValues,
        },
        ctx,
        { legal_entity: 'legal_entity_id' },
      )
      const { rows: departments } = await appPool().query<{ id: string }>(
        deptQuery.text,
        deptQuery.values,
      )
      const departmentIds = departments.map((row) => row.id).toSorted()

      const { rows: entityRows } = await appPool().query<{ code: string; target_day: number }>(
        `SELECT le.code,
                COALESCE(ps.close_target_day, $2::int) AS target_day
           FROM legal_entity le
           LEFT JOIN payroll_setting ps ON ps.legal_entity_id = le.id
          WHERE le.id = $1`,
        [ctx.principal.legalEntityId, DEFAULT_TARGET_DAY],
      )
      const code = entityRows[0]?.code
      const settingTargetDay = entityRows[0]?.target_day ?? DEFAULT_TARGET_DAY

      const { rows: periods } = await appPool().query<{
        id: string
        department_id: string
        year_month: string
        status: PayrollPeriodRow['status']
        target_day_of_month: number | null
      }>(
        `SELECT id, department_id, trim(year_month) AS year_month, status, target_day_of_month
           FROM accounting_period
          WHERE department_id = ANY($1::text[]) AND year_month = ANY($2::text[])`,
        [departmentIds, months],
      )
      const byDepartmentMonth = new Map(
        periods.map((row) => [`${row.department_id}|${row.year_month}`, row]),
      )

      const { rows: openItems } = await appPool().query<{
        department_id: string
        period: string
        kind: QueueKind
        site_id: string | null
        count: string
      }>(
        `SELECT department_id, trim(period) AS period, kind, site_id, count(*)::text AS count
           FROM review_queue_item
          WHERE status <> 'resolved'
            AND department_id = ANY($1::text[])
            AND period = ANY($2::text[])
          GROUP BY department_id, period, kind, site_id`,
        [departmentIds, months],
      )

      const sla = code ? new QueueSlaResolver(code) : null
      const blocking = new Map<string, { owner: string; count: number }>()
      for (const item of openItems) {
        const key = `${item.department_id}|${item.period}|${item.kind}`
        const resolved = sla ? await sla.for(item.kind, item.site_id) : null
        // P-1 shows what BLOCKS the close (spec §2.17 «blocking counts by kind + owner»);
        // an open item whose SLA does not block the close is T-7's, not this matrix's.
        if (resolved && resolved.blocks_close === false) continue
        const owner = resolved?.escalates_to_role ?? 'department_head'
        const held = blocking.get(key)
        blocking.set(key, { owner: held?.owner ?? owner, count: (held?.count ?? 0) + Number(item.count) })
      }

      const rows: PayrollPeriodRow[] = []
      for (const departmentId of departmentIds) {
        for (const month of months) {
          const period = byDepartmentMonth.get(`${departmentId}|${month}`)
          const targetDay = period?.target_day_of_month ?? settingTargetDay
          const late = daysLate(month, targetDay)
          const status = period?.status ?? 'open'
          const blockingRows: PayrollPeriodBlocking[] = []
          for (const kind of [...blocking.keys()]
            .filter((key) => key.startsWith(`${departmentId}|${month}|`))
            .map((key) => key.split('|')[2] as QueueKind)) {
            const entry = blocking.get(`${departmentId}|${month}|${kind}`)
            if (entry) blockingRows.push({ kind, owner_role: entry.owner, count: entry.count })
          }
          blockingRows.sort((left, right) => left.kind.localeCompare(right.kind))
          rows.push({
            accounting_period_id: period?.id ?? null,
            department_id: departmentId,
            year_month: month,
            status,
            blocking: blockingRows,
            target_day: targetDay,
            days_late: late,
            alert: late > 0 && status !== 'closed',
          })
        }
      }

      const totals: PayrollPeriodListTotals = {
        closed_count: rows.filter((row) => row.status === 'closed').length,
        proposed_count: rows.filter((row) => row.status === 'proposed').length,
        open_count: rows.filter((row) => row.status === 'open').length,
        late_count: rows.filter((row) => row.alert).length,
      }
      const page = pageOf(query)
      return {
        rows: rows.slice(page.offset, page.offset + page.limit),
        total_row_count: rows.length,
        totals,
      }
    },
  }
}
