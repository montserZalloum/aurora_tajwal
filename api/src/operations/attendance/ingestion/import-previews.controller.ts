import {
  Body,
  Controller,
  HttpCode,
  Param,
  Post,
  Req,
  UploadedFile as FilePart,
  UseInterceptors,
} from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import {
  createImportPreviewSchema,
  type CreateImportPreviewInput,
  type ImportPreviewRow,
  type ImportResult,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../../platform/http/http-request.js'
import { RequirePermission } from '../../../platform/http/permission.guard.js'
import { requestScope } from '../../../platform/http/session.guard.js'
import { zodBody } from '../../../platform/http/validation.pipe.js'
import { createImportTemplateService } from './import-template.service.js'
import { multipartPart, notFoundOn404, writeContextFrom, type MultipartPart } from './import-support.js'

@Controller('import-previews')
export class ImportPreviewsController {
  private service() {
    return createImportTemplateService()
  }

  @RequirePermission('attendance.import.run')
  @Post()
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file'))
  async create(
    @Body(zodBody(createImportPreviewSchema)) body: CreateImportPreviewInput,
    @FilePart() file: MultipartPart | undefined,
    @Req() request: HttpRequest,
  ): Promise<ImportPreviewRow> {
    const scope = requestScope(request)
    try {
      return await this.service().preview(
        body,
        multipartPart(file),
        writeContextFrom(request),
        scope.principal.legalEntityId,
      )
    } catch (error) {
      notFoundOn404(error)
    }
  }

  @RequirePermission('attendance.import.run')
  @Post(':id/confirm')
  @HttpCode(200)
  async confirm(@Param('id') id: string, @Req() request: HttpRequest): Promise<ImportResult> {
    const scope = requestScope(request)
    try {
      return await this.service().confirm(id, writeContextFrom(request), scope.principal.legalEntityId)
    } catch (error) {
      notFoundOn404(error)
    }
  }
}
