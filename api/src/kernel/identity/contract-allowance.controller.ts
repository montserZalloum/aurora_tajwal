import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Req,
} from '@nestjs/common'
import {
  amendContractAllowanceSchema,
  createContractAllowanceSchema,
  endContractAllowanceSchema,
  type AmendContractAllowanceInput,
  type ContractAllowanceReadRow,
  type CreateContractAllowanceInput,
  type EndContractAllowanceInput,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import { createContractService, type ContractAllowanceAmendResult } from './index.js'

/**
 * E2E-R02-003 — the recurring allowance routes of E-3, beside the three contract verbs in
 * `contract.controller.ts` and under the same `/contracts/{id}` resource.
 *
 * The AMOUNT of a contract's allowance lives on `contract_allowance` (0513, PD-371) and is
 * priced by T09's calculator; nothing could WRITE one, so the customer's recurring
 * allowance had to be folded into the basic rate (or lost). These four verbs are that
 * missing input path:
 *
 *   GET  /contracts/{id}/allowances                         — the window list (history).
 *   POST /contracts/{id}/allowances                         — add a window.
 *   POST /contracts/{id}/allowances/{allowanceId}/amend     — close + successor (A8/DD-9).
 *   POST /contracts/{id}/allowances/{allowanceId}/end       — end a window (PD-39).
 *
 * `identity.allowance.manage` covers all three writes and `identity.allowance.read` the
 * read; both are decided in `api/test/authz/matrix.ts` and hold the roles E-3's contract
 * write codes hold, because it is the same HR/project-manager act on the same screen.
 *
 * Each write returns the row(s) it produced so E-3 can render the allowance timeline
 * without a second read. `reason` is mandatory (§7, BR-16) and the write is audited
 * against the contract it belongs to.
 */

function notFound(error: unknown): never {
  if (error instanceof Error && error.message.includes('does not exist')) {
    throw new NotFoundException(error.message)
  }
  throw error
}

@Controller('contracts')
export class ContractAllowanceController {
  /** `GET /contracts/{id}/allowances` — every window, ended ones included. */
  @RequirePermission('identity.allowance.read')
  @Get(':id/allowances')
  async list(
    @Param('id') contractId: string,
    @Req() request: HttpRequest,
  ): Promise<{ rows: ContractAllowanceReadRow[]; total_row_count: number }> {
    try {
      const rows = await createContractService().listAllowances(contractId, requestScope(request))
      return { rows, total_row_count: rows.length }
    } catch (error) {
      notFound(error)
    }
  }

  @RequirePermission('identity.allowance.manage')
  @Post(':id/allowances')
  async create(
    @Param('id') contractId: string,
    @Body(zodBody(createContractAllowanceSchema)) body: CreateContractAllowanceInput,
    @Req() request: HttpRequest,
  ): Promise<ContractAllowanceReadRow> {
    try {
      return await createContractService().createAllowance(contractId, body, requestScope(request))
    } catch (error) {
      notFound(error)
    }
  }

  @RequirePermission('identity.allowance.manage')
  @Post(':id/allowances/:allowanceId/amend')
  async amend(
    @Param('id') contractId: string,
    @Param('allowanceId') allowanceId: string,
    @Body(zodBody(amendContractAllowanceSchema)) body: AmendContractAllowanceInput,
    @Req() request: HttpRequest,
  ): Promise<ContractAllowanceAmendResult> {
    try {
      return await createContractService().amendAllowance(
        contractId,
        allowanceId,
        body,
        requestScope(request),
      )
    } catch (error) {
      notFound(error)
    }
  }

  @RequirePermission('identity.allowance.manage')
  @Post(':id/allowances/:allowanceId/end')
  async end(
    @Param('id') contractId: string,
    @Param('allowanceId') allowanceId: string,
    @Body(zodBody(endContractAllowanceSchema)) body: EndContractAllowanceInput,
    @Req() request: HttpRequest,
  ): Promise<ContractAllowanceReadRow> {
    try {
      return await createContractService().endAllowance(
        contractId,
        allowanceId,
        body,
        requestScope(request),
      )
    } catch (error) {
      notFound(error)
    }
  }
}
