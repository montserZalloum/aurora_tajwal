import { Body, Controller, Get, NotFoundException, Param, Post, Put, Query, Req } from '@nestjs/common'
import {
  createIdentifierSchema,
  createPersonSchema,
  financialAccountResponseSchema,
  updatePersonSchema,
  personIdentifierListQuerySchema,
  personListQuerySchema,
  type AttendanceType,
  type CreateIdentifierInput,
  type CreatePersonInput,
  type PersonIdentifierRow,
  type CreatedIdentifierRow,
  type FinancialAccountResponse,
  type PersonListRow,
  type PersonRow,
  type PersonStatus,
  type UpdatePersonInput,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { pageOf, type ListResponse } from '../../platform/http/pagination.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import type { ScopeKind } from '../iam/index.js'
import {
  createIdentifierService,
  createPersonService,
  readFinancialAccount,
  type PersonListQuery,
} from './index.js'

/**
 * `/api/persons` and `/api/persons/{id}/identifiers` (spec §4).
 *
 * Every call goes through the LANDED factories in `index.js`, per request rather
 * than stored on the controller — `rule-set.controller.ts`'s own reason: other
 * lanes are landing sibling factories (`createContractService`,
 * `createIdentityResolver`, `createMergeService`) in this same module concurrently,
 * and resolving them at construction time would let one unfinished factory take the
 * whole router down at bootstrap.
 *
 * `GET /persons` (list) and `GET /persons/{id}` (get) accept EITHER
 * `identity.person.read` (staff) or `portals.person.read` (an external client rep
 * reading their own client's people, PD-34) — the realm law inside `can()` is what
 * keeps the second code from ever widening what a staff session may do, because an
 * external session can never satisfy `identity.*` however the matrix reads.
 */

function scopeParam(
  raw: string | undefined,
): { kind: ScopeKind; ref: string } | undefined {
  if (!raw) return undefined
  const separator = raw.indexOf(':')
  if (separator < 0) return undefined
  return { kind: raw.slice(0, separator) as ScopeKind, ref: raw.slice(separator + 1) }
}

function notFound(error: unknown): never {
  if (error instanceof Error && error.message.includes('does not exist')) {
    throw new NotFoundException(error.message)
  }
  throw error
}

@Controller('persons')
export class PersonController {
  /**
   * E-1. `q` matches the job number by PREFIX, the national id EXACTLY and the
   * name by CONTAINS — never a join key (INV-8, case A5). PD-620 leaves this
   * scoped list read unaudited.
   */
  @RequirePermission('identity.person.read', 'portals.person.read')
  @Get()
  async list(
    @Query() query: Record<string, string>,
    @Req() request: HttpRequest,
  ): Promise<ListResponse<PersonListRow>> {
    const parsed = zodBody(personListQuerySchema).transform(query, { type: 'query' })
    const { limit, offset } = pageOf(parsed)
    const listQuery: PersonListQuery = {
      q: parsed.q,
      scope: scopeParam(parsed.scope),
      site: parsed.site,
      department: parsed.department,
      contract_window_from: parsed.contract_window_from,
      contract_window_to: parsed.contract_window_to,
      attendance_type: parsed.attendance_type as AttendanceType | undefined,
      status: parsed.status as PersonStatus | undefined,
      tag: parsed.tag,
      include_drafts: parsed.include_drafts === 'true',
      limit,
      offset,
    }
    const result = await createPersonService().list(listQuery, requestScope(request))
    return { rows: result.rows, total_row_count: result.total_row_count, totals: {} }
  }

  /** E-1's F3 lookup. FOLLOWS the merge redirect and never 404s a merged number. */
  @RequirePermission('identity.person.read')
  @Get('by-job-number/:n')
  async byJobNumber(@Param('n') n: string, @Req() request: HttpRequest): Promise<PersonRow> {
    try {
      return await createPersonService().byJobNumber(n, requestScope(request))
    } catch (error) {
      notFound(error)
    }
  }

  /**
   * Direct HR creation. 409 `DuplicateNationalId` carries the live holder's id —
   * OFFERED, never merged (INV-8's spirit). The master job number is assigned
   * here and the matching `internal_reference` identifier is written in the same
   * transaction (§2.2).
   */
  @RequirePermission('identity.person.create')
  @Post()
  async create(
    @Body(zodBody(createPersonSchema)) body: CreatePersonInput,
    @Req() request: HttpRequest,
  ): Promise<PersonRow> {
    return createPersonService().create(body, requestScope(request))
  }

  /** Audited for any actor who is not the person himself and not `super_admin` (§2.7). */
  @RequirePermission('identity.person.read', 'portals.person.read')
  @Get(':id')
  async get(@Param('id') id: string, @Req() request: HttpRequest): Promise<PersonRow> {
    try {
      return await createPersonService().get(id, requestScope(request))
    } catch (error) {
      notFound(error)
    }
  }

  /** `hire_date` may be corrected but never cleared (A10, FR-MIG-2). */
  @RequirePermission('identity.person.update')
  @Put(':id')
  async update(
    @Param('id') id: string,
    @Body(zodBody(updatePersonSchema)) body: UpdatePersonInput,
    @Req() request: HttpRequest,
  ): Promise<PersonRow> {
    try {
      return await createPersonService().update(id, body, requestScope(request))
    } catch (error) {
      notFound(error)
    }
  }

  @RequirePermission('identity.person.archive')
  @Post(':id/archive')
  async archive(
    @Param('id') id: string,
    @Body() body: { reason?: string },
    @Req() request: HttpRequest,
  ): Promise<PersonRow> {
    try {
      return await createPersonService().archive(id, body?.reason ?? '', requestScope(request))
    } catch (error) {
      notFound(error)
    }
  }

  /** 409 on a live duplicate within the same `(kind, value, scope, period)` (A1). A resolver
   *  kind re-resolves the quarantined punches it covers once it commits (`reprocess`). */
  @RequirePermission('identity.identifier.create')
  @Post(':id/identifiers')
  async createIdentifier(
    @Param('id') personId: string,
    @Body(zodBody(createIdentifierSchema)) body: CreateIdentifierInput,
    @Req() request: HttpRequest,
  ): Promise<CreatedIdentifierRow> {
    return createIdentifierService().create(personId, body, requestScope(request), request.requestId)
  }

  /** One row per chain per PERIOD — never one per person (A1, E-4). */
  @RequirePermission('identity.identifier.read')
  @Get(':id/identifiers')
  async listIdentifiers(
    @Param('id') personId: string,
    @Query() query: Record<string, string>,
    @Req() request: HttpRequest,
  ): Promise<ListResponse<PersonIdentifierRow, { live_count: number }>> {
    const parsed = zodBody(personIdentifierListQuerySchema).transform(query, { type: 'query' })
    return createIdentifierService().listForPage(personId, requestScope(request), pageOf(parsed))
  }

  /**
   * `GET /persons/{id}/financial-account` — E-6's envelope, with phase-5 advances and
   * opening suspense now supplied by P8-T05b (A-9). Identity labels stay here;
   * the migration service owns the financial tables.
   *
   * Note what this is NOT. It is not a 404, not a 501 and not an empty body: it is a
   * complete account with its requested as-of date. The E-6 endpoint keeps the original
   * response envelope while exposing the phase-5 advance rows and entity-scoped suspense.
   *
   * The response is validated against `financialAccountResponseSchema` and in `e06.spec.tsx`
   * together. Phase 5 fills the rows; it does not get to change the envelope underneath a wired screen. Every
   * decimal — days included — is a STRING, because INV-5 does not stop at the network
   * boundary. PD-620 leaves this person-detail read unaudited.
   */
  @RequirePermission('identity.person.read')
  @Get(':id/financial-account')
  async financialAccount(
    @Param('id') id: string,
    @Req() request: HttpRequest,
  ): Promise<FinancialAccountResponse> {
    const ctx = requestScope(request)
    let person
    try {
      person = await createPersonService().get(id, ctx)
    } catch (error) {
      notFound(error)
    }
    const migration = await readFinancialAccount(id, ctx)
    const advances = migration?.advances ?? {
      rows: [],
      total_row_count: 0,
      totals: { approved_amount: '0.0000', outstanding_balance: '0.0000' },
    }
    return financialAccountResponseSchema.parse({
      person_id: person.id,
      person_name_ar: person.name_ar,
      master_job_number: person.master_job_number,
      as_of: ctx.asOf,
      current_advance: null,
      advances,
      ledger: {
        rows: [],
        total_row_count: 0,
        totals: { debit: '0.0000', credit: '0.0000', closing_balance: '0.0000' },
      },
      leave: { rows: [], total_row_count: 0, totals: { available_days: '0.0' } },
      suspense: migration?.suspense ?? { balance: '0.0000', opened_at: null, reason_name_ar: null, held: false },
      trace_id: request.traceId,
    })
  }
}
