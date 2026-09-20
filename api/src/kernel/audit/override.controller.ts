import { Controller, Get, Query } from '@nestjs/common'
import { pageQuerySchema } from '@tajwal/contracts'
import { appPool } from '../../platform/db/pool.js'
import { pageOf, stringParam, type ListResponse } from '../../platform/http/pagination.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'

/**
 * `GET /api/overrides/audit?subject=` (spec §4). Read-only listing over `"override"`
 * (migration 0004). The propose/approve/reject/apply/void state machine lives
 * in the LANDED `OverrideService` (kernel/audit/index.ts) and is exercised
 * elsewhere (`audit-spine.spec.ts`); this controller only answers the list
 * shape the pagination gate requires — no P0 gate spec drives a write here.
 *
 * PD-425 (P5-FIX-18) moved this route to `/overrides/audit`: the payroll override
 * surface (`money/payroll/payroll-override.controller.ts`) now owns `GET /overrides`
 * — the scoped line list the P-4 strip reads under `payroll.override.read` — and two
 * controllers cannot answer one method/path pair (the first registered wins).
 */
type OverrideRow = {
  id: string
  subject_ref: Record<string, unknown>
  computed_value: unknown
  applied_value: unknown
  money_effect: string | null
  reason_code_id: string
  note: string | null
  status: string
  proposed_by: string
  proposed_at: Date
  approved_by: string | null
}

@Controller('overrides')
export class OverrideController {
  @RequirePermission('audit.override.read')
  @Get('audit')
  async list(@Query() query: Record<string, string>): Promise<ListResponse<OverrideRow>> {
    const { limit, offset } = pageOf(pageQuerySchema.parse(query))
    const subject = stringParam(query, 'subject')
    const where = subject ? 'WHERE subject_ref @> $1::jsonb' : ''
    const values = subject ? [JSON.stringify({ person_id: subject })] : []

    const [{ rows: countRows }, { rows }] = await Promise.all([
      appPool().query<{ count: string }>(`SELECT count(*)::text AS count FROM "override" ${where}`, values),
      appPool().query<OverrideRow>(
        `SELECT id, subject_ref, computed_value, applied_value, money_effect, reason_code_id,
                note, status, proposed_by, proposed_at, approved_by
           FROM "override" ${where}
          ORDER BY proposed_at DESC
          LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
        [...values, limit, offset],
      ),
    ])

    return { rows, total_row_count: Number(countRows[0]?.count ?? 0), totals: {} }
  }
}
