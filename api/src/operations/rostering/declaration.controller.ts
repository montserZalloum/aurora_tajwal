import { Body, Controller, Get, Param, Post, Put, Query, Req } from '@nestjs/common'
import {
  importDeclarationSchema,
  putDeclarationMappingSchema,
  pageQuerySchema,
  type DeclarationImportPreview,
  type DeclarationRow,
  type ImportDeclarationInput,
  type PutDeclarationMappingInput,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { pageOf, type ListResponse } from '../../platform/http/pagination.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import { notFoundOn404, writeContextFrom } from './declaration-support.js'
import { createDeclarationService } from './index.js'

/**
 * `POST /client-roster-declarations/import` · `GET /client-roster-declarations` ·
 * `PUT /client-roster-declarations/{id}/mapping` (spec §4, PD-77 — bound to the Zod
 * contract, not to §4's prose table).
 *
 * THE PREVIEW-BEFORE-BULK LAW (CONVENTIONS §4). `import` always parses and returns the
 * diff and the unmapped codes; a second call with `?confirm=true` is the one that
 * writes — a bulk endpoint that only says "ok" is a defect in this repository.
 */
@Controller('client-roster-declarations')
export class DeclarationController {
  @RequirePermission('rostering.declaration.import')
  @Post('import')
  async import(
    @Body(zodBody(importDeclarationSchema)) body: ImportDeclarationInput,
    @Query('confirm') confirm: string | undefined,
    @Req() request: HttpRequest,
  ): Promise<DeclarationImportPreview> {
    return await createDeclarationService().import(body, confirm === 'true', writeContextFrom(request))
  }

  @RequirePermission('rostering.declaration.read')
  @Get()
  async list(
    @Query() query: Record<string, string>,
    @Req() request: HttpRequest,
  ): Promise<ListResponse<DeclarationRow>> {
    const { limit, offset } = pageOf(pageQuerySchema.parse(query))
    const result = await createDeclarationService().list(requestScope(request), {
      department: query['department'],
      period: query['period'],
      contract: query['contract'],
      limit: String(limit),
      offset: String(offset),
    })
    return { rows: result.rows, total_row_count: result.total_row_count, totals: result.totals }
  }

  /** الترجمة سياسة (س62): a code is mapped only by a human, through this route. */
  @RequirePermission('rostering.declaration.set_mapping')
  @Put(':id/mapping')
  async setMapping(
    @Param('id') id: string,
    @Body(zodBody(putDeclarationMappingSchema)) body: PutDeclarationMappingInput,
    @Req() request: HttpRequest,
  ): Promise<DeclarationRow> {
    return await notFoundOn404(() =>
      createDeclarationService().setMapping(id, body.mapped_pattern_id, writeContextFrom(request)),
    )
  }
}
