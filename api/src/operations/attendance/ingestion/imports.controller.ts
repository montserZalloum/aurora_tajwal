import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  Res,
  UploadedFile as FilePart,
  UseInterceptors,
} from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import {
  createImportSchema,
  listImportsQuerySchema,
  rerunImportSchema,
  type CreateImportInput,
  type ImportBatchListResponse,
  type ImportBatchRow,
  type ImportResult,
  type ImportRerunResult,
  type CleaningReportResponse,
  type ListImportsQuery,
  type RerunImportInput,
} from '@tajwal/contracts'
import type { HttpRequest, HttpResponse } from '../../../platform/http/http-request.js'
import { RequirePermission } from '../../../platform/http/permission.guard.js'
import { requestScope } from '../../../platform/http/session.guard.js'
import { zodBody } from '../../../platform/http/validation.pipe.js'
import { createLocalVolumeObjectStore } from '../../../platform/object-store/index.js'
import { createImportService } from './import.service.js'
import { multipartPart, notFoundOn404, writeContextFrom, type MultipartPart } from './import-support.js'

/**
 * `/api/imports` — `POST /`, `GET /`, `GET /:id`, `GET /:id/cleaning-report` and
 * `POST /:id/rerun` (`spec.md` §2.2, §4; PD-316, PD-317, PD-318).
 *
 * `GET /`, `GET /:id` and `POST /:id/rerun` are P3-T32's — the falsifiers
 * (`import-batch-reads.spec.ts`, `import-rerun.spec.ts`) landed under PD-179, and
 * `attendance-import.module.ts` (`P3-T05`'s own module) is what wires this controller.
 *
 * A fresh `createImportService()` per request rather than one held on the controller, for
 * `onboarding.controller.ts`'s own reason: sibling lanes land sibling factories in this same
 * module concurrently, and resolving one at construction time would let an unfinished
 * factory take the whole router down at bootstrap.
 */
@Controller('imports')
export class ImportsController {
  private service() {
    return createImportService({ objects: createLocalVolumeObjectStore() })
  }

  /** `GET /imports` (PD-317). The console list: `site`/`device`/`status`/`source_kind`
   *  narrow rows AND totals, `from`/`to` are inclusive Asia/Amman calendar dates on
   *  `imported_at`, ordered `imported_at DESC, id DESC`, paged at 50. */
  @RequirePermission('attendance.import.run')
  @Get()
  async list(
    @Query(zodBody(listImportsQuerySchema)) query: ListImportsQuery,
    @Req() request: HttpRequest,
  ): Promise<ImportBatchListResponse> {
    return this.service().list(requestScope(request), query)
  }

  /**
   * Multipart. `spec.md` §2.2: *"a second import of the same file returns the existing
   * batch with `result = duplicate`"* — 200, not 201, and Nest computes 201 for a POST from
   * its own route metadata regardless of what the handler returns
   * (`idempotency.interceptor.ts:32-38`), so the duplicate branch sets the status explicitly.
   */
  @RequirePermission('attendance.import.run')
  @Post()
  @UseInterceptors(FileInterceptor('file'))
  async create(
    @Body(zodBody(createImportSchema)) body: CreateImportInput,
    @FilePart() file: MultipartPart | undefined,
    @Req() request: HttpRequest,
    @Res({ passthrough: true }) response: HttpResponse,
  ): Promise<ImportResult> {
    const scope = requestScope(request)
    const result = await this.service().upload(
      body,
      multipartPart(file),
      writeContextFrom(request),
      scope.principal.legalEntityId,
    )
    if (result.result === 'duplicate') response.status(200)
    return result
  }

  /**
   * `punch.ts`'s `CleaningReportResponse`. Answers 200 for a `completed` batch whose
   * `cleaning_report` is still `'{}'` (cleaning has not run yet, INV-7's blank-vs-zero
   * distinction) rather than refusing — `inv-18`'s own fixture depends on it.
   */
  @RequirePermission('attendance.import.run')
  @Get(':id/cleaning-report')
  async cleaningReport(@Param('id') id: string, @Req() request: HttpRequest): Promise<CleaningReportResponse> {
    try {
      return await this.service().cleaningReport(id, requestScope(request))
    } catch (error) {
      notFoundOn404(error)
    }
  }

  /** `GET /imports/{id}` (PD-317) — the bare batch. Declared after `:id/cleaning-report`
   *  for readability only: Express matches by segment count, so there is no shadowing. */
  @RequirePermission('attendance.import.run')
  @Get(':id')
  async get(@Param('id') id: string, @Req() request: HttpRequest): Promise<ImportBatchRow> {
    try {
      return await this.service().get(id, requestScope(request))
    } catch (error) {
      notFoundOn404(error)
    }
  }

  /** `POST /imports/{id}/rerun` (PD-318). 200, not Nest's POST default 201 — a rerun creates
   *  no resource (`punches.controller.ts`'s `pair` precedent). */
  @RequirePermission('attendance.import.run')
  @Post(':id/rerun')
  @HttpCode(200)
  async rerun(
    @Param('id') id: string,
    @Body(zodBody(rerunImportSchema)) body: RerunImportInput,
    @Req() request: HttpRequest,
  ): Promise<ImportRerunResult> {
    try {
      return await this.service().rerun(id, body, writeContextFrom(request), requestScope(request))
    } catch (error) {
      notFoundOn404(error)
    }
  }
}
