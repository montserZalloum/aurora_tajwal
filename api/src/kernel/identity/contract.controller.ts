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
  correctContractDeviceWorkCodeSchema,
  createContractSchema,
  setPrimaryContractSchema,
  contractListQuerySchema,
  exemptConflictListQuerySchema,
  personContractListQuerySchema,
  employmentContractWorkPackageOptionsQuerySchema,
  type AmendContractInput,
  type CloseContractInput,
  type CorrectContractDeviceWorkCodeInput,
  type CreateContractInput,
  type EmploymentContractRow,
  type ExemptConflictListResponse,
  type SetPrimaryContractInput,
  type EmploymentContractWorkPackageOptionsResponse,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { pageOf, type ListResponse } from '../../platform/http/pagination.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { today } from '../../platform/time.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import { listExemptConflicts } from './exempt-conflicts.js'
import { listContractWorkPackageOptions } from './work-package-options.js'
import {
  createContractService,
  type ContractAmendResult,
  type ContractRateCorrectionResult,
  type ContractDeviceWorkCodeCorrectionResult,
  type ContractDeviceWorkCodeHistoryEntry,
  type ContractWriteResult,
} from './index.js'

/**
 * The employment-contract routes of spec §4, in three controllers because the resource
 * appears under three nouns and each of them is a different question:
 *
 *   `/persons/{id}/contracts`                         — the man's own file (E-2, E-3).
 *   `/contracts/{id}/amend|close|set-primary`          — the dated lifecycle verbs.
 *   `/contracts/{id}/device-work-code/correct`         — an audited same-row correction
 *                                                        limited to the device work code;
 *                                                        dates and pay terms stay intact.
 *   `/sites/{s}/departments/{d}/contracts`             — the org side: a department's
 *                                                        live headcount (A3, gate.md).
 *
 * Every call resolves `createContractService()` per REQUEST rather than at construction
 * time, for `person.controller.ts`'s own reason: sibling factories in this module are
 * landing concurrently, and an unfinished one resolved at bootstrap would take the whole
 * router down.
 *
 * There is deliberately NO general `PUT /contracts/{id}` and no `PATCH`. A deviation from
 * a contract's rate is an `override` with a reason and an approver; ordinary changes use
 * `amend` — dated, close plus successor — and N-6's explicit flag enables only a first-day
 * pay-rate correction on the same row while the period remains open.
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
   * A scoped read of person-identifying data, unaudited under PD-620.
   */
  @RequirePermission('identity.contract.read')
  @Get(':id/contracts')
  async forPerson(
    @Param('id') personId: string,
    @Query() query: Record<string, string>,
    @Req() request: HttpRequest,
  ): Promise<ListResponse<EmploymentContractRow>> {
    const parsed = zodBody(personContractListQuerySchema).transform(query, { type: 'query' })
    return createContractService().forPersonPage(
      personId,
      parsed.as_of,
      requestScope(request),
      pageOf(parsed),
    )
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
   * `GET /contracts/exempt-conflicts?on=` — PD-673 R9 / study §12.0b **Detect**: every
   * contract whose person is flagged exempt while the dated predicate fails.
   *
   * It sits under `/contracts` rather than under a person because the unit is the
   * CONTRACT: HR's remediation (§12.0b) is «clear the flag, or move these contracts to
   * monthly fixed pay», and a per-person screen would hide the second half.
   *
   * `identity.contract.read` is the EXISTING HR read permission — this is a read of the
   * employment contracts an HR officer already reads, not a new capability, and no
   * permission or role was added for it.
   *
   * `on` is the date the predicate is evaluated on (§12.0: the resolved policy is dated,
   * so the answer without a date is not an answer). Defaults to today.
   */
  @RequirePermission('identity.contract.read')
  @Get('exempt-conflicts')
  async exemptConflicts(
    @Query() query: Record<string, string>,
    @Req() request: HttpRequest,
  ): Promise<ExemptConflictListResponse> {
    const parsed = zodBody(exemptConflictListQuerySchema).transform(query, { type: 'query' })
    const on = parsed.on ?? today()
    const rows = await listExemptConflicts(requestScope(request), on)
    return { on, rows, total_row_count: rows.length }
  }

  /**
   * `POST /contracts/{id}/amend` — ordinary amendments close plus successor (A8, FR-EMP-6).
   * The explicit N-6 option corrects only the pay rate from the original first day. A date
   * and reason are mandatory in both modes (§7, `identity.contract.amend` is sensitive).
   */
  @RequirePermission('identity.contract.amend')
  @Post(':id/amend')
  async amend(
    @Param('id') contractId: string,
    @Body(zodBody(amendContractSchema)) body: AmendContractInput,
    @Req() request: HttpRequest,
  ): Promise<ContractAmendResult | ContractRateCorrectionResult> {
    try {
      const service = createContractService()
      if (body.correction_from_start) {
        return await service.correctRateFromStart(contractId, body as AmendContractInput & { correction_from_start: true }, requestScope(request))
      }
      return await service.amend(contractId, body, requestScope(request))
    } catch (error) {
      notFound(error)
    }
  }

  /** Correct the device work code on this row, retaining its dates and pay terms. */
  @RequirePermission('identity.contract.amend')
  @Post(':id/device-work-code/correct')
  async correctDeviceWorkCode(
    @Param('id') contractId: string,
    @Body(zodBody(correctContractDeviceWorkCodeSchema)) body: CorrectContractDeviceWorkCodeInput,
    @Req() request: HttpRequest,
  ): Promise<ContractDeviceWorkCodeCorrectionResult> {
    try {
      return await createContractService().correctDeviceWorkCode(contractId, body, requestScope(request))
    } catch (error) {
      notFound(error)
    }
  }

  /** Readable history for audited device-code corrections on one scoped contract. */
  @RequirePermission('identity.contract.read')
  @Get(':id/device-work-code-history')
  async deviceWorkCodeHistory(
    @Param('id') contractId: string,
    @Req() request: HttpRequest,
  ): Promise<{ rows: ContractDeviceWorkCodeHistoryEntry[] }> {
    try {
      const rows = await createContractService().deviceWorkCodeHistory(contractId, requestScope(request))
      return { rows }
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

/** A narrow, date-aware E-3 picker read; it never exposes budgets or the full org package row. */
@Controller('employment-contracts')
export class EmploymentContractWorkPackageOptionsController {
  @RequirePermission('identity.contract.create', 'identity.contract.amend')
  @Get('work-package-options')
  async workPackageOptions(
    @Query() query: Record<string, string>,
    @Req() request: HttpRequest,
  ): Promise<EmploymentContractWorkPackageOptionsResponse> {
    const parsed = zodBody(employmentContractWorkPackageOptionsQuerySchema).transform(query, { type: 'query' })
    return listContractWorkPackageOptions(parsed.site_id, parsed.effective_from, requestScope(request))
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
    const parsed = zodBody(contractListQuerySchema).transform(query, { type: 'query' })
    const result = await createContractService().list(
      {
        site_id: siteId,
        department_id: departmentId,
        as_of: parsed.as_of,
        limit: parsed.limit,
        offset: (parsed.page - 1) * parsed.limit,
      },
      requestScope(request),
    )
    return { rows: result.rows, total_row_count: result.total_row_count, totals: {} }
  }
}
