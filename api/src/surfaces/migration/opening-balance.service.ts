import { createHash } from 'node:crypto'
import { ulid } from 'ulid'
import {
  Dec,
  DOMAIN_ERROR_CODES,
  DomainError,
  InstallmentsDoNotSum,
  InFlightSourceBeforeCutover,
  OpeningBatchNotFound,
  OpeningBalanceAfterClose,
  OpeningBatchPosted,
  OpeningLeaveDoesNotCarry,
  ReconciliationIncomplete,
  SameActor,
  type CloseOpeningBalanceBatchRequest,
  type CreateOpeningBalanceBatchRequest,
  type ExplainControlTotalRequest,
  type MigrationControlTotalRow,
  type OpeningBalanceBatchDetailResponse,
  type OpeningBalanceBatchRow,
  type OpeningBalanceBatchesResponse,
  type OpeningBalancePlanCreate,
  type OpeningBalancePlanRow,
  type OpeningBalanceReconciliationResponse,
  type OpeningBalanceRequiredControlKey,
  type PostOpeningBalanceBatchResponse,
  type SupplyControlTotalsRequest,
  OPENING_PLAN_KINDS,
  type VerifyOpeningBalancePlanRequest,
  type VoidOpeningBalanceBatchRequest,
  type VoidOpeningBalancePlanRequest,
  type DecimalValue,
  openingBalancePlanCreateSchema,
} from '@tajwal/contracts'
import { subjectRefKeysFor } from '@tajwal/contracts'
import { createAuditWriter } from '../../kernel/audit/index.js'
import { requireReason, scoped, type ScopeContext } from '../../kernel/iam/index.js'
import { createPersonService, personInScopeClause, personScopeColumns } from '../../kernel/identity/index.js'
import { createInternalTransferService, createLeaveBalanceService, payrollQueueSlaFor } from '../../money/payroll/index.js'
import { raiseQueueItems } from '../../operations/attendance/index.js'
import { appPool } from '../../platform/db/pool.js'
import type { WriteContext } from '../../platform/db/repository.js'
import { inTransaction, type Tx } from '../../platform/db/tx.js'
import type {
  MigrationControlTotalService,
  OpeningBalanceBatchService,
  OpeningBalanceExplanationService,
  OpeningBalancePlanService,
  OpeningBalancePostingService,
  OpeningBalanceReconciliationService,
  OpeningBalanceVerificationService,
} from './index.js'
import {
  BATCH_COLUMNS,
  BATCH_COLUMNS_WITH_NAMES,
  CONTROL_COLUMNS,
  PLAN_COLUMNS,
  planNameColumns,
  entityForWrite,
  forbiddenError,
  hasEntityWideScope,
  instant,
  isUniqueViolation,
  migrationScope,
  requireEntityWideScope,
  scopedEntityQuery,
  validationError,
  type MigrationContext,
  type MigrationWriteContext,
} from './support.js'

type BatchDbRow = {
  id: string
  legal_entity_id: string
  as_of_date: string
  label_ar: string
  status: OpeningBalanceBatchRow['status']
  opened_by: string
  opened_at: Date | string
  closed_by: string | null
  closed_at: Date | string | null
  customer_control_sheet_key: string | null
  control_source: 'customer' | 'internal'
  notes: string | null
  opened_by_display_name?: string | null
  closed_by_display_name?: string | null
}

type PlanDbRow = Omit<OpeningBalancePlanRow, 'entered_at' | 'verified_at' | 'posted_at' | 'voided_at'> & {
  entered_at: Date | string
  verified_at: Date | string | null
  posted_at: Date | string | null
  voided_at: Date | string | null
}

type ControlDbRow = Omit<MigrationControlTotalRow, 'supplied_at' | 'computed_at' | 'explained_at'> & {
  supplied_at: Date | string
  computed_at: Date | string | null
  explained_at: Date | string | null
}

type InstallmentDbRow = {
  sequence: number
  due_period: string
  amount: string
  state: 'posted_before_cutover' | 'scheduled'
  posted_reference: string | null
}

type PlanWithInstallments = OpeningBalancePlanRow & { installments: InstallmentDbRow[] }

const STANDARD_CONTROL_KEYS = [
  'advances_total',
  'advances_outstanding_total',
  'advances_withheld_total',
  'withheld_unvouchered_total',
  'suspense_held_total',
  'ss_registered_wage_total',
  'hire_date_verified_count',
  'persons_in_batch_count',
  'in_flight_transfer_count',
  'open_review_item_count',
] as const

/** The server's own Arabic label per standard key (W3-13) — the screen never invents one. */
const CONTROL_KEY_LABELS: Record<string, string> = {
  advances_total: 'إجمالي السلف الافتتاحية',
  advances_outstanding_total: 'رصيد السلف المتبقي',
  advances_withheld_total: 'الأقساط المرحّلة قبل القطع',
  withheld_unvouchered_total: 'سلم لم توزع',
  suspense_held_total: 'الأمانات الموقوفة',
  ss_registered_wage_total: 'أجر الضمان المسجّل',
  hire_date_verified_count: 'تواريخ التعيين المثبتة',
  persons_in_batch_count: 'الأشخاص في الدفعة',
  in_flight_transfer_count: 'التحويلات قيد الحركة',
  open_review_item_count: 'بنود المراجعة المفتوحة',
}

function mapBatch(row: BatchDbRow): OpeningBalanceBatchRow {
  return { ...row, opened_at: instant(row.opened_at)!, closed_at: instant(row.closed_at) }
}

function mapPlan(row: PlanDbRow): OpeningBalancePlanRow {
  return {
    ...row,
    entered_at: instant(row.entered_at)!,
    verified_at: instant(row.verified_at),
    posted_at: instant(row.posted_at),
    voided_at: instant(row.voided_at),
  }
}

function mapControl(row: ControlDbRow): MigrationControlTotalRow {
  return {
    ...row,
    supplied_at: instant(row.supplied_at)!,
    computed_at: instant(row.computed_at),
    explained_at: instant(row.explained_at),
  }
}

function writeAuditContext(ctx: WriteContext | ScopeContext) {
  const isScope = 'principal' in ctx
  return {
    actorId: isScope ? ctx.principal.userAccountId : ctx.actorId,
    actorRole: isScope ? ctx.principal.roles[0] ?? null : ctx.actorRole,
    realm: isScope ? ctx.principal.realm : ctx.realm,
    ip: isScope ? null : ctx.ip ?? null,
    station: isScope ? null : ctx.station ?? null,
    requestId: isScope ? null : ctx.requestId,
  }
}

async function auditWrite(
  ctx: WriteContext | ScopeContext,
  input: {
    entityType: string
    entityId: string | null
    action: 'create' | 'update' | 'void' | 'approve' | 'apply'
    before?: Record<string, unknown> | null
    after?: Record<string, unknown> | null
    reason?: string | null
    reasonCodeId?: string | null
  },
): Promise<void> {
  const legalEntityId = input.after?.['legal_entity_id'] ?? input.before?.['legal_entity_id']
  if (typeof legalEntityId !== 'string') {
    throw new Error(`missing subject legal entity for ${input.entityType} audit`)
  }
  await createAuditWriter().write({
    ...writeAuditContext(ctx),
    legalEntityId,
    entityType: input.entityType,
    entityId: input.entityId,
    action: input.action,
    before: input.before ?? null,
    after: input.after ?? null,
    reason: input.reason ?? ('principal' in ctx ? null : ctx.reason) ?? null,
    reasonCodeId: input.reasonCodeId ?? null,
  })
}

async function loadBatch(
  queryable: Pick<Tx, 'query'>,
  id: string,
  entityId: string,
  context: MigrationContext,
  lock = false,
): Promise<BatchDbRow> {
  if (migrationScope(context).principal.legalEntityId !== entityId) {
    throw forbiddenError('the batch belongs to another legal entity')
  }
  const text = `SELECT ${BATCH_COLUMNS_WITH_NAMES} FROM opening_balance_batch b WHERE b.id = $1 AND b.legal_entity_id = $2`
  const values = [id, entityId]
  const { rows } = await queryable.query<BatchDbRow>(`${text}${lock ? ' FOR UPDATE' : ''}`, values)
  const row = rows[0]
  if (!row) throw new OpeningBatchNotFound(id)
  return row
}

async function loadPlan(
  queryable: Pick<Tx, 'query'>,
  id: string,
  entityId: string,
  context: MigrationContext,
  lock = false,
): Promise<PlanDbRow> {
  const scope = migrationScope(context)
  const query = scoped(
    { text: `SELECT ${PLAN_COLUMNS}, ${planNameColumns('p')} FROM opening_balance_plan p WHERE p.id = $1 AND p.legal_entity_id = $2`, values: [id, entityId] },
    scope,
    {},
  )
  const { rows } = await queryable.query<PlanDbRow>(`${query.text}${lock ? ' FOR UPDATE' : ''}`, query.values)
  const row = rows[0]
  if (!row) throw new Error(`opening balance plan ${id} does not exist`)
  await assertPersonInScope(queryable, row.person_id, entityId, scope)
  return row
}

async function assertPersonInScope(
  queryable: Pick<Tx, 'query'>,
  personId: string,
  entityId: string,
  context: MigrationContext,
): Promise<void> {
  const scope = migrationScope(context)
  const values: unknown[] = [personId, entityId]
  const contractScope = personInScopeClause(scope, values)
  const conditions = ['p.id = $1', 'p.legal_entity_id = $2']
  if (contractScope) conditions.push(contractScope)
  const query = scoped({
    text: `SELECT p.id FROM person p WHERE ${conditions.join(' AND ')}`,
    values,
  }, scope, personScopeColumns(scope))
  const { rows } = await queryable.query<{ id: string }>(query.text, query.values)
  if (!rows[0]) throw new Error(`person ${personId} does not exist`)
}

function scopedPersonQuery(text: string, values: unknown[], context: MigrationContext) {
  const scope = migrationScope(context)
  const contractScope = personInScopeClause(scope, values)
  const fullText = contractScope ? `${text} AND ${contractScope}` : text
  return scoped({ text: fullText, values }, scope, personScopeColumns(scope))
}

async function loadPlanBatch(
  queryable: Pick<Tx, 'query'>,
  id: string,
  entityId: string,
  context: MigrationContext,
  lock = false,
): Promise<BatchDbRow> {
  const scope = migrationScope(context)
  const query = scoped({
    text: `SELECT ${BATCH_COLUMNS} FROM opening_balance_batch b WHERE b.id = $1 AND b.legal_entity_id = $2`,
    values: [id, entityId],
  }, scope, {})
  const { rows } = await queryable.query<BatchDbRow>(`${query.text}${lock ? ' FOR UPDATE' : ''}`, query.values)
  const row = rows[0]
  if (!row) throw new Error(`opening balance batch ${id} does not exist`)
  return row
}

async function readInstallments(
  queryable: Pick<Tx, 'query'>,
  planId: string,
  entityId: string,
  context: MigrationContext,
): Promise<InstallmentDbRow[]> {
  const unsorted = scoped(
    { text: `SELECT oi.sequence, oi.due_period, oi.amount::text AS amount, oi.state, oi.posted_reference
      FROM opening_balance_installment oi
       JOIN opening_balance_plan p ON p.id = oi.plan_id
      WHERE oi.plan_id = $1 AND p.legal_entity_id = $2
        AND oi.sequence <= p.installments_total`, values: [planId, entityId] },
    migrationScope(context),
    {},
  )
  const { rows } = await queryable.query<InstallmentDbRow>(`${unsorted.text} ORDER BY oi.sequence`, unsorted.values)
  return rows
}

async function loadPlanWithInstallments(
  queryable: Pick<Tx, 'query'>,
  id: string,
  entityId: string,
  context: MigrationContext,
): Promise<PlanWithInstallments> {
  const row = mapPlan(await loadPlan(queryable, id, entityId, context))
  const installments = row.kind === 'advance_plan'
    ? await readInstallments(queryable, row.id, entityId, context)
    : []
  return { ...row, installments }
}

function planRow(plan: PlanWithInstallments): OpeningBalancePlanRow {
  const { installments, ...row } = plan
  return plan.kind === 'advance_plan' ? { ...row, installments } : row
}

async function listControls(
  queryable: Pick<Tx, 'query'>,
  batchId: string,
  entityId: string,
  context: MigrationContext,
): Promise<MigrationControlTotalRow[]> {
  const query = scopedEntityQuery(
    `SELECT ${CONTROL_COLUMNS} FROM migration_control_total c
      WHERE c.batch_id = $1 AND c.legal_entity_id = $2`,
    [batchId, entityId], context, entityId, 'c.legal_entity_id',
  )
  const { rows } = await queryable.query<ControlDbRow>(`${query.text} ORDER BY c.key`, query.values)
  return rows.map(mapControl)
}

/** The seed's deterministic reason-code id (`db/seed/ids.ts` seedId('reason_code', key)); src may not import db/seed. */
function seededReasonCodeId(key: string): string {
  return createHash('sha256').update(`tajwal-seed:reason_code:${key}`).digest('hex').slice(0, 26)
}

async function postedReasonCodeId(tx: Pick<Tx, 'query'>, entityId: string): Promise<string> {
  const code = 'MIG-OPENING-POST'
  const { rows: entityRows } = await tx.query<{ is_default: boolean }>(
    'SELECT is_default FROM legal_entity WHERE id = $1',
    [entityId],
  )
  const entity = entityRows[0]
  if (!entity) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 422,
      messageAr: 'الكيان القانوني المرتبط بالدفعة غير موجود',
      messageEn: 'opening balance batch legal entity does not exist',
      details: { legal_entity_id: entityId },
    })
  }

  // Match P6's entity-aware seed convention: preserve the existing default id, and
  // qualify IDs for non-default entities with the entity id. This runs inside the
  // post transaction, so a later posting failure rolls the system row back with it.
  const id = seededReasonCodeId(entity.is_default ? code : `${entityId}:${code}`)
  await tx.query(
    `INSERT INTO reason_code
       (id, legal_entity_id, domain, code, name_ar, requires_note, requires_approval)
     VALUES ($1, $2, 'migration', $3, 'ترحيل الأرصدة الافتتاحية بعد المطابقة', true, false)
     ON CONFLICT (legal_entity_id, domain, code) DO NOTHING`,
    [id, entityId, code],
  )
  const { rows: reasonRows } = await tx.query<{ id: string; retired_at: Date | string | null }>(
    `SELECT id, retired_at FROM reason_code
      WHERE legal_entity_id = $1 AND domain = 'migration' AND code = $2`,
    [entityId, code],
  )
  const reason = reasonRows[0]
  if (!reason) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 409,
      messageAr: 'تعذر تجهيز رمز ترحيل الرصيد الافتتاحي لهذا الكيان',
      messageEn: 'could not resolve the opening balance post reason for this legal entity',
      details: { legal_entity_id: entityId },
    })
  }
  if (reason.retired_at !== null) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 409,
      messageAr: 'رمز ترحيل الرصيد الافتتاحي متوقف لهذا الكيان',
      messageEn: 'opening balance post reason is retired for this legal entity',
      details: { legal_entity_id: entityId },
    })
  }
  return reason.id
}

async function reasonCode(
  tx: Pick<Tx, 'query'>,
  id: string,
  entityId: string,
): Promise<{ id: string; code: string; domain: string }> {
  const { rows } = await tx.query<{ id: string; code: string; domain: string }>(
    `SELECT id, code, domain FROM reason_code WHERE id = $1 AND legal_entity_id = $2 AND retired_at IS NULL`,
    [id, entityId],
  )
  const row = rows[0]
  if (!row) throw validationError('the reason code does not exist in this legal entity', { reason_code_id: id })
  return row
}

async function migrationReasonCode(
  tx: Pick<Tx, 'query'>,
  id: string,
  entityId: string,
): Promise<{ id: string; code: string }> {
  const row = await reasonCode(tx, id, entityId)
  if (row.domain !== 'migration' || !row.code.startsWith('MIG-')) {
    throw validationError('void actions require a migration-domain reason code', { reason_code_id: id, code: row.code })
  }
  return row
}

async function assertBatchWritable(batch: BatchDbRow): Promise<void> {
  if (batch.status === 'posted') throw new OpeningBatchPosted(batch.id)
  if (batch.status === 'void') throw validationError('a void batch cannot be changed', { batch_id: batch.id })
}

async function resetBatchAfterPlanWrite(
  tx: Tx,
  batch: BatchDbRow,
  ctx: MigrationWriteContext,
): Promise<void> {
  const before = batch.status
  if (before !== 'entering') {
    const { rows } = await tx.query<BatchDbRow>(
      `UPDATE opening_balance_batch b SET status = 'entering'
        WHERE b.id = $1 AND b.legal_entity_id = $2 AND b.status IN ('open','reconciling','reconciled')
        RETURNING ${BATCH_COLUMNS}`,
      [batch.id, batch.legal_entity_id],
    )
    if (rows[0]) {
      await auditWrite(ctx, {
        entityType: 'opening_balance_batch', entityId: batch.id, action: 'update',
        before: { ...mapBatch(batch) }, after: { ...mapBatch(rows[0]) },
      })
    }
  }
  const controlQuery = scoped({
    text: `SELECT ${CONTROL_COLUMNS} FROM migration_control_total c
      WHERE c.batch_id = $1 AND c.legal_entity_id = $2`,
    values: [batch.id, batch.legal_entity_id],
  }, migrationScope(ctx), {})
  const { rows: priorControls } = await tx.query<ControlDbRow>(controlQuery.text, controlQuery.values)
  const { rows: resetControls } = await tx.query<ControlDbRow>(
    `UPDATE migration_control_total c
        SET system_value = NULL, live_value = NULL, difference = NULL, computed_at = NULL,
            status = 'pending', explained_by = NULL, explanation_reason_code_id = NULL,
            explanation_note = NULL, explained_at = NULL
      WHERE c.batch_id = $1 AND c.legal_entity_id = $2
      RETURNING ${CONTROL_COLUMNS}`,
    [batch.id, batch.legal_entity_id],
  )
  const priorById = new Map(priorControls.map((row) => [row.id, row]))
  for (const row of resetControls) {
    const prior = priorById.get(row.id)
    await auditWrite(ctx, {
      entityType: 'migration_control_total', entityId: row.id, action: 'update',
      before: prior ? mapControl(prior) as unknown as Record<string, unknown> : null,
      after: mapControl(row) as unknown as Record<string, unknown>,
    })
  }
}

async function assertPersonAndContract(
  tx: Tx,
  input: OpeningBalancePlanCreate,
  entityId: string,
  context: MigrationContext,
): Promise<void> {
  const personQuery = scopedPersonQuery(
    `SELECT p.id, p.merged_into_person_id, p.status FROM person p
      WHERE p.id = $1 AND p.legal_entity_id = $2`,
    [input.person_id, entityId], context,
  )
  const { rows: people } = await tx.query<{ id: string; merged_into_person_id: string | null; status: string }>(personQuery.text, personQuery.values)
  const person = people[0]
  if (!person) throw new Error(`person ${input.person_id} does not exist`)
  if (person.merged_into_person_id !== null) {
    throw validationError('a merged person cannot receive an opening-balance plan', { person_id: input.person_id })
  }
  if (input.employment_contract_id) {
    const contractQuery = scoped({
      text: `SELECT ec.id, ec.person_id FROM employment_contract ec
        WHERE ec.id = $1 AND ec.legal_entity_id = $2`,
      values: [input.employment_contract_id, entityId],
    }, migrationScope(context), {})
    const { rows: contracts } = await tx.query<{ id: string; person_id: string }>(contractQuery.text, contractQuery.values)
    if (contracts[0]?.person_id !== input.person_id) {
      throw validationError('the contract does not belong to the plan person in this legal entity', {
        employment_contract_id: input.employment_contract_id,
        person_id: input.person_id,
      })
    }
  }
}

async function assertNoClosedPeriod(
  tx: Tx,
  personId: string,
  entityId: string,
  asOf: string,
  context: MigrationContext,
): Promise<void> {
  const values: unknown[] = [personId, entityId, asOf]
  const contractScope = personInScopeClause(migrationScope(context), values, 3)
  const query = scoped({
    text: `SELECT ap.id, ap.year_month, ap.status
       FROM person p
       JOIN employment_contract ec ON ec.person_id = p.id
       JOIN accounting_period ap ON ap.department_id = ec.department_id
      WHERE p.id = $1 AND p.legal_entity_id = $2 AND ec.legal_entity_id = $2
        AND ec.effective_from <= $3::date
        AND (ec.effective_to IS NULL OR ec.effective_to > $3::date)
        AND ap.legal_entity_id = $2 AND ap.status = 'closed'
        AND ap.year_month >= to_char($3::date, 'YYYY-MM')${contractScope ? ` AND ${contractScope}` : ''}`,
    values,
  }, migrationScope(context), personScopeColumns(migrationScope(context)))
  const { rows } = await tx.query<{ id: string; year_month: string; status: string }>(
    `${query.text} ORDER BY ap.year_month, ap.id LIMIT 1`, query.values,
  )
  const row = rows[0]
  if (row) throw new OpeningBalanceAfterClose({ periodId: row.id, yearMonth: row.year_month, status: row.status })
}

function asMonth(asOf: string): string {
  return asOf.slice(0, 7)
}

function contractRefPeriod(ref: Record<string, unknown>): string | null {
  return typeof ref['period'] === 'string' ? ref['period'] : null
}

async function validateTransferRef(
  tx: Tx,
  ref: Record<string, unknown>,
  side: 'source' | 'target',
  personId: string,
  entityId: string,
  context: MigrationContext,
  asOf: string,
): Promise<string | null> {
  const payslipId = ref['payslip_id']
  if (typeof payslipId === 'string') {
    const query = scoped({
      text: `SELECT ps.id, ps.period_ref, ps.person_id FROM payslip ps
        WHERE ps.id = $1 AND ps.legal_entity_id = $2`,
      values: [payslipId, entityId],
    }, migrationScope(context), {})
    const { rows } = await tx.query<{ id: string; period_ref: string; person_id: string }>(query.text, query.values)
    const row = rows[0]
    if (!row || row.person_id !== personId) throw validationError(`the ${side} payslip is outside the plan person or entity`, { [side]: ref })
    return row.period_ref
  }
  const departmentId = ref['department_id']
  const period = contractRefPeriod(ref)
  if (typeof departmentId !== 'string' || period === null) {
    throw validationError(`the ${side} transfer reference is invalid`, { [side]: ref })
  }
  const query = scoped({
    text: `SELECT d.id FROM department d WHERE d.id = $1 AND d.legal_entity_id = $2`,
    values: [departmentId, entityId],
  }, migrationScope(context), {})
  const { rows } = await tx.query<{ id: string }>(query.text, query.values)
  if (!rows[0]) throw validationError(`the ${side} department is outside this legal entity`, { [side]: ref })
  if (side === 'source' && period < asMonth(asOf)) {
    throw new InFlightSourceBeforeCutover({ source_ref: ref, as_of_date: asOf })
  }
  return period
}

function exactInput(input: OpeningBalancePlanCreate): OpeningBalancePlanCreate {
  const { success, data, error } = openingBalancePlanCreateSchema.safeParse(input)
  if (!success) {
    const issues = error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message }))
    if (input.kind === 'advance_plan' && issues.some((issue) => issue.path.startsWith('installments') && issue.message.includes('sum'))) {
      const sum = input.installments?.reduce((total, row) => total.plus(new Dec(row.amount)), new Dec('0')) ?? new Dec('0')
      throw new InstallmentsDoNotSum({ amount: input.amount, installment_total: sum.toString() })
    }
    throw validationError(issues.map((issue) => `${issue.path}: ${issue.message}`).join('; '), { fields: issues })
  }
  return data
}

async function advanceInstallments(
  tx: Tx,
  input: Extract<OpeningBalancePlanCreate, { kind: 'advance_plan' }>,
  asOf: string,
): Promise<InstallmentDbRow[]> {
  let rows: InstallmentDbRow[]
  if (input.installments) {
    rows = input.installments.map((row) => ({ ...row, posted_reference: row.posted_reference ?? null }))
  } else {
    const { rows: generated } = await tx.query<InstallmentDbRow>(
      `SELECT n::int AS sequence,
              to_char((date_trunc('month', $1::date) + ((n - 1 - $2::int) * interval '1 month'))::date, 'YYYY-MM') AS due_period,
              CASE WHEN n < $3::int THEN trunc($4::numeric / $3::int, 4)
                   ELSE $4::numeric - trunc($4::numeric / $3::int, 4) * ($3::int - 1) END::numeric(18,4)::text AS amount,
              CASE WHEN n <= $2::int THEN 'posted_before_cutover' ELSE 'scheduled' END AS state,
              CASE WHEN n <= $2::int THEN $5::text ELSE NULL END AS posted_reference
         FROM generate_series(1, $3::int) AS n
        ORDER BY n`,
      [asOf, input.installments_posted, input.installments_total, input.amount, input.source_ref],
    )
    rows = generated
  }
  if (rows.length !== input.installments_total) {
    throw validationError('installment count must equal installments_total', { installments_total: input.installments_total })
  }
  const ordered = [...rows].toSorted((a, b) => a.sequence - b.sequence)
  if (ordered.some((row, index) => row.sequence !== index + 1)) {
    throw validationError('installment sequences must be consecutive starting at one', { field: 'installments.sequence' })
  }
  if (ordered.some((row) => !new Dec(row.amount).greaterThan('0'))) {
    const sum = ordered.reduce((total, row) => total.plus(new Dec(row.amount)), new Dec('0'))
    throw new InstallmentsDoNotSum({ amount: input.amount, installment_total: sum.toString() })
  }
  const sum = ordered.reduce((total, row) => total.plus(new Dec(row.amount)), new Dec('0'))
  if (!sum.eq(new Dec(input.amount))) {
    throw new InstallmentsDoNotSum({ amount: input.amount, installment_total: sum.toString() })
  }
  const posted = ordered.filter((row) => row.state === 'posted_before_cutover')
  if (posted.length !== input.installments_posted) {
    throw validationError('posted installment count does not match installment states', { field: 'installments_posted' })
  }
  for (const row of ordered) {
    const isBefore = row.due_period < asMonth(asOf)
    if ((row.state === 'posted_before_cutover') !== isBefore) {
      throw validationError('due_period must be before cutover when posted and on or after cutover when scheduled', {
        field: 'installments.due_period', sequence: row.sequence, due_period: row.due_period,
      })
    }
    if (row.state === 'posted_before_cutover' && !row.posted_reference?.trim()) {
      throw validationError('posted_before_cutover requires posted_reference', { field: 'installments.posted_reference' })
    }
  }
  return ordered
}

async function assertNoA16PlanKeyConflict(
  tx: Pick<Tx, 'query'>,
  batch: BatchDbRow,
  input: OpeningBalancePlanCreate,
  excludePlanId?: string,
): Promise<void> {
  if (!['advance_plan', 'leave_balance', 'ss_registered_wage', 'hire_date', 'withheld_unvouchered'].includes(input.kind)) return
  const voucherNo = input.kind === 'advance_plan' ? input.voucher_no : null
  const leaveTypeId = input.kind === 'leave_balance' ? input.leave_type_id : null
  // A-16 is a fact about the whole batch, not a visibility question: a narrower caller must still
  // see a clashing plan here, or the unique index answers with a bare 23505. Hence no scoped().
  const query = {
    text: `SELECT p.id FROM opening_balance_plan p
            WHERE p.batch_id = $1 AND p.legal_entity_id = $2 AND p.person_id = $3
              AND p.kind = $4 AND p.status <> 'void'
              AND ($4 <> 'advance_plan' OR p.voucher_no IS NOT DISTINCT FROM $5::text)
              AND ($4 <> 'leave_balance' OR p.leave_type_id IS NOT DISTINCT FROM $6::text)
              AND ($7::text IS NULL OR p.id <> $7)
            LIMIT 1`,
    values: [batch.id, batch.legal_entity_id, input.person_id, input.kind,
      voucherNo, leaveTypeId,
      excludePlanId ?? null],
  }
  const { rows } = await tx.query<{ id: string }>(query.text, query.values)
  if (rows[0]) {
    const field = input.kind === 'advance_plan' ? 'voucher_no' : input.kind === 'leave_balance' ? 'leave_type_id' : 'kind'
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 409,
      messageAr: 'يوجد بند ترحيل غير ملغى بالمفتاح نفسه',
      messageEn: 'a non-void plan already exists for this person and one-per-person key',
      details: { person_id: input.person_id, kind: input.kind, field, plan_id: rows[0].id },
    })
  }
}

async function validatePlan(
  tx: Tx,
  batch: BatchDbRow,
  inputValue: OpeningBalancePlanCreate,
  context: MigrationContext,
  excludePlanId?: string,
): Promise<{ input: OpeningBalancePlanCreate; installments: InstallmentDbRow[] }> {
  const input = exactInput(inputValue)
  await assertPersonAndContract(tx, input, batch.legal_entity_id, context)
  await assertNoA16PlanKeyConflict(tx, batch, input, excludePlanId)
  await assertNoClosedPeriod(tx, input.person_id, batch.legal_entity_id, batch.as_of_date, context)
  if ((input.kind === 'suspense' || input.kind === 'withheld_unvouchered') && new Dec(input.amount).decimalPlaces() > 2) {
    throw validationError('amount for suspense balances may have at most two decimal places', { field: 'amount' })
  }
  if (
    input.kind === 'ss_registered_wage' && input.ss_enrolled_from != null &&
    input.ss_enrolled_from > batch.as_of_date
  ) {
    throw validationError('ss_enrolled_from must be on or before cutover', { field: 'ss_enrolled_from' })
  }
  if (input.kind === 'leave_balance') {
    if (input.contract_year_anchor > batch.as_of_date) {
      throw validationError('contract_year_anchor must be on or before cutover', { field: 'contract_year_anchor' })
    }
    const typeQuery = scoped({
      text: `SELECT lt.id, lt.carries_over FROM leave_type lt
        WHERE lt.id = $1 AND lt.legal_entity_id = $2 AND lt.archived_at IS NULL`,
      values: [input.leave_type_id, batch.legal_entity_id],
    }, migrationScope(context), {})
    const { rows } = await tx.query<{ id: string; carries_over: boolean }>(typeQuery.text, typeQuery.values)
    if (!rows[0]) throw validationError('the leave type does not exist in this legal entity', { leave_type_id: input.leave_type_id })
    if (!rows[0].carries_over) throw new OpeningLeaveDoesNotCarry(input.leave_type_id)
  }
  if (input.kind === 'suspense') await reasonCode(tx, input.hold_reason_code_id, batch.legal_entity_id)
  if (input.kind === 'advance_plan') {
    const plannedVoucher = await tx.query<{ id: string }>(
      `SELECT id FROM opening_balance_plan
        WHERE batch_id = $1 AND legal_entity_id = $2 AND kind = 'advance_plan'
          AND voucher_no = $3 AND status <> 'void' AND ($4::text IS NULL OR id <> $4)
        LIMIT 1`,
      [batch.id, batch.legal_entity_id, input.voucher_no, excludePlanId ?? null],
    )
    if (plannedVoucher.rows[0]) {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.ValidationFailed, status: 409,
        messageAr: 'رقم السند مستخدم في بند ترحيل حي آخر',
        messageEn: 'voucher_no is already used by another live plan in this batch',
        details: { field: 'voucher_no', voucher_no: input.voucher_no, plan_id: plannedVoucher.rows[0].id },
      })
    }
    const { rows: voucherRows } = await tx.query<{ id: string }>(
      `SELECT id FROM advance WHERE legal_entity_id = $1 AND voucher_no = $2 LIMIT 1`,
      [batch.legal_entity_id, input.voucher_no],
    )
    if (voucherRows[0]) throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed, status: 409,
      messageAr: 'رقم السند مستخدم مسبقاً', messageEn: 'voucher_no already exists in this legal entity',
      details: { field: 'voucher_no', voucher_no: input.voucher_no },
    })
    return { input, installments: await advanceInstallments(tx, input, batch.as_of_date) }
  }
  if (input.kind === 'in_flight_transfer') {
    const sourcePeriod = await validateTransferRef(tx, input.transfer_from_ref, 'source', input.person_id, batch.legal_entity_id, context, batch.as_of_date)
    await validateTransferRef(tx, input.transfer_to_ref, 'target', input.person_id, batch.legal_entity_id, context, batch.as_of_date)
    if (sourcePeriod !== null && sourcePeriod < asMonth(batch.as_of_date)) {
      throw new InFlightSourceBeforeCutover({ source_ref: input.transfer_from_ref, as_of_date: batch.as_of_date })
    }
  }
  if (input.kind === 'open_review_item') {
    const expected = [...subjectRefKeysFor(input.review_kind)].toSorted()
    const actual = Object.keys(input.review_subject_ref).toSorted()
    if (expected.length !== actual.length || expected.some((key, index) => key !== actual[index])) {
      throw validationError('review_subject_ref keys do not match the queue kind', { field: 'review_subject_ref', expected, actual })
    }
    if ('person_id' in input.review_subject_ref && input.review_subject_ref['person_id'] !== input.person_id) {
      throw validationError('review_subject_ref person_id must match the plan person', { field: 'review_subject_ref.person_id' })
    }
    const subjectContractId = input.review_subject_ref['employment_contract_id']
    if (subjectContractId !== undefined) {
      if (typeof subjectContractId !== 'string') {
        throw validationError('review_subject_ref employment_contract_id must be an id', { field: 'review_subject_ref.employment_contract_id' })
      }
      const contract = await tx.query<{ id: string; person_id: string }>(
        `SELECT ec.id, ec.person_id FROM employment_contract ec
          WHERE ec.id = $1 AND ec.legal_entity_id = $2`,
        [subjectContractId, batch.legal_entity_id],
      )
      if (contract.rows[0]?.person_id !== input.person_id) {
        throw validationError('review_subject_ref employment_contract_id must belong to the plan person and entity', {
          field: 'review_subject_ref.employment_contract_id', employment_contract_id: subjectContractId,
        })
      }
    }
    const entryDate = input.review_subject_ref['entry_date']
    if (entryDate !== undefined && (
      typeof entryDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(entryDate) ||
      Number.isNaN(Date.parse(`${entryDate}T00:00:00.000Z`)) ||
      new Date(`${entryDate}T00:00:00.000Z`).toISOString().slice(0, 10) !== entryDate
    )) {
      throw validationError('review_subject_ref entry_date must be an ISO date', { field: 'review_subject_ref.entry_date' })
    }
    const period = input.review_subject_ref['period']
    const exactSubject = JSON.stringify(input.review_subject_ref)
    const { rows } = await tx.query<{ id: string }>(
      `SELECT id FROM review_queue_item
        WHERE legal_entity_id = $1 AND kind = $2 AND subject_ref = $3::jsonb AND status <> 'resolved'
        LIMIT 1`,
      [batch.legal_entity_id, input.review_kind, exactSubject],
    )
    if (rows[0]) throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed, status: 409,
      messageAr: 'يوجد بند مراجعة مفتوح بالمرجع نفسه', messageEn: 'an unresolved review item already exists for this subject',
      details: { kind: input.review_kind, subject_ref: input.review_subject_ref },
    })
    if (period !== undefined && (typeof period !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(period))) {
      throw validationError('review_subject_ref period must be YYYY-MM', { field: 'review_subject_ref.period' })
    }
  }
  return { input, installments: [] }
}

async function validatePlanEntry(
  tx: Tx,
  batchId: string,
  inputValue: OpeningBalancePlanCreate,
  ctx: MigrationWriteContext,
  lockBatch: boolean,
): Promise<{ entityId: string; batch: BatchDbRow; input: OpeningBalancePlanCreate; installments: InstallmentDbRow[] }> {
  const entityId = await entityForWrite(ctx, tx)
  await assertPersonInScope(tx, inputValue.person_id, entityId, ctx)
  const batch = await loadPlanBatch(tx, batchId, entityId, ctx, lockBatch)
  await assertBatchWritable(batch)
  const { input, installments } = await validatePlan(tx, batch, inputValue, ctx)
  return { entityId, batch, input, installments }
}

function planPayload(input: OpeningBalancePlanCreate) {
  const empty = {
    person_id: input.person_id,
    employment_contract_id: input.employment_contract_id ?? null,
    kind: input.kind,
    amount: null as string | null,
    days: null as string | null,
    leave_type_id: null as string | null,
    contract_year_anchor: null as string | null,
    expires_on: null as string | null,
    voucher_no: null as string | null,
    voucher_date: null as string | null,
    disbursed_channel: null as string | null,
    installments_total: null as number | null,
    installments_posted: null as number | null,
    hold_reason_code_id: null as string | null,
    held_since: null as string | null,
    ss_enrolled: null as boolean | null,
    ss_number: null as string | null,
    ss_enrolled_from: null as string | null,
    hire_date: null as string | null,
    transfer_from_ref: null as Record<string, unknown> | null,
    transfer_to_ref: null as Record<string, unknown> | null,
    transfer_kind: null as string | null,
    transfer_seconds: null as number | null,
    review_kind: null as string | null,
    review_subject_ref: null as Record<string, unknown> | null,
    source_ref: input.source_ref,
    note: input.note ?? null,
  }
  switch (input.kind) {
    case 'advance_plan': return { ...empty, amount: input.amount, voucher_no: input.voucher_no, voucher_date: input.voucher_date ?? null, disbursed_channel: input.disbursed_channel, installments_total: input.installments_total, installments_posted: input.installments_posted }
    case 'withheld_unvouchered': return { ...empty, amount: input.amount }
    case 'suspense': return { ...empty, amount: input.amount, hold_reason_code_id: input.hold_reason_code_id, held_since: input.held_since ?? null }
    case 'leave_balance': return { ...empty, days: input.days, leave_type_id: input.leave_type_id, contract_year_anchor: input.contract_year_anchor, expires_on: input.expires_on ?? null }
    case 'ss_registered_wage': return { ...empty, amount: input.amount, ss_enrolled: input.ss_enrolled, ss_number: input.ss_number ?? null, ss_enrolled_from: input.ss_enrolled_from ?? null }
    case 'hire_date': return { ...empty, hire_date: input.hire_date }
    case 'in_flight_transfer': return { ...empty, transfer_from_ref: input.transfer_from_ref, transfer_to_ref: input.transfer_to_ref, transfer_kind: input.transfer_kind, transfer_seconds: input.transfer_seconds ?? null, amount: input.amount ?? null }
    case 'open_review_item': return { ...empty, review_kind: input.review_kind, review_subject_ref: input.review_subject_ref }
  }
}

async function listPlanRows(
  queryable: Pick<Tx, 'query'>,
  batchId: string,
  entityId: string,
  context: MigrationContext,
): Promise<OpeningBalancePlanRow[]> {
  const scope = migrationScope(context)
  const personValues: unknown[] = [batchId, entityId]
  const personScope = personInScopeClause(scope, personValues)
  const personText = `SELECT p.id FROM person p WHERE p.legal_entity_id = $2${personScope ? ` AND ${personScope}` : ''}`
  const visiblePeople = scoped({ text: personText, values: personValues }, scope, personScopeColumns(scope))
  const query = scoped({
    text: `SELECT ${PLAN_COLUMNS.replaceAll('p.', 'plan.')}, ${planNameColumns('plan')} FROM opening_balance_plan plan
      WHERE plan.batch_id = $1 AND plan.legal_entity_id = $2
        AND plan.person_id IN (${visiblePeople.text})`,
    values: visiblePeople.values,
  }, scope, {})
  const { rows } = await queryable.query<PlanDbRow>(`${query.text} ORDER BY plan.entered_at, plan.id`, query.values)
  const plans = rows.map(mapPlan)
  const advancePlanIds = plans.filter((plan) => plan.kind === 'advance_plan').map((plan) => plan.id)
  if (advancePlanIds.length === 0) return plans

  const installmentsQuery = scoped({
    text: `SELECT oi.plan_id, oi.sequence, oi.due_period, oi.amount::text AS amount, oi.state, oi.posted_reference
      FROM opening_balance_installment oi
       JOIN opening_balance_plan p ON p.id = oi.plan_id
      WHERE oi.plan_id = ANY($1::text[]) AND p.legal_entity_id = $2
        AND oi.sequence <= p.installments_total`,
    values: [advancePlanIds, entityId],
  }, scope, {})
  const { rows: installmentRows } = await queryable.query<InstallmentDbRow & { plan_id: string }>(
    `${installmentsQuery.text} ORDER BY oi.plan_id, oi.sequence`, installmentsQuery.values,
  )
  const installmentsByPlan = new Map<string, InstallmentDbRow[]>()
  for (const { plan_id, ...installment } of installmentRows) {
    const current = installmentsByPlan.get(plan_id) ?? []
    current.push(installment)
    installmentsByPlan.set(plan_id, current)
  }
  return plans.map((plan) => plan.kind === 'advance_plan'
    ? { ...plan, installments: installmentsByPlan.get(plan.id) ?? [] }
    : plan)
}

async function writeInstallmentRows(
  tx: Tx,
  planId: string,
  entityId: string,
  rows: readonly InstallmentDbRow[],
): Promise<void> {
  for (const row of rows) {
    await tx.query(
      `INSERT INTO opening_balance_installment
         (plan_id, sequence, due_period, amount, state, posted_reference)
       SELECT $1, $2, $3, $4::numeric, $5, $6
        WHERE EXISTS (SELECT 1 FROM opening_balance_plan p WHERE p.id = $1 AND p.legal_entity_id = $7)
       ON CONFLICT (plan_id, sequence) DO UPDATE
         SET due_period = EXCLUDED.due_period, amount = EXCLUDED.amount,
             state = EXCLUDED.state, posted_reference = EXCLUDED.posted_reference
       WHERE EXISTS (
         SELECT 1 FROM opening_balance_plan p
          WHERE p.id = EXCLUDED.plan_id AND p.legal_entity_id = $7
       )`,
      [planId, row.sequence, row.due_period, row.amount, row.state, row.posted_reference, entityId],
    )
  }
}

async function auditPlanSnapshot(
  ctx: WriteContext,
  plan: PlanWithInstallments,
  before: PlanWithInstallments | null,
  action: 'create' | 'update' | 'void',
): Promise<void> {
  await auditWrite(ctx, {
    entityType: 'opening_balance_plan', entityId: plan.id, action,
    before: before as unknown as Record<string, unknown> | null,
    after: plan as unknown as Record<string, unknown>,
  })
}

async function batchDetail(
  queryable: Pick<Tx, 'query'>,
  batchId: string,
  entityId: string,
  context: MigrationContext,
): Promise<OpeningBalanceBatchDetailResponse> {
  const batch = mapBatch(await loadBatch(queryable, batchId, entityId, context))
  const [plans, controlTotals] = await Promise.all([
    listPlanRows(queryable, batchId, entityId, context),
    hasEntityWideScope(context, entityId)
      ? listControls(queryable, batchId, entityId, context)
      : Promise.resolve([]),
  ])
  return { batch, plans, control_totals: controlTotals }
}

export function createBatchService(): OpeningBalanceBatchService {
  return {
    async list(ctx: ScopeContext): Promise<OpeningBalanceBatchesResponse> {
      const entityId = ctx.principal.legalEntityId
      const query = `SELECT ${BATCH_COLUMNS_WITH_NAMES} FROM opening_balance_batch b WHERE b.legal_entity_id = $1 ORDER BY b.opened_at DESC, b.id DESC`
      const { rows } = await appPool().query<BatchDbRow>(query, [entityId])
      return { rows: rows.map(mapBatch), total_row_count: rows.length }
    },

    async get(id: string, ctx: ScopeContext): Promise<OpeningBalanceBatchDetailResponse> {
      return batchDetail(appPool(), id, ctx.principal.legalEntityId, ctx)
    },

    async open(input: CreateOpeningBalanceBatchRequest, ctx: MigrationWriteContext): Promise<OpeningBalanceBatchRow> {
      return inTransaction(async (tx) => {
        const entityId = await entityForWrite(ctx, tx)
        const scope = requireEntityWideScope(ctx, entityId)
        const postedBatch = scoped({
          text: `SELECT b.id FROM opening_balance_batch b WHERE b.legal_entity_id = $1 AND b.status = 'posted'`,
          values: [entityId],
        }, scope, { legal_entity: 'b.legal_entity_id' })
        const { rows: posted } = await tx.query<{ id: string }>(`${postedBatch.text} ORDER BY b.id LIMIT 1`, postedBatch.values)
        if (posted[0]) throw new OpeningBatchPosted(posted[0].id)
        const id = ulid()
        try {
          const { rows } = await tx.query<BatchDbRow>(
            `INSERT INTO opening_balance_batch AS b
               (id, legal_entity_id, as_of_date, label_ar, status, opened_by,
                customer_control_sheet_key, control_source, notes)
             VALUES ($1, $2, $3::date, $4, 'open', $5, $6, $7, $8)
             RETURNING ${BATCH_COLUMNS}`,
            [id, entityId, input.as_of_date, input.label_ar, ctx.actorId,
              input.customer_control_sheet_key ?? null, input.control_source, input.notes ?? null],
          )
          const row = rows[0]
          if (!row) throw new Error(`opening balance batch ${id} was not created`)
          const mapped = mapBatch(row)
          await auditWrite(ctx, { entityType: 'opening_balance_batch', entityId: id, action: 'create', after: mapped as unknown as Record<string, unknown> })
          return mapped
        } catch (error) {
          if (isUniqueViolation(error)) {
            throw new DomainError({
              code: DOMAIN_ERROR_CODES.ValidationFailed, status: 409,
              messageAr: 'توجد دفعة أرصدة افتتاحية نشطة لهذه الجهة',
              messageEn: 'this legal entity already has an active opening-balance batch',
              details: { legal_entity_id: entityId },
            })
          }
          throw error
        }
      })
    },

    async close(id: string, input: CloseOpeningBalanceBatchRequest, ctx: MigrationWriteContext): Promise<OpeningBalanceBatchRow> {
      return closeBatch(id, input.reason ?? '', ctx)
    },

    async void(id: string, input: VoidOpeningBalanceBatchRequest, ctx: MigrationWriteContext): Promise<OpeningBalanceBatchRow> {
      const txCtx = ctx
      return inTransaction(async (tx) => {
        const entityId = await entityForWrite(txCtx, tx)
        requireEntityWideScope(txCtx, entityId)
        const batch = await loadBatch(tx, id, entityId, txCtx, true)
        await assertBatchWritable(batch)
        await migrationReasonCode(tx, input.reason_code_id, entityId)
        const { rows } = await tx.query<BatchDbRow>(
          `UPDATE opening_balance_batch b
              SET status = 'void', closed_by = $3, closed_at = now()
            WHERE b.id = $1 AND b.legal_entity_id = $2 AND b.status <> 'posted'
            RETURNING ${BATCH_COLUMNS}`,
          [id, entityId, ctx.actorId],
        )
        const row = rows[0]
        if (!row) throw new Error(`opening balance batch ${id} does not exist`)
        await auditWrite(ctx, {
          entityType: 'opening_balance_batch', entityId: id, action: 'void',
          before: mapBatch(batch) as unknown as Record<string, unknown>,
          after: mapBatch(row) as unknown as Record<string, unknown>,
          reason: input.note, reasonCodeId: input.reason_code_id,
        })
        return mapBatch(row)
      })
    },
  }
}

async function closeBatch(id: string, reason: string, ctx: MigrationWriteContext): Promise<OpeningBalanceBatchRow> {
  const note = reason.trim()
  if (note.length < 3) throw validationError('a close reason of at least three characters is required', { field: 'reason' })
  return inTransaction(async (tx) => {
    const entityId = await entityForWrite(ctx, tx)
    requireEntityWideScope(ctx, entityId)
    const batch = await loadBatch(tx, id, entityId, ctx, true)
    await assertBatchWritable(batch)
    const { rows } = await tx.query<BatchDbRow>(
      `UPDATE opening_balance_batch b
          SET status = 'void', closed_by = $3, closed_at = now()
        WHERE b.id = $1 AND b.legal_entity_id = $2 AND b.status <> 'posted'
        RETURNING ${BATCH_COLUMNS}`,
      [id, entityId, ctx.actorId],
    )
    const row = rows[0]
    if (!row) throw new Error(`opening balance batch ${id} does not exist`)
    await auditWrite(ctx, {
      entityType: 'opening_balance_batch', entityId: id, action: 'void',
      before: mapBatch(batch) as unknown as Record<string, unknown>,
      after: mapBatch(row) as unknown as Record<string, unknown>,
      reason: note,
    })
    return mapBatch(row)
  })
}

export function createPlanService(): OpeningBalancePlanService {
  return {
    async list(batchId: string, ctx: ScopeContext): Promise<OpeningBalancePlanRow[]> {
      return listPlanRows(appPool(), batchId, ctx.principal.legalEntityId, ctx)
    },

    async get(id: string, ctx: ScopeContext): Promise<OpeningBalancePlanRow> {
      return planRow(await loadPlanWithInstallments(appPool(), id, ctx.principal.legalEntityId, ctx))
    },

    async validate(batchId: string, inputValue: OpeningBalancePlanCreate, ctx: MigrationWriteContext): Promise<void> {
      await inTransaction(async (tx) => {
        await validatePlanEntry(tx, batchId, inputValue, ctx, false)
      })
    },

    async create(batchId: string, inputValue: OpeningBalancePlanCreate, ctx: MigrationWriteContext): Promise<OpeningBalancePlanRow> {
      return inTransaction(async (tx) => {
        const { entityId, batch, input, installments } = await validatePlanEntry(tx, batchId, inputValue, ctx, true)
        const payload = planPayload(input)
        const id = ulid()
        try {
          const { rows } = await tx.query<PlanDbRow>(
            `INSERT INTO opening_balance_plan AS p
               (id, batch_id, legal_entity_id, person_id, employment_contract_id, kind, status,
                amount, days, leave_type_id, contract_year_anchor, expires_on, voucher_no, voucher_date,
                disbursed_channel, installments_total, installments_posted, hold_reason_code_id, held_since,
                ss_enrolled, ss_number, ss_enrolled_from, hire_date, transfer_from_ref, transfer_to_ref,
                transfer_kind, transfer_seconds, review_kind, review_subject_ref, source_ref, note, entered_by)
             VALUES ($1,$2,$3,$4,$5,$6,'entered',$7::numeric,$8::numeric,$9,$10::date,$11::date,$12,
                     $13::date,$14,$15,$16,$17,$18::date,$19,$20,$21::date,$22::date,$23::jsonb,
                     $24::jsonb,$25,$26,$27,$28::jsonb,$29,$30,$31)
             RETURNING ${PLAN_COLUMNS}`,
            [id, batch.id, entityId, payload.person_id, payload.employment_contract_id, payload.kind,
              payload.amount, payload.days, payload.leave_type_id, payload.contract_year_anchor, payload.expires_on,
              payload.voucher_no, payload.voucher_date, payload.disbursed_channel, payload.installments_total,
              payload.installments_posted, payload.hold_reason_code_id, payload.held_since, payload.ss_enrolled,
              payload.ss_number, payload.ss_enrolled_from, payload.hire_date,
              payload.transfer_from_ref ? JSON.stringify(payload.transfer_from_ref) : null,
              payload.transfer_to_ref ? JSON.stringify(payload.transfer_to_ref) : null,
              payload.transfer_kind, payload.transfer_seconds, payload.review_kind,
              payload.review_subject_ref ? JSON.stringify(payload.review_subject_ref) : null,
              payload.source_ref, payload.note, ctx.actorId],
          )
          const row = rows[0]
          if (!row) throw new Error(`opening balance plan ${id} was not created`)
          if (installments.length > 0) await writeInstallmentRows(tx, id, entityId, installments)
          const result = await loadPlanWithInstallments(tx, id, entityId, ctx)
          await auditPlanSnapshot(ctx, result, null, 'create')
          await resetBatchAfterPlanWrite(tx, batch, ctx)
          return planRow(result)
        } catch (error) {
          if (isUniqueViolation(error)) {
            throw new DomainError({
              code: DOMAIN_ERROR_CODES.ValidationFailed, status: 409,
              messageAr: 'يوجد بند ترحيل غير ملغى بالمفتاح نفسه',
              messageEn: 'a non-void plan already exists for this person and one-per-person key',
              details: { person_id: input.person_id, kind: input.kind },
            })
          }
          throw error
        }
      })
    },

    async update(id: string, inputValue: OpeningBalancePlanCreate, ctx: MigrationWriteContext): Promise<OpeningBalancePlanRow> {
      return inTransaction(async (tx) => {
        const entityId = await entityForWrite(ctx, tx)
        const located = await loadPlan(tx, id, entityId, ctx)
        const batch = await loadPlanBatch(tx, located.batch_id, entityId, ctx, true)
        const beforeDb = await loadPlan(tx, id, entityId, ctx, true)
        await assertBatchWritable(batch)
        if (beforeDb.status === 'posted' || beforeDb.status === 'void') {
          if (beforeDb.status === 'posted') throw new OpeningBatchPosted(batch.id)
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed, status: 409,
            messageAr: 'لا يمكن تعديل بند ترحيل ملغى', messageEn: 'a void plan cannot be edited',
            details: { plan_id: id, status: beforeDb.status },
          })
        }
        const before = await loadPlanWithInstallments(tx, id, entityId, ctx)
        const { input, installments } = await validatePlan(tx, batch, inputValue, ctx, id)
        const payload = planPayload(input)
        const entries = Object.entries(payload)
        const values: unknown[] = [id, entityId]
        const set = entries.map(([column, value]) => {
          values.push(value)
          const cast = ['amount','days'].includes(column) ? '::numeric'
            : ['contract_year_anchor','expires_on','voucher_date','held_since','ss_enrolled_from','hire_date'].includes(column) ? '::date'
              : ['transfer_from_ref','transfer_to_ref','review_subject_ref'].includes(column) && value !== null ? '::jsonb' : ''
          if (cast === '::jsonb') values[values.length - 1] = JSON.stringify(value)
          return `${column} = $${values.length}${cast}`
        })
        values.push(ctx.actorId)
        const actorPlaceholder = `$${values.length}`
        let rows: PlanDbRow[]
        try {
          const result = await tx.query<PlanDbRow>(
            `UPDATE opening_balance_plan p
              SET ${set.join(', ')}, status = 'entered', entered_by = ${actorPlaceholder}, entered_at = now(),
                  verified_by = NULL, verified_at = NULL
            WHERE p.id = $1 AND p.legal_entity_id = $2 AND p.status IN ('entered','verified')
            RETURNING ${PLAN_COLUMNS}`,
            values,
          )
          rows = result.rows
        } catch (error) {
          if (isUniqueViolation(error)) {
            throw new DomainError({
              code: DOMAIN_ERROR_CODES.ValidationFailed, status: 409,
              messageAr: 'يوجد بند ترحيل غير ملغى بالمفتاح نفسه',
              messageEn: 'a non-void plan already exists for this person and one-per-person key',
              details: { person_id: input.person_id, kind: input.kind },
            })
          }
          throw error
        }
        if (!rows[0]) throw new Error(`opening balance plan ${id} does not exist`)
        if (installments.length > 0) await writeInstallmentRows(tx, id, entityId, installments)
        const updated = await loadPlanWithInstallments(tx, id, entityId, ctx)
        await auditPlanSnapshot(ctx, updated, before, 'update')
        await resetBatchAfterPlanWrite(tx, batch, ctx)
        return planRow(updated)
      })
    },

    async void(id: string, input: VoidOpeningBalancePlanRequest, ctx: MigrationWriteContext): Promise<OpeningBalancePlanRow> {
      return inTransaction(async (tx) => {
        const entityId = await entityForWrite(ctx, tx)
        const located = await loadPlan(tx, id, entityId, ctx)
        const batch = await loadPlanBatch(tx, located.batch_id, entityId, ctx, true)
        const prior = await loadPlan(tx, id, entityId, ctx, true)
        await assertBatchWritable(batch)
        if (prior.status === 'posted') throw new OpeningBatchPosted(batch.id)
        if (prior.status === 'void') throw validationError('the plan is already void', { plan_id: id })
        const reason = await migrationReasonCode(tx, input.reason_code_id, entityId)
        const before = await loadPlanWithInstallments(tx, id, entityId, ctx)
        const { rows } = await tx.query<PlanDbRow>(
          `UPDATE opening_balance_plan p
              SET status = 'void', void_reason_code_id = $3, voided_by = $4, voided_at = now(),
                  verified_by = NULL, verified_at = NULL
            WHERE p.id = $1 AND p.legal_entity_id = $2 AND p.status IN ('entered','verified')
            RETURNING ${PLAN_COLUMNS}`,
          [id, entityId, reason.id, ctx.actorId],
        )
        if (!rows[0]) throw new Error(`opening balance plan ${id} does not exist`)
        const after = await loadPlanWithInstallments(tx, id, entityId, ctx)
        await auditWrite(ctx, {
          entityType: 'opening_balance_plan', entityId: id, action: 'void',
          before: before as unknown as Record<string, unknown>, after: after as unknown as Record<string, unknown>,
          reason: input.note, reasonCodeId: reason.id,
        })
        await resetBatchAfterPlanWrite(tx, batch, ctx)
        return planRow(after)
      })
    },
  }
}

export function createVerificationService(): OpeningBalanceVerificationService {
  return {
    async verify(id: string, input: VerifyOpeningBalancePlanRequest, ctx: MigrationWriteContext): Promise<OpeningBalancePlanRow> {
      requireReason(ctx.reason, 'payroll.opening_balance.verify')
      return inTransaction(async (tx) => {
        const entityId = await entityForWrite(ctx, tx)
        const located = await loadPlan(tx, id, entityId, ctx)
        const batch = await loadPlanBatch(tx, located.batch_id, entityId, ctx, true)
        const before = await loadPlan(tx, id, entityId, ctx, true)
        if (before.entered_by === ctx.actorId) throw new SameActor({ periodId: before.batch_id, actorId: ctx.actorId })
        await assertBatchWritable(batch)
        if (before.status !== 'entered') {
          throw validationError('only an entered plan can be verified', { plan_id: id, status: before.status })
        }
        const { rows } = await tx.query<PlanDbRow>(
          `UPDATE opening_balance_plan p
              SET status = 'verified', verified_by = $3, verified_at = now()
            WHERE p.id = $1 AND p.legal_entity_id = $2 AND p.status = 'entered'
            RETURNING ${PLAN_COLUMNS}`,
          [id, entityId, ctx.actorId],
        )
        if (!rows[0]) throw new Error(`opening balance plan ${id} does not exist`)
        const verified = mapPlan(rows[0])
        await auditWrite(ctx, {
          entityType: 'opening_balance_plan', entityId: id, action: 'approve',
          before: mapPlan(before) as unknown as Record<string, unknown>,
          after: verified as unknown as Record<string, unknown>,
          reason: input.note ?? ctx.reason,
        })
        await resetBatchAfterPlanWrite(tx, batch, ctx)
        return verified
      })
    },
  }
}

function unitForControlKey(key: string): 'money' | 'days' | 'count' | null {
  if (key.startsWith('leave_liability_days:')) return 'days'
  if (key.endsWith('_count')) return 'count'
  if ((STANDARD_CONTROL_KEYS as readonly string[]).includes(key)) return 'money'
  return null
}

async function validControlKeys(
  tx: Pick<Tx, 'query'>,
  entityId: string,
  context: MigrationContext,
  asOf: string,
): Promise<Set<string>> {
  const query = scopedEntityQuery(
    `SELECT lt.code FROM leave_type lt WHERE lt.legal_entity_id = $1`,
    [entityId], context, entityId, 'lt.legal_entity_id', asOf,
  )
  const { rows } = await tx.query<{ code: string }>(query.text, query.values)
  return new Set([
    ...STANDARD_CONTROL_KEYS,
    ...rows.map((row) => `leave_liability_days:${row.code}`),
  ])
}

/**
 * The keys the batch MUST reconcile on, each with the SERVER's unit and Arabic label (W3-13).
 * The standard keys are fixed; a `leave_liability_days:<code>` key exists only for a leave type
 * the batch's own non-void leave_balance plans use, which is why the client cannot derive them.
 */
async function requiredControlKeys(
  tx: Pick<Tx, 'query'>,
  batchId: string,
  entityId: string,
  context: MigrationContext,
  asOf: string,
): Promise<OpeningBalanceRequiredControlKey[]> {
  const plans = scopedEntityQuery(
    `SELECT p.leave_type_id FROM opening_balance_plan p
      WHERE p.batch_id = $1 AND p.legal_entity_id = $2 AND p.status <> 'void' AND p.kind = 'leave_balance'`,
    [batchId, entityId], context, entityId, 'p.legal_entity_id', asOf,
  )
  const { rows } = await tx.query<{ leave_type_id: string }>(plans.text, plans.values)
  const typesQuery = scopedEntityQuery(
    `SELECT lt.code, lt.name_ar FROM leave_type lt WHERE lt.legal_entity_id = $1
       AND lt.id = ANY($2::text[])`,
    [entityId, rows.map((row) => row.leave_type_id)], context, entityId, 'lt.legal_entity_id', asOf,
  )
  const { rows: types } = await tx.query<{ code: string; name_ar: string }>(typesQuery.text, typesQuery.values)
  const standard: OpeningBalanceRequiredControlKey[] = STANDARD_CONTROL_KEYS.map((key) => ({
    key, label_ar: CONTROL_KEY_LABELS[key] ?? key, unit: unitForControlKey(key) ?? 'money',
  }))
  const leave: OpeningBalanceRequiredControlKey[] = types.map((type) => ({
    key: `leave_liability_days:${type.code}`, label_ar: `أيام الإجازة — ${type.name_ar}`, unit: 'days',
  }))
  return [...standard, ...leave]
}

async function planControlKeys(
  tx: Pick<Tx, 'query'>,
  batchId: string,
  entityId: string,
  context: MigrationContext,
  asOf: string,
): Promise<Set<string>> {
  const required = await requiredControlKeys(tx, batchId, entityId, context, asOf)
  return new Set(required.map((row) => row.key))
}

async function computePlanTotals(
  tx: Pick<Tx, 'query'>,
  batchId: string,
  entityId: string,
  context: MigrationContext,
  asOf: string,
): Promise<Map<string, string>> {
  const plans = scopedEntityQuery(
    `SELECT p.* FROM opening_balance_plan p
      WHERE p.batch_id = $1 AND p.legal_entity_id = $2 AND p.status <> 'void'`,
    [batchId, entityId], context, entityId, 'p.legal_entity_id', asOf,
  )
  const { rows } = await tx.query<Record<string, string>>(
    `SELECT
       COALESCE(sum(p.amount) FILTER (WHERE p.kind = 'advance_plan'), 0)::numeric(18,4)::text AS advances_total,
       COALESCE(sum(p.amount - COALESCE((SELECT sum(oi.amount) FROM opening_balance_installment oi
         WHERE oi.plan_id = p.id AND oi.sequence <= p.installments_total AND oi.state = 'posted_before_cutover'), 0)) FILTER (WHERE p.kind = 'advance_plan'), 0)::numeric(18,4)::text AS advances_outstanding_total,
       COALESCE(sum((SELECT sum(oi.amount) FROM opening_balance_installment oi
         WHERE oi.plan_id = p.id AND oi.sequence <= p.installments_total AND oi.state = 'posted_before_cutover')) FILTER (WHERE p.kind = 'advance_plan'), 0)::numeric(18,4)::text AS advances_withheld_total,
       COALESCE(sum(p.amount) FILTER (WHERE p.kind = 'withheld_unvouchered'), 0)::numeric(18,4)::text AS withheld_unvouchered_total,
       COALESCE(sum(p.amount) FILTER (WHERE p.kind = 'suspense'), 0)::numeric(18,4)::text AS suspense_held_total,
       COALESCE(sum(p.amount) FILTER (WHERE p.kind = 'ss_registered_wage'), 0)::numeric(18,4)::text AS ss_registered_wage_total,
       count(DISTINCT p.person_id) FILTER (WHERE p.kind = 'hire_date' AND p.status = 'verified')::numeric(18,4)::text AS hire_date_verified_count,
       count(DISTINCT p.person_id)::numeric(18,4)::text AS persons_in_batch_count,
       count(*) FILTER (WHERE p.kind = 'in_flight_transfer')::numeric(18,4)::text AS in_flight_transfer_count,
       count(*) FILTER (WHERE p.kind = 'open_review_item')::numeric(18,4)::text AS open_review_item_count
      FROM (${plans.text}) p`,
    plans.values,
  )
  const row = rows[0] ?? {}
  const totals = new Map<string, string>()
  for (const key of STANDARD_CONTROL_KEYS) totals.set(key, row[key] ?? '0.0000')
  const leavePlans = scopedEntityQuery(
    `SELECT p.leave_type_id, p.days::text AS days FROM opening_balance_plan p
      WHERE p.batch_id = $1 AND p.legal_entity_id = $2 AND p.status <> 'void' AND p.kind = 'leave_balance'`,
    [batchId, entityId], context, entityId, 'p.legal_entity_id', asOf,
  )
  const typeQuery = scopedEntityQuery(
    `SELECT lt.id, lt.code FROM leave_type lt WHERE lt.legal_entity_id = $1`,
    [entityId], context, entityId, 'lt.legal_entity_id', asOf,
  )
  const leaveRows = await tx.query<{ leave_type_id: string; days: string }>(leavePlans.text, leavePlans.values)
  const typeRows = await tx.query<{ id: string; code: string }>(typeQuery.text, typeQuery.values)
  const codeById = new Map(typeRows.rows.map((type) => [type.id, type.code]))
  const grouped = new Map<string, DecimalValue>()
  for (const leave of leaveRows.rows) {
    const code = codeById.get(leave.leave_type_id)
    if (!code) continue
    const key = `leave_liability_days:${code}`
    grouped.set(key, (grouped.get(key) ?? new Dec('0')).plus(new Dec(leave.days)))
  }
  for (const [key, amount] of grouped) {
    const { rows: formatted } = await tx.query<{ value: string }>(
      `SELECT $1::numeric(18,4)::text AS value`, [amount.toString()],
    )
    totals.set(key, formatted[0]?.value ?? amount.toString())
  }
  return totals
}

async function auditControlChange(
  ctx: WriteContext | ScopeContext,
  before: ControlDbRow | null,
  after: ControlDbRow,
  action: 'create' | 'update',
  reason?: string,
  reasonCodeId?: string | null,
): Promise<void> {
  await auditWrite(ctx, {
    entityType: 'migration_control_total', entityId: after.id, action,
    before: before ? mapControl(before) as unknown as Record<string, unknown> : null,
    after: mapControl(after) as unknown as Record<string, unknown>,
    reason, reasonCodeId,
  })
}

export function createControlTotalService(): MigrationControlTotalService {
  return {
    async list(batchId: string, ctx: ScopeContext): Promise<MigrationControlTotalRow[]> {
      requireEntityWideScope(ctx, ctx.principal.legalEntityId)
      return listControls(appPool(), batchId, ctx.principal.legalEntityId, ctx)
    },

    /** W3-13 — the reconciliation read's facts, all computed server-side and entity-scoped. */
    async reconciliation(batchId: string, ctx: ScopeContext): Promise<OpeningBalanceReconciliationResponse> {
      const entityId = ctx.principal.legalEntityId
      requireEntityWideScope(ctx, entityId)
      return inTransaction(async (tx) => {
        const batch = await loadBatch(tx, batchId, entityId, ctx)
        const controls = await listControls(tx, batchId, entityId, ctx)
        const required = await requiredControlKeys(tx, batchId, entityId, ctx, batch.as_of_date)
        const plansQuery = scopedEntityQuery(
          `SELECT p.kind, p.status FROM opening_balance_plan p
            WHERE p.batch_id = $1 AND p.legal_entity_id = $2 AND p.status <> 'void'`,
          [batchId, entityId], ctx, entityId, 'p.legal_entity_id', batch.as_of_date,
        )
        const { rows: planRows } = await tx.query<{ kind: OpeningBalancePlanRow['kind']; status: OpeningBalancePlanRow['status'] }>(
          plansQuery.text, plansQuery.values,
        )
        const kindCounts = Object.fromEntries(OPENING_PLAN_KINDS.map((kind) => [kind, 0])) as OpeningBalanceReconciliationResponse['kind_counts']
        let pendingVerification = 0
        for (const plan of planRows) {
          kindCounts[plan.kind] += 1
          if (plan.status === 'entered') pendingVerification += 1
        }
        return {
          control_totals: controls,
          required_keys: required,
          kind_counts: kindCounts,
          plan_count: planRows.length,
          mismatch_count: controls.filter((row) => row.status === 'mismatch').length,
          pending_verification_count: pendingVerification,
        }
      })
    },

    async supply(batchId: string, inputs: SupplyControlTotalsRequest, ctx: MigrationWriteContext): Promise<MigrationControlTotalRow[]> {
      return inTransaction(async (tx) => {
        const entityId = await entityForWrite(ctx, tx)
        requireEntityWideScope(ctx, entityId)
        const batch = await loadBatch(tx, batchId, entityId, ctx, true)
        await assertBatchWritable(batch)
        const allowed = await validControlKeys(tx, entityId, ctx, batch.as_of_date)
        const seen = new Set<string>()
        for (const input of inputs) {
          if (!allowed.has(input.key) || unitForControlKey(input.key) === null) {
            throw validationError('the system cannot compute this control-total key', { key: input.key })
          }
          if (seen.has(input.key)) throw validationError('a control-total key may only be supplied once', { key: input.key })
          seen.add(input.key)
          if (typeof input.supplied_by !== 'string' || !input.supplied_by.trim()) {
            throw validationError('supplied_by is required', { key: input.key, field: 'supplied_by' })
          }
          if (typeof input.source_document_key !== 'string' || !input.source_document_key.trim()) {
            throw validationError('source_document_key is required', { key: input.key, field: 'source_document_key' })
          }
          if (input.unit !== unitForControlKey(input.key)) throw validationError('the unit does not match this control-total key', { key: input.key, expected_unit: unitForControlKey(input.key) })
        }
        await resetBatchAfterPlanWrite(tx, batch, ctx)
        for (const input of inputs) {
          const { rows: oldRows } = await tx.query<ControlDbRow>(
            `SELECT ${CONTROL_COLUMNS} FROM migration_control_total c
              WHERE c.batch_id = $1 AND c.legal_entity_id = $2 AND c.key = $3`,
            [batchId, entityId, input.key],
          )
          const prior = oldRows[0] ?? null
          const { rows } = await tx.query<ControlDbRow>(
            `INSERT INTO migration_control_total AS c
               (id, batch_id, legal_entity_id, key, label_ar, unit, control_value,
                supplied_by, source_document_key, status)
             VALUES ($1,$2,$3,$4,$5,$6,$7::numeric,$8,$9,'pending')
             ON CONFLICT (batch_id, key) DO UPDATE
               SET label_ar = EXCLUDED.label_ar, unit = EXCLUDED.unit, control_value = EXCLUDED.control_value,
                   supplied_by = EXCLUDED.supplied_by, supplied_at = now(),
                   source_document_key = EXCLUDED.source_document_key,
                   system_value = NULL, live_value = NULL, difference = NULL, computed_at = NULL,
                   status = 'pending', explained_by = NULL, explanation_reason_code_id = NULL,
                   explanation_note = NULL, explained_at = NULL
             RETURNING ${CONTROL_COLUMNS}`,
            [prior?.id ?? ulid(), batchId, entityId, input.key, input.label_ar, input.unit,
              input.control_value, input.supplied_by, input.source_document_key],
          )
          const row = rows[0]
          if (!row) throw new Error(`migration control total ${input.key} was not stored`)
          await auditControlChange(ctx, prior, row, prior ? 'update' : 'create')
        }
        return listControls(tx, batchId, entityId, ctx)
      })
    },
  }
}

export function createReconciliationService(): OpeningBalanceReconciliationService {
  return {
    async reconcile(batchId: string, ctx: ScopeContext): Promise<MigrationControlTotalRow[]> {
      return inTransaction(async (tx) => {
        const entityId = ctx.principal.legalEntityId
        requireEntityWideScope(ctx, entityId)
        const batch = await loadBatch(tx, batchId, entityId, ctx, true)
        await assertBatchWritable(batch)
        const activePlansQuery = scopedEntityQuery(
          `SELECT p.id FROM opening_balance_plan p
            WHERE p.batch_id = $1 AND p.legal_entity_id = $2 AND p.status <> 'void'`,
          [batchId, entityId], ctx, entityId, 'p.legal_entity_id', batch.as_of_date,
        )
        const { rows: activePlans } = await tx.query<{ id: string }>(activePlansQuery.text, activePlansQuery.values)
        if (activePlans.length === 0) throw validationError('a batch with no non-void plans cannot be reconciled', { batch_id: batchId })
        let reconcilingBatch = batch
        if (batch.status !== 'reconciling') {
          const { rows } = await tx.query<BatchDbRow>(
            `UPDATE opening_balance_batch b SET status = 'reconciling'
              WHERE b.id = $1 AND b.legal_entity_id = $2 AND b.status IN ('entering','reconciled')
              RETURNING ${BATCH_COLUMNS}`,
            [batchId, entityId],
          )
          if (rows[0]) {
            reconcilingBatch = rows[0]
            await auditWrite(ctx, {
              entityType: 'opening_balance_batch', entityId: batchId, action: 'update',
              before: mapBatch(batch) as unknown as Record<string, unknown>, after: mapBatch(rows[0]) as unknown as Record<string, unknown>,
            })
          }
        }
        const totals = await computePlanTotals(tx, batchId, entityId, ctx, batch.as_of_date)
        const controls = await listControls(tx, batchId, entityId, ctx)
        const statusByKey = new Map<string, MigrationControlTotalRow['status']>()
        for (const control of controls) {
          const value = totals.get(control.key) ?? (control.key.startsWith('leave_liability_days:') ? '0.0000' : undefined)
          if (value === undefined) continue
          const before = (await tx.query<ControlDbRow>(
            `SELECT ${CONTROL_COLUMNS} FROM migration_control_total c
              WHERE c.id = $1 AND c.batch_id = $2 AND c.legal_entity_id = $3`,
            [control.id, batchId, entityId],
          )).rows[0]
          const isMatch = new Dec(value).eq(new Dec(control.control_value))
          const nextStatus = isMatch ? 'match' : control.status === 'explained' ? 'explained' : 'mismatch'
          const { rows } = await tx.query<ControlDbRow>(
            `UPDATE migration_control_total c
                SET system_value = $4::numeric,
                    difference = ($4::numeric - c.control_value)::numeric(18,4),
                    computed_at = now(), status = $5
              WHERE c.id = $1 AND c.batch_id = $2 AND c.legal_entity_id = $3
              RETURNING ${CONTROL_COLUMNS}`,
            [control.id, batchId, entityId, value, nextStatus],
          )
          const row = rows[0]
          if (!row) throw new Error(`migration control total ${control.key} does not exist`)
          statusByKey.set(control.key, row.status)
          await auditControlChange(ctx, before ?? null, row, 'update')
        }
        const required = await planControlKeys(tx, batchId, entityId, ctx, batch.as_of_date)
        const allSupplied = [...required].every((key) => controls.some((control) => control.key === key))
        const allResolved = allSupplied && [...required].every((key) => {
          const status = statusByKey.get(key) ?? controls.find((row) => row.key === key)?.status
          return status === 'match' || status === 'explained'
        })
        if (allResolved) {
          const { rows } = await tx.query<BatchDbRow>(
            `UPDATE opening_balance_batch b SET status = 'reconciled'
              WHERE b.id = $1 AND b.legal_entity_id = $2 AND b.status = 'reconciling'
              RETURNING ${BATCH_COLUMNS}`,
            [batchId, entityId],
          )
          if (rows[0]) await auditWrite(ctx, {
            entityType: 'opening_balance_batch', entityId: batchId, action: 'update',
            before: mapBatch(reconcilingBatch) as unknown as Record<string, unknown>, after: mapBatch(rows[0]) as unknown as Record<string, unknown>,
          })
        }
        return listControls(tx, batchId, entityId, ctx)
      })
    },
  }
}

export function createExplanationService(): OpeningBalanceExplanationService {
  return {
    async explain(batchId: string, key: string, input: ExplainControlTotalRequest, ctx: MigrationWriteContext): Promise<MigrationControlTotalRow> {
      const reason = requireReason(ctx.reason, 'payroll.opening_balance.explain')
      return inTransaction(async (tx) => {
        const entityId = await entityForWrite(ctx, tx)
        requireEntityWideScope(ctx, entityId)
        const batch = await loadBatch(tx, batchId, entityId, ctx, true)
        await assertBatchWritable(batch)
        const reasonRow = await reasonCode(tx, input.reason_code_id, entityId)
        if (reasonRow.code !== 'MIG-CONTROL-EXPLAINED') {
          throw validationError('this action requires MIG-CONTROL-EXPLAINED', { reason_code_id: input.reason_code_id })
        }
        const query = scopedEntityQuery(
          `SELECT ${CONTROL_COLUMNS} FROM migration_control_total c
            WHERE c.batch_id = $1 AND c.key = $2 AND c.legal_entity_id = $3`,
          [batchId, key, entityId], ctx, entityId, 'c.legal_entity_id', batch.as_of_date,
        )
        const { rows: controls } = await tx.query<ControlDbRow>(`${query.text} FOR UPDATE`, query.values)
        const control = controls[0]
        if (!control) throw new Error(`migration control total ${key} does not exist`)
        if (control.status !== 'mismatch' && control.status !== 'explained') {
          throw validationError('only a mismatched control total can be explained', { key, status: control.status })
        }
        const { rows } = await tx.query<ControlDbRow>(
          `UPDATE migration_control_total c
              SET status = 'explained', explained_by = $4, explanation_reason_code_id = $5,
                  explanation_note = $6, explained_at = now()
            WHERE c.id = $1 AND c.batch_id = $2 AND c.legal_entity_id = $3
            RETURNING ${CONTROL_COLUMNS}`,
          [control.id, batchId, entityId, ctx.actorId, reasonRow.id, input.note],
        )
        const row = rows[0]
        if (!row) throw new Error(`migration control total ${key} does not exist`)
        await auditControlChange(ctx, control, row, 'update', reason, reasonRow.id)
        const required = await planControlKeys(tx, batchId, entityId, ctx, batch.as_of_date)
        const currentControls = await listControls(tx, batchId, entityId, ctx)
        const currentByKey = new Map(currentControls.map((item) => [item.key, item]))
        const allResolved = [...required].every((requiredKey) => {
          const current = requiredKey === key ? mapControl(row) : currentByKey.get(requiredKey)
          return current?.status === 'match' || current?.status === 'explained'
        })
        if (allResolved && batch.status === 'reconciling') {
          const { rows: batchRows } = await tx.query<BatchDbRow>(
            `UPDATE opening_balance_batch b SET status = 'reconciled'
              WHERE b.id = $1 AND b.legal_entity_id = $2 AND b.status = 'reconciling'
              RETURNING ${BATCH_COLUMNS}`,
            [batchId, entityId],
          )
          if (batchRows[0]) await auditWrite(ctx, {
            entityType: 'opening_balance_batch', entityId: batchId, action: 'update',
            before: mapBatch(batch) as unknown as Record<string, unknown>,
            after: mapBatch(batchRows[0]) as unknown as Record<string, unknown>,
          })
        }
        return mapControl(row)
      })
    },
  }
}

async function currentDepartmentForPerson(
  tx: Tx,
  plan: OpeningBalancePlanRow,
  entityId: string,
  asOf: string,
  context: MigrationContext,
  subjectContractId?: string | null,
): Promise<string | null> {
  const query = scopedEntityQuery(
    `SELECT ec.department_id FROM employment_contract ec
      WHERE ec.person_id = $1 AND ec.legal_entity_id = $2
        AND ec.effective_from <= $3::date AND (ec.effective_to IS NULL OR ec.effective_to > $3::date)
        AND ($4::text IS NULL OR ec.id = $4)`,
    [plan.person_id, entityId, asOf, subjectContractId ?? plan.employment_contract_id], context, entityId, 'ec.legal_entity_id', asOf,
  )
  const { rows } = await tx.query<{ department_id: string | null }>(
    `${query.text} ORDER BY ec.is_primary DESC, ec.effective_from DESC, ec.id LIMIT 1`, query.values,
  )
  return rows[0]?.department_id ?? null
}

async function postSuspense(
  tx: Tx,
  plan: OpeningBalancePlanRow,
  entityId: string,
  asOf: string,
  actor: WriteContext,
  reasonId: string,
  source: 'opening_withheld_unvouchered' | 'opening_held',
  reason: string,
): Promise<string> {
  const id = ulid()
  const { rows } = await tx.query<{ id: string; person_id: string; amount: string; source: string; source_ref: string }>(
    `INSERT INTO suspense_balance
       (id, legal_entity_id, person_id, amount, opened_at, reason, source, source_ref)
     VALUES ($1,$2,$3,$4::numeric,($5::date::timestamp AT TIME ZONE 'UTC'),$6,$7,$8)
     RETURNING id, legal_entity_id, person_id, amount::text AS amount, source, source_ref`,
    [id, entityId, plan.person_id, plan.amount, asOf, reason, source, plan.id],
  )
  const row = rows[0]
  if (!row) throw new Error(`suspense balance ${id} was not created`)
  await auditWrite(actor, {
    entityType: 'suspense_balance', entityId: id, action: 'apply',
    after: row as unknown as Record<string, unknown>, reason: actor.reason, reasonCodeId: reasonId,
  })
  return id
}

async function postAdvance(
  tx: Tx,
  plan: PlanWithInstallments,
  batch: BatchDbRow,
  entityId: string,
  actor: WriteContext,
  reasonId: string,
): Promise<Record<string, unknown>> {
  if (plan.kind !== 'advance_plan') throw new Error(`plan ${plan.id} is not an advance plan`)
  const advanceId = ulid()
  const postedCount = plan.installments.filter((row) => row.state === 'posted_before_cutover').length
  const advanceStatus = postedCount === plan.installments_total ? 'completed' : 'disbursed'
  let rows: Record<string, unknown>[]
  try {
    const result = await tx.query<Record<string, unknown>>(
      `INSERT INTO advance
         (id, legal_entity_id, person_id, requested_amount, approved_amount, voucher_no, channel,
          disbursed_at, status, recovery_status, requested_at, reviewed_by, approved_by, opening_balance_plan_id)
       VALUES ($1,$2,$3,$4::numeric,$4::numeric,$5,$6,
               ($7::date::timestamp AT TIME ZONE 'UTC'),$8,'none',($7::date::timestamp AT TIME ZONE 'UTC'),
               $9,$10,$11)
       RETURNING id, legal_entity_id, person_id, requested_amount::text AS requested_amount,
                 approved_amount::text AS approved_amount, voucher_no, channel, disbursed_at,
                 status, recovery_status, requested_at, reviewed_by, approved_by, opening_balance_plan_id`,
      [advanceId, entityId, plan.person_id, plan.amount, plan.voucher_no, plan.disbursed_channel,
        batch.as_of_date, advanceStatus, plan.entered_by, plan.verified_by, plan.id],
    )
    rows = result.rows
  } catch (error) {
    if (isUniqueViolation(error) && typeof error === 'object' && error !== null && 'constraint' in error && error.constraint === 'advance_voucher_unique') {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.ValidationFailed, status: 409,
        messageAr: 'رقم السند مستخدم مسبقاً', messageEn: 'voucher_no already exists in this legal entity',
        details: { field: 'voucher_no', voucher_no: plan.voucher_no },
      })
    }
    throw error
  }
  const advance = rows[0]
  if (!advance) throw new Error(`advance ${advanceId} was not created`)
  await auditWrite(actor, {
    entityType: 'advance', entityId: advanceId, action: 'apply',
    after: advance, reason: actor.reason, reasonCodeId: reasonId,
  })
  for (const installment of plan.installments) {
    const { rows: installmentRows } = await tx.query<Record<string, unknown>>(
      `INSERT INTO advance_installment
         (advance_id, legal_entity_id, sequence, due_period, amount, posted_payslip_line_id, migration_posted)
       VALUES ($1,$2,$3,$4,$5::numeric,NULL,$6)
       RETURNING advance_id, legal_entity_id, sequence, due_period, amount::text AS amount,
                 posted_payslip_line_id, migration_posted`,
      [advanceId, entityId, installment.sequence, installment.due_period, installment.amount,
        installment.state === 'posted_before_cutover'],
    )
    const row = installmentRows[0]
    if (!row) throw new Error(`advance installment ${advanceId}:${installment.sequence} was not created`)
    await auditWrite(actor, {
      entityType: 'advance_installment', entityId: `${advanceId}:${installment.sequence}`,
      action: 'apply', after: row, reason: actor.reason, reasonCodeId: reasonId,
    })
  }
  return { advance_id: advanceId, installment_count: plan.installments.length }
}

async function postQueueItem(
  tx: Tx,
  plan: OpeningBalancePlanRow,
  batch: BatchDbRow,
  entityId: string,
  actor: WriteContext,
  reasonId: string,
  options: { kind: string; subjectRef: Record<string, unknown>; period: string; evidence: Record<string, unknown>; departmentId: string | null },
): Promise<string> {
  // A plan verified before a kind's subject keys changed (PD-718: `negative_rest_gap` moved
  // from {person_id, entry_date} to {employment_contract_id, period}) would otherwise post
  // with the stale keys dropped — an item stored as `{}`. Re-enter it with the current keys.
  const expectedKeys = [...subjectRefKeysFor(options.kind as never)].toSorted()
  const actualKeys = Object.keys(options.subjectRef).toSorted()
  if (expectedKeys.length !== actualKeys.length || expectedKeys.some((key, index) => key !== actualKeys[index])) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed, status: 422,
      messageAr: 'مرجع بند المراجعة لا يطابق نوعه الحالي — أعد إدخال الخطة',
      messageEn: 'review_subject_ref keys no longer match the queue kind; re-enter the plan',
      details: { field: 'review_subject_ref', expected: expectedKeys, actual: actualKeys, plan_id: plan.id },
    })
  }
  const nativeBlocksCloseWhenUnresolved = ![
    'advance_recovery',
    'cross_statement_duplicate',
    'unauthorised_overtime',
  ].includes(options.kind)
  const sla = await payrollQueueSlaFor(tx, entityId, options.kind as never, nativeBlocksCloseWhenUnresolved)
  const inserted = await raiseQueueItems(tx, [{
    kind: options.kind as never,
    subjectRef: options.subjectRef as never,
    evidence: options.evidence,
    legalEntityId: entityId,
    personId: plan.person_id,
    departmentId: options.departmentId,
    period: options.period,
  } as never], () => sla)
  if (inserted !== 1) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed, status: 409,
      messageAr: 'يوجد بند مراجعة مفتوح بالمرجع نفسه',
      messageEn: 'an unresolved review item already exists for this subject',
      details: { kind: options.kind, subject_ref: options.subjectRef, plan_id: plan.id },
    })
  }
  const { rows } = await tx.query<Record<string, unknown>>(
    `SELECT id, legal_entity_id, kind, subject_ref, evidence, person_id, department_id, period, blocks_close
       FROM review_queue_item
      WHERE legal_entity_id = $1 AND kind = $2 AND subject_ref = $3::jsonb AND status <> 'resolved'
      ORDER BY detected_at DESC, id LIMIT 1`,
    [entityId, options.kind, JSON.stringify(options.subjectRef)],
  )
  const row = rows[0]
  if (!row) throw new Error(`review queue item for plan ${plan.id} was not created`)
  await auditWrite(actor, {
    entityType: 'review_queue_item', entityId: String(row['id']), action: 'apply',
    after: row, reason: actor.reason, reasonCodeId: reasonId,
  })
  void batch
  return String(row['id'])
}

async function postOnePlan(
  tx: Tx,
  rawPlan: PlanDbRow,
  batch: BatchDbRow,
  entityId: string,
  actor: MigrationWriteContext,
  scope: ScopeContext,
  reasonId: string,
): Promise<void> {
  const plan = await loadPlanWithInstallments(tx, rawPlan.id, entityId, scope)
  const entityActor = { ...actor, legalEntityId: entityId }
  let postedRef: Record<string, unknown>
  switch (plan.kind) {
    case 'advance_plan':
      postedRef = await postAdvance(tx, plan, batch, entityId, actor, reasonId)
      break
    case 'withheld_unvouchered': {
      const suspenseId = await postSuspense(tx, plan, entityId, batch.as_of_date, actor, reasonId,
        'opening_withheld_unvouchered', 'سلم لم توزع')
      const departmentId = await currentDepartmentForPerson(tx, plan, entityId, batch.as_of_date, scope)
      const period = asMonth(batch.as_of_date)
      const queueId = await postQueueItem(tx, plan, batch, entityId, actor, reasonId, {
        kind: 'advance_recovery', subjectRef: { person_id: plan.person_id, period }, period,
        evidence: { plan_id: plan.id, amount: plan.amount, source_ref: plan.source_ref }, departmentId,
      })
      postedRef = { suspense_balance_id: suspenseId, review_queue_item_id: queueId }
      break
    }
    case 'suspense': {
      const reason = await reasonCode(tx, plan.hold_reason_code_id!, entityId)
      postedRef = {
        suspense_balance_id: await postSuspense(tx, plan, entityId, batch.as_of_date, actor, reasonId,
          'opening_held', reason.code),
      }
      break
    }
    case 'leave_balance': {
      const opened = await createLeaveBalanceService().opening({
        person_id: plan.person_id,
        leave_type_id: plan.leave_type_id!,
        as_of: batch.as_of_date,
        opening_days: plan.days!,
        contract_year_anchor: plan.contract_year_anchor!,
        reason_code_id: reasonId,
      }, entityActor)
      postedRef = { leave_balance_id: opened.row.id, mass_grant: opened.mass_grant }
      break
    }
    case 'ss_registered_wage': {
      const personUpdate: Record<string, unknown> = {
        ss_registered_wage: plan.amount,
        ss_enrolled: plan.ss_enrolled,
        reason: actor.reason ?? 'Opening-balance migration posting',
      }
      if (plan.ss_number !== null) personUpdate['ss_number'] = plan.ss_number
      if (plan.ss_enrolled === false) personUpdate['ss_enrolled_from'] = null
      else if (plan.ss_enrolled_from !== null) personUpdate['ss_enrolled_from'] = plan.ss_enrolled_from
      await createPersonService().update(plan.person_id, personUpdate as never, scope, {
        action: 'apply', reasonCodeId: reasonId,
      })
      postedRef = { person_id: plan.person_id }
      break
    }
    case 'hire_date': {
      await createPersonService().update(plan.person_id, {
        hire_date: plan.hire_date!, reason: actor.reason ?? 'Opening-balance migration posting',
      }, scope, { action: 'apply', reasonCodeId: reasonId })
      postedRef = { person_id: plan.person_id }
      break
    }
    case 'in_flight_transfer': {
      const response = await createInternalTransferService().createOpeningBalanceDraft({
        kind: plan.transfer_kind!,
        from_ref: plan.transfer_from_ref!,
        to_ref: plan.transfer_to_ref!,
        ...(plan.transfer_seconds === null ? {} : { hours_seconds: plan.transfer_seconds }),
        ...(plan.amount === null ? {} : { amount: plan.amount }),
        source_attendance_record_ids: [],
        reason: 'MIG-INFLIGHT',
      }, plan.person_id, { ...actor, legalEntityId: entityId, reasonCodeId: reasonId })
      postedRef = { internal_transfer_id: response.transfer.id }
      break
    }
    case 'open_review_item': {
      const namedContractId = plan.review_subject_ref?.['employment_contract_id']
      const departmentId = await currentDepartmentForPerson(
        tx, plan, entityId, batch.as_of_date, scope,
        typeof namedContractId === 'string' ? namedContractId : undefined,
      )
      const periodValue = plan.review_subject_ref?.['period']
      const period = typeof periodValue === 'string' ? periodValue : asMonth(batch.as_of_date)
      const queueId = await postQueueItem(tx, plan, batch, entityId, actor, reasonId, {
        kind: plan.review_kind!, subjectRef: plan.review_subject_ref!, period,
        evidence: { plan_id: plan.id, source_ref: plan.source_ref, note: plan.note }, departmentId,
      })
      postedRef = { review_queue_item_id: queueId }
      break
    }
  }
  const { rows } = await tx.query<PlanDbRow>(
    `UPDATE opening_balance_plan p
        SET status = 'posted', posted_at = now(), posted_ref = $3::jsonb
      WHERE p.id = $1 AND p.legal_entity_id = $2 AND p.status = 'verified'
      RETURNING ${PLAN_COLUMNS}`,
    [plan.id, entityId, JSON.stringify(postedRef)],
  )
  const posted = rows[0]
  if (!posted) throw new Error(`opening balance plan ${plan.id} could not be posted`)
  await auditWrite(actor, {
    entityType: 'opening_balance_plan', entityId: plan.id, action: 'apply',
    before: plan as unknown as Record<string, unknown>, after: mapPlan(posted) as unknown as Record<string, unknown>,
    reason: actor.reason, reasonCodeId: reasonId,
  })
}

async function computeLiveTotals(
  tx: Pick<Tx, 'query'>,
  batchId: string,
  entityId: string,
  context: MigrationContext,
  asOf: string,
): Promise<Map<string, string>> {
  const plans = scopedEntityQuery(
    `SELECT p.* FROM opening_balance_plan p
      WHERE p.batch_id = $1 AND p.legal_entity_id = $2 AND p.status = 'posted'`,
    [batchId, entityId], context, entityId, 'p.legal_entity_id', asOf,
  )
  const { rows } = await tx.query<Record<string, string>>(
    `SELECT
       COALESCE(sum(a.approved_amount) FILTER (WHERE p.kind = 'advance_plan'), 0)::numeric(18,4)::text AS advances_total,
       COALESCE(sum(a.approved_amount - COALESCE((SELECT sum(ai.amount) FROM advance_installment ai
         WHERE ai.advance_id = a.id AND ai.legal_entity_id = $2 AND ai.migration_posted), 0)) FILTER (WHERE p.kind = 'advance_plan'), 0)::numeric(18,4)::text AS advances_outstanding_total,
       COALESCE(sum((SELECT sum(ai.amount) FROM advance_installment ai
         WHERE ai.advance_id = a.id AND ai.legal_entity_id = $2 AND ai.migration_posted)) FILTER (WHERE p.kind = 'advance_plan'), 0)::numeric(18,4)::text AS advances_withheld_total,
       COALESCE(sum(sb.amount) FILTER (WHERE p.kind = 'withheld_unvouchered'), 0)::numeric(18,4)::text AS withheld_unvouchered_total,
       COALESCE(sum(sb.amount) FILTER (WHERE p.kind = 'suspense'), 0)::numeric(18,4)::text AS suspense_held_total,
       COALESCE(sum(person.ss_registered_wage) FILTER (WHERE p.kind = 'ss_registered_wage'), 0)::numeric(18,4)::text AS ss_registered_wage_total,
       count(DISTINCT p.person_id) FILTER (WHERE p.kind = 'hire_date' AND person.hire_date = p.hire_date)::numeric(18,4)::text AS hire_date_verified_count,
       count(DISTINCT p.person_id)::numeric(18,4)::text AS persons_in_batch_count,
       count(*) FILTER (WHERE p.kind = 'in_flight_transfer' AND it.id IS NOT NULL)::numeric(18,4)::text AS in_flight_transfer_count,
       count(*) FILTER (WHERE p.kind = 'open_review_item' AND rqi.id IS NOT NULL)::numeric(18,4)::text AS open_review_item_count
      FROM (${plans.text}) p
      LEFT JOIN advance a ON a.opening_balance_plan_id = p.id AND a.legal_entity_id = $2
      LEFT JOIN suspense_balance sb ON sb.source_ref = p.id AND sb.legal_entity_id = $2
      LEFT JOIN person ON person.id = p.person_id AND person.legal_entity_id = $2
      LEFT JOIN internal_transfer it ON it.id = p.posted_ref->>'internal_transfer_id' AND it.legal_entity_id = $2
      LEFT JOIN review_queue_item rqi ON rqi.id = p.posted_ref->>'review_queue_item_id' AND rqi.legal_entity_id = $2`,
    plans.values,
  )
  const row = rows[0] ?? {}
  const totals = new Map<string, string>()
  for (const key of STANDARD_CONTROL_KEYS) totals.set(key, row[key] ?? '0.0000')
  const leavePlans = scopedEntityQuery(
    `SELECT lt.code, lb.opening_days::text AS opening_days
       FROM opening_balance_plan p
       JOIN leave_balance lb ON lb.id = p.posted_ref->>'leave_balance_id'
       JOIN leave_type lt ON lt.id = lb.leave_type_id
      WHERE p.batch_id = $1 AND p.legal_entity_id = $2 AND p.status = 'posted'
        AND p.kind = 'leave_balance' AND lb.legal_entity_id = $2 AND lt.legal_entity_id = $2`,
    [batchId, entityId], context, entityId, 'p.legal_entity_id', asOf,
  )
  const { rows: leaveRows } = await tx.query<{ code: string; opening_days: string }>(leavePlans.text, leavePlans.values)
  const grouped = new Map<string, DecimalValue>()
  for (const leave of leaveRows) {
    const key = `leave_liability_days:${leave.code}`
    grouped.set(key, (grouped.get(key) ?? new Dec('0')).plus(new Dec(leave.opening_days)))
  }
  for (const [key, amount] of grouped) {
    const { rows: formatted } = await tx.query<{ value: string }>('SELECT $1::numeric(18,4)::text AS value', [amount.toString()])
    totals.set(key, formatted[0]?.value ?? amount.toString())
  }
  return totals
}

export function createPostingService(): OpeningBalancePostingService {
  return {
    async post(batchId: string, ctx: MigrationWriteContext): Promise<PostOpeningBalanceBatchResponse> {
      return inTransaction(async (tx) => {
        const entityId = await entityForWrite(ctx, tx)
        const scope = requireEntityWideScope(ctx, entityId)
        const batch = await loadBatch(tx, batchId, entityId, ctx, true)
        if (batch.status === 'void') throw validationError('a void batch cannot be changed', { batch_id: batch.id })
        const sensitiveAction = batch.control_source === 'internal' ? 'payroll.opening_balance.internal_close' : 'payroll.opening_balance.post'
        const reason = requireReason(ctx.reason, sensitiveAction)
        if (batch.control_source === 'internal' && !ctx.permissions?.includes('payroll.opening_balance.internal_close')) {
          throw forbiddenError('an internal-source opening batch requires payroll.opening_balance.internal_close')
        }
        const plansQuery = scopedEntityQuery(
          `SELECT ${PLAN_COLUMNS} FROM opening_balance_plan p
            WHERE p.batch_id = $1 AND p.legal_entity_id = $2`,
          [batchId, entityId], scope, entityId, 'p.legal_entity_id', batch.as_of_date,
        )
        const { rows: planRows } = await tx.query<PlanDbRow>(`${plansQuery.text} ORDER BY p.id FOR UPDATE`, plansQuery.values)
        const activePlans = planRows.filter((plan) => plan.status !== 'void')
        if (batch.status === 'posted') {
          const unposted = activePlans.filter((plan) => plan.status !== 'posted').map((plan) => `plan:${plan.id}`)
          if (unposted.length > 0) throw new ReconciliationIncomplete(unposted)
          return { batch_id: batchId, posted_plan_count: activePlans.length }
        }
        await assertBatchWritable(batch)
        const unverified = activePlans.filter((plan) => plan.status !== 'verified').map((plan) => `plan:${plan.id}`)
        if (unverified.length > 0) throw new ReconciliationIncomplete(unverified)
        for (const plan of activePlans) {
          await assertNoClosedPeriod(tx, plan.person_id, entityId, batch.as_of_date, scope)
        }
        const requiredKeys = await planControlKeys(tx, batchId, entityId, scope, batch.as_of_date)
        const controls = await listControls(tx, batchId, entityId, scope)
        const planTotals = await computePlanTotals(tx, batchId, entityId, scope, batch.as_of_date)
        const controlsByKey = new Map(controls.map((control) => [control.key, control]))
        const incomplete = [...requiredKeys].filter((key) => {
          const control = controlsByKey.get(key)
          return !control || control.status !== 'match' && control.status !== 'explained'
        })
        if (!new Dec(planTotals.get('hire_date_verified_count') ?? '0').eq(new Dec(planTotals.get('persons_in_batch_count') ?? '0'))) {
          incomplete.push('hire_date_verified_count', 'persons_in_batch_count')
        }
        if (incomplete.length > 0) throw new ReconciliationIncomplete([...new Set(incomplete)])
        if (batch.status !== 'reconciled') {
          throw new ReconciliationIncomplete(['reconciliation_not_complete'])
        }
        const reasonId = await postedReasonCodeId(tx, entityId)
        if (batch.control_source === 'internal') {
          await auditWrite(ctx, {
            entityType: 'opening_balance_batch', entityId: batch.id, action: 'approve',
            before: mapBatch(batch) as unknown as Record<string, unknown>,
            after: { ...mapBatch(batch), internal_close_approved_by: ctx.actorId },
            reason, reasonCodeId: reasonId,
          })
        }
        for (const plan of activePlans) await postOnePlan(tx, plan, batch, entityId, { ...ctx, reason }, scope, reasonId)
        const live = await computeLiveTotals(tx, batchId, entityId, scope, batch.as_of_date)
        const liveDiffs: string[] = []
        for (const control of controls) {
          const liveValue = live.get(control.key) ?? (control.key.startsWith('leave_liability_days:') ? '0.0000' : undefined)
          if (liveValue === undefined) {
            liveDiffs.push(control.key)
            continue
          }
          const beforeRows = await tx.query<ControlDbRow>(
            `SELECT ${CONTROL_COLUMNS} FROM migration_control_total c
              WHERE c.id = $1 AND c.batch_id = $2 AND c.legal_entity_id = $3`,
            [control.id, batchId, entityId],
          )
          const { rows } = await tx.query<ControlDbRow>(
            `UPDATE migration_control_total c SET live_value = $4::numeric
              WHERE c.id = $1 AND c.batch_id = $2 AND c.legal_entity_id = $3
              RETURNING ${CONTROL_COLUMNS}`,
            [control.id, batchId, entityId, liveValue],
          )
          const row = rows[0]
          if (!row) throw new Error(`migration control total ${control.key} does not exist`)
          await auditControlChange(ctx, beforeRows.rows[0] ?? null, row, 'update', reason, reasonId)
          if (row.system_value === null || !new Dec(liveValue).eq(new Dec(row.system_value))) liveDiffs.push(control.key)
        }
        const missingLive = [...requiredKeys].filter((key) => !controlsByKey.has(key))
        if (missingLive.length > 0 || liveDiffs.length > 0) {
          throw new ReconciliationIncomplete([...new Set([...missingLive, ...liveDiffs])])
        }
        const { rows: batchRows } = await tx.query<BatchDbRow>(
          `UPDATE opening_balance_batch b SET status = 'posted'
            WHERE b.id = $1 AND b.legal_entity_id = $2 AND b.status = 'reconciled'
            RETURNING ${BATCH_COLUMNS}`,
          [batchId, entityId],
        )
        const postedBatch = batchRows[0]
        if (!postedBatch) throw new Error(`opening balance batch ${batchId} could not be posted`)
        await auditWrite(ctx, {
          entityType: 'opening_balance_batch', entityId: batchId, action: 'apply',
          before: mapBatch(batch) as unknown as Record<string, unknown>,
          after: mapBatch(postedBatch) as unknown as Record<string, unknown>,
          reason, reasonCodeId: reasonId,
        })
        return { batch_id: batchId, posted_plan_count: activePlans.length }
      })
    },
  }
}
