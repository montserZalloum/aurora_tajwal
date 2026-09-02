import { Controller, Get, Query } from '@nestjs/common'
import { appPool } from '../../platform/db/pool.js'
import { pageOf, type ListResponse } from '../../platform/http/pagination.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'

/**
 * `GET /api/tags` (spec §4). The tag catalogue — targeting attributes third
 * meeting §5.4 asks for («دائم», «يوجد بصمه»). Dated membership
 * (`GET /tags/{id}/members`, `POST /tags/{id}/members`) is not exercised by
 * any of the three P0-T10 gate specs and is left for the task that wires A-16.
 */
type TagRow = {
  id: string
  code: string
  name_ar: string
  description: string | null
  applies_to: string[]
  created_at: Date
  retired_at: Date | null
}

@Controller('tags')
export class TagController {
  @RequirePermission('tags.tag.read')
  @Get()
  async list(@Query() query: Record<string, string>): Promise<ListResponse<TagRow>> {
    const { limit, offset } = pageOf(query)
    const [{ rows: countRows }, { rows }] = await Promise.all([
      appPool().query<{ count: string }>('SELECT count(*)::text AS count FROM tag'),
      appPool().query<TagRow>(
        `SELECT id, code, name_ar, description, applies_to, created_at, retired_at
           FROM tag
          ORDER BY code
          LIMIT $1 OFFSET $2`,
        [limit, offset],
      ),
    ])
    return { rows, total_row_count: Number(countRows[0]?.count ?? 0), totals: {} }
  }
}
