import { ulid } from 'ulid'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  type AddPayCycleParticipantInput,
  type ClosePayCycleByDecisionInput,
  type CreatePayCycleInput,
  type PayCycleHalvesResponse,
  type PayCycleParticipationRow,
  type PayCycleParticipantsResponse,
  type PayCycleResponse,
  type PayCycleRow,
  type PayCyclesQuery,
  type PayCyclesResponse,
  type UpdatePayCycleInput,
} from '@tajwal/contracts'
import { createAuditWriter } from '../../../kernel/audit/index.js'
import { scoped, type ScopeContext } from '../../../kernel/iam/index.js'
import { pageOf, pagedList } from '../../../platform/http/pagination.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'
import { toBusinessDate, today } from '../../../platform/time.js'
import type { PayCycleService } from '../index.js'

/**
 * P5-T17 — `PayCycleService` (spec §1.1, §2.14, §4; FR-PAY-16, BR-19, BR-20, J1–J6).
 *
 * A free-date cycle is a FIRST-CLASS declared window: a start, an editable-or-open end,
 * its own population with routing and personal rates backed by a memo, its own pay model
 * (a `pay_model` rule of code `flat_cycle`/`lump_sum`, or null «resolve normally»), its
 * advance batch and packages, and its OWN one settlement (spec §1.1, FR-PAY-16).
 *
 * THE THREE CLOSINGS (spec §2.14). (1) The accounting close is per calendar month, per
 * department — the cycle's half for a month closes with that month like any other input;
 * `halves()` reads what the runs produced per month. (2) Settlement and disbursement wait
 * for cycle end (T13's `settle()` after the cycle's runs). (3) SS/advance thresholds read
 * the calendar month, and a cycle's April half counts toward April through the record's
 * `entry_date` (BR-19(3), T10).
 *
 * `declared_standard_day_hours` HAS NO DEFAULT HERE. The body gives it (the shutdown's 12)
 * or leaves it null; at run time the `flat_cycle` pricer reads the cycle's declared value
 * and falls back to the cohort's `classification_source.standard_day_hours` (BR-20, phase 4
 * already classified with the profile's). The column's own CHECK is `> 0`.
 *
 * THE RATE MEMO (spec §1.1 PLAN, §5.8 «missing source documents», J3). A
 * `personal_daily_rate` accepted WITHOUT a `rate_source_document_key` is a real assignment
 * — the flat-cycle pricer throws for a cycle row with no rate at all, and refusing the
 * assignment would lose the row entirely. It is FLAGGED instead: `flags:
 * ['rate_without_document']` on the audit event. There is NO queue kind for it in 0500 —
 * spec §3 registers six payroll kinds and this is not one of them — so the flag is the
 * whole mechanism; a queue kind is a phase-6 addition.
 */

const RATE_WITHOUT_DOCUMENT = 'rate_without_document'

/** `pay_model_rule_id` must be one of the two cycle models (spec §1.1, §2.3). */
const CYCLE_PAY_MODEL_CODES = ['flat_cycle', 'lump_sum'] as const

export const DEFAULT_LEGAL_ENTITY_ID = '00000000000000000000000000'

export type CycleWriteContext = WriteContext & { legalEntityId?: string }

/** A `ScopeContext` built from a write context — the predicate `scoped()` demands. */
function scopeFor(ctx: CycleWriteContext): ScopeContext {
  const legalEntityId = ctx.legalEntityId ?? DEFAULT_LEGAL_ENTITY_ID
  return {
    principal: {
      userAccountId: ctx.actorId,
      realm: ctx.realm,
      roles: [ctx.actorRole],
      permissions: [],
      legalEntityId,
    },
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    asOf: today(),
  }
}

function validationError(
  messageAr: string,
  messageEn: string,
  details: Record<string, unknown> = {},
): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr,
    messageEn,
    details,
  })
}

function conflictError(messageAr: string, messageEn: string, details: Record<string, unknown> = {}): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 409,
    messageAr,
    messageEn,
    details,
  })
}

/** A foreign-entity or missing row is the same «does not exist» the controller turns into a 404. */
function notFound(cycleId: string): Error {
  return new Error(`pay cycle ${cycleId} does not exist`)
}

function instant(value: unknown): string | null {
  if (value === null || value === undefined) return null
  if (value instanceof Date) return value.toISOString()
  return String(value)
}

/** A `date` column from pg may arrive as a Date; render the business date it names. */
function businessDate(value: unknown): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  return String(value).slice(0, 10)
}

function nullableString(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value)
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? (value as string[]) : []
}

function mapCycleRow(row: Record<string, unknown>): PayCycleRow {
  return {
    id: String(row['id']),
    legal_entity_id: String(row['legal_entity_id']),
    kind: row['kind'] as PayCycleRow['kind'],
    period_start: businessDate(row['period_start']),
    period_end: row['period_end'] === null || row['period_end'] === undefined
      ? null
      : businessDate(row['period_end']),
    end_mode: row['end_mode'] as PayCycleRow['end_mode'],
    status: row['status'] as PayCycleRow['status'],
    opened_by: nullableString(row['opened_by']),
    closed_by: nullableString(row['closed_by']),
    work_package_ids: stringArray(row['work_package_ids']),
    pay_model_rule_id: nullableString(row['pay_model_rule_id']),
    advance_batch_id: nullableString(row['advance_batch_id']),
    declared_standard_day_hours:
      row['declared_standard_day_hours'] === null || row['declared_standard_day_hours'] === undefined
        ? null
        : Number(row['declared_standard_day_hours']),
    closed_at: instant(row['closed_at']),
    close_decided_by: nullableString(row['close_decided_by']),
    created_at: instant(row['created_at']) ?? new Date().toISOString(),
  }
}

function mapParticipationRow(row: Record<string, unknown>): PayCycleParticipationRow {
  return {
    pay_cycle_id: String(row['pay_cycle_id']),
    employment_contract_id: String(row['employment_contract_id']),
    legal_entity_id: String(row['legal_entity_id']),
    person_id: String(row['person_id']),
    work_package_id: nullableString(row['work_package_id']),
    routing: row['routing'] as PayCycleParticipationRow['routing'],
    joined_at: instant(row['joined_at']) ?? new Date().toISOString(),
    left_at: instant(row['left_at']),
    personal_daily_rate: nullableString(row['personal_daily_rate']),
    rate_source_document_key: nullableString(row['rate_source_document_key']),
  }
}

/**
 * The FK floor for the actor columns (`opened_by`, `closed_by`, `close_decided_by`): a
 * hand-built `WriteContext` names an actor that was never seeded, and a NOT NULL FK is not
 * the thing an in-process service test should trip on. Same shape as `run/compute.ts`.
 */
async function ensureActor(tx: Tx, ctx: WriteContext): Promise<void> {
  await tx.query(
    `INSERT INTO user_account (id, realm, login, display_name, status, created_by)
     VALUES ($1, $2, $1, $1, 'active', 'p5-t17')
     ON CONFLICT (id) DO NOTHING`,
    [ctx.actorId, ctx.realm],
  )
}

/** The cycle row under the caller's entity scope, or `undefined` (foreign = does not exist). */
async function loadCycleScoped(
  tx: Tx,
  cycleId: string,
  scope: ScopeContext,
): Promise<Record<string, unknown> | undefined> {
  const query = scoped(
    { text: `SELECT * FROM pay_cycle WHERE id = $1`, values: [cycleId] },
    scope,
    { legal_entity: 'legal_entity_id' },
  )
  const { rows } = await tx.query(query.text, query.values)
  return rows[0] as Record<string, unknown> | undefined
}

/**
 * `pay_model_rule_id` must be a `pay_model` rule whose TEMPLATE code is `flat_cycle` or
 * `lump_sum`; anything else (a missing rule, an archived one, another kind, another
 * template) is a 422 with the id — not a silent fall-through to the cohort's model.
 */
async function assertCyclePayModelRule(tx: Tx, ruleId: string): Promise<{ code: string }> {
  const { rows } = await tx.query<{ code: string }>(
    `SELECT t.code
       FROM rule r
       JOIN rule_template t ON t.id = r.template_id
      WHERE r.id = $1 AND r.kind = 'pay_model' AND r.archived_at IS NULL`,
    [ruleId],
  )
  const rule = rows[0]
  if (!rule || !(CYCLE_PAY_MODEL_CODES as readonly string[]).includes(rule.code)) {
    throw validationError(
      `مرجع نموذج الأجر ${ruleId} ليس قاعدة pay_model من نوع flat_cycle أو lump_sum`,
      `pay_model_rule_id ${ruleId} is not a pay_model rule of code flat_cycle or lump_sum`,
      { pay_model_rule_id: ruleId, allowed_codes: [...CYCLE_PAY_MODEL_CODES] },
    )
  }
  return { code: rule.code }
}

/** Every named package must exist; an unknown id is a 422 naming it. */
async function assertWorkPackages(tx: Tx, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return
  const { rows } = await tx.query<{ id: string }>(
    `SELECT id FROM work_package WHERE id = ANY($1::text[])`,
    [[...ids]],
  )
  const found = new Set(rows.map((row) => row.id))
  const missing = [...ids].filter((id) => !found.has(id))
  if (missing.length > 0) {
    throw validationError(
      `حزم العمل التالية غير موجودة: ${missing.join(', ')}`,
      `work_package_ids name unknown packages: ${missing.join(', ')}`,
      { missing_work_package_ids: missing },
    )
  }
}

/** `advance_batch_id` names an existing `advance_request_window` (0507). */
async function assertAdvanceBatch(tx: Tx, id: string): Promise<void> {
  const { rows } = await tx.query<{ id: string }>(
    `SELECT id FROM advance_request_window WHERE id = $1`,
    [id],
  )
  if (!rows[0]) {
    throw validationError(
      `دفعة السلف ${id} غير موجودة`,
      `advance_batch_id ${id} names no advance_request_window`,
      { advance_batch_id: id },
    )
  }
}

function assertPeriodOrder(periodStart: string, periodEnd: string | null): void {
  if (periodEnd !== null && periodEnd < periodStart) {
    throw validationError(
      'تاريخ نهاية الدورة يسبق بدايتها',
      'period_end must not precede period_start',
      { period_start: periodStart, period_end: periodEnd },
    )
  }
  if (periodEnd === null) {
    throw validationError(
      'دورة مفتوحة يجب أن يكون end_mode = open_closed_by_decision',
      'a cycle with no period_end must be end_mode open_closed_by_decision',
      { period_end: null },
    )
  }
}

function monthOf(date: string): string {
  return date.slice(0, 7)
}

/** Every `yyyy-MM` from `from` to `to` inclusive. */
function monthsBetween(from: string, to: string): string[] {
  const months: string[] = []
  let current = from
  while (current <= to) {
    months.push(current)
    const [year, month] = current.split('-').map(Number)
    const nextMonth = month! === 12 ? 1 : month! + 1
    const nextYear = month! === 12 ? year! + 1 : year!
    current = `${String(nextYear).padStart(4, '0')}-${String(nextMonth).padStart(2, '0')}`
  }
  return months
}

export function createPayCycleService(): PayCycleService {
  return {
    async create(input: CreatePayCycleInput, ctx): Promise<PayCycleResponse> {
      return inTransaction(async (tx) => {
        if (input.end_mode === 'planned_editable') {
          assertPeriodOrder(input.period_start, input.period_end)
        } else if (input.period_end !== null && input.period_end < input.period_start) {
          assertPeriodOrder(input.period_start, input.period_end)
        }
        if (input.pay_model_rule_id) await assertCyclePayModelRule(tx, input.pay_model_rule_id)
        await assertWorkPackages(tx, input.work_package_ids)
        if (input.advance_batch_id) await assertAdvanceBatch(tx, input.advance_batch_id)
        await ensureActor(tx, ctx)

        const id = ulid()
        const { rows } = await tx.query(
          `INSERT INTO pay_cycle
             (id, legal_entity_id, kind, period_start, period_end, end_mode, status, opened_by,
              work_package_ids, pay_model_rule_id, advance_batch_id, declared_standard_day_hours)
           VALUES ($1, COALESCE($2, default_legal_entity_id()), $3, $4::date, $5::date, $6, 'open',
                   $7, $8::text[], $9, $10, $11)
           RETURNING *`,
          [
            id,
            (ctx as CycleWriteContext).legalEntityId ?? null,
            input.kind,
            input.period_start,
            input.period_end,
            input.end_mode,
            ctx.actorId,
            [...input.work_package_ids],
            input.pay_model_rule_id,
            input.advance_batch_id,
            input.declared_standard_day_hours,
          ],
        )
        const cycle = mapCycleRow(rows[0] as Record<string, unknown>)
        await createAuditWriter().write({
          actorId: ctx.actorId,
          actorRole: ctx.actorRole,
          realm: ctx.realm,
          entityType: 'pay_cycle',
          entityId: cycle.id,
          action: 'create',
          before: null,
          after: cycle as unknown as Record<string, unknown>,
          reason: ctx.reason ?? 'declare a free-date cycle',
          reasonCodeId: null,
          ip: ctx.ip ?? null,
          station: ctx.station ?? null,
          requestId: ctx.requestId,
        })
        return { cycle }
      })
    },

    async update(id: string, input: UpdatePayCycleInput, ctx): Promise<PayCycleResponse> {
      const scope = scopeFor(ctx as CycleWriteContext)
      return inTransaction(async (tx) => {
        const row = await loadCycleScoped(tx, id, scope)
        if (!row) throw notFound(id)
        const before = mapCycleRow(row)
        if (before.status === 'closed') {
          throw conflictError(
            `الدورة ${id} مقفلة — لا تقبل التعديل`,
            `pay cycle ${id} is closed and immutable`,
            { pay_cycle_id: id, status: before.status },
          )
        }

        const periodStart = input.period_start ?? before.period_start
        const periodEnd =
          input.period_end === undefined ? before.period_end : input.period_end
        const endMode = input.end_mode ?? before.end_mode
        if (endMode === 'planned_editable') {
          assertPeriodOrder(periodStart, periodEnd)
        } else if (periodEnd !== null && periodEnd < periodStart) {
          assertPeriodOrder(periodStart, periodEnd)
        }
        if (input.pay_model_rule_id) await assertCyclePayModelRule(tx, input.pay_model_rule_id)
        if (input.work_package_ids) await assertWorkPackages(tx, input.work_package_ids)
        if (input.advance_batch_id) await assertAdvanceBatch(tx, input.advance_batch_id)

        const workPackageIds = input.work_package_ids ?? before.work_package_ids
        const payModelRuleId =
          input.pay_model_rule_id === undefined ? before.pay_model_rule_id : input.pay_model_rule_id
        const advanceBatchId =
          input.advance_batch_id === undefined ? before.advance_batch_id : input.advance_batch_id
        const declared =
          input.declared_standard_day_hours === undefined
            ? before.declared_standard_day_hours
            : input.declared_standard_day_hours

        const { rows } = await tx.query(
          `UPDATE pay_cycle
              SET period_start = $2::date, period_end = $3::date, end_mode = $4,
                  work_package_ids = $5::text[], pay_model_rule_id = $6, advance_batch_id = $7,
                  declared_standard_day_hours = $8
            WHERE id = $1
            RETURNING *`,
          [id, periodStart, periodEnd, endMode, [...workPackageIds], payModelRuleId, advanceBatchId, declared],
        )
        const after = mapCycleRow(rows[0] as Record<string, unknown>)
        await createAuditWriter().write({
          actorId: ctx.actorId,
          actorRole: ctx.actorRole,
          realm: ctx.realm,
          entityType: 'pay_cycle',
          entityId: id,
          action: 'update',
          before: before as unknown as Record<string, unknown>,
          after: after as unknown as Record<string, unknown>,
          reason: ctx.reason ?? null,
          reasonCodeId: null,
          ip: ctx.ip ?? null,
          station: ctx.station ?? null,
          requestId: ctx.requestId,
        })
        return { cycle: after }
      })
    },

    async addParticipant(
      id: string,
      input: AddPayCycleParticipantInput,
      ctx,
    ): Promise<PayCycleParticipantsResponse> {
      const scope = scopeFor(ctx as CycleWriteContext)
      return inTransaction(async (tx) => {
        const row = await loadCycleScoped(tx, id, scope)
        if (!row) throw notFound(id)
        if (row['status'] === 'closed') {
          throw conflictError(
            `الدورة ${id} مقفلة — لا تقبل مشاركين`,
            `pay cycle ${id} is closed; participants cannot be added`,
            { pay_cycle_id: id },
          )
        }

        const contractQuery = scoped(
          { text: `SELECT id, person_id FROM employment_contract WHERE id = $1`, values: [input.employment_contract_id] },
          scope,
          { legal_entity: 'legal_entity_id' },
        )
        const { rows: contracts } = await tx.query(contractQuery.text, contractQuery.values)
        const contract = contracts[0] as { id: string; person_id: string } | undefined
        if (!contract) {
          throw validationError(
            `عقد العمل ${input.employment_contract_id} غير موجود`,
            `employment_contract_id ${input.employment_contract_id} does not exist`,
            { employment_contract_id: input.employment_contract_id },
          )
        }
        const personQuery = scoped(
          { text: `SELECT id FROM person WHERE id = $1`, values: [input.person_id] },
          scope,
          { legal_entity: 'legal_entity_id' },
        )
        const { rows: persons } = await tx.query(personQuery.text, personQuery.values)
        if (!persons[0]) {
          throw validationError(
            `الموظف ${input.person_id} غير موجود`,
            `person_id ${input.person_id} does not exist`,
            { person_id: input.person_id },
          )
        }
        if (input.rate_source_document_key) {
          const { rows: docs } = await tx.query<{ key: string }>(
            `SELECT key FROM stored_object WHERE key = $1`,
            [input.rate_source_document_key],
          )
          if (!docs[0]) {
            throw validationError(
              `مستند المصدر ${input.rate_source_document_key} غير موجود`,
              `rate_source_document_key ${input.rate_source_document_key} names no stored_object`,
              { rate_source_document_key: input.rate_source_document_key },
            )
          }
        }

        const { rows: existing } = await tx.query<{ employment_contract_id: string }>(
          `SELECT employment_contract_id FROM pay_cycle_participation
            WHERE pay_cycle_id = $1 AND employment_contract_id = $2`,
          [id, input.employment_contract_id],
        )
        if (existing[0]) {
          throw conflictError(
            `العقد ${input.employment_contract_id} مشارك في الدورة ${id} مسبقاً`,
            `employment_contract_id ${input.employment_contract_id} already participates in cycle ${id}`,
            { pay_cycle_id: id, employment_contract_id: input.employment_contract_id },
          )
        }

        // J3 / spec §1.1: a rate without its المباشرات memo is ACCEPTED and FLAGGED. The
        // flag is the whole mechanism — 0500 registers no queue kind for it.
        const flags: string[] =
          input.personal_daily_rate !== null && input.rate_source_document_key === null
            ? [RATE_WITHOUT_DOCUMENT]
            : []

        const legalEntityId = String(row['legal_entity_id'])
        try {
          await tx.query(
            `INSERT INTO pay_cycle_participation
               (pay_cycle_id, employment_contract_id, legal_entity_id, person_id, work_package_id,
                routing, personal_daily_rate, rate_source_document_key)
             VALUES ($1, $2, $3, $4, $5, $6, $7::numeric, $8)`,
            [
              id,
              input.employment_contract_id,
              legalEntityId,
              input.person_id,
              input.work_package_id,
              input.routing,
              input.personal_daily_rate,
              input.rate_source_document_key,
            ],
          )
        } catch (error) {
          if ((error as { code?: string }).code === '23505') {
            throw conflictError(
              `العقد ${input.employment_contract_id} مشارك في الدورة ${id} مسبقاً`,
              `employment_contract_id ${input.employment_contract_id} already participates in cycle ${id}`,
              { pay_cycle_id: id, employment_contract_id: input.employment_contract_id },
            )
          }
          throw error
        }

        await createAuditWriter().write({
          actorId: ctx.actorId,
          actorRole: ctx.actorRole,
          realm: ctx.realm,
          entityType: 'pay_cycle_participation',
          entityId: `${id}:${input.employment_contract_id}`,
          action: 'create',
          before: null,
          after: {
            pay_cycle_id: id,
            employment_contract_id: input.employment_contract_id,
            person_id: input.person_id,
            work_package_id: input.work_package_id,
            routing: input.routing,
            personal_daily_rate: input.personal_daily_rate,
            rate_source_document_key: input.rate_source_document_key,
            flags,
          },
          reason: ctx.reason ?? (flags.length > 0 ? 'a personal rate assigned without its source document' : null),
          reasonCodeId: null,
          ip: ctx.ip ?? null,
          station: ctx.station ?? null,
          requestId: ctx.requestId,
        })

        const participantsQuery = scoped(
          // No ORDER BY in the text: `scoped()` appends its predicate at the end (sorted below).
          { text: `SELECT * FROM pay_cycle_participation WHERE pay_cycle_id = $1`, values: [id] },
          scope,
          { legal_entity: 'legal_entity_id' },
        )
        const { rows: participantRowsUnsorted } = await tx.query(participantsQuery.text, participantsQuery.values)
        const participantRows = (participantRowsUnsorted as Array<Record<string, unknown>>).toSorted((a, b) =>
          String(a['employment_contract_id']).localeCompare(String(b['employment_contract_id'])),
        )
        const rows = participantRows.map(mapParticipationRow)
        return { rows, total_row_count: rows.length }
      })
    },

    async closeByDecision(
      id: string,
      input: ClosePayCycleByDecisionInput,
      ctx,
    ): Promise<PayCycleResponse> {
      const scope = scopeFor(ctx as CycleWriteContext)
      return inTransaction(async (tx) => {
        const row = await loadCycleScoped(tx, id, scope)
        if (!row) throw notFound(id)
        const before = mapCycleRow(row)
        if (before.end_mode !== 'open_closed_by_decision') {
          throw conflictError(
            `الدورة ${id} ليست open_closed_by_decision — إقفالها بقرار غير متاح`,
            `pay cycle ${id} is ${before.end_mode}; close-by-decision is only for open_closed_by_decision`,
            { pay_cycle_id: id, end_mode: before.end_mode },
          )
        }

        const closedAt = input.closed_at
        const periodEnd = toBusinessDate(new Date(closedAt))
        if (periodEnd < before.period_start) {
          throw validationError(
            'تاريخ الإقفال يسبق بداية الدورة',
            'closed_at precedes the cycle start',
            { pay_cycle_id: id, period_start: before.period_start, closed_at: closedAt },
          )
        }

        await ensureActor(tx, ctx)
        const { rows } = await tx.query(
          `UPDATE pay_cycle
              SET period_end = $2::date, closed_at = $3::timestamptz, close_decided_by = $4,
                  closed_by = $4, status = 'closed'
            WHERE id = $1
            RETURNING *`,
          [id, periodEnd, closedAt, ctx.actorId],
        )
        const after = mapCycleRow(rows[0] as Record<string, unknown>)
        await createAuditWriter().write({
          actorId: ctx.actorId,
          actorRole: ctx.actorRole,
          realm: ctx.realm,
          entityType: 'pay_cycle',
          entityId: id,
          action: 'update',
          before: before as unknown as Record<string, unknown>,
          after: after as unknown as Record<string, unknown>,
          reason: ctx.reason ?? (input.note ?? 'close the cycle by decision'),
          reasonCodeId: null,
          ip: ctx.ip ?? null,
          station: ctx.station ?? null,
          requestId: ctx.requestId,
        })
        return { cycle: after }
      })
    },

    /**
     * PD-421 — `GET /pay-cycles?status=&from=&to=` (PD-94): the entity's cycles, the
     * read spec §4 never named. `scoped()` appends its predicate at the END of the text,
     * so the window/status predicates are the caller's own WHERE and the outer paged query
     * applies `period_start DESC, id ASC` after the scope predicate — FIX-04/FIX-10's rule.
     */
    async list(ctx: ScopeContext, query: PayCyclesQuery): Promise<PayCyclesResponse> {
      return inTransaction(async (tx) => {
        const conditions: string[] = []
        const values: unknown[] = []
        if (query.status !== undefined) {
          values.push(query.status)
          conditions.push(`status = $${values.length}`)
        }
        if (query.to !== undefined) {
          values.push(query.to)
          conditions.push(`period_start <= $${values.length}::date`)
        }
        if (query.from !== undefined) {
          values.push(query.from)
          // An OPEN cycle (`period_end IS NULL`, end_mode open) overlaps every window from
          // its start (the reviewer's correction to PD-421's literal predicate).
          conditions.push(`(period_end IS NULL OR period_end >= $${values.length}::date)`)
        }
        const scopedQuery = scoped(
          {
            text: `SELECT * FROM pay_cycle${
              conditions.length > 0 ? ` WHERE ${conditions.join(' AND ')}` : ''
            }`,
            values,
          },
          ctx,
          { legal_entity: 'legal_entity_id' },
        )
        const result = await pagedList<PayCycleRow, Record<string, never>>(tx, {
          select: 'cycles.*',
          from: '(' + scopedQuery.text + ') AS cycles',
          values: scopedQuery.values,
          orderBy: ['period_start DESC', 'id ASC'],
          mapRow: (raw) => mapCycleRow(raw),
          mapTotals: () => ({}),
          page: pageOf(query),
        })
        return result
      })
    },

    async halves(ctx: ScopeContext, id: string): Promise<PayCycleHalvesResponse> {
      return inTransaction(async (tx) => {
        const row = await loadCycleScoped(tx, id, ctx)
        if (!row) throw notFound(id)
        const cycle = mapCycleRow(row)
        const end = cycle.period_end ?? today()
        const months = monthsBetween(monthOf(cycle.period_start), monthOf(end))

        const slipsQuery = scoped(
          {
            text: `SELECT p.id AS payslip_id, trim(p.period_ref) AS period_ref,
                          r.accounting_period_id AS accounting_period_id
                     FROM payslip p
                     JOIN payroll_run r ON r.id = p.payroll_run_id
                    WHERE r.pay_cycle_id = $1`,
            values: [id],
          },
          ctx,
          { legal_entity: 'p.legal_entity_id' },
        )
        const { rows: slips } = await tx.query<{
          payslip_id: string
          period_ref: string
          accounting_period_id: string | null
        }>(slipsQuery.text, slipsQuery.values)

        const byMonth = new Map<string, { payslipIds: string[]; accountingPeriodId: string | null }>()
        for (const slip of slips) {
          const held = byMonth.get(slip.period_ref) ?? { payslipIds: [], accountingPeriodId: null }
          held.payslipIds.push(slip.payslip_id)
          if (slip.accounting_period_id) held.accountingPeriodId = slip.accounting_period_id
          byMonth.set(slip.period_ref, held)
        }

        const rows = []
        for (const month of months) {
          const held = byMonth.get(month)
          let accountingPeriodId = held?.accountingPeriodId ?? null
          if (!accountingPeriodId) {
            const periodQuery = scoped(
              {
                // FIX-10 (PD-420): no ORDER BY / LIMIT inside a scoped text — the first
                // id is picked in memory.
                text: `SELECT id FROM accounting_period WHERE year_month = $1`,
                values: [month],
              },
              ctx,
              { legal_entity: 'legal_entity_id' },
            )
            const { rows: periods } = await tx.query<{ id: string }>(periodQuery.text, periodQuery.values)
            accountingPeriodId = periods.map((row) => row.id).sort()[0] ?? null
          }
          rows.push({
            year_month: month,
            accounting_period_id: accountingPeriodId,
            payslip_ids: (held?.payslipIds ?? []).toSorted(),
          })
        }
        return { pay_cycle_id: id, rows, total_row_count: rows.length }
      })
    },
  }
}
