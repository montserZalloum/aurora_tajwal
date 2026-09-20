import { Body, Controller, Get, NotFoundException, Param, Post, Query, Req } from '@nestjs/common'
import type { RuleKind, ScopeLevel, Targeting } from '@tajwal/contracts'
import { appPool } from '../../platform/db/pool.js'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { pageOf, stringParam, type ListResponse } from '../../platform/http/pagination.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { today } from '../../platform/time.js'
import { createContractCohortSource } from '../identity/index.js'
import {
  createActivationService,
  createCompletenessChecker,
  createDryRunner,
  createMonthlyEvaluator,
  createRuleSetService,
} from './index.js'
import type { CompletenessReport, RuleSetDiff, RuleSetRow, RuleRow } from './index.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'

/**
 * `GET /rule-sets` · `GET /rule-sets/{id}` · `POST /rule-sets/{id}/rules` ·
 * `POST /rule-sets/{id}/activate` · `POST /rule-sets/{id}/dry-run` (spec §4).
 *
 * Every service call below goes through the LANDED factories in
 * `kernel/rules/index.ts` — `createRuleSetService()` (P0-T08),
 * `createActivationService()` / `createDryRunner()` / `createMonthlyEvaluator()`
 * (P0-T13) — called fresh PER REQUEST
 * rather than stored on the controller. That is deliberate, not a style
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
}

@Controller('rule-sets')
export class RuleSetController {
  @RequirePermission('rules.rule_set.read')
  @Get()
  async list(@Query() query: Record<string, string>): Promise<ListResponse<RuleSetListRow>> {
    const { limit, offset } = pageOf(query)
    const conditions: string[] = []
    const values: unknown[] = []
    const kind = stringParam(query, 'kind')
    if (kind) {
      values.push(kind)
      conditions.push(`s.kind = $${values.length}`)
    }
    const status = stringParam(query, 'status')
    if (status) {
      values.push(status)
      conditions.push(`s.status = $${values.length}`)
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''

    const [{ rows: countRows }, { rows }] = await Promise.all([
      appPool().query<{ count: string }>(`SELECT count(*)::text AS count FROM rule_set s ${where}`, values),
      appPool().query<RuleSetListRow>(
        `SELECT s.id, s.legal_entity_id, s.name, s.kind, s.status, s.version, s.version_hash,
                s.effective_from::text AS effective_from, s.effective_to::text AS effective_to,
                s.forked_from_id, s.superseded_by, s.created_by,
                created_by_user.display_name AS created_by_display_name,
                s.activated_by, activated_by_user.display_name AS activated_by_display_name,
                s.activated_at::text AS activated_at, s.completeness_report_id, s.dry_run_report_id
           FROM rule_set s
           LEFT JOIN user_account created_by_user ON created_by_user.id = s.created_by
           LEFT JOIN user_account activated_by_user ON activated_by_user.id = s.activated_by
          ${where}
          ORDER BY s.created_at DESC, s.id
          LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
        [...values, limit, offset],
      ),
    ])

    return { rows, total_row_count: Number(countRows[0]?.count ?? 0), totals: {} }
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
  async createRule(@Param('id') ruleSetId: string, @Body() body: Record<string, unknown>): Promise<RuleRow> {
    const rule: Omit<RuleRow, 'ruleSetId'> = {
      id: '',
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
    return await createRuleSetService().saveRule(ruleSetId, rule)
  }

  @RequirePermission('rules.rule_set.activate')
  @Post(':id/activate')
  async activate(
    @Param('id') ruleSetId: string,
    @Body() body: { reason?: string },
    @Req() req: HttpRequest,
  ): Promise<unknown> {
    const ctx = requestScope(req)
    return await createActivationService().activate(ruleSetId, ctx.principal.userAccountId, body?.reason ?? '')
  }

  @RequirePermission('rules.dry_run.run')
  @Post(':id/dry-run')
  async dryRun(
    @Param('id') ruleSetId: string,
    @Body() body: { period?: string },
    @Req() req: HttpRequest,
  ): Promise<unknown> {
    const ctx = requestScope(req)
    const dryRunner = createDryRunner({
      evaluator: createMonthlyEvaluator(),
      cohorts: createContractCohortSource(),
    })
    const report = await dryRunner.run(ruleSetId, body?.period ?? '', ctx.principal.userAccountId)
    // PD-30: `rowCount` (service) and `total_row_count` (HTTP) are the same
    // number under two names — both stay, neither is "fixed" to match the
    // other.
    return { ...report, total_row_count: report.rowCount, trace_id: req.traceId }
  }
}
