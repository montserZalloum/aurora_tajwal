import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common'
import {
  amendContractSchema,
  closeContractSchema,
  createContractSchema,
  setPrimaryContractSchema,
  pageQuerySchema,
  type AmendContractInput,
  type CloseContractInput,
  type CreateContractInput,
  type EmploymentContractRow,
  type SetPrimaryContractInput,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { pageOf, stringParam, type ListResponse } from '../../platform/http/pagination.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import { createContractService, type ContractAmendResult, type ContractWriteResult } from './index.js'

/**
 * The employment-contract routes of spec §4, in three controllers because the resource
 * appears under three nouns and each of them is a different question:
 *
 *   `/persons/{id}/contracts`                         — the man's own file (E-2, E-3).
 *   `/contracts/{id}/amend|close|set-primary`          — the dated verbs, and the ONLY
 *                                                        ways a contract may change.
 *   `/sites/{s}/departments/{d}/contracts`             — the org side: a department's
 *                                                        live headcount (A3, gate.md).
 *
 * Every call resolves `createContractService()` per REQUEST rather than at construction
 * time, for `person.controller.ts`'s own reason: sibling factories in this module are
 * landing concurrently, and an unfinished one resolved at bootstrap would take the whole
 * router down.
 *
 * There is deliberately NO `PUT /contracts/{id}` and no `PATCH`. A deviation from a
 * contract's rate is an `override` with a reason and an approver, and a rate CHANGE is
 * `amend` — dated, close plus successor. The absence of the verb is the refusal (A9, س59).
 */

function notFound(error: unknown): never {
  if (error instanceof Error && error.message.includes('does not exist')) {
    throw new NotFoundException(error.message)
  }
  throw error
}

@Controller('persons')
export class PersonContractController {
  /**
   * `GET /persons/{id}/contracts?as_of=` — every contract live on the date with its site,
   * department, title, grade, attendance type, rates, OT eligibility and contract tags
   * joined from `tag_membership` at query time (PD-33). `as_of` defaults to today.
   *
   * A read of person-identifying data, and therefore audited inside the service (§2.7),
   * where the ids it names are exactly the ids this response returns.
   */
  @RequirePermission('identity.contract.read')
  @Get(':id/contracts')
  async forPerson(
    @Param('id') personId: string,
    @Query() query: Record<string, string>,
    @Req() request: HttpRequest,
  ): Promise<ListResponse<EmploymentContractRow>> {
    const rows = await createContractService().forPerson(
      personId,
      stringParam(query, 'as_of'),
      requestScope(request),
    )
    // CONVENTIONS §4: every list carries `{ rows, total_row_count, totals }` — the count
    // over the whole filtered set, which for one man's file is the whole of it.
    return { rows, total_row_count: rows.length, totals: {} }
  }

  /**
   * Many concurrent contracts per person is the NORMAL case (FR-EMP-2). A cross-site or
   * cross-title overlap comes back in `warnings[]` and never blocks the save; only the
   * same (site, department, title) overlap is refused, with a 409 naming the other row.
   */
  @RequirePermission('identity.contract.create')
  @Post(':id/contracts')
  async create(
    @Param('id') personId: string,
    @Body(zodBody(createContractSchema)) body: CreateContractInput,
    @Req() request: HttpRequest,
  ): Promise<ContractWriteResult> {
    try {
      return await createContractService().create(personId, body, requestScope(request))
    } catch (error) {
      notFound(error)
    }
  }
}

@Controller('contracts')
export class ContractController {
  /**
   * `POST /contracts/{id}/amend` — close plus successor in ONE transaction (A8, FR-EMP-6).
   * `effective_from` is the FIRST DAY AT THE NEW value, so an undated amendment is a 422
   * naming the field rather than a silent split at today's date, and `reason` is mandatory
   * (§7, `identity.contract.amend` is sensitive).
   */
  @RequirePermission('identity.contract.amend')
  @Post(':id/amend')
  async amend(
    @Param('id') contractId: string,
    @Body(zodBody(amendContractSchema)) body: AmendContractInput,
    @Req() request: HttpRequest,
  ): Promise<ContractAmendResult> {
    try {
      return await createContractService().amend(contractId, body, requestScope(request))
    } catch (error) {
      notFound(error)
    }
  }

  /** `effective_to` is the first day the contract is NOT live — `[from, to)` (PD-39). */
  @RequirePermission('identity.contract.close')
  @Post(':id/close')
  async close(
    @Param('id') contractId: string,
    @Body(zodBody(closeContractSchema)) body: CloseContractInput,
    @Req() request: HttpRequest,
  ): Promise<EmploymentContractRow> {
    try {
      return await createContractService().close(contractId, body, requestScope(request))
    } catch (error) {
      notFound(error)
    }
  }

  @RequirePermission('identity.contract.set_primary')
  @Post(':id/set-primary')
  async setPrimary(
    @Param('id') contractId: string,
    @Body(zodBody(setPrimaryContractSchema)) body: SetPrimaryContractInput,
    @Req() request: HttpRequest,
  ): Promise<EmploymentContractRow> {
    try {
      return await createContractService().setPrimary(contractId, body, requestScope(request))
    } catch (error) {
      notFound(error)
    }
  }
}

/**
 * `GET /sites/{site}/departments/{department}/contracts?as_of=` — the path `gate.md` names
 * for A3. A department's list is its own headcount; the site's list is both of زيد's rows
 * and still ONE man, which is the sentence the two source sheets could not say between
 * them.
 */
@Controller('sites')
export class SiteContractController {
  @RequirePermission('identity.contract.read')
  @Get(':siteId/departments/:departmentId/contracts')
  async forDepartment(
    @Param('siteId') siteId: string,
    @Param('departmentId') departmentId: string,
    @Query() query: Record<string, string>,
    @Req() request: HttpRequest,
  ): Promise<ListResponse<EmploymentContractRow>> {
    const { limit, offset } = pageOf(pageQuerySchema.parse(query))
    const result = await createContractService().list(
      {
        site_id: siteId,
        department_id: departmentId,
        as_of: stringParam(query, 'as_of'),
        limit,
        offset,
      },
      requestScope(request),
    )
    return { rows: result.rows, total_row_count: result.total_row_count, totals: {} }
  }
}
