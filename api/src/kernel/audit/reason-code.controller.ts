import { Body, Controller, Get, Post, Query, Req } from '@nestjs/common'
import { ulid } from 'ulid'
import { pageQuerySchema } from '@tajwal/contracts'
import { z } from 'zod'
import { appPool } from '../../platform/db/pool.js'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { pageOf, stringParam, type ListResponse } from '../../platform/http/pagination.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'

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
  /**
   * PD-481: the route also opens on `portals.client.act` (PD-34's OR-at-the-door,
   * the same shape PD-474 gave `GET /persons`) — the rep's reject modal (C-1/C-2,
   * `useReasonCodes('workflow')`) has no other way to load the rejection
   * vocabulary (`domain = 'workflow'`, PD-478). An EXTERNAL principal is answered
   * that vocabulary ONLY, whatever `?domain=` it sent: `domain` is forced to
   * `'workflow'` and `retired_at IS NULL` is added, both to the count and the
   * rows — a narrowing, never a wider read. A staff session (`audit.reason_code
   * .read`) is unaffected; this is the external realm's one legitimate reason-
   * code read.
   */
  @RequirePermission('audit.reason_code.read', 'portals.client.act')
  @Get()
  async list(@Query() query: Record<string, string>, @Req() req: HttpRequest): Promise<ListResponse<ReasonCodeRow>> {
    const { limit, offset } = pageOf(pageQuerySchema.parse(query))
    const { principal } = requestScope(req)
    const isExternal = principal.realm === 'external'
    const domain = isExternal ? 'workflow' : stringParam(query, 'domain')

    const conditions: string[] = []
    const values: string[] = []
    if (domain !== undefined) {
      values.push(domain)
      conditions.push(`domain = $${values.length}`)
    }
    if (isExternal) {
      conditions.push('retired_at IS NULL')
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''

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
