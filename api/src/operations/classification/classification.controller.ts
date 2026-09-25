import { Body, Controller, Get, HttpCode, NotFoundException, Param, Post, Query, Req } from '@nestjs/common'
import {
  classificationDayQuerySchema,
  classificationCoverageQuerySchema,
  classificationRequestListQuerySchema,
  classificationSummaryQuerySchema,
  decideMidnightPhInputSchema,
  enqueueClassificationRequestQuerySchema,
  personDayQuerySchema,
  reclassifyInputSchema,
  runClassificationQuerySchema,
  type ClassificationDayQuery,
  type ClassificationDayResponse,
  type ClassificationCoverageQuery,
  type ClassificationCoverageResponse,
  type ClassificationRunRow,
  type ClassificationRequestListQuery,
  type ClassificationRequestListResponse,
  type ClassificationRequestRow,
  type ClassificationSummaryQuery,
  type ClassificationSummaryResponse,
  type DecideMidnightPhInput,
  type DecideMidnightPhResponse,
  type EnqueueClassificationRequestQuery,
  type PersonDayQuery,
  type PersonDayResponse,
  type ReclassifyInput,
  type ReclassifyResponse,
  type RunClassificationQuery,
  type RunClassificationResponse,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import type { WriteContext } from '../../platform/db/repository.js'
import {
  createClassificationDayService,
  readClassificationCoverageForScope,
  createClassificationPersonDayService,
  createClassificationRunner,
  createClassificationRunsQueryService,
  createClassificationSummaryService,
  createMidnightPhDecisionService,
  type MidnightPhDecisionWriteContext,
} from './index.js'
import { publishClassificationRunEvent } from './run-events.js'
import { createClassificationRequestService } from './requests.query.js'

/**
 * `/api/classification` — the phase-4 spec §4 surface (P4-T10).
 *
 * TEN routes, each gated by one of the module's two permissions (spec §7):
 *
 *   · `POST /run`                    — asynchronous in shape, synchronous in this phase:
 *                                      it returns the strict `{run_id}` and publishes
 *                                      progress (including the persisted `locked_skipped`)
 *                                      on the phase-0 `/events` transport. `classification.run.execute`.
 *   · `POST /reclassify`             — the synchronous single-record path (< 300 ms, spec §4);
 *                                      the same runner `PUT /attendance/{id}` reaches in-process
 *                                      through the write hook (P4-FIX-12a). `classification.run.execute`.
 *   · `GET /summary`                 — the server-side totals over the full scope (INV-9). `classification.run.execute`.
 *   · `GET /coverage`                — live-date completeness and gaps for one department or contract. `classification.run.execute`.
 *   · `GET /day?record=`             — one record's day row, its trace and its open classification refs. `classification.run.execute`.
 *   · `GET /person-day?person=&date=|period=` — the current person-day rows (PD-347). `classification.run.execute`.
 *   · `GET /runs/{runId}`            — one run with its halts and counters. `classification.run.execute`.
 *   · `GET /requests`               — the durable import/manual queue, newest first. `classification.run.execute`.
 *   · `POST /requests`              — a manual scope × month request. `classification.run.execute`.
 *   · `POST /midnight-ph/{item}/decide` — reason-mandatory, sensitive, audited. `classification.midnight_ph.decide`.
 *
 * A FRESH SERVICE PER REQUEST, the attendance modules' own precedent: `createTestApp()`
 * compiles the whole `AppModule` for every HTTP spec, so a factory resolved at
 * construction time takes every one of them down at bootstrap if it is unfinished.
 */
@Controller('classification')
export class ClassificationController {
  @RequirePermission('classification.run.execute')
  @Post('run')
  @HttpCode(200) // spec §4: the POST opens a run and returns `{run_id}` — an existing-resource-style 200, not Nest's 201.
  async run(
    @Query(zodBody(runClassificationQuerySchema)) query: RunClassificationQuery,
    @Req() request: HttpRequest,
  ): Promise<RunClassificationResponse> {
    const scope = requestScope(request)
    const ctx = writeContextFor(request)

    // Published BEFORE the runner executes, so a subscriber still sees progress when a
    // later halt or defect stops the run — the bounded SSE contract cannot depend on a
    // successful finish. The payload lives in `run-events.ts`, shared with the
    // rule-activation hook so the two producers cannot drift (P4-FIX-12b).
    publishClassificationRunEvent({
      phase: 'started',
      scopeKind: query.scope,
      scopeRef: query.ref,
      period: query.period,
    })

    const result = await createClassificationRunner().run(query, ctx)

    // The persisted run row is the summary source: `locked_skipped` and the halts are
    // run-row facts (0404, P4-FIX-05), never re-derived here.
    const run = await createClassificationRunsQueryService().get(scope, result.run_id)
    publishClassificationRunEvent({ phase: 'completed', runId: result.run_id, summary: run })

    return result
  }

  @RequirePermission('classification.run.execute')
  @Post('reclassify')
  @HttpCode(200) // spec §4: synchronous, returns the row + trace, not Nest's 201 for a POST.
  async reclassify(
    @Body(zodBody(reclassifyInputSchema)) body: ReclassifyInput,
    @Req() request: HttpRequest,
  ): Promise<ReclassifyResponse> {
    // The same in-process path the attendance write hook drives; a caller reaching this
    // route directly gets the halt/409 envelope `reclassify()` already answers with.
    return createClassificationRunner().reclassify(
      body.attendance_record_id,
      writeContextFor(request),
    )
  }

  @RequirePermission('classification.run.execute')
  @Get('coverage')
  async coverage(
    @Query(zodBody(classificationCoverageQuerySchema)) query: ClassificationCoverageQuery,
    @Req() request: HttpRequest,
  ): Promise<ClassificationCoverageResponse> {
    return readClassificationCoverageForScope(requestScope(request), query)
  }

  @RequirePermission('classification.run.execute')
  @Get('summary')
  async summary(
    @Query(zodBody(classificationSummaryQuerySchema)) query: ClassificationSummaryQuery,
    @Req() request: HttpRequest,
  ): Promise<ClassificationSummaryResponse> {
    return createClassificationSummaryService().summary(requestScope(request), query)
  }

  @RequirePermission('classification.run.execute')
  @Get('day')
  async day(
    @Query(zodBody(classificationDayQuerySchema)) query: ClassificationDayQuery,
    @Req() request: HttpRequest,
  ): Promise<ClassificationDayResponse> {
    try {
      return await createClassificationDayService().day(requestScope(request), query.record)
    } catch (error) {
      // A record in another entity is the SAME does-not-exist a missing id is (the scoped
      // read finds no row for either). Never a 403.
      if (error instanceof Error && error.message.includes('does not exist')) {
        throw new NotFoundException(error.message)
      }
      throw error
    }
  }

  @RequirePermission('classification.run.execute')
  @Get('person-day')
  async personDay(
    @Query(zodBody(personDayQuerySchema)) query: PersonDayQuery,
    @Req() request: HttpRequest,
  ): Promise<PersonDayResponse> {
    return createClassificationPersonDayService().personDay(requestScope(request), query)
  }

  @RequirePermission('classification.run.execute')
  @Get('runs/:runId')
  async runById(
    @Param('runId') runId: string,
    @Req() request: HttpRequest,
  ): Promise<ClassificationRunRow> {
    try {
      return await createClassificationRunsQueryService().get(requestScope(request), runId)
    } catch (error) {
      // A run in another entity is the SAME does-not-exist a missing id is (the scoped
      // read finds no row for either). Never a 403.
      if (error instanceof Error && error.message.includes('does not exist')) {
        throw new NotFoundException(error.message)
      }
      throw error
    }
  }

  @RequirePermission('classification.run.execute')
  @Get('requests')
  async requests(
    @Query(zodBody(classificationRequestListQuerySchema)) query: ClassificationRequestListQuery,
    @Req() request: HttpRequest,
  ): Promise<ClassificationRequestListResponse> {
    return createClassificationRequestService().list(requestScope(request), query)
  }

  @RequirePermission('classification.run.execute')
  @Post('requests')
  @HttpCode(200)
  async enqueueRequest(
    @Query(zodBody(enqueueClassificationRequestQuerySchema)) query: EnqueueClassificationRequestQuery,
    @Req() request: HttpRequest,
  ): Promise<ClassificationRequestRow> {
    return createClassificationRequestService().enqueueManual(requestScope(request), query)
  }

  @RequirePermission('classification.midnight_ph.decide')
  @Post('midnight-ph/:queueItemId/decide')
  @HttpCode(200)
  async decide(
    @Param('queueItemId') queueItemId: string,
    @Body(zodBody(decideMidnightPhInputSchema)) body: DecideMidnightPhInput,
    @Req() request: HttpRequest,
  ): Promise<DecideMidnightPhResponse> {
    const scope = requestScope(request)
    const ctx: MidnightPhDecisionWriteContext = {
      ...writeContextFor(request),
      legalEntityId: scope.principal.legalEntityId,
    }
    try {
      return await createMidnightPhDecisionService().decide(queueItemId, body, ctx)
    } catch (error) {
      if (error instanceof Error && error.message.includes('does not exist')) {
        throw new NotFoundException(error.message)
      }
      throw error
    }
  }
}

/** The `WriteContext` every write uses, from the request's own session and request id. */
function writeContextFor(request: HttpRequest): WriteContext & { legalEntityId: string } {
  const scope = requestScope(request)
  return {
    actorId: scope.principal.userAccountId,
    actorRole: scope.principal.roles[0] ?? '',
    realm: scope.principal.realm,
    requestId: request.requestId,
    ip: request.ip,
    legalEntityId: scope.principal.legalEntityId,
  }
}
