import { Controller, Get, Query } from '@nestjs/common'
import { pageQuerySchema, type RuleKind } from '@tajwal/contracts'
import { createTemplateRegistry } from './index.js'
import { pageOf, stringParam, type ListResponse } from '../../platform/http/pagination.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'

/**
 * `GET /api/rule-templates?kind=` (spec §4) — the editor renders A-10's
 * parameter forms from `parameter_schema`. Thin HTTP wrapper over the LANDED
 * `TemplateRegistry` (kernel/rules/index.ts, P0-T08); read-only by privilege at
 * the database layer already (migration 0006), not merely by this controller
 * offering no write route.
 */
@Controller('rule-templates')
export class RuleTemplateController {
  @RequirePermission('rules.rule_template.read')
  @Get()
  async list(@Query() query: Record<string, string>): Promise<ListResponse<unknown>> {
    const registry = createTemplateRegistry()
    const kind = stringParam(query, 'kind') as RuleKind | undefined
    const all = kind ? await registry.byKind(kind) : await registry.all()
    const { limit, offset } = pageOf(pageQuerySchema.parse(query))
    return { rows: all.slice(offset, offset + limit), total_row_count: all.length, totals: {} }
  }
}
