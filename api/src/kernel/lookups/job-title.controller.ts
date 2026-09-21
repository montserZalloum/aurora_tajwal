import { Body, Controller, Get, Param, Post, Put, Query, Req } from '@nestjs/common'
import {
  archiveLookupSchema,
  createGradeSchema,
  createJobTitleGradeRateSchema,
  createJobTitleSchema,
  gradeListQuerySchema,
  jobTitleListQuerySchema,
  rateListQuerySchema,
  updateJobTitleSchema,
  type ArchiveLookupInput,
  type CreateGradeInput,
  type CreateJobTitleGradeRateInput,
  type CreateJobTitleInput,
  type GradeRow,
  type JobTitleGradeRateRow,
  type JobTitleRow,
  type UpdateJobTitleInput,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { pageOf, type ListResponse } from '../../platform/http/pagination.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import { notFoundOn404, writeContextFrom } from '../org/support.js'
import { createDefaultRateService, createJobTitleService, type DefaultRateSuccession } from './index.js'

/**
 * `GET|POST /job-titles` · `GET|PUT /job-titles/{id}` · `GET|POST /job-titles/{id}/grades` ·
 * `GET|POST /job-titles/{id}/rates?as_of=` — A-5 over HTTP (spec §4, FR-EMP-6).
 *
 * Missing until P1-FIX-22, alongside the six lookups; see `lookups.controller.ts` for how
 * the whole module's HTTP surface came to be absent behind a green gate.
 *
 * The rates are DEFAULTS and this file is where that has to stay true. They prefill a new
 * contract's form and nothing else — «ممكن ميكانيكي يكون فيه أربعة ريتات», the contract's
 * own `pay_rate` is authoritative, and `gates/p1/title-rate-not-in-money-path.spec.ts`
 * scans `api/src/money/**` and `api/src/operations/**` for any reference to
 * `job_title_grade_rate` and fails on one. Nothing here may become a read that a pay or a
 * billing path can reach.
 */
@Controller('job-titles')
export class JobTitleController {
  @RequirePermission('lookups.job_title.read')
  @Get()
  async list(@Query() query: Record<string, string>): Promise<ListResponse<JobTitleRow>> {
    const parsed = zodBody(jobTitleListQuerySchema).transform(query, { type: 'query' })
    return createJobTitleService().listPage(
      {
        includeArchived: parsed.include_archived === 'true',
        billingOnly: parsed.billing_only === 'true',
        q: parsed.q,
      },
      pageOf(parsed),
    )
  }

  @RequirePermission('lookups.job_title.read')
  @Get(':id')
  async get(@Param('id') id: string): Promise<JobTitleRow> {
    return await notFoundOn404(() => createJobTitleService().get(id))
  }

  @RequirePermission('lookups.job_title.create')
  @Post()
  async create(
    @Body(zodBody(createJobTitleSchema)) body: CreateJobTitleInput,
    @Req() request: HttpRequest,
  ): Promise<JobTitleRow> {
    return await createJobTitleService().create(body, writeContextFrom(request))
  }

  @RequirePermission('lookups.job_title.update')
  @Put(':id')
  async update(
    @Param('id') id: string,
    @Body(zodBody(updateJobTitleSchema)) body: UpdateJobTitleInput,
    @Req() request: HttpRequest,
  ): Promise<JobTitleRow> {
    return await notFoundOn404(() =>
      createJobTitleService().update(id, body, writeContextFrom(request)),
    )
  }

  /** «تدريب التعبئة» is a job title and stays one (A7, FR-EMP-14): archive, never delete. */
  @RequirePermission('lookups.job_title.update')
  @Post(':id/archive')
  async archive(
    @Param('id') id: string,
    @Body(zodBody(archiveLookupSchema)) body: ArchiveLookupInput,
    @Req() request: HttpRequest,
  ): Promise<JobTitleRow> {
    return await notFoundOn404(() =>
      createJobTitleService().archive(
        id,
        body,
        writeContextFrom(request, body.reason ?? undefined),
      ),
    )
  }

  /**
   * The way back from `archive`, under the SAME permission — the authority that may
   * archive a title may restore it (the rule A-13's `reactivate` states for accounts).
   * Clears `archived_at`; the audit trail records an `activate`.
   */
  @RequirePermission('lookups.job_title.update')
  @Post(':id/unarchive')
  async unarchive(
    @Param('id') id: string,
    @Body(zodBody(archiveLookupSchema)) body: ArchiveLookupInput,
    @Req() request: HttpRequest,
  ): Promise<JobTitleRow> {
    return await notFoundOn404(() =>
      createJobTitleService().unarchive(
        id,
        body,
        writeContextFrom(request, body.reason ?? undefined),
      ),
    )
  }

  @RequirePermission('lookups.job_title.read')
  @Get(':id/grades')
  async grades(
    @Param('id') id: string,
    @Query() query: Record<string, string>,
  ): Promise<ListResponse<GradeRow>> {
    const parsed = zodBody(gradeListQuerySchema).transform(query, { type: 'query' })
    return createJobTitleService().gradesPage(
      id,
      { includeArchived: parsed.include_archived === 'true', q: parsed.q },
      pageOf(parsed),
    )
  }

  /** A grade belongs to a TITLE (0102): «A» under two titles is two rows, not one shared. */
  @RequirePermission('lookups.job_title.create')
  @Post(':id/grades')
  async createGrade(
    @Param('id') id: string,
    @Body(zodBody(createGradeSchema)) body: CreateGradeInput,
    @Req() request: HttpRequest,
  ): Promise<GradeRow> {
    return await notFoundOn404(() =>
      createJobTitleService().createGrade(id, body, writeContextFrom(request)),
    )
  }

  /**
   * A grade is archived under ITS title: the path names both, and a grade id that lives
   * under another title is a 404 (`assertGradeUnderTitle`), never a write to a row the
   * route did not name. Same permission as the title's own archive — a grade is the
   * title's child row, not a catalogue of its own.
   */
  @RequirePermission('lookups.job_title.update')
  @Post(':id/grades/:gradeId/archive')
  async archiveGrade(
    @Param('id') id: string,
    @Param('gradeId') gradeId: string,
    @Body(zodBody(archiveLookupSchema)) body: ArchiveLookupInput,
    @Req() request: HttpRequest,
  ): Promise<GradeRow> {
    return await notFoundOn404(() =>
      createJobTitleService().archiveGrade(
        id,
        gradeId,
        body,
        writeContextFrom(request, body.reason ?? undefined),
      ),
    )
  }

  @RequirePermission('lookups.job_title.update')
  @Post(':id/grades/:gradeId/unarchive')
  async unarchiveGrade(
    @Param('id') id: string,
    @Param('gradeId') gradeId: string,
    @Body(zodBody(archiveLookupSchema)) body: ArchiveLookupInput,
    @Req() request: HttpRequest,
  ): Promise<GradeRow> {
    return await notFoundOn404(() =>
      createJobTitleService().unarchiveGrade(
        id,
        gradeId,
        body,
        writeContextFrom(request, body.reason ?? undefined),
      ),
    )
  }

  /** `?as_of=` — the A-5 matrix as of a date. Absent means today in Asia/Amman. */
  @RequirePermission('lookups.job_title_rate.read')
  @Get(':id/rates')
  async rates(
    @Param('id') id: string,
    @Query() query: Record<string, string>,
  ): Promise<ListResponse<JobTitleGradeRateRow>> {
    const parsed = zodBody(rateListQuerySchema).transform(query, { type: 'query' })
    return createDefaultRateService().listPage({
      jobTitleId: id,
      ...(parsed.as_of === undefined ? {} : { asOf: parsed.as_of }),
    }, pageOf(parsed))
  }

  /**
   * A new default rate CLOSES the one it supersedes and opens a successor, which is why the
   * response is a succession and not a row: FR-EMP-6's «effective-dated changes» is the
   * same half-open convention every dated table in this schema keeps, and a caller that
   * saw only the new row could not tell whether the old one had been closed or overlapped.
   */
  @RequirePermission('lookups.job_title_rate.create')
  @Post(':id/rates')
  async createRate(
    @Param('id') id: string,
    @Body(zodBody(createJobTitleGradeRateSchema)) body: CreateJobTitleGradeRateInput,
    @Req() request: HttpRequest,
  ): Promise<DefaultRateSuccession> {
    return await notFoundOn404(() =>
      createDefaultRateService().create(id, body, writeContextFrom(request)),
    )
  }
}
