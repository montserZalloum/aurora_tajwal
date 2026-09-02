import { Body, Controller, Get, NotFoundException, Param, Post, Query, Req } from '@nestjs/common'
import type { RuleKind, ScopeLevel, Targeting } from '@tajwal/contracts'
import { appPool } from '../../platform/db/pool.js'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { pageOf, stringParam, type ListResponse } from '../../platform/http/pagination.js'
import { requestScope } from '../../platform/http/session.guard.js'
import {
  createActivationService,
  createDryRunner,
  createMonthlyEvaluator,
  createRuleSetService,
  createSeedCohortSource,
} from './index.js'
import type { RuleRow } from './index.js'

/**
 * `GET /rule-sets` · `GET /rule-sets/{id}` · `POST /rule-sets/{id}/rules` ·
 * `POST /rule-sets/{id}/activate` · `POST /rule-sets/{id}/dry-run` (spec §4).
 *
 * Every service call below goes through the LANDED factories in
 * `kernel/rules/index.ts` — `createRuleSetService()` (P0-T08),
 * `createActivationService()` / `createDryRunner()` / `createMonthlyEvaluator()`
 * (P0-T13), `createSeedCohortSource()` (P0-T12) — called fresh PER REQUEST
 * rather than stored on the controller. That is deliberate, not a style
 * choice: the factories this controller does not own are still being landed by
 * two lanes running in parallel with this one, and calling them at
 * CONSTRUCTION time would mean one unfinished factory crashes Nest's DI
 * container at bootstrap and takes down every route, including the ones that
 * have nothing to do with dry-run or activation.
 *
 * `fork`, `diff` and `completeness-check` are in spec §4's table but exercised
 * by none of the three P0-T10 gate specs; they are left for the task that
 * wires the rest of A-9/A-10.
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
  forked_from_id: string | null
  superseded_by: string | null
  created_by: string
  activated_by: string | null
}

@Controller('rule-sets')
export class RuleSetController {
  @Get()
  async list(@Query() query: Record<string, string>): Promise<ListResponse<RuleSetListRow>> {
    const { limit, offset } = pageOf(query)
    const conditions: string[] = []
    const values: unknown[] = []
    const kind = stringParam(query, 'kind')
    if (kind) {
      values.push(kind)
      conditions.push(`kind = $${values.length}`)
    }
    const status = stringParam(query, 'status')
    if (status) {
      values.push(status)
      conditions.push(`status = $${values.length}`)
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''

    const [{ rows: countRows }, { rows }] = await Promise.all([
      appPool().query<{ count: string }>(`SELECT count(*)::text AS count FROM rule_set ${where}`, values),
      appPool().query<RuleSetListRow>(
        `SELECT id, legal_entity_id, name, kind, status, version, version_hash,
                effective_from::text AS effective_from, forked_from_id, superseded_by,
                created_by, activated_by
           FROM rule_set ${where}
          ORDER BY created_at DESC, id
          LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
        [...values, limit, offset],
      ),
    ])

    return { rows, total_row_count: Number(countRows[0]?.count ?? 0), totals: {} }
  }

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

  @Post(':id/activate')
  async activate(
    @Param('id') ruleSetId: string,
    @Body() body: { reason?: string },
    @Req() req: HttpRequest,
  ): Promise<unknown> {
    const ctx = requestScope(req)
    return await createActivationService().activate(ruleSetId, ctx.principal.userAccountId, body?.reason ?? '')
  }

  @Post(':id/dry-run')
  async dryRun(
    @Param('id') ruleSetId: string,
    @Body() body: { period?: string },
    @Req() req: HttpRequest,
  ): Promise<unknown> {
    const ctx = requestScope(req)
    const dryRunner = createDryRunner({
      evaluator: createMonthlyEvaluator(),
      cohorts: createSeedCohortSource(),
    })
    const report = await dryRunner.run(ruleSetId, body?.period ?? '', ctx.principal.userAccountId)
    // PD-30: `rowCount` (service) and `total_row_count` (HTTP) are the same
    // number under two names — both stay, neither is "fixed" to match the
    // other.
    return { ...report, total_row_count: report.rowCount, trace_id: req.traceId }
  }
}
