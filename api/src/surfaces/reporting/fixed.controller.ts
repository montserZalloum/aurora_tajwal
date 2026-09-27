import { Controller, Get, NotFoundException, Param, Query, Req } from '@nestjs/common'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  eosQuerySchema,
  type FixedReportResult,
} from '@tajwal/contracts'
import { createAuditWriter } from '../../kernel/audit/index.js'
import type { ScopeContext } from '../../kernel/iam/index.js'
import { createEosService } from '../../money/payroll/index.js'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import { createFixedReportRegistry } from './index.js'
import { assertEosPersonVisible } from './fixed/service-runners.js'
import { exceptionReasonCodeMap } from './fixed/read-model-runners.js'
import { projectFixedRows } from './fixed/common.js'

const SYNCHRONOUS_KEYS = new Set([
  'eos-accrual',
  'hire-date-coverage',
  'opening-balance-reconciliation',
  'exceptions-ledger',
])

type Query = Record<string, string | string[] | undefined>

function one(query: Query, key: string): string | undefined {
  const value = query[key]
  return Array.isArray(value) ? value[0] : value
}

function paramsFrom(query: Query): Record<string, unknown> {
  return Object.fromEntries(Object.entries(query).flatMap(([key, value]) => {
    if (value === undefined) return []
    return [[key, Array.isArray(value) ? value[0] : value]]
  }))
}

async function auditSynchronousRead(
  request: HttpRequest,
  ctx: ScopeContext,
  key: string,
  rowCount: number,
): Promise<void> {
  await createAuditWriter().write({
    actorId: ctx.principal.userAccountId,
    legalEntityId: ctx.principal.legalEntityId,
    actorRole: ctx.principal.roles[0] ?? null,
    realm: ctx.principal.realm,
    entityType: 'report_run',
    entityId: null,
    action: 'read',
    before: null,
    after: {
      template_key: key.replaceAll('-', '_'),
      template_version: 1,
      row_count: rowCount,
      trigger: 'manual',
      schedule_id: null,
    },
    reason: null,
    reasonCodeId: null,
    ip: request.ip ?? null,
    station: null,
    requestId: request.requestId,
  })
}

function badQuery(message: string, parameter: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr: 'معاملات التقرير غير صالحة',
    messageEn: message,
    details: { parameter },
  })
}

@Controller('reports')
export class FixedReportsController {
  @RequirePermission('reporting.report.run')
  @Get(':key/run')
  async run(
    @Param('key') pathKey: string,
    @Query() query: Query,
    @Req() request: HttpRequest,
  ): Promise<unknown> {
    if (!SYNCHRONOUS_KEYS.has(pathKey)) throw new NotFoundException('synchronous fixed report route not found')
    const ctx = requestScope(request)
    const params = paramsFrom(query)

    if (pathKey === 'eos-accrual') {
      const personId = one(query, 'person')
      if (!personId) throw badQuery('person is required', 'person')
      const parsed = zodBody(eosQuerySchema).transform({ as_of: one(query, 'as_of') }, { type: 'query' })
      await assertEosPersonVisible(personId, parsed.as_of, ctx)
      const computed = await createEosService().accrual(ctx, personId, parsed)
      const projected = await projectFixedRows('fixed:eos_accrual', [{
        person_id: computed.person_id,
        as_of: computed.as_of,
        service_days: computed.service_days,
        service_years: computed.service_years,
        last_basic_wage: computed.last_basic_wage,
        accrued: computed.accrued,
        template_code: computed.template_code,
        enrolled_service_share: computed.template_parameters.enrolled_service_share,
        trace_id: computed.trace_id,
        confirmed: computed.confirmed,
      }], ctx)
      const row = projected[0]!
      const response: Record<string, unknown> = { ...computed }
      for (const key of [
        'person_id', 'as_of', 'service_days', 'service_years', 'last_basic_wage',
        'accrued', 'template_code', 'trace_id', 'confirmed',
      ]) {
        if (Object.hasOwn(row, key)) response[key] = row[key]
        else delete response[key]
      }
      if (Object.hasOwn(row, '_masked')) response['_masked'] = row['_masked']
      await auditSynchronousRead(request, ctx, pathKey, 1)
      return response
    }

    if (pathKey === 'exceptions-ledger') {
      const unexplained = one(query, 'unexplained')
      if (unexplained !== undefined && unexplained !== 'true' && unexplained !== 'false') {
        throw badQuery('unexplained must be true or false', 'unexplained')
      }
      const reason = one(query, 'reason')
      if (reason) params['reason'] = reason
      if (unexplained === 'true') params['unexplained'] = true
      const result = await createFixedReportRegistry().run('exceptions_ledger', params, ctx)
      const reasonCodes = await exceptionReasonCodeMap(result.rows, ctx)
      const rows: Array<Record<string, unknown>> = result.rows.map((row) => ({
        ...row,
        reason_code: reasonCodes.get(String(row['reason_code_id'] ?? '')) ?? null,
      }))
      const response: FixedReportResult = { ...result, rows }
      await auditSynchronousRead(request, ctx, pathKey, response.total_row_count)
      return response
    }

    const key = pathKey.replaceAll('-', '_')
    const result = await createFixedReportRegistry().run(key, params, ctx)
    if (key === 'hire_date_coverage') await auditSynchronousRead(request, ctx, pathKey, result.total_row_count)
    return result
  }

  /** Spec §2.8 keeps the original RP-3 chase-list URL alongside the A-11 `/run` path. */
  @RequirePermission('reporting.report.run')
  @Get('exceptions-ledger')
  async exceptionsLedger(
    @Query() query: Query,
    @Req() request: HttpRequest,
  ): Promise<unknown> {
    const ctx = requestScope(request)
    const unexplained = one(query, 'unexplained')
    if (unexplained !== undefined && unexplained !== 'true' && unexplained !== 'false') {
      throw badQuery('unexplained must be true or false', 'unexplained')
    }
    const params = paramsFrom(query)
    const reason = one(query, 'reason')
    if (reason) params['reason'] = reason
    const result = await createFixedReportRegistry().run('exceptions_ledger', params, ctx)
    const reasonCodes = await exceptionReasonCodeMap(result.rows, ctx)
    const rows: Array<Record<string, unknown>> = result.rows.map((row) => ({
      ...row,
      reason_code: reasonCodes.get(String(row['reason_code_id'] ?? '')) ?? null,
    }))
    await auditSynchronousRead(request, ctx, 'exceptions-ledger', result.total_row_count)
    return { ...result, rows }
  }
}
