import { Controller, Get, Query } from '@nestjs/common'
import { ruleTemplateListQuerySchema, type RuleKind } from '@tajwal/contracts'
import { appPool } from '../../platform/db/pool.js'
import type { TemplateRow } from './index.js'
import { pagedList, pageOf, type ListResponse } from '../../platform/http/pagination.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'

/**
 * `GET /api/rule-templates?kind=` (spec §4) — the editor renders A-10's
 * parameter forms from `parameter_schema`. Thin HTTP wrapper over the LANDED
 * `TemplateRegistry` (kernel/rules/index.ts, P0-T08); no template authoring
 * route exists. The app role can stamp only `retired_at` (1060), never change
 * the evaluator, parameter schema, or version this catalogue describes.
 */
@Controller('rule-templates')
export class RuleTemplateController {
  @RequirePermission('rules.rule_template.read')
  @Get()
  async list(@Query() query: Record<string, string>): Promise<ListResponse<TemplateRow>> {
    const parsed = zodBody(ruleTemplateListQuerySchema).transform(query, { type: 'query' })
    const values: unknown[] = []
    const conditions: string[] = ['rt.retired_at IS NULL']
    if (parsed.kind) {
      values.push(parsed.kind as RuleKind)
      conditions.push(`rt.kind = $${values.length}`)
    }
    return pagedList<TemplateRow>(appPool(), {
      select: `rt.id, rt.kind, rt.code, rt.template_version, rt.parameter_schema, rt.implementation_key`,
      from: 'rule_template rt',
      where: conditions.join(' AND '),
      values,
      orderBy: ['kind ASC', 'code ASC', 'template_version ASC', 'id ASC'],
      mapRow: (raw) => ({
        id: raw['id'] as string,
        kind: raw['kind'] as RuleKind,
        code: raw['code'] as string,
        templateVersion: raw['template_version'] as number,
        parameterSchema: raw['parameter_schema'] as Record<string, unknown>,
        implementationKey: raw['implementation_key'] as string,
      }),
      page: pageOf(parsed),
    })
  }
}
