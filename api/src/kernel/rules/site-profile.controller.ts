import { Controller, Get, Query } from '@nestjs/common'
import { appPool } from '../../platform/db/pool.js'
import { pageOf, type ListResponse } from '../../platform/http/pagination.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'

/**
 * `GET /api/site-profiles` (spec §4, guardrail 4). A profile IS a `rule_set` of
 * `kind = 'site_profile'` (spec §1.4); `clone`/`update`/`apply-to-site` are not
 * exercised by any of the three P0-T10 gate specs and are left for the task
 * that wires A-11.
 */
type SiteProfileRow = {
  id: string
  code: string
  name_ar: string
  description: string | null
  rule_set_id: string
  cloned_from_id: string | null
  created_at: Date
}

@Controller('site-profiles')
export class SiteProfileController {
  @RequirePermission('rules.site_profile.read')
  @Get()
  async list(@Query() query: Record<string, string>): Promise<ListResponse<SiteProfileRow>> {
    const { limit, offset } = pageOf(query)
    const [{ rows: countRows }, { rows }] = await Promise.all([
      appPool().query<{ count: string }>('SELECT count(*)::text AS count FROM site_profile'),
      appPool().query<SiteProfileRow>(
        `SELECT id, code, name_ar, description, rule_set_id, cloned_from_id, created_at
           FROM site_profile
          ORDER BY code
          LIMIT $1 OFFSET $2`,
        [limit, offset],
      ),
    ])
    return { rows, total_row_count: Number(countRows[0]?.count ?? 0), totals: {} }
  }
}
