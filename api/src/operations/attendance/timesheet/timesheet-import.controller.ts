import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Req,
  UploadedFile as FilePart,
  UseInterceptors,
} from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import {
  mapTimesheetImportSchema,
  uploadTimesheetImportSchema,
  type MapTimesheetImportInput,
  type TimesheetImportHeader,
  type TimesheetImportPreview,
  type TimesheetImportResult,
  type UploadTimesheetImportInput,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../../platform/http/http-request.js'
import { RequirePermission } from '../../../platform/http/permission.guard.js'
import { requestScope } from '../../../platform/http/session.guard.js'
import { zodBody } from '../../../platform/http/validation.pipe.js'
import { multipartPart, notFoundOn404, writeContextFrom, type MultipartPart } from '../ingestion/import-support.js'
import { createTimesheetImportService } from './timesheet-import.service.js'

@Controller('attendance/timesheet-imports')
export class TimesheetImportsController {
  @RequirePermission('attendance.attendance_record.manage')
  @Post()
  @UseInterceptors(FileInterceptor('file'))
  async upload(
    @Body(zodBody(uploadTimesheetImportSchema)) body: UploadTimesheetImportInput,
    @FilePart() file: MultipartPart | undefined,
    @Req() request: HttpRequest,
  ): Promise<TimesheetImportHeader> {
    const scope = requestScope(request)
    try {
      return await createTimesheetImportService().upload(body, multipartPart(file), writeContextFrom(request), scope)
    } catch (error) {
      notFoundOn404(error)
    }
  }

  @RequirePermission('attendance.attendance_record.manage')
  @Put(':id/preview')
  @HttpCode(200)
  async preview(
    @Param('id') id: string,
    @Body(zodBody(mapTimesheetImportSchema)) body: MapTimesheetImportInput,
    @Req() request: HttpRequest,
  ): Promise<TimesheetImportPreview> {
    try {
      return await createTimesheetImportService().preview(id, body, requestScope(request))
    } catch (error) {
      notFoundOn404(error)
    }
  }

  @RequirePermission('attendance.attendance_record.manage')
  @Get(':id')
  async result(@Param('id') id: string, @Req() request: HttpRequest): Promise<TimesheetImportResult> {
    try {
      return await createTimesheetImportService().result(id, requestScope(request).principal.legalEntityId)
    } catch (error) {
      notFoundOn404(error)
    }
  }

  @RequirePermission('attendance.attendance_record.manage')
  @Post(':id/confirm')
  @HttpCode(200)
  async confirm(@Param('id') id: string, @Req() request: HttpRequest): Promise<TimesheetImportResult> {
    const scope = requestScope(request)
    try {
      return await createTimesheetImportService().confirm(id, writeContextFrom(request), scope)
    } catch (error) {
      notFoundOn404(error)
    }
  }
}
