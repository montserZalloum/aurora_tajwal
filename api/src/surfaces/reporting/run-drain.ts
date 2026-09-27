import {
  DOMAIN_ERROR_CODES,
  DomainError,
  reportRunRowSchema,
  type FixedReportResult,
  type ReportDefinition,
  type ReportRunRow,
} from '@tajwal/contracts'
import { ulid } from 'ulid'
import pg from 'pg'
import { createAuditWriter } from '../../kernel/audit/index.js'
import { MASKED_VALUE, scoped, type ScopeContext } from '../../kernel/iam/index.js'
import type { ObjectStore } from '../../kernel/identity/onboarding/index.js'
import { appPool } from '../../platform/db/pool.js'
import { dbConfig } from '../../platform/db/config.js'
import { withTransaction, type Tx } from '../../platform/db/tx.js'
import { runReportRunRowPartitionMaintenance } from '../../platform/jobs/partition-maintenance.js'
import { publishEvent } from '../../platform/sse.js'
import { createLocalVolumeObjectStore } from '../../platform/object-store/index.js'
import { createNotificationRouter } from '../workflow/index.js'
import { semanticFieldsForRoot } from './semantic.service.js'
import { ensureRootPermission } from './root-permissions.js'
import type {
  FixedReportRegistry,
  PdfExporter,
  ReportQueryBuilder,
  XlsxExporter,
} from './index.js'

export const ROW_LIMIT = 50_000
const ROW_INSERT_CHUNK = 1_000
const REPORT_EXPORT_BUCKET = 'report-exports'

function tenantContext(ctx: ScopeContext): ScopeContext {
  return {
    ...ctx,
    scopes: [
      ...ctx.scopes.filter((scope) => scope.kind !== 'legal_entity'),
      { kind: 'legal_entity', ref: ctx.principal.legalEntityId },
    ],
  }
}

type DbReportRun = Omit<ReportRunRow, 'queued_at' | 'started_at' | 'finished_at'> & {
  queued_at: Date | string
  started_at: Date | string | null
  finished_at: Date | string | null
  requested_exports: Array<'xlsx' | 'pdf'>
}

type ClaimedReportRun = { run: ReportRunRow; attempts: number }

class ReportRunLeaseLost extends Error {}

export type ReportRunDrainDependencies = {
  queryBuilder: Pick<ReportQueryBuilder, 'run'>
  fixedRegistry: () => Pick<FixedReportRegistry, 'run'>
  xlsxExporter: () => Pick<XlsxExporter, 'export'>
  pdfExporter: () => Pick<PdfExporter, 'export'>
  objectStore?: ObjectStore
}

export type ReportRunDrainer = {
  drainReportRuns(): Promise<void>
  whenReportDrainIdle(): Promise<void>
  scheduleReportRunDrain(): void
  recoverStaleReportRuns(): Promise<void>
  ensurePartitions(): Promise<void>
}

function instant(value: Date | string | null): string | null {
  if (value === null) return null
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString()
}

function runFromDb(row: DbReportRun): ReportRunRow {
  return reportRunRowSchema.parse({
    ...row,
    queued_at: instant(row.queued_at),
    started_at: instant(row.started_at),
    finished_at: instant(row.finished_at),
  })
}

export function scopeFromSnapshot(snapshot: Record<string, unknown>): ScopeContext {
  const principal = snapshot.principal
  const scopes = snapshot.scopes
  const asOf = snapshot.asOf
  const fieldVisibility = snapshot.fieldVisibility
  if (
    !principal || typeof principal !== 'object'
    || !Array.isArray(scopes)
    || typeof asOf !== 'string'
    || !fieldVisibility || typeof fieldVisibility !== 'object'
  ) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.MissingScopeContext,
      status: 500,
      messageAr: 'لقطة نطاق تشغيل التقرير غير صالحة',
      messageEn: 'report run scope snapshot is incomplete',
    })
  }
  const context = snapshot as unknown as ScopeContext
  if (
    !context.principal.userAccountId
    || !context.principal.legalEntityId
    || context.principal.userAccountId === 'system'
  ) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.MissingScopeContext,
      status: 500,
      messageAr: 'لقطة نطاق تشغيل التقرير غير صالحة',
      messageEn: 'report run scope snapshot has no run principal',
    })
  }
  return context
}

async function claimNextRun(): Promise<ClaimedReportRun | null> {
  return withTransaction(async (tx) => {
    const { rows } = await tx.query<DbReportRun>(
      `SELECT id, template_id, template_version, legal_entity_id, requested_by, trigger,
              schedule_id, period_ref, params, scope_snapshot, queued_at, started_at,
              finished_at, status, row_count, totals, kpis, error, export_keys, trace_id,
              requested_exports, export_errors
         FROM report_run
        WHERE status = 'queued'
        ORDER BY queued_at, id
        FOR UPDATE SKIP LOCKED
        LIMIT 1`,
    )
    const candidate = rows[0]
    if (!candidate) return null
    const { rows: updated } = await tx.query<DbReportRun & { attempts: number }>(
      `UPDATE report_run
          SET status = 'running', started_at = now(), finished_at = NULL, attempts = attempts + 1,
              row_count = NULL, totals = NULL, kpis = '{}'::jsonb, error = NULL,
              export_keys = '{}'::jsonb, export_errors = '{}'::jsonb
        WHERE id = $1 AND legal_entity_id = $2 AND status = 'queued'
      RETURNING id, template_id, template_version, legal_entity_id, requested_by, trigger,
                schedule_id, period_ref, params, scope_snapshot, queued_at, started_at,
                finished_at, status, row_count, totals, kpis, error, export_keys, trace_id,
                requested_exports, export_errors, attempts`,
      [candidate.id, candidate.legal_entity_id],
    )
    if (!updated[0]) return null
    const { attempts, ...runRow } = updated[0]
    return { run: runFromDb(runRow), attempts }
  })
}

async function templateForRun(run: ReportRunRow, ctx: ScopeContext): Promise<{
  key: string
  kind: 'fixed' | 'authored'
  root: string
  definition: ReportDefinition
}> {
  const query = scoped({
    text: `SELECT t.key, t.kind, t.root, t.definition
             FROM report_template t
            WHERE t.id = $1 AND t.legal_entity_id = $2`,
    values: [run.template_id, run.legal_entity_id],
  }, tenantContext(ctx), { legal_entity: 't.legal_entity_id' })
  const { rows } = await appPool().query<{
    key: string
    kind: 'fixed' | 'authored'
    root: string
    definition: ReportDefinition
  }>(query.text, query.values)
  const template = rows[0]
  if (!template) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.PermissionDenied,
      status: 403,
      messageAr: 'قالب التقرير غير متاح ضمن نطاق التشغيل',
      messageEn: 'report template is outside the stored run scope',
    })
  }
  return template
}

function projectedFixedRows(
  result: FixedReportResult,
  fields: Awaited<ReturnType<typeof semanticFieldsForRoot>>,
  ctx: ScopeContext,
): Record<string, unknown>[] {
  return result.rows.map((row) => {
    const output: Record<string, unknown> = {}
    const masked: Record<string, true> = {}
    const storedMasked = row._masked && typeof row._masked === 'object'
      ? row._masked as Record<string, unknown>
      : {}
    for (const [key, value] of Object.entries(row)) {
      if (key === '_masked') continue
      const field = fields.find((candidate) => candidate.key === key)
      if (!field) continue
      const rule = field.visibility_entity && field.visibility_field
        ? ctx.fieldVisibility?.[field.visibility_entity]?.[field.visibility_field] ?? 'visible'
        : 'visible'
      if (rule === 'hidden') continue
      if (rule === 'masked' || storedMasked[key] === true || value === MASKED_VALUE) {
        output[key] = MASKED_VALUE
        masked[key] = true
      } else {
        output[key] = value instanceof Date ? value.toISOString() : value
      }
    }
    if (Object.keys(masked).length > 0) output._masked = masked
    return output
  })
}

async function executeRun(
  run: ReportRunRow,
  deps: ReportRunDrainDependencies,
): Promise<{
  rows: Record<string, unknown>[]
  row_count: number
  totals: Record<string, { value: string; row_count: number }>
  kpis: Record<string, string>
  template: Awaited<ReturnType<typeof templateForRun>>
  ctx: ScopeContext
}> {
  const ctx = scopeFromSnapshot(run.scope_snapshot)
  if (ctx.principal.legalEntityId !== run.legal_entity_id) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.MissingScopeContext,
      status: 500,
      messageAr: 'لقطة نطاق تشغيل التقرير لا تطابق الشركة',
      messageEn: 'report run scope snapshot belongs to another legal entity',
    })
  }
  const template = await templateForRun(run, ctx)
  ensureRootPermission(template.root, ctx)

  if (template.kind === 'authored') {
    const result = await deps.queryBuilder.run(
      template.root,
      template.definition,
      run.params,
      ctx,
      ROW_LIMIT,
    )
    return {
      rows: result.rows,
      row_count: result.total_row_count,
      totals: result.totals,
      kpis: {},
      template,
      ctx,
    }
  }

  const result = await deps.fixedRegistry().run(template.key, run.params, ctx)
  const fields = await semanticFieldsForRoot(`fixed:${template.key}`)
  return {
    rows: projectedFixedRows(result, fields, ctx),
    row_count: result.total_row_count,
    totals: result.totals,
    kpis: result.kpis,
    template,
    ctx,
  }
}

function progress(run: ReportRunRow, phase: string, rowsDone: number, status: ReportRunRow['status']): void {
  try {
    publishEvent({
      kind: 'report_run_progress',
      run_id: run.id,
      phase,
      rows_done: rowsDone,
      status,
      recipient_user_id: run.requested_by,
    })
  } catch (error) {
    // A disconnected progress subscriber cannot strand a claimed run.
    // eslint-disable-next-line no-console
    console.error('report run progress publish failed', error)
  }
}

// R-12 audits a run over person-level data. Some person-grain roots (rm_payslip,
// rm_attendance_day, rm_classified_day) carry the job number, not person_id — both count.
async function hasPersonIdColumn(root: string): Promise<boolean> {
  const { rows } = await appPool().query<{ exposes_person_id: boolean }>(
    `SELECT (
       EXISTS (
         SELECT 1
           FROM pg_attribute a
          WHERE a.attrelid = to_regclass($1)
            AND a.attname IN ('person_id', 'master_job_number')
            AND a.attnum > 0
            AND NOT a.attisdropped
       ) OR EXISTS (
         SELECT 1 FROM semantic_field
          WHERE root = $2 AND source_expr IN ('person_id', 'master_job_number') AND deprecated_at IS NULL
       )
     ) AS exposes_person_id`,
    [`public.rm_${root.replace(/^fixed:/, 'fixed_')}`, root],
  )
  return rows[0]?.exposes_person_id ?? false
}

async function notificationRecipients(run: ReportRunRow, ctx: ScopeContext, tx: Tx): Promise<string[]> {
  if (run.trigger !== 'scheduled' || !run.schedule_id) return [run.requested_by]
  const query = scoped({
    text: `SELECT s.recipients FROM report_schedule s
            WHERE s.id = $1 AND s.legal_entity_id = $2`,
    values: [run.schedule_id, run.legal_entity_id],
  }, tenantContext(ctx), { legal_entity: 's.legal_entity_id' })
  const { rows } = await tx.query<{ recipients: string[] }>(query.text, query.values)
  return rows[0]?.recipients ?? [run.requested_by]
}

async function notifyReady(
  run: ReportRunRow,
  ctx: ScopeContext,
  templateKey: string,
  severity: 'info' | 'warning',
  tx: Tx,
  recipients?: string[],
): Promise<void> {
  const userQuery = scoped({
    text: `SELECT u.display_name FROM user_account u
            WHERE u.id = $1 AND u.legal_entity_id = $2`,
    values: [run.requested_by, run.legal_entity_id],
  }, tenantContext(ctx), { legal_entity: 'u.legal_entity_id' })
  const { rows } = await tx.query<{ display_name: string }>(userQuery.text, userQuery.values)
  const creatorName = rows[0]?.display_name ?? run.requested_by
  await createNotificationRouter().notify({
    kind: 'report_ready',
    severity,
    entity: { type: 'report_run', id: run.id },
    recipients: { userIds: recipients ?? await notificationRecipients(run, ctx, tx) },
    titleAr: severity === 'warning' ? 'تعذر تشغيل التقرير' : 'التقرير جاهز',
    bodyAr: severity === 'warning'
      ? `تعذر تشغيل التقرير ${templateKey} باستخدام نطاق ${creatorName}، صاحب النطاق الذي استُخدم في التشغيل.`
      : `أُنتج التقرير ${templateKey} ضمن نطاق ${creatorName}، صاحب النطاق الذي استُخدم في التشغيل.`,
    link: `/reports/runner?run=${run.id}`,
    dedupeKey: `report_ready:${run.id}`,
  }, tx)
}

function logLeaseLost(runId: string, action: string): void {
  // eslint-disable-next-line no-console
  console.warn(`report run lease lost during ${action}`, { run_id: runId })
}

async function finishFailure(run: ReportRunRow, attempts: number, error: unknown): Promise<void> {
  const detailsKey = error instanceof DomainError
    ? Object.keys(error.details ?? {}).sort()[0]
    : undefined
  const storedError = error instanceof DomainError
    ? detailsKey ? `${error.code}:${detailsKey}` : error.code
    : 'ReportRunFailed:unexpected'
  // Preserve diagnostic text in server logs only; report_run.error is a stable wire code.
  // eslint-disable-next-line no-console
  console.error('report run execution failed', error)

  try {
    const { rows } = await withTransaction(async (tx) => tx.query<{ id: string }>(
      `UPDATE report_run
          SET status = 'failed', error = $4, finished_at = now()
        WHERE id = $1 AND legal_entity_id = $2 AND status = 'running' AND attempts = $3
      RETURNING id`,
      [run.id, run.legal_entity_id, attempts, storedError],
    ))
    if (rows.length === 0) {
      logLeaseLost(run.id, 'failure update')
      return
    }
  } catch (persistError) {
    // A failure while recording a failure is logged, then contained so the worker loop survives.
    // eslint-disable-next-line no-console
    console.error('report run failure persistence failed', persistError)
    return
  }

  if (run.trigger === 'scheduled') {
    try {
      const ctx = scopeFromSnapshot(run.scope_snapshot)
      await withTransaction(async (tx) => {
        const query = scoped({
          text: `SELECT t.key FROM report_template t
                  WHERE t.id = $1 AND t.legal_entity_id = $2`,
          values: [run.template_id, run.legal_entity_id],
        }, tenantContext(ctx), { legal_entity: 't.legal_entity_id' })
        const { rows: templates } = await tx.query<{ key: string }>(query.text, query.values)
        await notifyReady(run, ctx, templates[0]?.key ?? 'report', 'warning', tx, [run.requested_by])
      })
    } catch (notifyError) {
      // Failure notification must not undo the committed terminal status or abort a drain.
      // eslint-disable-next-line no-console
      console.error('scheduled report failure notification failed', notifyError)
    }
  }
  try {
    progress({ ...run, status: 'failed', error: storedError }, 'failed', run.row_count ?? 0, 'failed')
  } catch (progressError) {
    // A missing SSE listener cannot prevent the next claimed run from draining.
    // eslint-disable-next-line no-console
    console.error('report run failure progress publish failed', progressError)
  }
}

function exportContentType(format: 'xlsx' | 'pdf'): string {
  return format === 'xlsx'
    ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    : 'application/pdf'
}

async function storeRunRows(
  run: ReportRunRow,
  attempts: number,
  result: Awaited<ReturnType<typeof executeRun>>,
): Promise<boolean> {
  const storedRows = result.rows.slice(0, ROW_LIMIT).map((data, index) => ({ seq: index + 1, data }))
  const queuedAt = run.queued_at
  try {
    await withTransaction(async (tx) => {
      const { rows: header } = await tx.query<{ id: string }>(
        `UPDATE report_run
            SET row_count = $4, totals = $5::jsonb, kpis = $6::jsonb, error = NULL
          WHERE id = $1 AND legal_entity_id = $2 AND status = 'running' AND attempts = $3
        RETURNING id`,
        [run.id, run.legal_entity_id, attempts, result.row_count, JSON.stringify(result.totals), JSON.stringify(result.kpis)],
      )
      if (header.length === 0) throw new ReportRunLeaseLost()
      for (let offset = 0; offset < storedRows.length; offset += ROW_INSERT_CHUNK) {
        const chunk = storedRows.slice(offset, offset + ROW_INSERT_CHUNK)
        const { rows: inserted } = await tx.query<{ run_id: string }>(
          `INSERT INTO report_run_row (run_id, seq, created_at, data)
           SELECT r.id, item.seq, $3::timestamptz, item.data
             FROM jsonb_to_recordset($2::jsonb) AS item(seq integer, data jsonb)
             JOIN report_run r ON r.id = $1 AND r.legal_entity_id = $4
                              AND r.status = 'running' AND r.attempts = $5
           ON CONFLICT (run_id, seq, created_at) DO UPDATE SET data = EXCLUDED.data
           RETURNING run_id`,
          [run.id, JSON.stringify(chunk), queuedAt, run.legal_entity_id, attempts],
        )
        if (inserted.length !== chunk.length) throw new ReportRunLeaseLost()
      }
    })
  } catch (error) {
    if (error instanceof ReportRunLeaseLost) {
      logLeaseLost(run.id, 'row storage')
      return false
    }
    throw error
  }
  progress(run, 'rows', storedRows.length, 'running')
  return true
}

async function saveExportKey(
  run: ReportRunRow,
  attempts: number,
  format: 'xlsx' | 'pdf',
  key: string,
  rowCount: number,
): Promise<boolean> {
  const { rows } = await withTransaction(async (tx) => tx.query<{ id: string }>(
    `UPDATE report_run
        SET export_keys = COALESCE(export_keys, '{}'::jsonb) || jsonb_build_object($4::text, $5::text),
            export_errors = COALESCE(export_errors, '{}'::jsonb) - $4::text
      WHERE id = $1 AND legal_entity_id = $2 AND status = 'running' AND attempts = $3
    RETURNING id`,
    [run.id, run.legal_entity_id, attempts, format, key],
  ))
  if (rows.length === 0) {
    logLeaseLost(run.id, `export ${format} key update`)
    return false
  }
  progress(run, `export_${format}`, rowCount, 'running')
  return true
}

async function saveExportError(
  run: ReportRunRow,
  attempts: number,
  format: 'xlsx' | 'pdf',
  code: string,
): Promise<boolean> {
  const { rows } = await withTransaction(async (tx) => tx.query<{ id: string }>(
    `UPDATE report_run
        SET export_errors = COALESCE(export_errors, '{}'::jsonb) || jsonb_build_object($4::text, $5::text)
      WHERE id = $1 AND legal_entity_id = $2 AND status = 'running' AND attempts = $3
    RETURNING id`,
    [run.id, run.legal_entity_id, attempts, format, code],
  ))
  if (rows.length === 0) {
    logLeaseLost(run.id, `export ${format} error update`)
    return false
  }
  return true
}

async function markSucceeded(
  run: ReportRunRow,
  attempts: number,
  result: Awaited<ReturnType<typeof executeRun>>,
): Promise<boolean> {
  const requestId = run.trace_id ?? ulid()
  const marked = await withTransaction(async (tx) => {
    const { rows } = await tx.query<{ id: string }>(
      `UPDATE report_run
          SET status = 'succeeded', finished_at = now(), error = NULL
        WHERE id = $1 AND legal_entity_id = $2 AND status = 'running' AND attempts = $3
      RETURNING id`,
      [run.id, run.legal_entity_id, attempts],
    )
    if (rows.length === 0) return false
    if (await hasPersonIdColumn(result.template.root)) {
      await createAuditWriter().write({
        actorId: result.ctx.principal.userAccountId,
        legalEntityId: run.legal_entity_id,
        actorRole: result.ctx.principal.roles[0] ?? null,
        realm: result.ctx.principal.realm,
        entityType: 'report_run',
        entityId: run.id,
        action: 'read',
        before: null,
        after: {
          template_key: result.template.key,
          template_version: run.template_version,
          row_count: result.row_count,
          trigger: run.trigger,
          schedule_id: run.schedule_id,
        },
        reason: null,
        reasonCodeId: null,
        ip: null,
        station: null,
        requestId,
      })
    }
    await notifyReady(run, result.ctx, result.template.key, 'info', tx)
    return true
  })
  if (!marked) {
    logLeaseLost(run.id, 'success update')
    return false
  }
  progress({ ...run, status: 'succeeded', row_count: result.row_count }, 'succeeded', result.row_count, 'succeeded')
  return true
}

async function runOne(run: ReportRunRow, attempts: number, deps: ReportRunDrainDependencies): Promise<void> {
  const objects = deps.objectStore ?? createLocalVolumeObjectStore()
  progress(run, 'started', 0, 'running')
  let result: Awaited<ReturnType<typeof executeRun>>
  try {
    result = await executeRun(run, deps)
    if (!await storeRunRows(run, attempts, result)) return
  } catch (error) {
    await finishFailure(run, attempts, error)
    return
  }

  const resultRun: ReportRunRow = {
    ...run,
    row_count: result.row_count,
    totals: result.totals,
    kpis: result.kpis,
  }
  for (const format of run.requested_exports) {
    try {
      const bytes = format === 'xlsx'
        ? await deps.xlsxExporter().export(resultRun, result.ctx)
        : await deps.pdfExporter().export(resultRun, result.ctx)
      const stored = await objects.put({
        bucket: REPORT_EXPORT_BUCKET,
        file: { bytes, contentType: exportContentType(format), originalName: `${run.id}.${format}` },
        uploadedBy: run.requested_by,
      })
      if (!await saveExportKey(run, attempts, format, stored.key, result.row_count)) return
    } catch (error) {
      const code = error instanceof DomainError ? error.code : 'ExportFailed'
      // Export failure is independent of row success; no exception text enters persisted state.
      // eslint-disable-next-line no-console
      console.error(`report run ${format} export failed`, error)
      try {
        if (!await saveExportError(run, attempts, format, code)) return
      } catch (persistError) {
        // The completed rows still succeed even if export diagnostics cannot be stored.
        // eslint-disable-next-line no-console
        console.error(`report run ${format} export error persistence failed`, persistError)
      }
    }
  }
  try {
    if (!await markSucceeded(run, attempts, result)) return
  } catch (error) {
    await finishFailure(run, attempts, error)
  }
}

let configuredDrainer: ReportRunDrainer | null = null

export function configureReportRunDrainer(factory: () => ReportRunDrainer): ReportRunDrainer {
  configuredDrainer ??= factory()
  return configuredDrainer
}

export function productionReportRunDrainer(): ReportRunDrainer {
  if (!configuredDrainer) throw new Error('report run drainer has not been configured')
  return configuredDrainer
}

export function createReportRunDrainer(deps: ReportRunDrainDependencies): ReportRunDrainer {
  let activeDrain: Promise<void> | null = null
  let requestedWhileDraining = false
  const scheduledDrains = new Set<Promise<void>>()
  const inFlightRunIds = new Set<string>()
  let partitionPromise: Promise<void> | null = null

  async function ensurePartitions(): Promise<void> {
    if (!partitionPromise) {
      const pending = runReportRunRowPartitionMaintenance().then(() => undefined)
      partitionPromise = pending
      try {
        await pending
      } catch (error) {
        if (partitionPromise === pending) partitionPromise = null
        throw error
      }
      return
    }
    await partitionPromise
  }

  function autoDrainDisabled(): boolean {
    return process.env.REPORT_RUN_AUTO_DRAIN_DISABLED === '1'
  }

  function logError(error: unknown, action: string): void {
    // eslint-disable-next-line no-console
    console.error(`report run ${action} failed`, error)
  }

  async function drainReportRuns(): Promise<void> {
    await ensurePartitions()
    if (activeDrain) {
      requestedWhileDraining = true
      return activeDrain
    }
    let thisDrain: Promise<void>
    thisDrain = (async () => {
      do {
        requestedWhileDraining = false
        while (true) {
          const claim = await claimNextRun()
          if (!claim) break
          const { run, attempts } = claim
          inFlightRunIds.add(run.id)
          try {
            await runOne(run, attempts, deps)
          } catch (error) {
            await finishFailure(run, attempts, error)
          } finally {
            inFlightRunIds.delete(run.id)
          }
        }
      } while (requestedWhileDraining)
    })().finally(() => {
      if (activeDrain === thisDrain) activeDrain = null
    })
    activeDrain = thisDrain
    return thisDrain
  }

  async function whenReportDrainIdle(): Promise<void> {
    while (scheduledDrains.size > 0 || activeDrain) {
      await Promise.all([...scheduledDrains, ...(activeDrain ? [activeDrain] : [])])
    }
  }

  function scheduleReportRunDrain(): void {
    if (autoDrainDisabled()) return
    let scheduled: Promise<void>
    scheduled = new Promise<void>((resolve) => setImmediate(resolve))
      .then(() => drainReportRuns())
      .catch((error: unknown) => logError(error, 'drain'))
      .finally(() => scheduledDrains.delete(scheduled))
    scheduledDrains.add(scheduled)
  }

  async function recoverStaleReportRuns(): Promise<void> {
    await ensurePartitions()
    const configuredMinutes = Number(process.env.REPORT_RUN_STALE_MINUTES)
    const staleMinutes = Number.isFinite(configuredMinutes) && configuredMinutes > 0 ? configuredMinutes : 30
    // appPool deliberately lacks DELETE on report_run_row (INV-10); retry cleanup
    // clears protected result rows and the header atomically through the owner URL.
    const owner = new pg.Client({ connectionString: dbConfig().ownerUrl })
    await owner.connect()
    let rows: DbReportRun[]
    try {
      await owner.query('BEGIN')
      const { rows: staleRuns } = await owner.query<{ id: string; legal_entity_id: string; attempts: number }>(
        `SELECT id, legal_entity_id, attempts FROM report_run
          WHERE status = 'running'
            AND started_at < now() - ($1::double precision * interval '1 minute')
            AND NOT (id = ANY($2::text[]))
          ORDER BY started_at, id
          FOR UPDATE SKIP LOCKED`,
        [staleMinutes, [...inFlightRunIds]],
      )
      rows = []
      for (const stale of staleRuns) {
        await owner.query(
          `DELETE FROM report_run_row rr
            USING report_run r
           WHERE rr.run_id = r.id AND r.id = $1 AND r.legal_entity_id = $2`,
          [stale.id, stale.legal_entity_id],
        )
        const { rows: updated } = await owner.query<DbReportRun>(
          `UPDATE report_run r
              SET status = CASE WHEN r.attempts < 3 THEN 'queued' ELSE 'failed' END,
                  started_at = CASE WHEN r.attempts < 3 THEN NULL ELSE r.started_at END,
                  finished_at = CASE WHEN r.attempts < 3 THEN NULL ELSE now() END,
                  error = CASE WHEN r.attempts < 3 THEN NULL ELSE 'StaleRunAbandoned' END,
                  row_count = NULL,
                  totals = NULL,
                  kpis = '{}'::jsonb,
                  export_keys = '{}'::jsonb,
                  export_errors = '{}'::jsonb
            WHERE r.id = $1 AND r.legal_entity_id = $2 AND r.status = 'running'
          RETURNING r.id, r.template_id, r.template_version, r.legal_entity_id, r.requested_by,
                    r.trigger, r.schedule_id, r.period_ref, r.params, r.scope_snapshot, r.queued_at,
                    r.started_at, r.finished_at, r.status, r.row_count, r.totals, r.kpis, r.error,
                    r.export_keys, r.trace_id, r.requested_exports, r.export_errors`,
          [stale.id, stale.legal_entity_id],
        )
        if (updated[0]) rows.push(updated[0])
      }
      await owner.query('COMMIT')
    } catch (error) {
      await owner.query('ROLLBACK').catch(() => {})
      throw error
    } finally {
      await owner.end()
    }
    for (const row of rows) {
      const run = runFromDb(row)
      progress(run, run.status === 'failed' ? 'failed' : 'recovered', run.row_count ?? 0, run.status)
      if (run.status === 'failed' && run.trigger === 'scheduled') {
        try {
          const ctx = scopeFromSnapshot(run.scope_snapshot)
          await withTransaction(async (tx) => {
            const query = scoped({
              text: `SELECT t.key FROM report_template t
                      WHERE t.id = $1 AND t.legal_entity_id = $2`,
              values: [run.template_id, run.legal_entity_id],
            }, tenantContext(ctx), { legal_entity: 't.legal_entity_id' })
            const { rows: templates } = await tx.query<{ key: string }>(query.text, query.values)
            await notifyReady(run, ctx, templates[0]?.key ?? 'report', 'warning', tx, [run.requested_by])
          })
        } catch (error) {
          // Stale terminal notification is best effort after the failure commit.
          // eslint-disable-next-line no-console
          console.error('stale scheduled report notification failed', error)
        }
      }
    }
  }

  return { drainReportRuns, whenReportDrainIdle, scheduleReportRunDrain, recoverStaleReportRuns, ensurePartitions }
}

export function scheduleReportRunDrain(): void {
  productionReportRunDrainer().scheduleReportRunDrain()
}

export function drainReportRuns(): Promise<void> {
  return productionReportRunDrainer().drainReportRuns()
}

export function whenReportDrainIdle(): Promise<void> {
  return productionReportRunDrainer().whenReportDrainIdle()
}

let started = false
let sweepTimer: NodeJS.Timeout | undefined
let sweepRunning = false

async function runSweepTick(
  drainer: ReportRunDrainer,
  scheduleSweep: (now: Date) => Promise<void>,
  now: Date,
): Promise<void> {
  if (sweepRunning) return
  sweepRunning = true
  try {
    await drainer.recoverStaleReportRuns()
    await scheduleSweep(now)
    await drainer.drainReportRuns()
  } finally {
    sweepRunning = false
  }
}

export function startReportRunDrain(scheduleSweep: (now: Date) => Promise<void>): void {
  if (started) return
  const rawInterval = Number(process.env.REPORT_RUN_SWEEP_MS)
  const intervalMs = Number.isFinite(rawInterval) ? rawInterval : 60_000
  if (process.env.REPORT_RUN_AUTO_DRAIN_DISABLED === '1' || intervalMs <= 0) return
  started = true
  const drainer = productionReportRunDrainer()
  void drainer.ensurePartitions()
    .then(async () => {
      if (process.env.REPORT_RUN_AUTO_DRAIN_DISABLED === '1') return
      await runSweepTick(drainer, scheduleSweep, new Date())
    })
    .catch((error: unknown) => {
      // eslint-disable-next-line no-console
      console.error('report run boot sweep failed', error)
    })
  sweepTimer = setInterval(() => {
    void runSweepTick(drainer, scheduleSweep, new Date())
      .catch((error: unknown) => {
        // eslint-disable-next-line no-console
        console.error('report run interval sweep failed', error)
      })
  }, intervalMs)
  sweepTimer.unref()
}
