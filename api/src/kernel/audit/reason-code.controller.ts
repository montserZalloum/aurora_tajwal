import { Body, Controller, Get, Post, Query } from '@nestjs/common'
import { ulid } from 'ulid'
import { z } from 'zod'
import { appPool } from '../../platform/db/pool.js'
import { pageOf, stringParam, type ListResponse } from '../../platform/http/pagination.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'

/**
 * `GET /api/reason-codes` · `POST /api/reason-codes` (spec §4). The closed
 * reason vocabulary (migration 0004): a free-text reason cannot be counted,
 * reported on, or compared across two hundred exceptions (INV-8).
 *
 * `reason_code` carries no `legal_entity_id`-scoped business meaning beyond the
 * default row every table gets (CONVENTIONS §3), and reading the catalogue is
 * not a read of person-identifying data (spec §2.7), so this controller does
 * no field-visibility projection and no audit-on-read.
 */

const createReasonCodeSchema = z.object({
  domain: z.string().min(1).max(60),
  code: z.string().min(1).max(60),
  name_ar: z.string().min(1),
  name_en: z.string().optional(),
  requires_note: z.boolean().optional().default(false),
  requires_approval: z.boolean().optional().default(false),
})
type CreateReasonCodeInput = z.infer<typeof createReasonCodeSchema>

type ReasonCodeRow = {
  id: string
  domain: string
  code: string
  name_ar: string
  name_en: string | null
  requires_note: boolean
  requires_approval: boolean
  created_at: Date
  retired_at: Date | null
}

const COLUMNS =
  'id, domain, code, name_ar, name_en, requires_note, requires_approval, created_at, retired_at'

@Controller('reason-codes')
export class ReasonCodeController {
  @RequirePermission('audit.reason_code.read')
  @Get()
  async list(@Query() query: Record<string, string>): Promise<ListResponse<ReasonCodeRow>> {
    const { limit, offset } = pageOf(query)
    const domain = stringParam(query, 'domain')
    const where = domain ? 'WHERE domain = $1' : ''
    const values = domain ? [domain] : []

    const [{ rows: countRows }, { rows }] = await Promise.all([
      appPool().query<{ count: string }>(`SELECT count(*)::text AS count FROM reason_code ${where}`, values),
      appPool().query<ReasonCodeRow>(
        `SELECT ${COLUMNS} FROM reason_code ${where}
          ORDER BY domain, code
          LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
        [...values, limit, offset],
      ),
    ])

    return { rows, total_row_count: Number(countRows[0]?.count ?? 0), totals: {} }
  }

  @RequirePermission('audit.reason_code.create')
  @Post()
  async create(@Body(zodBody(createReasonCodeSchema)) body: CreateReasonCodeInput): Promise<ReasonCodeRow> {
    const id = ulid()
    const { rows } = await appPool().query<ReasonCodeRow>(
      `INSERT INTO reason_code (id, domain, code, name_ar, name_en, requires_note, requires_approval)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING ${COLUMNS}`,
      [id, body.domain, body.code, body.name_ar, body.name_en ?? null, body.requires_note, body.requires_approval],
    )
    const row = rows[0]
    if (!row) throw new Error(`reason code ${id} was not created`)
    return row
  }
}
