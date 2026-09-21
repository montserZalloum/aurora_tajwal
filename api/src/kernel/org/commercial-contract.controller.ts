import { Body, Controller, Get, Param, Post, Put, Query, Req } from '@nestjs/common'
import {
  commercialContractVersionListQuerySchema,
  commercialContractSuccessorSchema,
  createCommercialContractSchema,
  updateCommercialContractSchema,
  type CommercialContractRow,
  type CommercialContractSuccessorInput,
  type CreateCommercialContractInput,
  type UpdateCommercialContractInput,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { pageOf, type ListResponse } from '../../platform/http/pagination.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import { createCommercialContractService, type ContractSuccession } from './index.js'
import { notFoundOn404, writeContextFrom } from './support.js'

/**
 * `POST /commercial-contracts` · `PUT /commercial-contracts/{id}` ·
 * `POST /commercial-contracts/{id}/successor` (spec §4). Listing is the client's own
 * `GET /clients/{id}/commercial-contracts` (`ClientController`) — a contract has no
 * meaning outside the client it belongs to, so there is no bare `GET /commercial-contracts`.
 *
 * `successor` is authorised by the same `org.commercial_contract.update` code as `PUT`
 * (`api/test/authz/matrix.ts` has no separate row for it): both are ways of changing a
 * contract's terms, and the matrix draws the line at client-facing commercial edits,
 * not at which of the two dating strategies a given edit happens to use.
 */
@Controller('commercial-contracts')
export class CommercialContractController {
  @RequirePermission('org.commercial_contract.read')
  @Get(':id')
  async get(@Param('id') id: string): Promise<CommercialContractRow> {
    return await notFoundOn404(() => createCommercialContractService().get(id))
  }

  @RequirePermission('org.commercial_contract.read')
  @Get(':id/versions')
  async versions(
    @Param('id') id: string,
    @Query() query: Record<string, string>,
  ): Promise<ListResponse<CommercialContractRow>> {
    const parsed = zodBody(commercialContractVersionListQuerySchema).transform(query, { type: 'query' })
    return await notFoundOn404(() =>
      createCommercialContractService().versionsPage(id, pageOf(parsed)),
    )
  }

  @RequirePermission('org.commercial_contract.create')
  @Post()
  async create(
    @Body(zodBody(createCommercialContractSchema)) body: CreateCommercialContractInput,
    @Req() req: HttpRequest,
  ): Promise<CommercialContractRow> {
    return await createCommercialContractService().create(body, writeContextFrom(req))
  }

  /** In-place, legal ONLY while `valid_from` is still in the future — 409 `DatedRowStarted` otherwise. */
  @RequirePermission('org.commercial_contract.update')
  @Put(':id')
  async update(
    @Param('id') id: string,
    @Body(zodBody(updateCommercialContractSchema)) body: UpdateCommercialContractInput,
    @Req() req: HttpRequest,
  ): Promise<CommercialContractRow> {
    return await notFoundOn404(() => createCommercialContractService().update(id, body, writeContextFrom(req)))
  }

  @RequirePermission('org.commercial_contract.update')
  @Post(':id/successor')
  async successor(
    @Param('id') id: string,
    @Body(zodBody(commercialContractSuccessorSchema)) body: CommercialContractSuccessorInput,
    @Req() req: HttpRequest,
  ): Promise<ContractSuccession> {
    return await notFoundOn404(() =>
      createCommercialContractService().createSuccessor(id, body, writeContextFrom(req)),
    )
  }
}
