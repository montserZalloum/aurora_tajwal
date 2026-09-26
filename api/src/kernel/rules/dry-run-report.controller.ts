import { Controller, Get, NotFoundException, Param, Query, Req } from '@nestjs/common'
import { dryRunReportQuerySchema, Money } from '@tajwal/contracts'
import { appPool } from '../../platform/db/pool.js'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { pageOf, type ListResponse } from '../../platform/http/pagination.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'

/**
 * `GET /api/dry-run-reports/{id}` — not named in spec §4's table (the dry-run
 * job's report is described as arriving "on `/events`"), but `envelope.spec.ts`
 * and `pagination-row-count.spec.ts` both read a completed report by id, and
 * `dry_run_report.rows` is exactly the case-L2 shape INV-9 exists for: a JSONB
 * blob of per-subject money deltas that must be paginated for display WITHOUT
 * ever totalling only the page.
 *
 * The total is computed with `Money` (decimal.js), never JS number arithmetic
 * — `pnpm lint:money` would fail the build on a bare `+=` here regardless, but
 * the reason it matters is case L2 itself: a `SUBTOTAL` over a filtered range
 * hid 42,368.42 JOD because someone let a spreadsheet, not an exact decimal
 * type, do the summing.
 */
type DryRunReportRow = {
  id: string
  rule_set_id: string
  version_hash: string
  period: string
  status: string
  row_count: number
  rows: Array<{ subject: Record<string, unknown>; before: string; after: string; delta: string }>
  summary: Record<string, unknown>
  skipped: Array<{ kind: string; reason: string }>
  /** RE-008/PD-568 — every one of the 26 kinds, always. */
  kind_outcomes: Array<{ kind: string; changed: boolean; status: string; outcome?: unknown; reason?: string }>
  truncated: boolean
}

@Controller('dry-run-reports')
export class DryRunReportController {
  @RequirePermission('rules.dry_run_report.read')
  @Get(':id')
  async get(
    @Param('id') id: string,
    @Query() query: Record<string, string>,
    @Req() req: HttpRequest,
  ): Promise<
    ListResponse<unknown> & {
      id: string
      rule_set_id: string
      version_hash: string
      period: string
      status: string
      skipped: unknown[]
      /** RE-008/PD-568 — every one of the 26 kinds, always; the headline never reads as a bare 0. */
      kind_outcomes: unknown[]
      truncated: boolean
      summary: Record<string, unknown>
      trace_id: string
    }
  > {
    const { rows } = await appPool().query<DryRunReportRow>(
      `SELECT id, rule_set_id, version_hash, period, status, row_count, rows, summary, skipped,
              kind_outcomes, truncated
         FROM dry_run_report WHERE id = $1`,
      [id],
    )
    const report = rows[0]
    if (!report) throw new NotFoundException(`dry-run report ${id} does not exist`)

    const { limit, offset } = pageOf(
      zodBody(dryRunReportQuerySchema).transform(query, { type: 'query' }),
    )
    const allRows = report.rows ?? []
    const page = allRows.slice(offset, offset + limit)

    // INV-9 / case L2: every row, never the page — and Money, never `+`.
    const deltaTotal = Money.sum(allRows.map((row) => Money.of(row.delta))).toString()

    return {
      id: report.id,
      rule_set_id: report.rule_set_id,
      version_hash: report.version_hash,
      period: report.period,
      status: report.status,
      skipped: report.skipped ?? [],
      kind_outcomes: report.kind_outcomes ?? [],
      truncated: report.truncated ?? false,
      summary: report.summary ?? {},
      rows: page,
      total_row_count: report.row_count,
      totals: { delta: deltaTotal },
      // CONVENTIONS §4: every money-producing response carries a trace_id.
      trace_id: req.traceId,
    }
  }
}
