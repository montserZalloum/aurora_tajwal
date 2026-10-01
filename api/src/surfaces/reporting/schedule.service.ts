import { NotFoundException } from '@nestjs/common'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  reportScheduleRowSchema,
  type ReportScheduleRequest,
  type ReportScheduleRecipientOption,
  type ReportScheduleRecipientsResponse,
  type ReportScheduleRow,
  type ReportSchedulesResponse,
} from '@tajwal/contracts'
import { ulid } from 'ulid'
import { createAuditWriter } from '../../kernel/audit/index.js'
import {
  buildScopeContextForUser,
  createAuthService,
  scoped,
  type ScopeContext,
} from '../../kernel/iam/index.js'
import type { CloseHookEvent } from '../../money/payroll/close/close-hooks.js'
import type { PeriodRow } from '../../money/payroll/close/support.js'
import { appPool } from '../../platform/db/pool.js'
import { onCommit, withTransaction, type Tx } from '../../platform/db/tx.js'
import { publishEvent } from '../../platform/sse.js'
import { BUSINESS_TIMEZONE, today, toBusinessDate } from '../../platform/time.js'
import { createNotificationRouter } from '../workflow/index.js'
import { scheduleReportRunDrain } from './run-drain.js'
import { ensureRootPermission } from './root-permissions.js'

type ScheduleDbRow = Omit<ReportScheduleRow, 'next_run_at' | 'created_at'> & {
  next_run_at: Date | string
  created_at: Date | string
  anchor_time: string
}

type ScheduleForSweep = {
  id: string
  template_id: string
  legal_entity_id: string
  cadence: ReportScheduleRow['cadence']
  anchor_time: string
  anchor_day: number | null
  params: Record<string, unknown>
  recipients: string[]
  active: boolean
  next_run_at: Date | string
  last_run_id: string | null
  created_by: string
  created_at: Date | string
  paused_by: string | null
  template_name_ar: string
  template_version: number
  root: string
}

const SCHEDULE_SCOPE = { legal_entity: 's.legal_entity_id' } as const

export type ReportScheduleAuditRequest = { requestId: string; ip: string | null }

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString()
}

function rowFromDb(row: ScheduleDbRow): ReportScheduleRow {
  return reportScheduleRowSchema.parse({
    ...row,
    anchor_time: row.anchor_time.slice(0, 8),
    next_run_at: iso(row.next_run_at),
    created_at: iso(row.created_at),
  })
}

function validation(message: string, details: Record<string, unknown> = {}): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr: 'بيانات الجدولة غير صالحة',
    messageEn: message,
    details,
  })
}

function denied(message: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.PermissionDenied,
    status: 403,
    messageAr: 'ليست لديك صلاحية لهذا الإجراء',
    messageEn: message,
  })
}

function requireCanRun(ctx: ScopeContext, root: string): void {
  if (!createAuthService().can(ctx.principal, 'reporting.report.run')) throw denied('reporting.report.run is required')
  ensureRootPermission(root, ctx)
}

function scheduleScope(ctx: ScopeContext): ScopeContext {
  return {
    ...ctx,
    scopes: [...ctx.scopes.filter((scope) => scope.kind !== 'legal_entity'), { kind: 'legal_entity', ref: ctx.principal.legalEntityId }],
  }
}

function contextCovers(creator: ScopeContext, reader: ScopeContext): boolean {
  if (creator.principal.legalEntityId !== reader.principal.legalEntityId) return false
  const readerEntity = reader.scopes.some((scope) =>
    scope.kind === 'legal_entity' && scope.ref === creator.principal.legalEntityId)
  return creator.scopes.every((scope) => readerEntity || reader.scopes.some((candidate) =>
    candidate.kind === scope.kind && candidate.ref === scope.ref))
}

type ScheduleRecipientCandidate = { id: string; display_name_ar: string }
type RecipientEligibility =
  | { eligible: true }
  | { eligible: false; reason: 'permission' | 'scope' | 'context' }

async function activeScheduleRecipients(
  userIds: readonly string[] | null,
  creator: ScopeContext,
): Promise<ScheduleRecipientCandidate[]> {
  const idFilter = userIds === null ? '' : 'AND u.id = ANY($1::text[])'
  const entityParameter = userIds === null ? '$1' : '$2'
  const values = userIds === null ? [creator.principal.legalEntityId] : [userIds, creator.principal.legalEntityId]
  const query = scoped({
    text: `SELECT u.id, u.display_name AS display_name_ar FROM user_account u
            WHERE u.legal_entity_id = ${entityParameter} AND u.realm = 'staff' AND u.status = 'active'
              AND u.is_system = false
              ${idFilter}`,
    values,
  }, scheduleScope(creator), { legal_entity: 'u.legal_entity_id' })
  const { rows } = await appPool().query<ScheduleRecipientCandidate>(
    `${query.text} ORDER BY u.id`,
    query.values,
  )
  return rows
}

async function scheduleRecipientEligibility(
  userId: string,
  creator: ScopeContext,
  root: string,
): Promise<RecipientEligibility> {
  let recipient: ScopeContext
  try {
    recipient = await buildScopeContextForUser(userId, creator.asOf)
    requireCanRun(recipient, root)
  } catch (error) {
    return {
      eligible: false,
      reason: error instanceof DomainError && error.status === 403 ? 'permission' : 'context',
    }
  }
  return contextCovers(creator, recipient)
    ? { eligible: true }
    : { eligible: false, reason: 'scope' }
}

async function validateRecipients(
  userIds: readonly string[],
  creator: ScopeContext,
  root: string,
): Promise<string[]> {
  const uniqueIds = [...new Set(userIds)]
  const rows = await activeScheduleRecipients(uniqueIds, creator)
  if (rows.length !== uniqueIds.length) {
    throw validation('every recipient must be an active staff account in the same legal entity', { recipients: uniqueIds })
  }
  for (const { id } of rows) {
    const eligibility = await scheduleRecipientEligibility(id, creator, root)
    if (eligibility.eligible) continue
    if (eligibility.reason === 'permission') {
      throw validation('every recipient must hold reporting.report.run and the report root read permission', { recipient: id })
    }
    if (eligibility.reason === 'scope') throw validation('recipient scopes must cover the schedule creator scope', { recipient: id })
    throw validation('every recipient must be active and have a current scope context', { recipient: id })
  }
  return uniqueIds
}

const localDateTime = new Intl.DateTimeFormat('en-CA', {
  timeZone: BUSINESS_TIMEZONE,
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
})

function localSlot(date: string, time: string): string {
  const [year, month, day] = date.split('-').map(Number)
  const [hour, minute, second = 0] = time.split(':').map(Number)
  const target = Date.UTC(year!, month! - 1, day!, hour!, minute!, second!)
  let guess = target
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const parts = Object.fromEntries(localDateTime.formatToParts(new Date(guess)).map((part) => [part.type, part.value]))
    const represented = Date.UTC(
      Number(parts['year']), Number(parts['month']) - 1, Number(parts['day']),
      Number(parts['hour']), Number(parts['minute']), Number(parts['second']),
    )
    const adjustment = target - represented
    if (adjustment === 0) break
    guess += adjustment
  }
  return new Date(guess).toISOString()
}

function shiftDate(date: string, days: number): string {
  const value = new Date(`${date}T12:00:00.000Z`)
  value.setUTCDate(value.getUTCDate() + days)
  return value.toISOString().slice(0, 10)
}

function monthDate(date: string, months: number, day: number): string {
  const [year, month] = date.split('-').map(Number)
  return new Date(Date.UTC(year!, month! - 1 + months, day, 12)).toISOString().slice(0, 10)
}

function firstSlotAfter(
  cadence: ReportScheduleRow['cadence'],
  anchorTime: string,
  anchorDay: number | null,
  after: Date,
): string {
  const localToday = toBusinessDate(after)
  if (cadence === 'monthly_on_day') {
    let candidate = localSlot(monthDate(localToday, 0, anchorDay!), anchorTime)
    if (candidate <= after.toISOString()) candidate = localSlot(monthDate(localToday, 1, anchorDay!), anchorTime)
    return candidate
  }
  if (cadence === 'monthly_on_close') {
    let candidate = localSlot(monthDate(localToday, 1, 1), anchorTime)
    if (candidate <= after.toISOString()) candidate = localSlot(monthDate(localToday, 2, 1), anchorTime)
    return candidate
  }
  const interval = cadence === 'weekly' ? 7 : 1
  let date = localToday
  let candidate = localSlot(date, anchorTime)
  while (candidate <= after.toISOString()) {
    date = shiftDate(date, interval)
    candidate = localSlot(date, anchorTime)
  }
  return candidate
}

function nextSlotAfter(schedule: Pick<ScheduleForSweep, 'cadence' | 'anchor_time' | 'anchor_day' | 'next_run_at'>, now: Date): string {
  if (schedule.cadence === 'monthly_on_close') return iso(schedule.next_run_at)
  let date = toBusinessDate(new Date(schedule.next_run_at))
  let candidate = localSlot(date, schedule.anchor_time)
  while (candidate <= now.toISOString()) {
    if (schedule.cadence === 'daily') date = shiftDate(date, 1)
    else if (schedule.cadence === 'weekly') date = shiftDate(date, 7)
    else date = monthDate(date, 1, schedule.anchor_day!)
    candidate = localSlot(date, schedule.anchor_time)
  }
  return candidate
}

function serializeScheduleAudit(row: ReportScheduleRow): Record<string, unknown> {
  return {
    id: row.id,
    template_id: row.template_id,
    legal_entity_id: row.legal_entity_id,
    cadence: row.cadence,
    anchor_time: row.anchor_time,
    anchor_day: row.anchor_day,
    params: row.params,
    recipients: row.recipients,
    active: row.active,
    next_run_at: row.next_run_at,
    last_run_id: row.last_run_id,
    created_by: row.created_by,
    created_at: row.created_at,
    paused_by: row.paused_by,
  }
}

function writeScheduleAudit(
  actor: ScopeContext,
  scheduleId: string,
  action: 'create' | 'update',
  before: ReportScheduleRow | null,
  after: ReportScheduleRow,
  request?: ReportScheduleAuditRequest,
): Promise<string> {
  return createAuditWriter().write({
    actorId: actor.principal.userAccountId,
    legalEntityId: actor.principal.legalEntityId,
    actorRole: actor.principal.roles[0] ?? null,
    realm: actor.principal.realm,
    entityType: 'report_schedule',
    entityId: scheduleId,
    action,
    before: before ? serializeScheduleAudit(before) : null,
    after: serializeScheduleAudit(after),
    reason: null,
    reasonCodeId: null,
    ip: request?.ip ?? null,
    station: null,
    requestId: request?.requestId ?? ulid(),
  })
}

function progress(runId: string, recipientId: string, status: 'queued' | 'failed'): void {
  try {
    publishEvent({
      kind: 'report_run_progress',
      run_id: runId,
      phase: status,
      rows_done: 0,
      status,
      recipient_user_id: recipientId,
    })
  } catch (error) {
    // An unavailable SSE listener cannot roll back a scheduled report or period close.
    // eslint-disable-next-line no-console
    console.error('scheduled report progress publish failed', error)
  }
}

async function notifyScheduleFailure(
  tx: Tx,
  runId: string,
  schedule: Pick<ScheduleForSweep, 'created_by' | 'legal_entity_id' | 'template_name_ar' | 'template_version'>,
): Promise<void> {
  const { rows } = await tx.query<{ display_name: string }>(
    `SELECT CASE WHEN is_system THEN 'النظام' ELSE display_name END AS display_name FROM user_account
      WHERE id = $1 AND legal_entity_id = $2`,
    [schedule.created_by, schedule.legal_entity_id],
  )
  const creatorName = rows[0]?.display_name ?? schedule.created_by
  await createNotificationRouter().notify({
    kind: 'report_ready',
    severity: 'warning',
    entity: { type: 'report_run', id: runId },
    recipients: { userIds: [schedule.created_by] },
    titleAr: 'تعذر تشغيل التقرير المجدول',
    bodyAr: `تعذر تشغيل التقرير «${schedule.template_name_ar}»، الإصدار ${schedule.template_version}، ضمن نطاق ${creatorName} بعد تغيّر صلاحيات منشئ الجدول.`,
    link: `/reports/runner?run=${runId}`,
    dedupeKey: `report_ready:${runId}`,
  }, tx)
}

async function notifyScheduleFailureBestEffort(
  tx: Tx,
  runId: string,
  schedule: Pick<ScheduleForSweep, 'created_by' | 'legal_entity_id' | 'template_name_ar' | 'template_version'>,
): Promise<void> {
  await tx.query('SAVEPOINT report_schedule_warning')
  try {
    await notifyScheduleFailure(tx, runId, schedule)
    await tx.query('RELEASE SAVEPOINT report_schedule_warning')
  } catch (error) {
    await tx.query('ROLLBACK TO SAVEPOINT report_schedule_warning').catch(() => {})
    await tx.query('RELEASE SAVEPOINT report_schedule_warning').catch(() => {})
    // eslint-disable-next-line no-console
    console.error('scheduled report warning failed', error)
  }
}

function fallbackFailureSnapshot(schedule: Pick<ScheduleForSweep, 'created_by' | 'legal_entity_id'>, asOf: string): ScopeContext {
  // Inactive accounts cannot be rehydrated. Failed rows are never drained; this minimal snapshot keeps their status auditable.
  return {
    principal: {
      userAccountId: schedule.created_by,
      realm: 'staff',
      roles: [],
      permissions: [],
      legalEntityId: schedule.legal_entity_id,
    },
    scopes: [{ kind: 'legal_entity', ref: schedule.legal_entity_id }],
    asOf,
    fieldVisibility: {},
  }
}

async function creatorScope(
  schedule: Pick<ScheduleForSweep, 'created_by' | 'legal_entity_id' | 'root'>,
  asOf: string,
): Promise<{ ctx: ScopeContext | null; allowed: boolean }> {
  let ctx: ScopeContext
  try {
    ctx = await buildScopeContextForUser(schedule.created_by, asOf)
  } catch {
    return { ctx: null, allowed: false }
  }
  if (ctx.principal.legalEntityId !== schedule.legal_entity_id) return { ctx, allowed: false }
  try {
    requireCanRun(ctx, schedule.root)
    return { ctx, allowed: true }
  } catch {
    return { ctx, allowed: false }
  }
}

async function insertScheduledRun(
  tx: Tx,
  schedule: ScheduleForSweep,
  scopeSnapshot: ScopeContext,
  periodRef: string | null,
  failed: boolean,
): Promise<string | null> {
  const id = ulid()
  const { rows } = await tx.query<{ id: string }>(
    `INSERT INTO report_run
     (id, template_id, template_version, legal_entity_id, requested_by, trigger, schedule_id,
        period_ref, params, scope_snapshot, queued_at, finished_at, status, error, trace_id, requested_exports, kpis)
     VALUES ($1,$2,$3,$4,$5,'scheduled',$6,$7,$8::jsonb,$9::jsonb,now(),
             CASE WHEN $10 = 'failed' THEN now() ELSE NULL END,$10,$11,$12,'{}'::text[],'{}'::jsonb)
     ON CONFLICT (schedule_id, period_ref) DO NOTHING
     RETURNING id`,
    [
      id, schedule.template_id, schedule.template_version, schedule.legal_entity_id,
      schedule.created_by, schedule.id, periodRef, JSON.stringify(schedule.params),
      JSON.stringify(scopeSnapshot), failed ? 'failed' : 'queued',
      failed ? 'ScheduleCreatorLacksAccess' : null, ulid(),
    ],
  )
  return rows[0]?.id ?? null
}

async function lockDueSchedules(tx: Tx, now: Date): Promise<ScheduleForSweep[]> {
  const { rows } = await tx.query<ScheduleForSweep>(
    `SELECT s.id, s.template_id, s.legal_entity_id, s.cadence, s.anchor_time::text AS anchor_time,
            s.anchor_day, s.params, s.recipients, s.active, s.next_run_at, s.last_run_id,
            s.created_by, s.created_at, s.paused_by, t.name_ar AS template_name_ar,
            t.version AS template_version, t.root
       FROM report_schedule s
       JOIN report_template t ON t.id = s.template_id AND t.legal_entity_id = s.legal_entity_id
      WHERE s.active = true AND s.cadence <> 'monthly_on_close' AND s.next_run_at <= $1::timestamptz
      ORDER BY s.next_run_at, s.id
      FOR UPDATE OF s SKIP LOCKED`,
    [now.toISOString()],
  )
  return rows
}

async function insertRunForClose(
  event: CloseHookEvent,
  tx: Tx,
  schedule: ScheduleForSweep,
): Promise<void> {
  const scope = await creatorScope(schedule, today())
  const snapshot = scope.ctx ?? fallbackFailureSnapshot(schedule, today())
  const runId = await insertScheduledRun(tx, schedule, snapshot, event.period.year_month, !scope.allowed)
  if (!runId) return
  await tx.query(
    `UPDATE report_schedule SET last_run_id = $3
      WHERE id = $1 AND legal_entity_id = $2`,
    [schedule.id, schedule.legal_entity_id, runId],
  )
  if (!scope.allowed) {
    await notifyScheduleFailureBestEffort(tx, runId, schedule)
    onCommit(tx, () => progress(runId, schedule.created_by, 'failed'))
  } else {
    onCommit(tx, () => {
      progress(runId, schedule.created_by, 'queued')
      scheduleReportRunDrain()
    })
  }
}

export function createReportScheduleService() {
  async function loadScopedSchedule(id: string, ctx: ScopeContext, tx?: Tx): Promise<ReportScheduleRow> {
    const query = scoped({
      text: `SELECT s.id, s.template_id, s.legal_entity_id, s.cadence, s.anchor_time::text AS anchor_time,
                    s.anchor_day, s.params, s.recipients, s.active, s.next_run_at, s.last_run_id,
                    s.created_by, s.created_at, s.paused_by
               FROM report_schedule s
              WHERE s.id = $1 AND s.legal_entity_id = $2 AND s.created_by = $3`,
      values: [id, ctx.principal.legalEntityId, ctx.principal.userAccountId],
    }, scheduleScope(ctx), SCHEDULE_SCOPE)
    const { rows } = await (tx ?? appPool()).query<ScheduleDbRow>(query.text, query.values)
    if (!rows[0]) throw new NotFoundException('report schedule not found')
    return rowFromDb(rows[0])
  }

  async function scheduleTemplate(templateId: string, ctx: ScopeContext): Promise<{ key: string; root: string; version: number }> {
    const query = scoped({
      text: `SELECT t.key, t.root, t.version FROM report_template t
              WHERE t.id = $1 AND t.legal_entity_id = $2 AND t.status = 'published'`,
      values: [templateId, ctx.principal.legalEntityId],
    }, scheduleScope(ctx), { legal_entity: 't.legal_entity_id' })
    const { rows } = await appPool().query<{ key: string; root: string; version: number }>(query.text, query.values)
    if (!rows[0]) throw validation('schedule requires a published report template', { template_id: templateId })
    requireCanRun(ctx, rows[0].root)
    return rows[0]
  }

  async function persist(
    input: ReportScheduleRequest,
    ctx: ScopeContext,
    id: string,
    tx: Tx,
    request?: ReportScheduleAuditRequest,
  ): Promise<ReportScheduleRow> {
    const template = await scheduleTemplate(input.template_id, ctx)
    requireCanRun(ctx, template.root)
    const recipients = await validateRecipients(input.recipients, ctx, template.root)
    const nextRunAt = firstSlotAfter(input.cadence, input.anchor_time, input.anchor_day ?? null, new Date())
    await tx.query(
      `INSERT INTO report_schedule
         (id, template_id, legal_entity_id, cadence, anchor_time, anchor_day, params,
          recipients, active, next_run_at, created_by, created_at)
       VALUES ($1,$2,$3,$4,$5::time,$6,$7::jsonb,$8::text[],true,$9::timestamptz,$10,now())`,
      [id, input.template_id, ctx.principal.legalEntityId, input.cadence, input.anchor_time,
        input.anchor_day ?? null, JSON.stringify(input.params), recipients, nextRunAt, ctx.principal.userAccountId],
    )
    const row = await loadScopedSchedule(id, ctx, tx)
    await writeScheduleAudit(ctx, id, 'create', null, row, request)
    return row
  }

  return {
    async recipients(templateId: string, ctx: ScopeContext): Promise<ReportScheduleRecipientsResponse> {
      const template = await scheduleTemplate(templateId, ctx)
      const candidates = await activeScheduleRecipients(null, ctx)
      const items: ReportScheduleRecipientOption[] = []
      for (const candidate of candidates) {
        const eligibility = await scheduleRecipientEligibility(candidate.id, ctx, template.root)
        if (eligibility.eligible) {
          items.push({ user_account_id: candidate.id, display_name_ar: candidate.display_name_ar })
        }
      }
      return { items }
    },

    async list(ctx: ScopeContext): Promise<ReportSchedulesResponse> {
      const query = scoped({
        text: `SELECT s.id, s.template_id, s.legal_entity_id, s.cadence, s.anchor_time::text AS anchor_time,
                      s.anchor_day, s.params, s.recipients, s.active, s.next_run_at, s.last_run_id,
                      s.created_by, s.created_at, s.paused_by
                 FROM report_schedule s
                WHERE s.legal_entity_id = $1 AND s.created_by = $2`,
        values: [ctx.principal.legalEntityId, ctx.principal.userAccountId],
      }, scheduleScope(ctx), SCHEDULE_SCOPE)
      const { rows } = await appPool().query<ScheduleDbRow>(
        `${query.text} ORDER BY s.created_at DESC, s.id DESC`, query.values,
      )
      const schedules = rows.map(rowFromDb)
      return { rows: schedules, total_row_count: schedules.length }
    },

    get(id: string, ctx: ScopeContext): Promise<ReportScheduleRow> {
      return loadScopedSchedule(id, ctx)
    },

    async create(
      input: ReportScheduleRequest,
      ctx: ScopeContext,
      request?: ReportScheduleAuditRequest,
    ): Promise<ReportScheduleRow> {
      return withTransaction((tx) => persist(input, ctx, ulid(), tx, request))
    },

    async update(
      id: string,
      input: ReportScheduleRequest,
      ctx: ScopeContext,
      request?: ReportScheduleAuditRequest,
    ): Promise<ReportScheduleRow> {
      const before = await loadScopedSchedule(id, ctx)
      const template = await scheduleTemplate(input.template_id, ctx)
      requireCanRun(ctx, template.root)
      const recipients = await validateRecipients(input.recipients, ctx, template.root)
      const nextRunAt = firstSlotAfter(input.cadence, input.anchor_time, input.anchor_day ?? null, new Date())
      return withTransaction(async (tx) => {
        await tx.query(
          `UPDATE report_schedule
              SET template_id = $3, cadence = $4, anchor_time = $5::time, anchor_day = $6,
                  params = $7::jsonb, recipients = $8::text[], next_run_at = $9::timestamptz
            WHERE id = $1 AND legal_entity_id = $2 AND created_by = $10`,
          [id, ctx.principal.legalEntityId, input.template_id, input.cadence, input.anchor_time,
            input.anchor_day ?? null, JSON.stringify(input.params), recipients, nextRunAt, ctx.principal.userAccountId],
        )
        const row = await loadScopedSchedule(id, ctx, tx)
        await writeScheduleAudit(ctx, id, 'update', before, row, request)
        return row
      })
    },

    async pause(id: string, ctx: ScopeContext, request?: ReportScheduleAuditRequest): Promise<ReportScheduleRow> {
      const before = await loadScopedSchedule(id, ctx)
      return withTransaction(async (tx) => {
        await tx.query(
          `UPDATE report_schedule SET active = false, paused_by = $3
            WHERE id = $1 AND legal_entity_id = $2 AND created_by = $4`,
          [id, ctx.principal.legalEntityId, ctx.principal.userAccountId, ctx.principal.userAccountId],
        )
        const row = await loadScopedSchedule(id, ctx, tx)
        await writeScheduleAudit(ctx, id, 'update', before, row, request)
        return row
      })
    },

    async resume(id: string, ctx: ScopeContext, request?: ReportScheduleAuditRequest): Promise<ReportScheduleRow> {
      const before = await loadScopedSchedule(id, ctx)
      return withTransaction(async (tx) => {
        const nextRunAt = firstSlotAfter(before.cadence, before.anchor_time, before.anchor_day, new Date())
        await tx.query(
          `UPDATE report_schedule SET active = true, paused_by = NULL, next_run_at = $3::timestamptz
            WHERE id = $1 AND legal_entity_id = $2 AND created_by = $4`,
          [id, ctx.principal.legalEntityId, nextRunAt, ctx.principal.userAccountId],
        )
        const row = await loadScopedSchedule(id, ctx, tx)
        await writeScheduleAudit(ctx, id, 'update', before, row, request)
        return row
      })
    },

    async sweepReportSchedules(now: Date): Promise<void> {
      const due = await withTransaction(async (tx) => {
        const schedules = await lockDueSchedules(tx, now)
        const results: Array<{ runId: string; recipient: string; status: 'queued' | 'failed' }> = []
        for (const schedule of schedules) {
          const createdByScope = await creatorScope(schedule, today(now))
          const snapshot = createdByScope.ctx ?? fallbackFailureSnapshot(schedule, today(now))
          const failed = !createdByScope.allowed
          const runId = await insertScheduledRun(tx, schedule, snapshot, null, failed)
          if (!runId) continue
          const nextRunAt = nextSlotAfter(schedule, now)
          await tx.query(
            `UPDATE report_schedule SET last_run_id = $3, next_run_at = $4::timestamptz
              WHERE id = $1 AND legal_entity_id = $2`,
            [schedule.id, schedule.legal_entity_id, runId, nextRunAt],
          )
          const actor = createdByScope.ctx ?? fallbackFailureSnapshot(schedule, today(now))
          await createAuditWriter().write({
            actorId: schedule.created_by,
            legalEntityId: schedule.legal_entity_id,
            actorRole: actor.principal.roles[0] ?? null,
            realm: actor.principal.realm,
            entityType: 'report_schedule',
            entityId: schedule.id,
            action: 'update',
            before: { last_run_id: schedule.last_run_id, next_run_at: iso(schedule.next_run_at) },
            after: { last_run_id: runId, next_run_at: nextRunAt },
            reason: null,
            reasonCodeId: null,
            ip: null,
            station: null,
            requestId: ulid(),
          })
          if (failed) await notifyScheduleFailureBestEffort(tx, runId, schedule)
          results.push({ runId, recipient: schedule.created_by, status: failed ? 'failed' : 'queued' })
        }
        return results
      })
      for (const result of due) progress(result.runId, result.recipient, result.status)
    },
  }
}

async function schedulesForClosedPeriod(period: PeriodRow, tx: Tx): Promise<ScheduleForSweep[]> {
  const { rows } = await tx.query<ScheduleForSweep>(
    `SELECT s.id, s.template_id, s.legal_entity_id, s.cadence, s.anchor_time::text AS anchor_time,
            s.anchor_day, s.params, s.recipients, s.active, s.next_run_at, s.last_run_id,
            s.created_by, s.created_at, s.paused_by, t.name_ar AS template_name_ar,
            t.version AS template_version, t.root
       FROM report_schedule s
       JOIN report_template t ON t.id = s.template_id AND t.legal_entity_id = s.legal_entity_id
      WHERE s.legal_entity_id = $1 AND s.active = true AND s.cadence = 'monthly_on_close'
      ORDER BY s.id
      FOR UPDATE OF s`,
    [period.legal_entity_id],
  )
  return rows
}

export async function onAccountingPeriodClosed(event: CloseHookEvent, tx: Tx): Promise<void> {
  if (event.phase !== 'after_approve') return
  let savepoint = false
  try {
    await tx.query('SAVEPOINT report_schedule_close_hook')
    savepoint = true
    const schedules = await schedulesForClosedPeriod(event.period, tx)
    for (const schedule of schedules) {
      await tx.query('SAVEPOINT report_schedule_close_item')
      try {
        await insertRunForClose(event, tx, schedule)
        await tx.query('RELEASE SAVEPOINT report_schedule_close_item')
      } catch (error) {
        await tx.query('ROLLBACK TO SAVEPOINT report_schedule_close_item')
        await tx.query('RELEASE SAVEPOINT report_schedule_close_item')
        // eslint-disable-next-line no-console
        console.error('monthly report schedule item failed', error)
      }
    }
    await tx.query('RELEASE SAVEPOINT report_schedule_close_hook')
  } catch (error) {
    if (savepoint) {
      await tx.query('ROLLBACK TO SAVEPOINT report_schedule_close_hook').catch(() => {})
      await tx.query('RELEASE SAVEPOINT report_schedule_close_hook').catch(() => {})
    }
    // The close is the primary transaction. A report schedule failure must not reopen it.
    // eslint-disable-next-line no-console
    console.error('monthly report close hook failed', error)
  }
}
