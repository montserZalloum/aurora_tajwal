import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Req,
  Res,
  UploadedFile as FilePart,
  UseInterceptors,
} from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import { createImportSchema, type CreateImportInput, type ImportResult, type CleaningReportResponse } from '@tajwal/contracts'
import type { HttpRequest, HttpResponse } from '../../../platform/http/http-request.js'
import { RequirePermission } from '../../../platform/http/permission.guard.js'
import { requestScope } from '../../../platform/http/session.guard.js'
import { zodBody } from '../../../platform/http/validation.pipe.js'
import { createLocalVolumeObjectStore } from '../../../platform/object-store/index.js'
import { createImportService } from './import.service.js'
import { multipartPart, notFoundOn404, writeContextFrom, type MultipartPart } from './import-support.js'

/**
 * `/api/imports` — `POST /` and `GET /:id/cleaning-report` (`spec.md` §2.2, §4).
 *
 * `GET /`, `GET /:id` (the bare batch) and `POST /:id/rerun` are NOT registered here: no
 * spec file on this lane's list asserts any of them (PD-172, and this lane's own brief), and
 * a route with no spec behind it is how a control ends up present, green and dead — the
 * defect five of this wave's own spec headers name explicitly. `attendance-import.module.ts`
 * (`P3-T05`'s own module) is what wires this controller.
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
}
