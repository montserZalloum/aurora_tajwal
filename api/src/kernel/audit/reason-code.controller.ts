import { Body, Controller, Get, Post, Query, Req } from '@nestjs/common'
import { ulid } from 'ulid'
import { DOMAIN_ERROR_CODES, DomainError, LOOKUP_REASON_DOMAIN_BY_KIND, reasonCodeListQuerySchema } from '@tajwal/contracts'
import { z } from 'zod'
import { appPool } from '../../platform/db/pool.js'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { pageOf, pagedList, type ListResponse } from '../../platform/http/pagination.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'

/**
 * `GET /api/reason-codes` · `POST /api/reason-codes` (spec §4). The closed
 * reason vocabulary (migration 0004): a free-text reason cannot be counted,
 * reported on, or compared across two hundred exceptions (INV-8).
 *
 * The catalogue is per legal entity (`reason_code.legal_entity_id`, 0004:62): a
 * session reads its own entity's vocabulary, never a sibling's (P6-FIX-07).
 * Reading the catalogue is not a read of person-identifying data (spec §2.7),
 * so this controller does no field-visibility projection and no audit-on-read.
 */

const createReasonCodeSchema = z.object({
  domain: z.string().min(1).max(60),
  name_ar: z.string().min(1),
  // A-21 sends `null` for a blank English name (its `ReasonCodeCreateInput` says so); `.optional()`
  // alone refused that with a bare 422, so no reason could be added without one (PD-571 walk).
  name_en: z.string().nullish(),
  requires_note: z.boolean().optional().default(false),
  requires_approval: z.boolean().optional().default(false),
})
type CreateReasonCodeInput = z.infer<typeof createReasonCodeSchema>

type ReasonCodeRow = {
  id: string
  domain: string
  system_key: string | null
  name_ar: string
  name_en: string | null
  requires_note: boolean
  requires_approval: boolean
  created_at: Date
  retired_at: Date | null
}

const COLUMNS =
  'id, domain, system_key, name_ar, name_en, requires_note, requires_approval, created_at, retired_at'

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
   *
   * The caller's legal entity is ALWAYS a predicate (P6-FIX-07), for the count
   * and the rows alike: `reason_code.legal_entity_id` is `NOT NULL` (0004:62), so
   * an unscoped list would hand a session in entity B entity A's vocabulary.
   */
  @RequirePermission('audit.reason_code.read', 'portals.client.act')
  @Get()
  async list(@Query() query: Record<string, string>, @Req() req: HttpRequest): Promise<ListResponse<ReasonCodeRow>> {
    const parsed = zodBody(reasonCodeListQuerySchema).transform(query, { type: 'query' })
    const { principal } = requestScope(req)
    const isExternal = principal.realm === 'external'
    const domain = isExternal ? 'workflow' : parsed.domain

    const conditions: string[] = []
    const values: string[] = []
    if (domain !== undefined) {
      values.push(domain)
      conditions.push(`domain = $${values.length}`)
    }
    values.push(principal.legalEntityId)
    conditions.push(`legal_entity_id = $${values.length}`)
    if (isExternal) {
      conditions.push('retired_at IS NULL')
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''

    const result = await pagedList<ReasonCodeRow>(appPool(), {
      select: COLUMNS,
      from: 'reason_code',
      where: where || undefined,
      values,
      orderBy: ['domain ASC', 'name_ar ASC', 'id ASC'],
      page: pageOf(parsed),
    })
    return result
  }

  /**
   * PD-571: the `ss` and `advance` vocabularies are edited through A-6
   * (`/lookups/ss-reasons`, `/lookups/advance-reasons`), which audits, archives and
   * counts them. A second, unaudited door into the same rows would split one list
   * across two editors, so this route refuses those two domains.
   */
  @RequirePermission('audit.reason_code.create')
  @Post()
  async create(
    @Body(zodBody(createReasonCodeSchema)) body: CreateReasonCodeInput,
    @Req() req: HttpRequest,
  ): Promise<ReasonCodeRow> {
    const lookupKind = Object.entries(LOOKUP_REASON_DOMAIN_BY_KIND).find(([, domain]) => domain === body.domain)?.[0]
    if (lookupKind) {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.ValidationFailed,
        status: 422,
        messageAr: 'هذا النطاق يُدار من «القوائم المرجعية» (A-6) — أضِف السبب من هناك',
        messageEn: `reason domain '${body.domain}' is managed through /lookups/${lookupKind} (PD-571)`,
        details: { field: 'domain', lookup_kind: lookupKind },
      })
    }
    const id = ulid()
    const legalEntityId = requestScope(req).principal.legalEntityId
    const duplicate = await appPool().query<{ id: string }>(
      `SELECT id FROM reason_code WHERE legal_entity_id = $1 AND domain = $2
        AND retired_at IS NULL AND lower(btrim(name_ar)) = lower(btrim($3)) LIMIT 1`,
      [legalEntityId, body.domain, body.name_ar],
    )
    if (duplicate.rows[0]) {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.ValidationFailed,
        status: 409,
        messageAr: `السبب «${body.name_ar}» موجود مسبقاً`,
        messageEn: `reason name already exists: ${body.name_ar}`,
        details: { name_ar: body.name_ar, domain: body.domain },
      })
    }
    const { rows } = await appPool().query<ReasonCodeRow>(
      `INSERT INTO reason_code (id, legal_entity_id, domain, name_ar, name_en, requires_note, requires_approval)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING ${COLUMNS}`,
      [
        id, legalEntityId, body.domain, body.name_ar,
        body.name_en ?? null, body.requires_note, body.requires_approval,
      ],
    )
    const row = rows[0]
    if (!row) throw new Error(`reason code ${id} was not created`)
    return row
  }
}
