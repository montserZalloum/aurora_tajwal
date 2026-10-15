import { Body, Controller, Get, HttpCode, NotFoundException, Param, Post, Query, Req } from '@nestjs/common'
import {
  activationPreviewQuerySchema,
  dryRunStartInputSchema,
  ruleSetActivationSchema,
  ruleSetListQuerySchema,
  type ActivationPreview,
  type RuleKind,
  type RuleSetActivationInput,
  type RuleSetListTotals,
  type ScopeLevel,
  type Targeting,
} from '@tajwal/contracts'
import { appPool } from '../../platform/db/pool.js'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { pagedList, pageOf, type ListResponse } from '../../platform/http/pagination.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import { today } from '../../platform/time.js'
import { createContractCohortSource } from '../identity/index.js'
import {
  createActivationService,
  createCompletenessChecker,
  createRuleSetService,
} from './index.js'
import type { CompletenessReport, RuleSetDiff, RuleSetRow, RuleRow } from './index.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { enqueueDryRunJob, getDryRunJob } from './dry-run.job.js'

/**
 * `GET /rule-sets` · `GET /rule-sets/{id}` · `POST /rule-sets/{id}/rules` ·
 * `POST /rule-sets/{id}/activate` · `POST /rule-sets/{id}/dry-run` (spec §4).
 *
 * Every service call below goes through the LANDED factories in
 * `kernel/rules/index.ts` — `createRuleSetService()` (P0-T08),
 * `createActivationService()` is called fresh per request; the job worker
 * constructs the dry runner per job. That is deliberate, not a style
 * choice: the factories this controller does not own are still being landed by
 * two lanes running in parallel with this one, and calling them at
 * CONSTRUCTION time would mean one unfinished factory crashes Nest's DI
 * container at bootstrap and takes down every route, including the ones that
 * have nothing to do with dry-run or activation.
 *
 * `fork`, `diff` and `completeness-check` were added once the wave-3 screen specs
 * were written: A-9's version list and A-12's report cannot be wired without them,
 * and leaving three frontend lanes to each add an endpoint would have had them
 * contend over one controller.
 */
type RuleSetListRow = {
  id: string
  legal_entity_id: string
  name: string
  kind: string
  status: string
  version: number
  version_hash: string | null
  effective_from: string | null
  effective_to: string | null
  forked_from_id: string | null
  superseded_by: string | null
  created_by: string
  created_by_display_name: string | null
  activated_by: string | null
  activated_by_display_name: string | null
  activated_at: string | null
  completeness_report_id: string | null
  dry_run_report_id: string | null
  created_at?: string
}

@Controller('rule-sets')
export class RuleSetController {
  @RequirePermission('rules.rule.create')
  @Get('staff-role-options')
  async staffRoleOptions(): Promise<Array<{ id: string; code: string; name_ar: string }>> {
    const { rows } = await appPool().query<{ id: string; code: string; name_ar: string }>(
      "SELECT id, code, name_ar FROM role WHERE realm = 'staff' ORDER BY name_ar, code, id",
    )
    return rows
  }

  @RequirePermission('rules.rule_set.read')
  @Get()
  async list(@Query() query: Record<string, string>): Promise<ListResponse<RuleSetListRow>> {
    const parsed = zodBody(ruleSetListQuerySchema).transform(query, { type: 'query' })
    const conditions: string[] = []
    const values: unknown[] = []
    if (parsed.kind) {
      values.push(parsed.kind)
      conditions.push(`rs.kind = $${values.length}`)
    }
    if (parsed.status) {
      values.push(parsed.status)
      conditions.push(`rs.status = $${values.length}`)
    }
    return pagedList<RuleSetListRow, RuleSetListTotals>(appPool(), {
      select: `rs.id, rs.legal_entity_id, rs.name, rs.kind, rs.status, rs.version, rs.version_hash,
        rs.effective_from::text AS effective_from, rs.effective_to::text AS effective_to,
        rs.forked_from_id, rs.superseded_by, rs.created_by,
        created_by_user.display_name AS created_by_display_name,
        rs.activated_by, activated_by_user.display_name AS activated_by_display_name,
        rs.activated_at::text AS activated_at, rs.completeness_report_id, rs.dry_run_report_id,
        rs.created_at::text AS created_at`,
      from: `rule_set rs
        LEFT JOIN user_account created_by_user ON created_by_user.id = rs.created_by
        LEFT JOIN user_account activated_by_user ON activated_by_user.id = rs.activated_by`,
      where: conditions.length > 0 ? conditions.join(' AND ') : undefined,
      values,
      orderBy: ['created_at DESC', 'id ASC'],
      aggregates: {
        pending_count: "count(*) FILTER (WHERE status IN ('draft', 'dry_run_ready'))::int",
      },
      mapRow: (raw) => {
        const { created_at: _createdAt, ...row } = raw
        return row as RuleSetListRow
      },
      mapTotals: (raw) => ({ pending_count: Number(raw['pending_count'] ?? 0) }),
      page: pageOf(parsed),
    })
  }

  @RequirePermission('rules.rule_set.read')
  @Get(':id')
  async get(@Param('id') id: string): Promise<unknown> {
    try {
      return await createRuleSetService().get(id)
    } catch (error) {
      if (error instanceof Error && error.message.includes('does not exist')) {
        throw new NotFoundException(error.message)
      }
      throw error
    }
  }

  /**
   * Guardrail 2: a change to an activated set is a NEW VERSION, never an edit. Fork
   * is therefore the only way to get an editable copy of what is running, and it
   * copies every rule to fresh ids pointing at the SAME template versions — which is
   * what keeps the active set resolving unchanged while the draft is worked on.
   */
  @RequirePermission('rules.rule_set.fork')
  @Post(':id/fork')
  async fork(@Param('id') id: string, @Req() request: HttpRequest): Promise<RuleSetRow> {
    return createRuleSetService().fork(id, requestScope(request).principal.userAccountId)
  }

  /** Per-rule added / removed / changed, with each parameter's before and after. */
  @RequirePermission('rules.rule_set.read')
  @Get(':a/diff/:b')
  async diff(@Param('a') a: string, @Param('b') b: string): Promise<RuleSetDiff> {
    return createRuleSetService().diff(a, b)
  }

  /**
   * Runs the check and returns the report. Blocking semantics live in activate() —
   * running the check is something you should be able to do freely and often, and a
   * check you are afraid to run is a check nobody runs.
   */
  @RequirePermission('rules.completeness_check.run')
  @Post(':id/completeness-check')
  async completenessCheck(
    @Param('id') id: string,
    @Body() body: { period?: string } | undefined,
    @Req() request: HttpRequest,
  ): Promise<CompletenessReport> {
    const period = typeof body?.period === 'string' ? body.period : today().slice(0, 7)
    return createCompletenessChecker({ cohorts: createContractCohortSource() }).check(
      id,
      period,
      requestScope(request).principal.userAccountId,
    )
  }

  @RequirePermission('rules.rule.create')
  @Post(':id/rules')
  async createRule(
    @Param('id') ruleSetId: string,
    @Body() body: Record<string, unknown>,
    @Req() request: HttpRequest,
  ): Promise<RuleRow> {
    const rule: Omit<RuleRow, 'ruleSetId'> = {
      // RE-001: an unconditional `id: ''` made every save an INSERT, even a
      // deep-linked "edit" of an existing rule (A-10 never sent one either — both
      // halves of that bug are fixed together). `saveRule()`'s same-set-ownership
      // check (rule-set.service.ts) is what actually decides insert vs. update; this
      // is only the wire read of whichever the caller meant.
      id: typeof body['id'] === 'string' ? body['id'] : '',
      kind: body['kind'] as RuleKind,
      targeting: body['targeting'] as Targeting,
      priority: typeof body['priority'] === 'number' ? body['priority'] : 0,
      scopeLevel: body['scope_level'] as ScopeLevel,
      templateId: body['template_id'] as string,
      parameters: (body['parameters'] as Record<string, unknown> | undefined) ?? {},
      notes: typeof body['notes'] === 'string' ? body['notes'] : undefined,
    }
    // Every field this rule needs validated — the closed targeting grammar,
    // scope_level agreement, the template's own parameter schema — is
    // validated inside saveRule() (rule.service.ts, P0-T08/T09, untouched
    // here). Re-validating at this layer would just be a second place for the
    // two checks to disagree.
    // PD-673 R9 / §12.0b A-9/A-10: `reason_code_id` is the mandatory reason for saving a
    // `standard` exempt-cohort policy. Read here, like every other field above, and
    // handed to the service, which decides whether THIS save needs one.
    return await createRuleSetService().saveRule(
      ruleSetId,
      rule,
      requestScope(request).principal.userAccountId,
      typeof body['reason_code_id'] === 'string' ? body['reason_code_id'] : null,
    )
  }

  /**
   * RE-005 (26 Sep QA run): the only cleanup route for a draft/dry_run_ready set
   * nobody wants any more — a soft delete onto `retired` (see the service's own
   * comment for why never a hard DELETE). Refuses `RuleSetFrozen` on anything else.
   */
  @RequirePermission('rules.rule_set.retire')
  @Post(':id/retire')
  async retire(@Param('id') ruleSetId: string, @Req() request: HttpRequest): Promise<RuleSetRow> {
    return createRuleSetService().retire(ruleSetId, requestScope(request).principal.userAccountId)
  }

  /**
   * RE-005: archives one rule on a draft/dry_run_ready set. `rules.rule.archive`
   * already existed in the matrix with no route to reach it.
   */
  @RequirePermission('rules.rule.archive')
  @Post(':id/rules/:ruleId/archive')
  async archiveRule(
    @Param('id') ruleSetId: string,
    @Param('ruleId') ruleId: string,
    @Req() request: HttpRequest,
  ): Promise<{ ok: true }> {
    await createRuleSetService().archiveRule(ruleSetId, ruleId, requestScope(request).principal.userAccountId)
    return { ok: true }
  }

  /**
   * RE-013's rebase: replays a stale draft's own edits onto a fresh fork of the
   * CURRENT active system set. 409 `RuleSetRebaseConflict` when the same rule
   * identity changed on both sides since their common ancestor.
   */
  @RequirePermission('rules.rule_set.rebase')
  @Post(':id/rebase')
  async rebase(@Param('id') staleDraftId: string, @Req() request: HttpRequest): Promise<unknown> {
    return createRuleSetService().rebase(staleDraftId, requestScope(request).principal.userAccountId)
  }

  @RequirePermission('rules.rule_set.activate')
  @Post(':id/activate')
  async activate(
    @Param('id') ruleSetId: string,
    @Body(zodBody(ruleSetActivationSchema)) body: RuleSetActivationInput,
    @Req() req: HttpRequest,
  ): Promise<unknown> {
    const ctx = requestScope(req)
    return await createActivationService().activate(
      ruleSetId,
      ctx.principal.userAccountId,
      body.reason ?? '',
      { effectiveFrom: body.effective_from ?? null },
    )
  }

  /**
   * Owner ruling 27 Sep 2026 (E2E-R02-006): the read behind A-9's activation dialog.
   * Names the open months a candidate date would recompute and whether the date is
   * allowed at all, without writing anything.
   */
  @RequirePermission('rules.rule_set.read')
  @Get(':id/activation-preview')
  async activationPreview(
    @Param('id') ruleSetId: string,
    @Query() query: Record<string, string>,
  ): Promise<ActivationPreview> {
    const parsed = zodBody(activationPreviewQuerySchema).transform(query, { type: 'query' })
    return await createActivationService().preview(ruleSetId, parsed.effective_from ?? today())
  }

  @RequirePermission('rules.dry_run.run')
  @Post(':id/dry-run')
  @HttpCode(202)
  async dryRun(
    @Param('id') ruleSetId: string,
    @Body(zodBody(dryRunStartInputSchema)) body: { period: string; effective_from?: string },
    @Req() req: HttpRequest,
  ): Promise<{ job_id: string; status: 'queued' }> {
    const ctx = requestScope(req)
    return enqueueDryRunJob(ruleSetId, body.period, ctx.principal.userAccountId, body.effective_from)
  }

  /** Durable read covers a missed SSE message and never exposes another actor's job. */
  @RequirePermission('rules.dry_run.run')
  @Get(':id/dry-run-jobs/:jobId')
  async dryRunJob(
    @Param('id') ruleSetId: string,
    @Param('jobId') jobId: string,
    @Req() req: HttpRequest,
  ): Promise<{ job_id: string; status: string; report_id: string | null; error: Record<string, unknown> | null }> {
    const job = await getDryRunJob(jobId, ruleSetId, requestScope(req).principal.userAccountId)
    if (!job) throw new NotFoundException(`dry-run job ${jobId} does not exist`)
    return { job_id: job.job_id, status: job.status, report_id: job.report_id, error: job.error }
  }
}
