import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
  UploadedFile as FilePart,
  UseInterceptors,
} from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import {
  archiveImportTemplateSchema,
  createImportTemplateSchema,
  inspectImportTemplateSampleSchema,
  listImportTemplatesQuerySchema,
  updateImportTemplateSchema,
  type ArchiveImportTemplateInput,
  type CreateImportTemplateInput,
  type ImportTemplateSampleInspection,
  type ImportTemplateListResponse,
  type ImportTemplateRow,
  type InspectImportTemplateSampleInput,
  type ListImportTemplatesQuery,
  type UpdateImportTemplateInput,
} from '@tajwal/contracts'
import type { HttpRequest, HttpResponse } from '../../../platform/http/http-request.js'
import { RequirePermission } from '../../../platform/http/permission.guard.js'
import { requestScope } from '../../../platform/http/session.guard.js'
import { zodBody } from '../../../platform/http/validation.pipe.js'
import { createImportTemplateService } from './import-template.service.js'
import { multipartPart, notFoundOn404, writeContextFrom, type MultipartPart } from './import-support.js'

@Controller('import-templates')
export class ImportTemplatesController {
  private service() {
    return createImportTemplateService()
  }

  @RequirePermission('attendance.import_template.read')
  @Get()
  async list(
    @Query(zodBody(listImportTemplatesQuerySchema)) query: ListImportTemplatesQuery,
    @Req() request: HttpRequest,
  ): Promise<ImportTemplateListResponse> {
    return this.service().list(requestScope(request), query)
  }

  @RequirePermission('attendance.import_template.read')
  @Get(':id')
  async get(@Param('id') id: string, @Req() request: HttpRequest): Promise<ImportTemplateRow> {
    try {
      return await this.service().get(id, requestScope(request).principal.legalEntityId)
    } catch (error) {
      notFoundOn404(error)
    }
  }

  @RequirePermission('attendance.import_template.manage')
  @Post()
  async create(
    @Body(zodBody(createImportTemplateSchema)) body: CreateImportTemplateInput,
    @Req() request: HttpRequest,
  ): Promise<ImportTemplateRow> {
    const scope = requestScope(request)
    return this.service().create(body, writeContextFrom(request), scope.principal.legalEntityId)
  }

  @RequirePermission('attendance.import_template.manage')
  @Post('inspect-sample')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file'))
  async inspectSample(
    @Body(zodBody(inspectImportTemplateSampleSchema)) body: InspectImportTemplateSampleInput,
    @FilePart() file: MultipartPart | undefined,
    @Req() request: HttpRequest,
  ): Promise<ImportTemplateSampleInspection> {
    const scope = requestScope(request)
    return this.service().inspectSample(body, multipartPart(file), scope.principal.legalEntityId)
  }

  @RequirePermission('attendance.import_template.manage')
  @Patch(':id')
  async update(
    @Param('id') id: string,
    @Body(zodBody(updateImportTemplateSchema)) body: UpdateImportTemplateInput,
    @Req() request: HttpRequest,
  ): Promise<ImportTemplateRow> {
    const scope = requestScope(request)
    try {
      return await this.service().update(id, body, writeContextFrom(request), scope.principal.legalEntityId)
    } catch (error) {
      notFoundOn404(error)
    }
  }

  @RequirePermission('attendance.import_template.manage')
  @Post(':id/archive')
  async archive(
    @Param('id') id: string,
    @Body(zodBody(archiveImportTemplateSchema)) body: ArchiveImportTemplateInput,
    @Req() request: HttpRequest,
  ): Promise<ImportTemplateRow> {
    const scope = requestScope(request)
    try {
      return await this.service().archive(id, body, writeContextFrom(request, body.reason ?? undefined), scope.principal.legalEntityId)
    } catch (error) {
      notFoundOn404(error)
    }
  }

  @RequirePermission('attendance.import_template.read')
  @Get(':id/sample')
  async sample(
    @Param('id') id: string,
    @Req() request: HttpRequest,
    @Res({ passthrough: true }) response: HttpResponse,
  ): Promise<StreamableFile> {
    try {
      const file = await this.service().sample(id, requestScope(request).principal.legalEntityId)
      response.setHeader('X-Content-Type-Options', 'nosniff')
      return new StreamableFile(file.bytes, {
        type: file.contentType,
        disposition: contentDisposition(file.fileName),
        length: file.bytes.byteLength,
      })
    } catch (error) {
      notFoundOn404(error)
    }
  }
}

function contentDisposition(fileName: string): string {
  const ascii = fileName.replaceAll(/[^\u0020-\u007e]/g, '').replaceAll(/["\\]/g, '').trim()
  return `attachment; filename="${ascii || 'attendance-template'}"; filename*=UTF-8''${encodeURIComponent(fileName)}`
}
