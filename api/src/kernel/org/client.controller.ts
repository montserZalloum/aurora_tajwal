import { Body, Controller, Get, Param, Post, Put, Query, Req } from '@nestjs/common'
import {
  createClientSchema,
  clientListQuerySchema,
  commercialContractListQuerySchema,
  updateClientSchema,
  type ClientRow,
  type CommercialContractRow,
  type CreateClientInput,
  type UpdateClientInput,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { pageOf, type ListResponse } from '../../platform/http/pagination.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import { createClientService, createCommercialContractService } from './index.js'
import { notFoundOn404, writeContextFrom } from './support.js'

/**
 * `GET /clients?status=&q=&include_archived=` · `POST /clients` · `PUT /clients/{id}` ·
 * `POST /clients/{id}/archive` · `POST /clients/{id}/unarchive` ·
 * `GET /clients/{id}/commercial-contracts` (spec §4).
 *
 * The server owns the page window and full-set count for both org lists. A 404 is thrown
 * from the "does not exist" message the service raises rather than a bare 500, the same
 * translation `RuleSetController.get` performs.
 */
@Controller('clients')
export class ClientController {
  @RequirePermission('org.client.read')
  @Get()
  async list(@Query() query: Record<string, string>, @Req() req: HttpRequest): Promise<ListResponse<ClientRow>> {
    const parsed = zodBody(clientListQuerySchema).transform(query, { type: 'query' })
    return createClientService().listPage(
      {
        status: parsed.status,
        q: parsed.q,
        includeArchived: parsed.include_archived === 'true',
      },
      pageOf(parsed),
      requestScope(req),
    )
  }

  @RequirePermission('org.client.read')
  @Get(':id')
  async get(@Param('id') id: string, @Req() req: HttpRequest): Promise<ClientRow> {
    return await notFoundOn404(() => createClientService().get(id, requestScope(req)))
  }

  @RequirePermission('org.client.read')
  @Get(':id/commercial-contracts')
  async commercialContracts(
    @Param('id') id: string,
    @Query() query: Record<string, string>,
    @Req() req: HttpRequest,
  ): Promise<ListResponse<CommercialContractRow>> {
    const parsed = zodBody(commercialContractListQuerySchema).transform(query, { type: 'query' })
    return createCommercialContractService().listPage(
      { clientId: id, asOf: parsed.as_of },
      pageOf(parsed),
      requestScope(req).principal.legalEntityId,
    )
  }

  @RequirePermission('org.client.create')
  @Post()
  async create(
    @Body(zodBody(createClientSchema)) body: CreateClientInput,
    @Req() req: HttpRequest,
  ): Promise<ClientRow> {
    return await createClientService().create(body, writeContextFrom(req))
  }

  @RequirePermission('org.client.update')
  @Put(':id')
  async update(
    @Param('id') id: string,
    @Body(zodBody(updateClientSchema)) body: UpdateClientInput,
    @Req() req: HttpRequest,
  ): Promise<ClientRow> {
    return await notFoundOn404(() => createClientService().update(id, body, writeContextFrom(req)))
  }

  /**
   * §4 gives the call no body, and §5.8 does not list client archival among the
   * sensitive operations — `ctx.reason` stays `undefined` unless a later caller adds one.
   */
  @RequirePermission('org.client.archive')
  @Post(':id/archive')
  async archive(@Param('id') id: string, @Req() req: HttpRequest): Promise<ClientRow> {
    return await notFoundOn404(() => createClientService().archive(id, writeContextFrom(req)))
  }

  /**
   * The way back from `archive`, under the SAME permission — the authority that may
   * archive a client may restore it (the rule A-13's `reactivate` states for accounts and
   * `JobTitleController.unarchive` for titles). Clears `archived_at`; the audit trail
   * records an `activate`.
   */
  @RequirePermission('org.client.archive')
  @Post(':id/unarchive')
  async unarchive(@Param('id') id: string, @Req() req: HttpRequest): Promise<ClientRow> {
    return await notFoundOn404(() => createClientService().unarchive(id, writeContextFrom(req)))
  }
}
