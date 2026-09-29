import { createHash, randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { NotFoundException, UnauthorizedException } from '@nestjs/common'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  ExportVisibilityNarrower,
  PrintBundleMissing,
  ReportExportUnavailable,
  printTokenIssueResponseSchema,
  type PrintTokenIssueResponse,
  type ReportDefinition,
  type ReportRunRow,
  type SemanticFieldRow,
} from '@tajwal/contracts'
import { chromium, type Route } from 'playwright-core'
import { MissingScopeContext, scoped, type ScopeContext } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { semanticFieldsForRoot } from '../semantic.service.js'
import { scopeFromSnapshot } from '../run-drain.js'
import type { PdfExporter, PrintDataService, ReportQueryBuilder, ReportRunService } from '../index.js'

/**
 * Nest moves this module from `api/src` to `api/dist/src`; a fixed number of `..`
 * segments therefore points at a different parent in production. Walk to the nearest
 * workspace root that actually contains the built print bundle instead.
 */
export function resolvePrintBundleDirectory(
  moduleUrl: string = import.meta.url,
  override: string | undefined = process.env.PRINT_BUNDLE_DIR,
): string {
  if (override?.trim()) return resolve(override)

  let directory = dirname(fileURLToPath(moduleUrl))
  let fallback = resolve(directory, 'app/dist-print')
  while (true) {
    const candidate = resolve(directory, 'app/dist-print')
    if (existsSync(join(candidate, 'print.html'))) return candidate
    const parent = dirname(directory)
    if (parent === directory) return fallback
    fallback = candidate
    directory = parent
  }
}

const PRINT_BUNDLE = resolvePrintBundleDirectory()
const ROWS_PER_PAGE = 500

type PrintTemplate = {
  id: string
  legal_entity_id: string
  key: string
  name_ar: string
  kind: 'fixed' | 'authored'
  root: string
  definition: ReportDefinition
  layout: Record<string, unknown> | null
}

type PrintLayout = {
  title_ar: string | null
  orientation: 'portrait' | 'landscape' | null
  columns: string[]
  totals: string[]
}

type PrintPayload = {
  kind: 'generic' | 'payslip_statement' | 'reconciliation' | 'calendar'
  info: {
    id: string
    template_key: string
    template_name_ar: string
    template_version: number
    generated_at: string
    period_ref: string | null
  }
  columns: Array<{ key: string; label_ar: string; data_type: SemanticFieldRow['data_type'] }>
  rows: Record<string, unknown>[]
  totals: Record<string, { value: string; row_count: number }>
  total_row_count: number
  layout: PrintLayout | null
}

function tenantContext(ctx: ScopeContext): ScopeContext {
  return {
    ...ctx,
    scopes: [
      ...ctx.scopes.filter((scope) => scope.kind !== 'legal_entity'),
      { kind: 'legal_entity', ref: ctx.principal.legalEntityId },
    ],
  }
}

function rankVisibility(value: string | undefined): number {
  return value === 'hidden' ? 2 : value === 'masked' ? 1 : 0
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

function safeLayout(value: Record<string, unknown> | null): PrintLayout | null {
  if (!value) return null
  const orientation = value.orientation === 'portrait' || value.orientation === 'landscape'
    ? value.orientation
    : null
  const title = typeof value.title_ar === 'string' ? value.title_ar : null
  return {
    title_ar: title,
    orientation,
    columns: strings(value.columns),
    totals: strings(value.totals),
  }
}

function definitionKeys(definition: ReportDefinition, field: 'columns' | 'totals' | 'group_by'): string[] {
  return Array.isArray(definition[field]) ? definition[field] : []
}

async function selectTemplate(run: ReportRunRow, ctx: ScopeContext): Promise<PrintTemplate> {
  const query = scoped({
    text: `SELECT t.id, t.legal_entity_id, t.key, t.name_ar, t.kind, t.root, t.definition, t.layout
             FROM report_template t
            WHERE t.id = $1 AND t.legal_entity_id = $2`,
    values: [run.template_id, run.legal_entity_id],
  }, tenantContext(ctx), { legal_entity: 't.legal_entity_id' })
  const { rows } = await appPool().query<PrintTemplate>(query.text, query.values)
  const template = rows[0]
  if (!template) throw new UnauthorizedException('print data is unavailable')
  return template
}

function requestedFieldKeys(template: PrintTemplate, firstRow: Record<string, unknown> | undefined): string[] {
  const layout = safeLayout(template.layout)
  if (template.kind === 'authored') {
    return definitionKeys(template.definition, 'columns')
  }
  return layout?.columns.length
    ? layout.columns
    : definitionKeys(template.definition, 'columns').length
      ? definitionKeys(template.definition, 'columns')
      : Object.keys(firstRow ?? {}).filter((key) => key !== '_masked')
}

function assertCurrentVisibility(
  run: ReportRunRow,
  template: PrintTemplate,
  fields: readonly SemanticFieldRow[],
  firstRow: Record<string, unknown> | undefined,
  ctx: ScopeContext,
): void {
  if (run.requested_by === ctx.principal.userAccountId) return
  const storedVisibility = run.scope_snapshot.fieldVisibility
  if (!storedVisibility || typeof storedVisibility !== 'object' || ctx.fieldVisibility === undefined) {
    throw new MissingScopeContext('print export field visibility')
  }
  const layout = safeLayout(template.layout)
  const used = new Set([
    ...requestedFieldKeys(template, firstRow),
    ...definitionKeys(template.definition, 'totals'),
    ...definitionKeys(template.definition, 'group_by'),
    ...(layout?.totals ?? []),
    ...Object.keys(firstRow ?? {}).filter((key) => key !== '_masked'),
  ])
  const stored = storedVisibility as Record<string, Record<string, string>>
  const byKey = new Map(fields.map((field) => [field.key, field]))
  for (const key of used) {
    const field = byKey.get(key)
    if (!field?.visibility_entity || !field.visibility_field) continue
    const previous = stored[field.visibility_entity]?.[field.visibility_field]
    const current = ctx.fieldVisibility[field.visibility_entity]?.[field.visibility_field]
    if (rankVisibility(current) > rankVisibility(previous)) throw new ExportVisibilityNarrower(run.id)
  }
}

function printKind(key: string): PrintPayload['kind'] {
  if (key === 'payslip_statement') return 'payslip_statement'
  if (key === 'opening_balance_reconciliation') return 'reconciliation'
  if (key === 'roster_variance') return 'calendar'
  return 'generic'
}

function safePeriod(run: ReportRunRow): string | null {
  if (typeof run.period_ref === 'string' && /^\d{4}-\d{2}(?:-\d{2})?$/.test(run.period_ref)) return run.period_ref
  const period = run.params.period
  return typeof period === 'string' && /^\d{4}-\d{2}(?:-\d{2})?$/.test(period) ? period : null
}

function columnIsVisible(field: SemanticFieldRow, ctx: ScopeContext): boolean {
  if (!field.visibility_entity || !field.visibility_field) return true
  return ctx.fieldVisibility?.[field.visibility_entity]?.[field.visibility_field] !== 'hidden'
}

function issueError(): UnauthorizedException {
  return new UnauthorizedException('print token is invalid or expired')
}

function issueDenied(runId: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.PermissionDenied,
    status: 403,
    messageAr: 'يمكن لمنشئ التشغيل إصدار رابط الطباعة فقط',
    messageEn: 'only the report run requester may issue a print token',
    details: { run_id: runId },
  })
}

function entityScopeContext(legalEntityId: string): ScopeContext {
  // The bootstrap read only needs this scope; the persisted run snapshot supplies the principal.
  return { scopes: [{ kind: 'legal_entity', ref: legalEntityId }] } as unknown as ScopeContext
}

export function createPrintDataService(deps: {
  getRunService: () => Pick<ReportRunService, 'get'>
  queryBuilder: Pick<ReportQueryBuilder, 'rows'>
}): PrintDataService {
  async function readPayload(runId: string, legalEntityId: string, issuingCtx?: ScopeContext): Promise<PrintPayload> {
    const runScopeQuery = scoped({
      text: `SELECT r.scope_snapshot
               FROM report_run r
              WHERE r.id = $1`,
      values: [runId],
    }, entityScopeContext(legalEntityId), { legal_entity: 'r.legal_entity_id' })
    const { rows: snapshotRows } = await appPool().query<{ scope_snapshot: Record<string, unknown> }>(
      runScopeQuery.text,
      runScopeQuery.values,
    )
    const snapshot = snapshotRows[0]?.scope_snapshot
    if (!snapshot) throw issueError()
    const snapshotCtx = scopeFromSnapshot(snapshot)
    if (snapshotCtx.principal.legalEntityId !== legalEntityId) throw issueError()
    // W2-22 keeps the public route stateless; the in-process exporter supplies W2-18's request-local issuer context.
    const ctx = issuingCtx ?? snapshotCtx
    if (
      ctx.principal.legalEntityId !== legalEntityId
      || ctx.principal.userAccountId !== snapshotCtx.principal.userAccountId
    ) throw issueError()
    const run = await deps.getRunService().get(runId, ctx)
    if (
      run.legal_entity_id !== legalEntityId
      || run.requested_by !== ctx.principal.userAccountId
      || !['running', 'succeeded'].includes(run.status)
    ) {
      throw new ReportExportUnavailable({ run_id: runId, code: run.error ?? 'RunNotSucceeded' })
    }
    const template = await selectTemplate(run, ctx)
    const first = await deps.queryBuilder.rows(run, 1, ROWS_PER_PAGE, ctx)
    const rows = [...first.rows]
    const pageCount = Math.ceil(first.total_row_count / ROWS_PER_PAGE)
    for (let page = 2; page <= pageCount; page += 1) {
      const next = await deps.queryBuilder.rows(run, page, ROWS_PER_PAGE, ctx)
      rows.push(...next.rows)
    }

    const fields = await semanticFieldsForRoot(template.root)
    const byKey = new Map(fields.map((field) => [field.key, field]))
    const firstRow = first.rows[0]
    assertCurrentVisibility(run, template, fields, firstRow, ctx)
    const requested = requestedFieldKeys(template, firstRow)
    const columns = requested.flatMap((key) => {
      const field = byKey.get(key)
      return field && columnIsVisible(field, ctx)
        ? [{ key, label_ar: field.label_ar, data_type: field.data_type }]
        : []
    })

    const layout = safeLayout(template.layout)
    const totalKeys = layout?.totals.length
      ? layout.totals
      : definitionKeys(template.definition, 'totals').length
        ? definitionKeys(template.definition, 'totals')
        : Object.keys(first.totals)
    const totals: PrintPayload['totals'] = {}
    for (const key of totalKeys) {
      const field = byKey.get(key)
      const total = first.totals[key]
      if (field && total && columnIsVisible(field, ctx)) totals[key] = total
    }

    return {
      kind: printKind(template.key),
      info: {
        id: run.id,
        template_key: template.key,
        template_name_ar: template.name_ar,
        template_version: run.template_version,
        generated_at: run.finished_at ?? run.started_at ?? run.queued_at,
        period_ref: safePeriod(run),
      },
      columns,
      rows,
      totals,
      total_row_count: run.row_count ?? first.total_row_count,
      layout,
    }
  }

  return {
    async issue(runId: string, ctx: ScopeContext): Promise<PrintTokenIssueResponse> {
      let run: ReportRunRow
      try {
        run = await deps.getRunService().get(runId, ctx)
      } catch (error) {
        if (error instanceof NotFoundException) throw issueDenied(runId)
        throw error
      }
      if (run.legal_entity_id !== ctx.principal.legalEntityId) throw issueDenied(runId)
      const template = await selectTemplate(run, ctx)
      const first = await deps.queryBuilder.rows(run, 1, 1, ctx)
      const fields = await semanticFieldsForRoot(template.root)
      // R-18 first (a narrower caller learns ExportVisibilityNarrower), then W2-22's requester rule.
      assertCurrentVisibility(run, template, fields, first.rows[0], ctx)
      if (run.requested_by !== ctx.principal.userAccountId) throw issueDenied(runId)
      if (!['running', 'succeeded'].includes(run.status)) {
        throw new ReportExportUnavailable({ run_id: runId, code: run.error ?? 'RunNotSucceeded' })
      }

      const token = randomBytes(32).toString('base64url')
      const tokenHash = createHash('sha256').update(token, 'utf8').digest('hex')
      const eligibleRun = scoped({
        text: `SELECT r.id, r.legal_entity_id
                 FROM report_run r
                WHERE r.id = $1 AND r.legal_entity_id = $2
                  AND r.status IN ('running','succeeded')`,
        values: [run.id, ctx.principal.legalEntityId],
      }, tenantContext(ctx), { legal_entity: 'r.legal_entity_id' })
      const tokenParameter = eligibleRun.values.length + 1
      const query = {
        text: `INSERT INTO print_token (token_hash, run_id, legal_entity_id, expires_at)
              SELECT $${tokenParameter}, eligible.id, eligible.legal_entity_id, now() + INTERVAL '60 seconds'
                FROM (${eligibleRun.text}) eligible
            RETURNING expires_at`,
        values: [...eligibleRun.values, tokenHash],
      }
      const { rows } = await appPool().query<{ expires_at: Date | string }>(query.text, query.values)
      const issued = rows[0]
      if (!issued) throw new ReportExportUnavailable({ run_id: runId, code: 'RunNotSucceeded' })
      const expiresAt = issued.expires_at instanceof Date
        ? issued.expires_at.toISOString()
        : new Date(issued.expires_at).toISOString()
      return printTokenIssueResponseSchema.parse({ token, expires_at: expiresAt })
    },

    async consume(token: string, ctx?: ScopeContext): Promise<unknown> {
      const tokenHash = createHash('sha256').update(token, 'utf8').digest('hex')
      const { rows } = await appPool().query<{
        run_id: string
        legal_entity_id: string
      }>(
        `UPDATE print_token
            SET consumed_at = now()
          WHERE token_hash = $1 AND consumed_at IS NULL AND expires_at > now()
        RETURNING run_id, legal_entity_id`,
        [tokenHash],
      )
      const consumed = rows[0]
      if (!consumed) throw issueError()
      return readPayload(consumed.run_id, consumed.legal_entity_id, ctx)
    },
  }
}

function contentType(path: string): string {
  switch (extname(path)) {
    case '.html': return 'text/html; charset=utf-8'
    case '.js': return 'text/javascript; charset=utf-8'
    case '.css': return 'text/css; charset=utf-8'
    case '.woff2': return 'font/woff2'
    case '.woff': return 'font/woff'
    case '.svg': return 'image/svg+xml'
    case '.png': return 'image/png'
    case '.jpg':
    case '.jpeg': return 'image/jpeg'
    default: return 'application/octet-stream'
  }
}

async function fulfillPrintAsset(route: Route): Promise<void> {
  const pathname = new URL(route.request().url()).pathname
  let relativeAsset = pathname.slice('/print/'.length)
  if (relativeAsset.endsWith('.html')) relativeAsset = 'print.html'
  const file = resolve(PRINT_BUNDLE, decodeURIComponent(relativeAsset))
  const fromRoot = relative(PRINT_BUNDLE, file)
  if (isAbsolute(fromRoot) || fromRoot.startsWith('..')) {
    await route.fulfill({ status: 404, body: '' })
    return
  }
  try {
    const bytes = await readFile(file)
    await route.fulfill({ status: 200, contentType: contentType(file), body: bytes })
  } catch {
    await route.fulfill({ status: 404, body: '' })
  }
}

function printPage(key: string): string {
  if (key === 'payslip_statement') return 'statement'
  if (key === 'opening_balance_reconciliation') return 'reconciliation'
  return 'report'
}

export type PdfExportOptions = {
  /** A-25: blank the `[data-volatile]` band (run id, generation time) so a rasterised
   *  screenshot baseline is byte-stable. Tests opt in; production prints them. */
  blankVolatile?: boolean
}

export function createPdfExporter(
  printDataService: PrintDataService,
  options: PdfExportOptions = {},
): PdfExporter {
  return {
    async export(run: ReportRunRow, ctx: ScopeContext): Promise<Uint8Array> {
      if (!existsSync(resolve(PRINT_BUNDLE, 'print.html'))) throw new PrintBundleMissing(PRINT_BUNDLE)
      const template = await selectTemplate(run, ctx)
      const issued = await printDataService.issue(run.id, ctx)
      const browser = await chromium.launch({
        headless: true,
        executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH ?? chromium.executablePath(),
      })
      try {
        const context = await browser.newContext({ serviceWorkers: 'block' })
        // Sealed at the context (covers workers too): abort everything, then the two in-process
        // routes, which win because Playwright tries the most recently registered route first.
        await context.routeWebSocket('**', (ws) => ws.close())
        await context.route('**/*', (route) => route.abort())
        await context.route('http://print.invalid/print/**', fulfillPrintAsset)
        const page = await context.newPage()
        let consumeError: unknown
        await context.route('http://print.invalid/api/print/data/**', async (route) => {
          const token = decodeURIComponent(new URL(route.request().url()).pathname.split('/').at(-1) ?? '')
          try {
            const payload = await printDataService.consume(token, ctx) as PrintPayload
            await route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(payload) })
          } catch (error) {
            consumeError = error
            await route.fulfill({ status: 500, contentType: 'application/json; charset=utf-8', body: '{"code":"PrintDataUnavailable"}' })
          }
        })
        await page.emulateMedia({ media: 'print' })
        await page.goto(`http://print.invalid/print/${printPage(template.key)}.html?token=${encodeURIComponent(issued.token)}`, {
          waitUntil: 'networkidle',
        })
        await page.waitForSelector('html[data-print-state="ready"], html[data-print-state="error"]', { timeout: 15_000 })
        if (consumeError) throw consumeError
        const state = await page.locator('html').getAttribute('data-print-state')
        if (state !== 'ready') throw new Error('print page did not load report data')
        await page.evaluate(async () => {
          const pageDocument = Reflect.get(globalThis, 'document') as { fonts?: { ready: Promise<unknown> } }
          await pageDocument.fonts?.ready
        })
        // A-25's blanking is TEST-ONLY (opt-in): the bidi screenshot baseline needs a stable
        // run id/generation time, but a production PDF must print both.
        if (options.blankVolatile) {
          await page.evaluate(() => {
            const pageDocument = Reflect.get(globalThis, 'document') as {
              querySelectorAll: (selector: string) => Iterable<{ textContent: string | null }>
            }
            for (const element of pageDocument.querySelectorAll('[data-volatile]')) element.textContent = ''
          })
        }
        const orientation = await page.locator('[data-print-page]').getAttribute('data-orientation')
        const pdfBytes = await page.pdf({
          format: 'A4',
          landscape: orientation === 'landscape',
          printBackground: true,
          preferCSSPageSize: true,
        })
        return new Uint8Array(pdfBytes)
      } finally {
        await browser.close()
      }
    },
  }
}
