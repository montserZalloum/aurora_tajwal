import { ulid } from 'ulid'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  PAY_CYCLE_END_MODE_LABEL_AR,
  type AddPayCycleParticipantInput,
  type ClosePayCycleByDecisionInput,
  type CreatePayCycleInput,
  type PayCycleAdvanceWindowsQuery,
  type PayCycleAdvanceWindowsResponse,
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
import { humanDate, toBusinessDate, today } from '../../../platform/time.js'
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

const CYCLE_READ_COLUMNS = `
  c.*,
  (SELECT count(*)::int
     FROM pay_cycle_participation pp
    WHERE pp.pay_cycle_id = c.id
      AND pp.legal_entity_id = c.legal_entity_id) AS participant_count,
  (SELECT count(*)::int
     FROM payslip p
     JOIN payroll_run r ON r.id = p.payroll_run_id
    WHERE r.pay_cycle_id = c.id
      AND p.legal_entity_id = c.legal_entity_id
      AND r.legal_entity_id = c.legal_entity_id) AS payslip_count,
  opened.display_name AS opened_by_display_name,
  closed.display_name AS closed_by_display_name,
  decided.display_name AS close_decided_by_display_name`

const PARTICIPATION_READ_COLUMNS = `
  pp.*,
  p.name_ar AS person_name_ar, p.master_job_number,
  jt.name_ar AS job_title_ar, s.name_ar AS site_name_ar, d.name_ar AS department_name_ar,
  ec.effective_from::text AS start_date, so.original_name AS rate_source_document_filename`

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
    participant_count: row['participant_count'] === null || row['participant_count'] === undefined
      ? undefined
      : Number(row['participant_count']),
    payslip_count: row['payslip_count'] === null || row['payslip_count'] === undefined
      ? undefined
      : Number(row['payslip_count']),
    opened_by_display_name: nullableString(row['opened_by_display_name']),
    closed_by_display_name: nullableString(row['closed_by_display_name']),
    close_decided_by_display_name: nullableString(row['close_decided_by_display_name']),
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
    person_name_ar: nullableString(row['person_name_ar']),
    master_job_number: nullableString(row['master_job_number']),
    job_title_ar: nullableString(row['job_title_ar']),
    site_name_ar: nullableString(row['site_name_ar']),
    department_name_ar: nullableString(row['department_name_ar']),
    start_date: nullableString(row['start_date']),
    rate_source_document_filename: nullableString(row['rate_source_document_filename']),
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
    {
      text: `SELECT ${CYCLE_READ_COLUMNS}
               FROM pay_cycle c
               LEFT JOIN user_account opened ON opened.id = c.opened_by
               LEFT JOIN user_account closed ON closed.id = c.closed_by
               LEFT JOIN user_account decided ON decided.id = c.close_decided_by
              WHERE c.id = $1`,
      values: [cycleId],
    },
    scope,
    { legal_entity: 'c.legal_entity_id' },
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
      `مرجع نموذج الأجر المحدد ليس من نماذج الأجر المسموحة لهذه الدورة`,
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
      `حزم العمل المحددة (المراجع: ${missing.join('، ')}) غير موجودة`,
      `work_package_ids name unknown packages: ${missing.join(', ')}`,
      { missing_work_package_ids: missing },
    )
  }
}

/** Optional P-9 metadata must name a same-entity P-6 window overlapping the cycle dates. */
async function assertAdvanceBatch(
  tx: Tx,
  id: string,
  legalEntityId: string,
  periodStart: string,
  periodEnd: string | null,
): Promise<void> {
  const { rows } = await tx.query<{ id: string }>(
    `SELECT id FROM advance_request_window
      WHERE id = $1 AND legal_entity_id = $2
        AND (opens_at AT TIME ZONE 'Asia/Amman')::date <= COALESCE($4::date, $3::date)
        AND (closes_at AT TIME ZONE 'Asia/Amman')::date >= $3::date`,
    [id, legalEntityId, periodStart, periodEnd],
  )
  if (!rows[0]) {
    throw validationError(
      'نافذة طلب السلف المحددة غير متاحة لهذه الدورة',
      `advance_batch_id ${id} is missing, belongs to another legal entity, or does not overlap the cycle dates`,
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
      `الدورة المفتوحة يجب أن يكون نمط انتهائها «${PAY_CYCLE_END_MODE_LABEL_AR.open_closed_by_decision}»`,
      'a cycle with no period_end must be end_mode open_closed_by_decision',
      { period_end: null },
    )
  }
}

function monthOf(date: string): string {
  return date.slice(0, 7)
}

function cycleSummary(cycle: Pick<PayCycleRow, 'period_start' | 'period_end'>): string {
  return `دورة ${humanDate(cycle.period_start)}–${cycle.period_end ? humanDate(cycle.period_end) : 'مفتوحة'}`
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
      const scope = scopeFor(ctx as CycleWriteContext)
      return inTransaction(async (tx) => {
        if (input.end_mode === 'planned_editable') {
          assertPeriodOrder(input.period_start, input.period_end)
        } else if (input.period_end !== null && input.period_end < input.period_start) {
          assertPeriodOrder(input.period_start, input.period_end)
        }
        if (input.pay_model_rule_id) await assertCyclePayModelRule(tx, input.pay_model_rule_id)
        await assertWorkPackages(tx, input.work_package_ids)
        if (input.advance_batch_id) await assertAdvanceBatch(
          tx,
          input.advance_batch_id,
          (ctx as CycleWriteContext).legalEntityId ?? DEFAULT_LEGAL_ENTITY_ID,
          input.period_start,
          input.period_end,
        )
        await ensureActor(tx, ctx)

        const id = ulid()
        await tx.query(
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
        const cycleRow = await loadCycleScoped(tx, id, scope)
        if (!cycleRow) throw notFound(id)
        const cycle = mapCycleRow(cycleRow)
        await createAuditWriter().write({
          actorId: ctx.actorId,
          legalEntityId: cycle.legal_entity_id,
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
            `${cycleSummary(before)} (مرجع الدورة ${id}) مقفلة — لا تقبل التعديل`,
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
        const workPackageIds = input.work_package_ids ?? before.work_package_ids
        const payModelRuleId =
          input.pay_model_rule_id === undefined ? before.pay_model_rule_id : input.pay_model_rule_id
        const advanceBatchId =
          input.advance_batch_id === undefined ? before.advance_batch_id : input.advance_batch_id
        if (advanceBatchId) await assertAdvanceBatch(
          tx,
          advanceBatchId,
          before.legal_entity_id,
          periodStart,
          periodEnd,
        )
        const declared =
          input.declared_standard_day_hours === undefined
            ? before.declared_standard_day_hours
            : input.declared_standard_day_hours

        await tx.query(
          `UPDATE pay_cycle
              SET period_start = $2::date, period_end = $3::date, end_mode = $4,
                  work_package_ids = $5::text[], pay_model_rule_id = $6, advance_batch_id = $7,
                  declared_standard_day_hours = $8
            WHERE id = $1
            RETURNING *`,
          [id, periodStart, periodEnd, endMode, [...workPackageIds], payModelRuleId, advanceBatchId, declared],
        )
        const afterRow = await loadCycleScoped(tx, id, scope)
        if (!afterRow) throw notFound(id)
        const after = mapCycleRow(afterRow)
        await createAuditWriter().write({
          actorId: ctx.actorId,
          legalEntityId: after.legal_entity_id,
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
        const before = mapCycleRow(row)
        if (before.status === 'closed') {
          throw conflictError(
            `${cycleSummary(before)} (مرجع الدورة ${id}) مقفلة — لا تقبل مشاركين`,
            `pay cycle ${id} is closed; participants cannot be added`,
            { pay_cycle_id: id },
          )
        }

        const contractQuery = scoped(
          {
            text: `SELECT ec.id, ec.person_id, p.name_ar AS person_name_ar
                     FROM employment_contract ec JOIN person p ON p.id = ec.person_id
                    WHERE ec.id = $1`,
            values: [input.employment_contract_id],
          },
          scope,
          // The person join carries its own legal_entity_id; the scope predicate is the contract's.
          { legal_entity: 'ec.legal_entity_id' },
        )
        const { rows: contracts } = await tx.query(contractQuery.text, contractQuery.values)
        const contract = contracts[0] as { id: string; person_id: string; person_name_ar: string } | undefined
        if (!contract) {
          throw validationError(
            `عقد العمل (مرجع العقد ${input.employment_contract_id}) غير موجود`,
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
            `الموظف (مرجع الموظف ${input.person_id}) غير موجود`,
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
              'مستند المصدر المحدد غير موجود',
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
          const participantSubject = `عقد ${contract.person_name_ar} (مرجع العقد ${input.employment_contract_id})`
          throw conflictError(
            `${participantSubject} مشارك في ${cycleSummary(before)} مسبقاً`,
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
              `عقد ${contract.person_name_ar} (مرجع العقد ${input.employment_contract_id}) مشارك في ${cycleSummary(before)} مسبقاً`,
              `employment_contract_id ${input.employment_contract_id} already participates in cycle ${id}`,
              { pay_cycle_id: id, employment_contract_id: input.employment_contract_id },
            )
          }
          throw error
        }

        await createAuditWriter().write({
          actorId: ctx.actorId,
          legalEntityId,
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
          {
            text: `SELECT ${PARTICIPATION_READ_COLUMNS}
                     FROM pay_cycle_participation pp
                     JOIN person p ON p.id = pp.person_id
                     JOIN employment_contract ec ON ec.id = pp.employment_contract_id
                     JOIN job_title jt ON jt.id = ec.job_title_id
                     JOIN site s ON s.id = ec.site_id
                     LEFT JOIN department d ON d.id = ec.department_id
                     LEFT JOIN stored_object so ON so.key = pp.rate_source_document_key
                    WHERE pp.pay_cycle_id = $1`,
            values: [id],
          },
          scope,
          { legal_entity: 'pp.legal_entity_id' },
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
            `${cycleSummary(before)} (مرجع الدورة ${id}) ليست من نوع «${PAY_CYCLE_END_MODE_LABEL_AR.open_closed_by_decision}» — إقفالها بقرار غير متاح`,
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
        await tx.query(
          `UPDATE pay_cycle
              SET period_end = $2::date, closed_at = $3::timestamptz, close_decided_by = $4,
                  closed_by = $4, status = 'closed'
            WHERE id = $1
            RETURNING *`,
          [id, periodEnd, closedAt, ctx.actorId],
        )
        const afterRow = await loadCycleScoped(tx, id, scope)
        if (!afterRow) throw notFound(id)
        const after = mapCycleRow(afterRow)
        await createAuditWriter().write({
          actorId: ctx.actorId,
          legalEntityId: after.legal_entity_id,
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
          conditions.push(`c.status = $${values.length}`)
        }
        if (query.to !== undefined) {
          values.push(query.to)
          conditions.push(`c.period_start <= $${values.length}::date`)
        }
        if (query.from !== undefined) {
          values.push(query.from)
          // An OPEN cycle (`period_end IS NULL`, end_mode open) overlaps every window from
          // its start (the reviewer's correction to PD-421's literal predicate).
          conditions.push(`(c.period_end IS NULL OR c.period_end >= $${values.length}::date)`)
        }
        const scopedQuery = scoped(
          {
            text: `SELECT ${CYCLE_READ_COLUMNS}
                     FROM pay_cycle c
                     LEFT JOIN user_account opened ON opened.id = c.opened_by
                     LEFT JOIN user_account closed ON closed.id = c.closed_by
              LEFT JOIN user_account decided ON decided.id = c.close_decided_by
                    WHERE TRUE${
              conditions.length > 0 ? ` AND ${conditions.join(' AND ')}` : ''
            }`,
            values,
          },
          ctx,
          { legal_entity: 'c.legal_entity_id' },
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

    async advanceWindows(
      ctx: ScopeContext,
      query: PayCycleAdvanceWindowsQuery,
    ): Promise<PayCycleAdvanceWindowsResponse> {
      const end = query.period_end ?? query.period_start
      const { rows } = await inTransaction((tx) => tx.query<{
        id: string
        scope_ref: string
        opens_at: Date | string
        closes_at: Date | string
      }>(
        `SELECT id, scope_ref, opens_at, closes_at
           FROM advance_request_window
          WHERE legal_entity_id = $1
            AND (opens_at AT TIME ZONE 'Asia/Amman')::date <= $3::date
            AND (closes_at AT TIME ZONE 'Asia/Amman')::date >= $2::date
          ORDER BY opens_at DESC, id ASC`,
        [ctx.principal.legalEntityId, query.period_start, end],
      ))
      return {
        rows: rows.map((row) => ({
          id: row.id,
          scope_ref: row.scope_ref,
          opens_at: instant(row.opens_at)!,
          closes_at: instant(row.closes_at)!,
        })),
      }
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
                          r.accounting_period_id AS accounting_period_id,
                          person.name_ar AS person_name_ar,
                          person.master_job_number
                     FROM payslip p
                     JOIN payroll_run r ON r.id = p.payroll_run_id
                     JOIN person ON person.id = p.person_id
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
          person_name_ar: string | null
          master_job_number: string | null
        }>(slipsQuery.text, slipsQuery.values)

        const byMonth = new Map<string, {
          payslipIds: string[]
          payslipSummaries: Array<{
            id: string
            period_ref: string
            person_name_ar: string | null
            master_job_number: string | null
          }>
          accountingPeriodId: string | null
        }>()
        for (const slip of slips) {
          const held = byMonth.get(slip.period_ref) ?? {
            payslipIds: [],
            payslipSummaries: [],
            accountingPeriodId: null,
          }
          held.payslipIds.push(slip.payslip_id)
          held.payslipSummaries.push({
            id: slip.payslip_id,
            period_ref: slip.period_ref,
            person_name_ar: slip.person_name_ar,
            master_job_number: slip.master_job_number,
          })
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
            payslip_summaries: (held?.payslipSummaries ?? []).toSorted((a, b) =>
              a.id.localeCompare(b.id),
            ),
          })
        }
        return { pay_cycle_id: id, rows, total_row_count: rows.length }
      })
    },
  }
}
