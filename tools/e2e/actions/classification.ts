import { randomUUID } from 'node:crypto'
import { actorForContext, loginAs } from '../auth.js'
import { loadConfig } from '../config.js'
import { HarnessError, ProductError } from '../errors.js'
import type { ActionOptions, ActionPage } from './types.js'

type JsonRecord = Record<string, unknown>

type DepartmentListRow = {
  id: string
  name_ar: string
  opened_on: string
  closed_on: string | null
}

export type ClassificationScopeRunResult = {
  scope: 'department'
  period: string
  permissionVerified: true
  runStatus: string
  recordCount: number
  changedCount: number
  unchangedCount: number
  haltedCount: number
  lockedSkipped: number
  clientFinalSkipped: number
  queueItemsOpened: number
  queueItemsClosed: number
  coverageStatus: string
  coverageRecords: number
  coverageClassified: number
  coverageMissing: number
  coverageStale: number
  coverageHalted: number
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function apiUrl(config: NonNullable<ActionOptions['config']>, path: string): string {
  return new URL(`/api/${path.replace(/^\/+/, '')}`, config.apiUrl).toString()
}

function safeErrorCode(body: unknown): string | undefined {
  if (!isRecord(body)) return undefined
  return typeof body.code === 'string' ? body.code : undefined
}

async function responseJson(response: { json(): Promise<unknown> }): Promise<unknown> {
  try {
    return await response.json()
  } catch {
    return null
  }
}

function throwApiError(response: { status(): number }, body: unknown, operation: string): never {
  const code = safeErrorCode(body)
  throw new ProductError('API_NON_2XX', `${operation} returned HTTP ${response.status()}.`, {
    status: response.status(),
    payload: code ? { code } : undefined,
  })
}

async function recoverExpiredSession(page: ActionPage, config: NonNullable<ActionOptions['config']>): Promise<never> {
  const actor = actorForContext(page.context())
  if (!actor) {
    throw new HarnessError('AUTH_RECOVERED', 'The classification action needs a fresh authenticated staff session.')
  }
  await loginAs(page.context(), actor, config)
  throw new HarnessError('AUTH_RECOVERED', 'The QA session expired. Reauthentication succeeded; retry this classification action.')
}

function requireCount(row: JsonRecord, key: string): number {
  const value = row[key]
  if (!Number.isSafeInteger(value) || (value as number) < 0) {
    throw new ProductError('UI_FEEDBACK_MISMATCH', 'The classification response was missing an aggregate count.', {
      payload: { code: 'invalid_classification_aggregate' },
    })
  }
  return value as number
}

function periodBounds(period: string): { start: string; end: string } {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) {
    throw new HarnessError('CONFIGURATION', 'Classification period must use YYYY-MM format.')
  }
  const [year, month] = period.split('-').map(Number)
  const lastDay = new Date(Date.UTC(year!, month!, 0)).getUTCDate()
  return {
    start: `${period}-01`,
    end: `${period}-${String(lastDay).padStart(2, '0')}`,
  }
}

async function readFreshAuthorization(page: ActionPage, config: NonNullable<ActionOptions['config']>): Promise<void> {
  const request = page.context().request
  const response = await request.get(apiUrl(config, 'auth/me'), { timeout: config.timeoutMs })
  if (response.status() === 401) await recoverExpiredSession(page, config)
  const body = await responseJson(response)
  if (!response.ok()) throwApiError(response, body, 'Fresh authorization read')
  if (!isRecord(body) || !Array.isArray(body.roles) || !Array.isArray(body.permissions)) {
    throw new HarnessError('CONFIGURATION', 'The current staff session did not return its role and permission flags.')
  }

  const ownerRole = body.roles.some((role) => role === 'payroll_accountant' || role === 'project_manager')
  if (!ownerRole) {
    throw new HarnessError('CONFIGURATION', 'Run the classification action as Payroll or Project Management staff.')
  }
  if (!body.permissions.includes('classification.run.execute')) {
    throw new HarnessError('CONFIGURATION', 'The current staff session lacks classification.run.execute.')
  }
  if (!body.permissions.includes('org.department.read')) {
    throw new HarnessError('CONFIGURATION', 'The current staff session cannot resolve a department by its visible name.')
  }
}

async function resolveDepartmentId(
  page: ActionPage,
  input: { departmentName: string; departmentId?: string; period: string },
  config: NonNullable<ActionOptions['config']>,
): Promise<string> {
  const name = input.departmentName.trim()
  if (!name) throw new HarnessError('CONFIGURATION', 'A visible department name is required for the scoped run.')
  const { start, end } = periodBounds(input.period)
  const request = page.context().request
  const pageLimit = 500
  let pageNumber = 1
  let total = Number.POSITIVE_INFINITY
  const rows: DepartmentListRow[] = []

  while ((pageNumber - 1) * pageLimit < total) {
    const query = new URLSearchParams({
      as_of: start,
      include_closed: 'true',
      page: String(pageNumber),
      limit: String(pageLimit),
    })
    const response = await request.get(`${apiUrl(config, 'departments')}?${query.toString()}`, { timeout: config.timeoutMs })
    if (response.status() === 401) await recoverExpiredSession(page, config)
    const body = await responseJson(response)
    if (!response.ok()) throwApiError(response, body, 'Department scope lookup')
    if (!isRecord(body) || !Array.isArray(body.rows) || !Number.isSafeInteger(body.total_row_count)) {
      throw new ProductError('UI_FEEDBACK_MISMATCH', 'The department lookup did not return its list shape.', {
        payload: { code: 'invalid_department_list_response' },
      })
    }
    for (const candidate of body.rows) {
      if (
        isRecord(candidate)
        && typeof candidate.id === 'string'
        && typeof candidate.name_ar === 'string'
        && typeof candidate.opened_on === 'string'
        && (candidate.closed_on === null || typeof candidate.closed_on === 'string')
      ) {
        rows.push(candidate as DepartmentListRow)
      }
    }
    total = body.total_row_count as number
    if (rows.length === 0 && total === 0) break
    pageNumber += 1
  }

  const matches = rows.filter((row) =>
    row.name_ar === name
    && row.opened_on <= end
    && (row.closed_on === null || row.closed_on > start),
  )
  const selected = input.departmentId
    ? matches.filter((row) => row.id === input.departmentId)
    : matches
  if (selected.length !== 1) {
    throw new HarnessError(
      'CONFIGURATION',
      selected.length === 0
        ? 'No unique visible department matches the requested name and month.'
        : 'The visible department name is ambiguous; pass its optional private departmentId to disambiguate.',
    )
  }
  return selected[0]!.id
}

async function readRunSummary(
  page: ActionPage,
  config: NonNullable<ActionOptions['config']>,
  runId: string,
  period: string,
): Promise<JsonRecord> {
  const request = page.context().request
  const deadline = Date.now() + config.timeoutMs
  for (;;) {
    const response = await request.get(apiUrl(config, `classification/runs/${encodeURIComponent(runId)}`), {
      timeout: config.timeoutMs,
    })
    if (response.status() === 401) await recoverExpiredSession(page, config)
    const body = await responseJson(response)
    if (!response.ok()) throwApiError(response, body, 'Classification run readback')
    if (!isRecord(body) || body.scope_kind !== 'department' || body.period !== period || typeof body.status !== 'string') {
      throw new ProductError('UI_FEEDBACK_MISMATCH', 'The classification run readback did not match the requested scope and month.', {
        payload: { code: 'classification_run_scope_mismatch' },
      })
    }
    if (body.status !== 'running') return body
    if (Date.now() >= deadline) {
      throw new HarnessError('TIMEOUT', 'The scoped classification run did not finish before the configured timeout.')
    }
    await page.waitForTimeout(300)
  }
}

/**
 * Operational API action for an exact department × month classification run.
 * The app exposes only a queued retry callout (not the run endpoint itself), so
 * this uses the supported `POST /api/classification/run` route after a fresh
 * `/auth/me` check. It accepts a visible department name; any ID stays private
 * and the returned result contains aggregate counters only.
 */
export async function runClassificationScope(
  page: ActionPage,
  input: { departmentName: string; period: string; departmentId?: string },
  opts: ActionOptions = {},
): Promise<ClassificationScopeRunResult> {
  if (opts.evidence && opts.evidence !== 'none') {
    throw new HarnessError('CONFIGURATION', 'This aggregate-only operational API action supports evidence=none.')
  }
  const config = opts.config ?? loadConfig()
  periodBounds(input.period)
  await readFreshAuthorization(page, config)
  const departmentId = await resolveDepartmentId(page, input, config)
  const request = page.context().request

  const runQuery = new URLSearchParams({ scope: 'department', ref: departmentId, period: input.period })
  const runResponse = await request.post(`${apiUrl(config, 'classification/run')}?${runQuery.toString()}`, {
    timeout: config.timeoutMs,
    headers: { 'Idempotency-Key': randomUUID() },
  })
  if (runResponse.status() === 401) await recoverExpiredSession(page, config)
  const runBody = await responseJson(runResponse)
  if (!runResponse.ok()) throwApiError(runResponse, runBody, 'Scoped classification run')
  if (!isRecord(runBody) || typeof runBody.run_id !== 'string' || runBody.run_id.length === 0) {
    throw new ProductError('UI_FEEDBACK_MISMATCH', 'The classification endpoint returned no run reference.', {
      payload: { code: 'missing_classification_run_reference' },
    })
  }

  const run = await readRunSummary(page, config, runBody.run_id, input.period)
  const coverageQuery = new URLSearchParams({ department: departmentId, period: input.period })
  const coverageResponse = await request.get(`${apiUrl(config, 'classification/coverage')}?${coverageQuery.toString()}`, {
    timeout: config.timeoutMs,
  })
  if (coverageResponse.status() === 401) await recoverExpiredSession(page, config)
  const coverageBody = await responseJson(coverageResponse)
  if (!coverageResponse.ok()) throwApiError(coverageResponse, coverageBody, 'Classification coverage readback')
  if (!isRecord(coverageBody) || !isRecord(coverageBody.coverage)) {
    throw new ProductError('UI_FEEDBACK_MISMATCH', 'The classification coverage readback did not return aggregate counts.', {
      payload: { code: 'invalid_classification_coverage_response' },
    })
  }
  const coverage = coverageBody.coverage
  if (typeof coverage.status !== 'string' || typeof run.status !== 'string') {
    throw new ProductError('UI_FEEDBACK_MISMATCH', 'The classification readback omitted its status.', {
      payload: { code: 'invalid_classification_status' },
    })
  }

  return {
    scope: 'department',
    period: input.period,
    permissionVerified: true,
    runStatus: run.status,
    recordCount: requireCount(run, 'record_count'),
    changedCount: requireCount(run, 'changed_count'),
    unchangedCount: requireCount(run, 'unchanged_count'),
    haltedCount: requireCount(run, 'halted_count'),
    lockedSkipped: requireCount(run, 'locked_skipped'),
    clientFinalSkipped: requireCount(run, 'client_final_skipped'),
    queueItemsOpened: requireCount(run, 'queue_items_opened'),
    queueItemsClosed: requireCount(run, 'queue_items_closed'),
    coverageStatus: coverage.status,
    coverageRecords: requireCount(coverage, 'records'),
    coverageClassified: requireCount(coverage, 'classified'),
    coverageMissing: requireCount(coverage, 'missing'),
    coverageStale: requireCount(coverage, 'stale'),
    coverageHalted: requireCount(coverage, 'halted'),
  }
}
