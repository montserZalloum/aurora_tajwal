import { payrollVersionOrder } from '../version-order.js'
import {
  DOMAIN_ERROR_CODES,
  Dec,
  type DecimalValue,
  DomainError,
  Hours,
  Money,
  NegativeNetDecisionLocked,
  PeriodClosed,
  SameActor,
} from '@tajwal/contracts'
import type {
  OverrideListQuery,
  OverrideListResponse,
  OverrideMoneyEffect,
  OverridePreviewQuery,
  OverridePreviewResponse,
  PayrollOverrideRow,
  ProposeOverrideInput,
} from '@tajwal/contracts'
import { ulid } from 'ulid'
import { createAuditWriter, createOverrideService } from '../../../kernel/audit/index.js'
import { createQueueService } from '../../../operations/attendance/queues.factories.js'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import { scoped } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { pageOf, pagedList } from '../../../platform/http/pagination.js'
import { inTransaction, withTransaction, type Tx } from '../../../platform/db/tx.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import type { PayrollOverrideService } from '../index.js'
import { toPayslipLine } from '../templates/line-builder.js'
import { DEDUCTION_LINE_TYPES, readSlipTotals } from '../slip-totals.js'
import { createSsAssessmentService } from '../ss/assessment.service.js'

/**
 * P5-T16 — the override → payroll write path (spec §1.8, §2.18; third meeting §5.2; BR-16).
 *
 * The override is an ACTION (state, mandatory reason, an approver, a money effect computed
 * and SHOWN before approval); the exception ledger is the immutable RECORD the phase-0
 * trigger (0009) writes when `status` moves to `applied`/`void`. This service owns the
 * PAYROLL subjects — `{payslip_line}`, `{payslip_line_new}`, `{rest_slot}` — and delegates
 * `{ss_assessment}` to T10's assessment service. The phase-0 state machine (propose,
 * approve, apply, void) is never re-implemented here; it is called.
 *
 * The apply flag (PD-356) is set by one transaction-local helper immediately before the
 * shared line writer, for both an initial apply and a run replay. The schema trigger `P5001` refuses
 * `is_override = true` anywhere else. Under a frozen run the schema's `P5004` is surfaced as
 * 409 `PeriodClosed`; the run version is immutable even while its accounting period stays open.
 */

type ActorCtx = WriteContext & { legalEntityId?: string }

type LineRow = {
  id: string
  legal_entity_id: string
  payslip_id: string
  line_type: string
  leave_type_id: string | null
  hour_class: string | null
  quantity_seconds: number | null
  quantity: string | null
  unit_rate: string | null
  exact_amount: string
  amount: string
  sequence: number
  is_override: boolean
  override_id: string | null
}

type SlipRow = {
  id: string
  legal_entity_id: string
  person_id: string
  payroll_run_id: string
  period_ref: string
  gross: string
  deductions: string
  net: string
}

type OverrideRow = {
  id: string
  legal_entity_id: string
  subject_ref: Record<string, unknown>
  computed_value: unknown
  applied_value: unknown
  money_effect: string | null
  reason_code_id: string
  note: string | null
  status: string
  proposed_by: string
  approved_by: string | null
  accounting_period_ref: string | null
}

type PeriodRow = { id: string; year_month: string; status: string }
type NegativeNetDecision = 'carry_forward' | 'employer_absorbs' | 'documented_suspension'

/** The list read's row: the strip's fields plus the in-memory sort key. */
type OverrideListDbRow = {
  id: string
  subject_ref: Record<string, unknown>
  applied_value: unknown
  money_effect: string | null
  status: string
  proposed_by: string
  approved_by: string | null
  proposed_by_display_name: string | null
  approved_by_display_name: string | null
  reason_code_name_ar: string | null
  migration_id: string | null
  proposed_at: string | Date
}

/**
 * `applied_value` is JSONB; the payroll subjects store a scalar string ('210', the
 * pot), and every existing writer passes a string through `JSON.stringify`. Normalise
 * the scalar to its wire string here (INV-5) so the page renders one shape.
 */
function appliedValueString(value: unknown): string {
  if (typeof value === 'string') return value
  if (value === null || value === undefined) return ''
  return JSON.stringify(value)
}

/** The subject an override list is filtered on: the JSON string the preview uses, or `key:value`. */
function parseListSubject(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw) as unknown
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
  } catch {
    // Not JSON — fall through to the compact `payslip_line:<id>` form below.
  }
  const colon = raw.indexOf(':')
  if (colon > 0 && colon < raw.length - 1) {
    return { [raw.slice(0, colon)]: raw.slice(colon + 1) }
  }
  throw new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr: 'موضوع التجاوز يجب أن يكون كائن JSON أو بصيغة مفتاح:قيمة',
    messageEn: 'override list subject must be a JSON object string or key:value',
    details: { subject: raw },
  })
}

function mapOverrideListRow(row: OverrideListDbRow): PayrollOverrideRow {
  return {
    id: row.id,
    subject_ref: row.subject_ref,
    status: row.status as PayrollOverrideRow['status'],
    proposed_by: row.proposed_by,
    approved_by: row.approved_by,
    proposed_by_display_name: row.proposed_by_display_name,
    approved_by_display_name: row.approved_by_display_name,
    applied_value: appliedValueString(row.applied_value),
    money_effect: row.money_effect,
    reason_code_name_ar: row.reason_code_name_ar,
    migration_id: row.migration_id,
  }
}

/** The line types the slip's totals treat as deductions (copied from `run/compute.ts`). */

const LINE_COLUMNS = `id, legal_entity_id, payslip_id, line_type, leave_type_id, hour_class, quantity_seconds,
       quantity::text AS quantity, unit_rate::text AS unit_rate,
       exact_amount::text AS exact_amount, amount::text AS amount, sequence,
       is_override, override_id`

function moneyOf(value: string): Money {
  return Money.of(value, 4)
}

/**
 * The caller's legal entity, and whether it is the reserved default «الشركة» dimension. A
 * default-entity caller is the single-tenant/head-office case and is not narrowed by the
 * predicate; a NON-default caller sees only its own rows — a foreign id is a row that does
 * not exist (404, never 403; CONVENTIONS §5, PD-191).
 */

function notFound(table: string, id: string): Error {
  return new Error(`${table} ${id} does not exist`)
}

/** PD-191: a line is visible in the CALLER's entity only (a missing ctx entity means the default). */
async function loadLine(tx: Tx, id: string, ctx: ActorCtx): Promise<LineRow> {
  const entity = await callerEntity(tx, ctx)
  const { rows } = await tx.query<LineRow>(
    `SELECT ${LINE_COLUMNS} FROM payslip_line WHERE id = $1 AND legal_entity_id = $2`,
    [id, entity],
  )
  const row = rows[0]
  if (!row) throw notFound('payslip line', id)
  return row
}

async function callerEntity(tx: Pick<Tx, 'query'>, ctx: { legalEntityId?: string }): Promise<string> {
  if (ctx.legalEntityId) return ctx.legalEntityId
  const { rows } = await tx.query<{ id: string }>('SELECT default_legal_entity_id() AS id')
  return rows[0]?.id ?? ''
}

async function loadSlip(tx: Tx, id: string): Promise<SlipRow> {
  const { rows } = await tx.query<SlipRow>(
    `SELECT id, legal_entity_id, person_id, payroll_run_id, period_ref::text AS period_ref,
            gross::text AS gross, deductions::text AS deductions, net::text AS net
       FROM payslip WHERE id = $1`,
    [id],
  )
  const row = rows[0]
  if (!row) throw notFound('payslip', id)
  return row
}

/**
 * P5-FIX-25 (PD-442): a `payslip_line_new` subject names a slip the CALLER's entity owns —
 * unknown and foreign are the same 404 (PD-191), at propose AND at apply. Without this a
 * proposer in entity A could attach a line to entity B's slip (`insertLineOverride` had read
 * the slip's `legal_entity_id` straight off the row).
 */
async function loadOwnSlipId(tx: Tx, payslipId: string, ctx: ActorCtx): Promise<string> {
  const entity = await callerEntity(tx, ctx)
  const { rows } = await tx.query<{ legal_entity_id: string }>(
    `SELECT legal_entity_id FROM payslip WHERE id = $1 AND legal_entity_id = $2`,
    [payslipId, entity],
  )
  const row = rows[0]
  if (!row) throw notFound('payslip', payslipId)
  return row.legal_entity_id
}

/** PD-191: an override is visible in the CALLER's entity only — unknown and foreign are the same 404. */
async function assertOverrideVisible(tx: Tx, id: string, ctx: ActorCtx): Promise<void> {
  const entity = await callerEntity(tx, ctx)
  const { rows } = await tx.query<{ id: string }>(
    `SELECT id FROM "override" WHERE id = $1 AND legal_entity_id = $2`,
    [id, entity],
  )
  if (!rows[0]) throw notFound('override', id)
}

async function loadOverride(tx: Tx, id: string): Promise<OverrideRow> {
  const { rows } = await tx.query<OverrideRow>(
    `SELECT id, legal_entity_id, subject_ref, computed_value, applied_value,
            money_effect::text AS money_effect, reason_code_id, note, status, proposed_by,
            approved_by, accounting_period_ref
       FROM "override" WHERE id = $1`,
    [id],
  )
  const row = rows[0]
  if (!row) throw notFound('override', id)
  return row
}

/** The accounting period an override belongs to: its ref, else the subject's slip's run. */
async function resolvePeriod(tx: Tx, override: OverrideRow, ctx: ActorCtx): Promise<PeriodRow | null> {
  if (override.accounting_period_ref) {
    const { rows } = await tx.query<PeriodRow>(
      `SELECT id, year_month::text AS year_month, status FROM accounting_period WHERE id = $1`,
      [override.accounting_period_ref],
    )
    if (rows[0]) return rows[0]
  }
  const lineRef = override.subject_ref['payslip_line']
  if (typeof lineRef === 'string') {
    const { rows } = await tx.query<{ payroll_run_id: string }>(
      `SELECT p.payroll_run_id FROM payslip_line l JOIN payslip p ON p.id = l.payslip_id WHERE l.id = $1`,
      [lineRef],
    )
    const runId = rows[0]?.payroll_run_id
    if (runId) {
      const { rows: periods } = await tx.query<PeriodRow>(
        `SELECT ap.id, ap.year_month::text AS year_month, ap.status
           FROM payroll_run r JOIN accounting_period ap ON ap.id = r.accounting_period_id
          WHERE r.id = $1`,
        [runId],
      )
      if (periods[0]) return periods[0]
    }
  }
  const personId = override.subject_ref['person_id']
  const periodRef = override.subject_ref['period_ref']
  if (typeof personId === 'string' && typeof periodRef === 'string') {
    const entity = await callerEntity(tx, ctx)
    const { rows } = await tx.query<PeriodRow>(
      `SELECT ap.id, trim(ap.year_month::text) AS year_month, ap.status
         FROM payslip p
         JOIN payroll_run r ON r.id = p.payroll_run_id
         JOIN accounting_period ap ON ap.id = r.accounting_period_id
        WHERE p.person_id = $1 AND trim(p.period_ref::text) = $2 AND ap.legal_entity_id = $3
        ORDER BY ${payrollVersionOrder('r')}, p.is_person_primary DESC, p.id LIMIT 1`,
      [personId, periodRef, entity],
    )
    if (rows[0]) return rows[0]
  }
  // No subject-derived period: the entity's latest period is the one an unanchored override
  // is filed against (an override the phase-0 API created carries no `accounting_period_ref`).
  const entity = await callerEntity(tx, ctx)
  const { rows } = await tx.query<PeriodRow>(
    `SELECT id, year_month::text AS year_month, status FROM accounting_period
      WHERE legal_entity_id = $1
      ORDER BY year_month DESC LIMIT 1`,
    [entity],
  )
  return rows[0] ?? null
}

/**
 * E2E-016: the refusal `apply` gives a closed period, moved up to PROPOSAL and APPROVAL for
 * the subjects that name a payslip — a line (`payslip_line`) or a new line on a slip
 * (`payslip_line_new`). Without it a frozen close snapshot collects two users' work on an
 * override only `apply` would refuse; after close the path is فروقات in a later period.
 * A frozen payment version and a closed accounting period independently refuse. Subjects
 * that name no slip are left to `apply`'s own check: their period is not derivable here.
 */
async function assertSlipSubjectOpen(tx: Tx, subject: Record<string, unknown>): Promise<void> {
  const lineRef = subject['payslip_line']
  const newLine = subject['payslip_line_new']
  const slipRef =
    newLine && typeof newLine === 'object' ? (newLine as Record<string, unknown>)['payslip_id'] : undefined
  if (typeof lineRef !== 'string' && typeof slipRef !== 'string') return
  const { rows } = await tx.query<{
    run_id: string
    id: string | null
    year_month: string | null
    status: string | null
    frozen: boolean
  }>(
    `SELECT r.id AS run_id, ap.id, trim(ap.year_month) AS year_month, ap.status, r.frozen
       FROM payslip p
       JOIN payroll_run r ON r.id = p.payroll_run_id
       LEFT JOIN accounting_period ap ON ap.id = r.accounting_period_id
      WHERE p.id = COALESCE($2, (SELECT payslip_id FROM payslip_line WHERE id = $1))`,
    [typeof lineRef === 'string' ? lineRef : null, typeof slipRef === 'string' ? slipRef : null],
  )
  const row = rows[0]
  if (row && (row.frozen || row.status === 'closed')) {
    // Keep the historical PeriodClosed refusal code, while preserving that the accounting
    // period itself may still be open after a version freeze.
    throw new PeriodClosed({ periodId: row.id ?? row.run_id, yearMonth: row.year_month ?? '', status: 'closed' })
  }
}

/** Re-derives a slip's gross/deductions/net from its lines (the run's own rule, copied). */
async function recomputeSlipTotals(
  tx: Tx,
  payslipId: string,
): Promise<{ gross: string; deductions: string; net: string }> {
  return readSlipTotals(tx, payslipId)
}

/**
 * PD-441: supersedes the settlement that CONTAINS the affected slip, never «this
 * person's settlement of the slip's period_ref» — a free-date cycle's settlement carries
 * the CYCLE'S END month, not a half's own month, so period_ref never matched a first-half
 * slip's override. No live settlement containing the slip is a no-op: the slip was never
 * settled.
 */
export async function supersedeSettlement(tx: Tx, slipId: string): Promise<void> {
  const { rows } = await tx.query<{ payslip_ids: string[] }>(
    `UPDATE settlement SET status = 'superseded'
      WHERE payslip_ids @> ARRAY[$1]::text[] AND status IN ('assembled', 'settled')
      RETURNING payslip_ids`,
    [slipId],
  )
  // P5-FIX-09: the superseded settlement's slips are free to be assembled again (STATUS
  // only, PD-374 — the money on them is what the override just moved); without this the
  // month could never re-assemble after an override applied post-settlement (spec §2.17).
  const payslipIds = rows.flatMap((row) => row.payslip_ids ?? [])
  if (payslipIds.length > 0) {
    await tx.query(
      `UPDATE payslip SET status = 'computed' WHERE id = ANY($1::text[]) AND status = 'settled'`,
      [payslipIds],
    )
  }
}

/**
 * The two 2-dp ends of a settlement delta, computed by the DATABASE (`trunc`), never by a
 * third TypeScript cut in `api/src` (INV-6 declares exactly two such sites).
 */
async function netPayable2dp(tx: Tx, value: string): Promise<Money> {
  const { rows } = await tx.query<{ v: string }>(`SELECT trunc($1::numeric, 2)::text AS v`, [value])
  return Money.of(rows[0]?.v ?? '0.00', 2)
}

type Effect = {
  computedValue: unknown
  appliedValue: string
  moneyEffect: string
  slipNetDelta: Money
  settlementDelta: Money
}

type NegativeNetTarget = {
  legalEntityId: string
  personId: string
  periodRef: string
  periodId: string
  periodStatus: string
  departmentId: string
  runId: string
  summedNet: string
  amount: string
  primaryPayslipId: string | null
  queueItemId: string | null
  suspensionId: string | null
}

function negativeNetSubject(subject: Record<string, unknown>): { personId: string; periodRef: string } | null {
  const personId = subject['person_id']
  const periodRef = subject['period_ref']
  return typeof personId === 'string' && typeof periodRef === 'string' ? { personId, periodRef } : null
}

/** Reads the current negative total, or the open suspended amount for a later conversion. */
async function readNegativeNetTarget(
  tx: Tx,
  subject: Record<string, unknown>,
  ctx: ActorCtx,
): Promise<NegativeNetTarget> {
  const ref = negativeNetSubject(subject)
  if (!ref) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 422,
      messageAr: 'قرار الصافي السالب يحتاج الشخص وفترة الراتب',
      messageEn: 'a negative-net decision requires person_id and period_ref',
      details: { subject },
    })
  }
  const legalEntityId = await callerEntity(tx, ctx)
  const { rows: suspensionRows } = await tx.query<{
    id: string
    amount: string
    department_id: string
    queue_item_id: string
  }>(
    `SELECT id, amount::text AS amount, department_id, queue_item_id
       FROM payroll_negative_net_suspension
      WHERE legal_entity_id = $1 AND person_id = $2 AND period_ref = $3 AND status = 'open'
      ORDER BY created_at DESC LIMIT 1`,
    [legalEntityId, ref.personId, ref.periodRef],
  )
  const suspension = suspensionRows[0]
  const { rows: runRows } = await tx.query<{
    period_id: string
    period_status: string
    department_id: string
    run_id: string
    summed_net: string
    primary_payslip_id: string | null
  }>(
    `SELECT ap.id AS period_id, ap.status AS period_status, ap.department_id, r.id AS run_id,
            SUM(p.net)::text AS summed_net,
            (array_agg(p.id ORDER BY p.is_person_primary DESC, p.employment_contract_id))[1] AS primary_payslip_id
       FROM payslip p
       JOIN payroll_run r ON r.id = p.payroll_run_id
       JOIN accounting_period ap ON ap.id = r.accounting_period_id
      WHERE p.person_id = $1 AND trim(p.period_ref::text) = $2 AND ap.legal_entity_id = $3
        AND r.id = (
          -- The CURRENT run of the slot, as the queue re-check reads it
          -- (queue-rechecks/current-runs.ts): payment before post_audit before audit, then
          -- the highest sequence, among finished runs carrying the person's slip. Sequences are
          -- per version kind, so MAX(sequence) alone could pick a stale audit run over the
          -- payment run that already priced the month non-negative (PD-718 review).
          SELECT r2.id FROM payroll_run r2
           WHERE r2.accounting_period_id = ap.id
             AND r2.pay_cycle_id IS NOT DISTINCT FROM r.pay_cycle_id
             AND r2.status IN ('completed', 'halted', 'frozen')
             AND EXISTS (SELECT 1 FROM payslip p2
                          WHERE p2.payroll_run_id = r2.id AND p2.person_id = $1
                            AND trim(p2.period_ref::text) = $2)
           ORDER BY ${payrollVersionOrder('r2')}
           LIMIT 1
        )
      GROUP BY ap.id, ap.status, ap.department_id, r.id
      ORDER BY ap.id LIMIT 1`,
    [ref.personId, ref.periodRef, legalEntityId],
  )
  const run = runRows[0]
  if (!run && !suspension) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 409,
      messageAr: 'لا توجد فترة راتب حالية أو تعليق مفتوح لهذا الشخص',
      messageEn: 'no current payroll run or open suspension exists for this person and period',
      details: ref,
    })
  }
  const amount = suspension?.amount ?? (run ? Money.of(run.summed_net, 4).abs().toString() : '0.0000')
  if (!suspension && (!run || Money.of(run.summed_net, 4).cmp(Money.zero(4)) >= 0)) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 409,
      messageAr: 'لا يوجد صافي سالب مفتوح يحتاج إلى قرار',
      messageEn: 'there is no open negative net requiring a decision',
      details: { ...ref, summed_net: run?.summed_net ?? '0.0000' },
    })
  }
  // LOCKED: the queue sweep (`queues/auto-close.ts`) skips a row a person's transaction holds,
  // so a decision proposed now cannot have its item closed under it by a re-check that
  // measured «nothing in flight» a moment before this override existed.
  const { rows: queueRows } = await tx.query<{ id: string }>(
    `SELECT id FROM review_queue_item
      WHERE kind = 'negative_net' AND subject_key = md5($1::jsonb::text) AND status <> 'resolved'
      ORDER BY detected_at DESC LIMIT 1
      FOR UPDATE`,
    [JSON.stringify({ person_id: ref.personId, period: ref.periodRef })],
  )
  return {
    legalEntityId,
    personId: ref.personId,
    periodRef: ref.periodRef,
    periodId: run?.period_id ?? '',
    periodStatus: run?.period_status ?? 'open',
    departmentId: run?.department_id ?? suspension!.department_id,
    runId: run?.run_id ?? '',
    summedNet: suspension ? Money.of(suspension.amount, 4).neg().toString() : run!.summed_net,
    amount,
    primaryPayslipId: run?.primary_payslip_id ?? null,
    queueItemId: queueRows[0]?.id ?? suspension?.queue_item_id ?? null,
    suspensionId: suspension?.id ?? null,
  }
}

async function assertPayrollReason(
  tx: Tx,
  reasonCodeId: string,
  legalEntityId: string,
  decision: NegativeNetDecision,
): Promise<void> {
  const { rows } = await tx.query<{ id: string; system_key: string | null }>(
    `SELECT id, system_key FROM reason_code
      WHERE id = $1 AND legal_entity_id = $2 AND domain = 'payroll' AND retired_at IS NULL`,
    [reasonCodeId, legalEntityId],
  )
  const reason = rows[0]
  if (!reason) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 422,
      messageAr: 'اختر سبباً متاحاً من أسباب الرواتب',
      messageEn: 'choose an active payroll reason for this decision',
      details: { reason_code_id: reasonCodeId, legal_entity_id: legalEntityId },
    })
  }
  const expectedSystemKey = `payroll.negative_net.${decision}`
  if (reason.system_key?.startsWith('payroll.negative_net.') && reason.system_key !== expectedSystemKey) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 422,
      messageAr: 'اختر سبباً يوافق قرار الصافي السالب',
      messageEn: 'choose the negative-net reason that matches the selected decision',
      details: { reason_code_id: reasonCodeId, decision, system_key: reason.system_key },
    })
  }
}

function storedNegativeNetDecision(subject: Record<string, unknown>): NegativeNetDecision {
  const decision = subject['negative_net_decision']
  if (decision === 'carry_forward' || decision === 'employer_absorbs' || decision === 'documented_suspension') return decision
  throw new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 409,
    messageAr: 'قرار الصافي السالب غير محفوظ بشكل صحيح',
    messageEn: 'negative-net override is missing a valid stored decision',
    details: { decision },
  })
}

/** The premium lines are pure products `hours × unit_rate × multiplier` (premiums.ts). */
const PREMIUM_LINE_TYPES: ReadonlySet<string> = new Set(['overtime', 'rest_day_work', 'holiday_work'])

/**
 * The line's re-priced exact for a new quantity, and the quantity column it lands in.
 *
 * An hours override is priced in HOURS on the per-hour `unit_rate` (PD-355, P5-FIX-05 c):
 * a premium line's multiplier lives only in its exact, so the new exact is the old one
 * scaled by the hours ratio (a zero-hour line falls back to `hours × unit_rate`); every
 * other hour line (a monthly basic folds the rest entitlement in, PD-364) moves by
 * `Δhours × unit_rate` — the override spec's «208 → 210 = +4.8387». Exported for its
 * unit witness only.
 */
export function reprice(
  line: Pick<LineRow, 'line_type' | 'hour_class' | 'quantity_seconds' | 'quantity' | 'unit_rate' | 'exact_amount' | 'amount'>,
  appliedValue: string,
): { exact: string; quantitySeconds: number | null; quantity: string | null } {
  if (line.hour_class !== null && line.quantity_seconds !== null) {
    const newSeconds = Hours.fromDecimalHours(appliedValue).seconds
    const oldExact = new Dec(line.exact_amount)
    const unitPerHour = line.unit_rate !== null ? new Dec(line.unit_rate) : null
    let exact: DecimalValue
    if (PREMIUM_LINE_TYPES.has(line.line_type) && line.quantity_seconds > 0) {
      exact = oldExact.mul(newSeconds).div(line.quantity_seconds)
    } else if (unitPerHour === null) {
      exact = oldExact
    } else if (PREMIUM_LINE_TYPES.has(line.line_type)) {
      exact = unitPerHour.mul(newSeconds).div(3600)
    } else {
      exact = oldExact.add(unitPerHour.mul(newSeconds - line.quantity_seconds).div(3600))
    }
    return { exact: exact.toString(), quantitySeconds: newSeconds, quantity: null }
  }
  // Every NON-hour line (ss_employee, income_tax, a fixed allowance — and an
  // allowance_general whose `quantity` is the worked ratio and `unit_rate` the amount):
  // the applied value IS the new exact amount, in money (PD-411, P5-FIX-07 a). The
  // quantity is the line's explanation of its computed figure, not a unit the override
  // rewrites — treating the value as a quantity priced 25 × 25 = 625 on the corpus's
  // manual allowance cells.
  return { exact: new Dec(appliedValue).toString(), quantitySeconds: null, quantity: line.quantity }
}

/**
 * PD-394 keeps an instalment whole-or-carried-forward. This policy belongs at proposal and
 * application boundaries, not in `reprice()`: `void()` must be able to restore a legacy
 * applied line to its computed value even when that legacy override was partial.
 */
function assertAdvanceRepaymentOverrideAllowed(
  line: Pick<LineRow, 'line_type' | 'amount'>,
  appliedValue: string,
): void {
  if (line.line_type !== 'advance_repayment' || Money.of(appliedValue, 4).cmp(Money.of(line.amount, 4)) === 0) {
    return
  }
  throw new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr: 'قسط السلفة يُسترد كاملاً أو يُرحّل؛ لا يمكن تعديل اقتطاعه جزئياً',
    messageEn: 'advance instalments must be recovered in full or carried forward; partial deductions are not allowed',
    details: { installment_amount: line.amount, applied_value: Money.of(appliedValue, 4).toString() },
  })
}

/** Re-uses the line builder (INV-6's declared 4-dp site) to cut the NEW exact figure. */
function builtAmount(exact: string): string {
  return toPayslipLine({
    lineType: 'basic',
    hourClass: null,
    quantitySeconds: null,
    quantity: null,
    unitRate: null,
    exactAmount: exact,
    ruleId: null,
    sequence: 0,
  }).amount
}

/** The money a `{payslip_line}` subject would move, computed BEFORE any write. */
async function effectForLine(tx: Tx, lineId: string, appliedValue: string, ctx: ActorCtx): Promise<Effect> {
  const line = await loadLine(tx, lineId, ctx)
  const slip = await loadSlip(tx, line.payslip_id)
  const repriced = reprice(line, appliedValue)
  const delta = Money.of(builtAmount(repriced.exact), 4).sub(Money.of(line.amount, 4))
  const slipNetDelta = DEDUCTION_LINE_TYPES.has(line.line_type) ? delta.neg() : delta
  const newNet = Money.of(slip.net, 4).add(slipNetDelta).toString()
  const settlementDelta = (await netPayable2dp(tx, newNet)).sub(await netPayable2dp(tx, slip.net))
  return {
    // The computed value in the SAME unit the applied value is stated in: hours for an
    // hour line, the line's money for every other (PD-411).
    computedValue:
      line.hour_class !== null && line.quantity_seconds !== null
        ? Hours.fromSeconds(line.quantity_seconds).toDecimalHours().toString()
        : line.amount,
    appliedValue,
    moneyEffect: delta.toString(),
    slipNetDelta,
    settlementDelta,
  }
}

/** A subject with no payslip line: the applied figure is the effect (H5/H7's advance rows). */
async function effectForLedgerSubject(tx: Tx, appliedValue: string): Promise<Effect> {
  const delta = moneyOf(appliedValue)
  return {
    computedValue: '0.0000',
    appliedValue,
    moneyEffect: delta.toString(),
    slipNetDelta: delta,
    settlementDelta: await netPayable2dp(tx, delta.toString()),
  }
}

async function computeEffect(
  tx: Tx,
  subject: Record<string, unknown>,
  appliedValue: string,
  ctx: ActorCtx,
): Promise<Effect> {
  if (negativeNetSubject(subject)) {
    const target = await readNegativeNetTarget(tx, subject, ctx)
    const amount = Money.of(appliedValue, 4)
    if (amount.cmp(Money.of(target.amount, 4)) !== 0) {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.ValidationFailed,
        status: 422,
        messageAr: `قيمة القرار يجب أن تطابق المبلغ المفتوح ${target.amount}`,
        messageEn: `decision amount must match the open amount ${target.amount}`,
        details: { expected_amount: target.amount, applied_value: appliedValue },
      })
    }
    const nextNet = Money.of(target.summedNet, 4).add(amount).toString()
    return {
      computedValue: target.summedNet,
      appliedValue: amount.toString(),
      moneyEffect: amount.toString(),
      slipNetDelta: amount,
      settlementDelta: (await netPayable2dp(tx, nextNet)).sub(await netPayable2dp(tx, target.summedNet)),
    }
  }
  const lineRef = subject['payslip_line']
  if (typeof lineRef === 'string') return effectForLine(tx, lineRef, appliedValue, ctx)
  const newLine = subject['payslip_line_new']
  if (newLine && typeof newLine === 'object') {
    // P5-FIX-25: the slip must be the caller's; `propose` swallows compute errors, so the
    // 404 is thrown from `propose` itself (see there) — this call only validates.
    const payslipId = String((newLine as Record<string, unknown>)['payslip_id'] ?? '')
    if (payslipId) await loadOwnSlipId(tx, payslipId, ctx)
  }
  return effectForLedgerSubject(tx, appliedValue)
}

async function writeLineOverride(
  tx: Tx,
  override: Pick<OverrideRow, 'id' | 'reason_code_id'>,
  line: LineRow,
  appliedValue: string,
  actorId: string,
): Promise<void> {
  const repriced = reprice(line, appliedValue)
  const amount = builtAmount(repriced.exact)
  await tx.query(
    `UPDATE payslip_line
        SET quantity_seconds = $2, quantity = $3::numeric, exact_amount = $4::numeric,
            amount = $5::numeric, is_override = true, override_id = $6,
            override_reason_code_id = $7, override_actor_id = $8
      WHERE id = $1`,
    [
      line.id,
      repriced.quantitySeconds,
      repriced.quantity,
      repriced.exact,
      amount,
      override.id,
      override.reason_code_id,
      actorId,
    ],
  )
}

/** P5001's transaction-local gate for the one line-override writer. */
async function enableLineOverrideWrite(tx: Tx): Promise<void> {
  await tx.query(`SELECT set_config('tajwal.override_apply', 'on', true)`)
}

/**
 * Carries an already-applied decision onto a fresh run line. This deliberately uses the
 * same writer and totals/settlement path as `apply`; it never transitions override status,
 * so the status trigger cannot create a second exception-ledger entry.
 */
export async function reapplyPayrollLineOverride(
  tx: Tx,
  input: {
    lineId: string
    overrideId: string
    reasonCodeId: string
    appliedValue: string
    ctx: ActorCtx
  },
): Promise<{ payslipId: string; net: string }> {
  // P5001 guards the sole `is_override` writer; allow this same writer for a run replay.
  await enableLineOverrideWrite(tx)
  const line = await loadLine(tx, input.lineId, input.ctx)
  await writeLineOverride(
    tx,
    { id: input.overrideId, reason_code_id: input.reasonCodeId },
    line,
    input.appliedValue,
    input.ctx.actorId,
  )
  const totals = await recomputeSlipTotals(tx, line.payslip_id)
  await tx.query(
    `UPDATE payslip SET gross = $2::numeric, deductions = $3::numeric, net = $4::numeric WHERE id = $1`,
    [line.payslip_id, totals.gross, totals.deductions, totals.net],
  )
  await supersedeSettlement(tx, line.payslip_id)
  return { payslipId: line.payslip_id, net: totals.net }
}

async function insertLineOverride(
  tx: Tx,
  override: OverrideRow,
  spec: Record<string, unknown>,
  appliedValue: string,
  actorId: string,
  ctx: ActorCtx,
): Promise<string> {
  const payslipId = String(spec['payslip_id'] ?? '')
  if (!payslipId) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 422,
      messageAr: 'سطر القسيمة الجديد يحتاج payslip_id',
      messageEn: 'a payslip_line_new override needs a payslip_id',
      details: { override_id: override.id },
    })
  }
  const lineType = String(spec['line_type'] ?? 'bonus')
  const specLeaveTypeId =
    typeof spec['leave_type_id'] === 'string' && spec['leave_type_id'] ? spec['leave_type_id'] : null
  // PD-433 (0519's CHECK): a leave_pay line ALWAYS names its type. Refusing here keeps
  // a typeless leave line out (BR-16) rather than letting the raw 23514 surface as a 500.
  if (lineType === 'leave_pay' && !specLeaveTypeId) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 422,
      messageAr: 'سطر إجازة جديد (payslip_line_new) يحتاج leave_type_id',
      messageEn: 'a payslip_line_new override of type leave_pay needs a leave_type_id',
      details: { override_id: override.id },
    })
  }
  // P5-FIX-25 (PD-442): the slip is resolved through the CALLER's entity, never bare by id.
  const legalEntityId = await loadOwnSlipId(tx, payslipId, ctx)
  const { rows: maxRows } = await tx.query<{ max: number | null }>(
    `SELECT MAX(sequence) AS max FROM payslip_line WHERE payslip_id = $1`,
    [payslipId],
  )
  const sequence = (maxRows[0]?.max ?? 0) + 1
  const lineId = ulid()
  const exactAmount = appliedValue
  await tx.query(
    `INSERT INTO payslip_line
       (id, legal_entity_id, payslip_id, line_type, hour_class, quantity_seconds, quantity,
        unit_rate, exact_amount, amount, is_override, override_id, override_reason_code_id,
        override_actor_id, sequence, payable, leave_type_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7::numeric, $8::numeric, $9::numeric, $10::numeric,
             true, $11, $12, $13, $14, true, $15)`,
    [
      lineId,
      legalEntityId,
      payslipId,
      lineType,
      (spec['hour_class'] as string | null) ?? null,
      (spec['quantity_seconds'] as number | null) ?? null,
      (spec['quantity'] as string | null) ?? null,
      (spec['unit_rate'] as string | null) ?? null,
      exactAmount,
      builtAmount(exactAmount),
      override.id,
      override.reason_code_id,
      actorId,
      sequence,
      lineType === 'leave_pay' ? specLeaveTypeId : null,
    ],
  )
  return lineId
}

/** One guarded line writer for an override-created positive/carry line and its run replay. */
export async function applyPayrollDecisionLineOverride(
  tx: Tx,
  input: {
    payslipId: string
    overrideId: string
    reasonCodeId: string
    lineType: 'negative_net_carry' | 'employer_absorbed' | 'carried_negative_net'
    amount: string
    ctx: ActorCtx
  },
): Promise<{ payslipId: string; gross: string; deductions: string; net: string }> {
  await enableLineOverrideWrite(tx)
  const override: OverrideRow = {
    id: input.overrideId,
    legal_entity_id: input.ctx.legalEntityId ?? (await callerEntity(tx, input.ctx)),
    subject_ref: {},
    computed_value: '0.0000',
    applied_value: input.amount,
    money_effect: input.amount,
    reason_code_id: input.reasonCodeId,
    note: null,
    status: 'applied',
    proposed_by: input.ctx.actorId,
    approved_by: null,
    accounting_period_ref: null,
  }
  await insertLineOverride(
    tx,
    override,
    { payslip_id: input.payslipId, line_type: input.lineType },
    input.amount,
    input.ctx.actorId,
    input.ctx,
  )
  const totals = await recomputeSlipTotals(tx, input.payslipId)
  await tx.query(
    `UPDATE payslip SET gross = $2::numeric, deductions = $3::numeric, net = $4::numeric,
                         status = CASE WHEN $4::numeric >= 0 THEN 'computed' ELSE status END,
                         halt_reason = CASE WHEN $4::numeric >= 0 THEN NULL ELSE halt_reason END
      WHERE id = $1`,
    [input.payslipId, totals.gross, totals.deductions, totals.net],
  )
  await supersedeSettlement(tx, input.payslipId)
  return { payslipId: input.payslipId, ...totals }
}

function followingMonth(periodRef: string): string {
  const [year, month] = periodRef.split('-').map(Number)
  return month === 12 ? `${year! + 1}-01` : `${year}-${String(month! + 1).padStart(2, '0')}`
}

async function assertCarryTargetOpen(
  tx: Tx,
  target: NegativeNetTarget,
  skipClosedMonths = false,
): Promise<string> {
  const firstTargetPeriod = followingMonth(target.periodRef)
  const { rows } = await tx.query<{ id: string; year_month: string; status: string }>(
    `SELECT id, year_month, status FROM accounting_period
      WHERE legal_entity_id = $1 AND department_id = $2 AND year_month >= $3
        AND status IN ('proposed', 'closed')
      ORDER BY year_month`,
    [target.legalEntityId, target.departmentId, firstTargetPeriod],
  )
  const blockedByMonth = new Map(rows.map((row) => [row.year_month, row]))
  if (!skipClosedMonths) {
    const period = blockedByMonth.get(firstTargetPeriod)
    if (period) throw new PeriodClosed({ periodId: period.id, yearMonth: firstTargetPeriod, status: period.status })
    return firstTargetPeriod
  }
  let targetPeriod = firstTargetPeriod
  while (blockedByMonth.has(targetPeriod)) targetPeriod = followingMonth(targetPeriod)
  return targetPeriod
}

type NegativeNetDecisionLifecycle = {
  status: 'applied' | 'stale' | 'voided'
  decision: 'carry_forward' | 'employer_absorbs' | 'documented_suspension'
  target_period: string | null
  carry_status: 'active' | 'cancelled' | null
}

async function readNegativeNetDecisionLifecycle(
  tx: Tx,
  overrideId: string,
): Promise<NegativeNetDecisionLifecycle | null> {
  const { rows } = await tx.query<NegativeNetDecisionLifecycle>(
    `SELECT d.status, d.decision, trim(d.target_period::text) AS target_period, c.status AS carry_status
       FROM payroll_negative_net_decision d
       LEFT JOIN payroll_carried_negative_net c ON c.override_id = d.override_id
      WHERE d.override_id = $1`,
    [overrideId],
  )
  return rows[0] ?? null
}

async function assertNegativeNetCarryVoidable(
  tx: Tx,
  overrideId: string,
  lifecycle: NegativeNetDecisionLifecycle,
): Promise<void> {
  if (lifecycle.decision !== 'carry_forward' || lifecycle.carry_status !== 'active') return
  const { rows: periods } = await tx.query<{
    id: string
    year_month: string
    status: string
  }>(
    `SELECT ap.id, trim(ap.year_month::text) AS year_month, ap.status
       FROM payroll_carried_negative_net c
       JOIN accounting_period ap
         ON ap.legal_entity_id = c.legal_entity_id
        AND ap.department_id = c.department_id
        AND ap.year_month = c.to_period
      WHERE c.override_id = $1 AND c.status = 'active'`,
    [overrideId],
  )
  const target = periods[0]
  if (target && (target.status === 'proposed' || target.status === 'closed')) {
    throw new PeriodClosed({ periodId: target.id, yearMonth: target.year_month, status: target.status })
  }
  const { rows: consumed } = await tx.query<{ id: string }>(
    `SELECT r.id
       FROM payroll_carried_negative_net c
       JOIN accounting_period ap
         ON ap.legal_entity_id = c.legal_entity_id
        AND ap.department_id = c.department_id
        AND ap.year_month = c.to_period
       JOIN payroll_run r ON r.accounting_period_id = ap.id
       JOIN payslip p ON p.payroll_run_id = r.id AND p.person_id = c.person_id
       JOIN payslip_line l ON l.payslip_id = p.id AND l.override_id = c.override_id
                            AND l.line_type = 'carried_negative_net'
      WHERE c.override_id = $1 AND c.status = 'active'
        AND r.version_kind = 'payment' AND r.status IN ('completed', 'frozen')
      LIMIT 1`,
    [overrideId],
  )
  if (target && consumed[0]) {
    throw new NegativeNetDecisionLocked({ overrideId, targetPeriod: target.year_month })
  }
}

async function applyNegativeNetDecision(
  tx: Tx,
  override: OverrideRow,
  target: NegativeNetTarget,
  decision: NegativeNetDecision,
  ctx: ActorCtx,
): Promise<void> {
  const amount = Money.of(String(override.applied_value), 4).toString()
  if (Money.of(amount, 4).cmp(Money.of(target.amount, 4)) !== 0) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 409,
      messageAr: 'تغيّر المبلغ المفتوح بعد تقديم القرار؛ راجع الصافي وأعد تقديمه',
      messageEn: 'the open amount changed after proposal; review the net and submit a new decision',
      details: { expected_amount: target.amount, applied_value: amount },
    })
  }
  const targetPeriod = decision === 'carry_forward'
    ? await assertCarryTargetOpen(tx, target, target.suspensionId !== null)
    : null
  await tx.query(
    `INSERT INTO payroll_negative_net_decision
       (override_id, legal_entity_id, person_id, period_ref, decision, amount,
        target_period, source_queue_item_id, suspension_id)
     VALUES ($1, $2, $3, $4, $5, $6::numeric, $7, $8, $9)`,
    [
      override.id,
      target.legalEntityId,
      target.personId,
      target.periodRef,
      decision,
      amount,
      targetPeriod,
      target.queueItemId,
      target.suspensionId,
    ],
  )
  if (target.suspensionId) {
    await tx.query(
      `UPDATE payroll_negative_net_suspension
          SET status = 'resolved', resolved_by_override_id = $2, resolved_at = now()
        WHERE id = $1 AND status = 'open'`,
      [target.suspensionId, override.id],
    )
  }
  if (decision === 'carry_forward') {
    await tx.query(
      `INSERT INTO payroll_carried_negative_net
         (id, legal_entity_id, department_id, person_id, from_period, to_period, amount, override_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7::numeric, $8)`,
      [ulid(), target.legalEntityId, target.departmentId, target.personId, target.periodRef, targetPeriod, amount, override.id],
    )
  }

  if (!target.suspensionId && decision === 'documented_suspension') {
    if (!target.queueItemId) {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.ValidationFailed,
        status: 409,
        messageAr: 'عنصر مراجعة الصافي السالب غير موجود؛ أعد تشغيل الشهر',
        messageEn: 'the negative-net review item is missing; re-run the month',
        details: { person_id: target.personId, period_ref: target.periodRef },
      })
    }
    await tx.query(
      `INSERT INTO payroll_negative_net_suspension
         (id, legal_entity_id, person_id, department_id, period_ref, amount, source_override_id, queue_item_id)
       VALUES ($1, $2, $3, $4, $5, $6::numeric, $7, $8)`,
      [ulid(), target.legalEntityId, target.personId, target.departmentId, target.periodRef, amount, override.id, target.queueItemId],
    )
    const { rows: personSlips } = await tx.query<{ id: string }>(
      `SELECT id FROM payslip WHERE payroll_run_id = $1 AND person_id = $2`,
      [target.runId, target.personId],
    )
    for (const slip of personSlips) await supersedeSettlement(tx, slip.id)
    await tx.query(
      `UPDATE payslip SET status = 'suspended', halt_reason = 'negative_net_suspended', net = 0
        WHERE payroll_run_id = $1 AND person_id = $2`,
      [target.runId, target.personId],
    )
  } else if (!target.suspensionId && (decision === 'carry_forward' || decision === 'employer_absorbs')) {
    if (!target.primaryPayslipId) {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.ValidationFailed,
        status: 409,
        messageAr: 'لا توجد قسيمة أساسية لهذا القرار؛ أعد تشغيل الشهر',
        messageEn: 'no primary payslip exists for this decision; re-run the month',
        details: { person_id: target.personId, period_ref: target.periodRef },
      })
    }
    await applyPayrollDecisionLineOverride(tx, {
      payslipId: target.primaryPayslipId,
      overrideId: override.id,
      reasonCodeId: override.reason_code_id,
      lineType: decision === 'carry_forward' ? 'negative_net_carry' : 'employer_absorbed',
      amount,
      ctx,
    })
  }

  if (!target.suspensionId) {
    if (!target.queueItemId) {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.ValidationFailed,
        status: 409,
        messageAr: 'عنصر مراجعة الصافي السالب غير موجود؛ أعد تشغيل الشهر',
        messageEn: 'the negative-net review item is missing; re-run the month',
        details: { person_id: target.personId, period_ref: target.periodRef },
      })
    }
    await createQueueService().resolve(
      target.queueItemId,
      {
        resolution_kind: 'override_applied',
        resolution_ref: { payroll_override_id: override.id },
        reason_code_id: override.reason_code_id,
        note: override.note ?? undefined,
      },
      ctx,
    )
  }
}

async function proposeSsAssessment(
  subject: Record<string, unknown>,
  input: ProposeOverrideInput,
  ctx: WriteContext,
): Promise<{ id: string }> {
  const ref = subject['ss_assessment']
  if (!ref || typeof ref !== 'object') {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 422,
      messageAr: 'موضوع تقييم الضمان الاجتماعي يحتاج person_id و year_month',
      messageEn: 'an ss_assessment override needs {person_id, year_month}',
      details: {},
    })
  }
  const personId = String((ref as Record<string, unknown>)['person_id'] ?? '')
  const yearMonth = String((ref as Record<string, unknown>)['year_month'] ?? '')
  const result = await createSsAssessmentService().override(
    personId,
    yearMonth,
    { pot: input.applied_value, reason_code_id: input.reason_code_id, note: input.note },
    ctx,
  )
  return { id: result.override_id }
}

function isSqlState(error: unknown, state: string): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: string }).code === state
}

export function createPayrollOverrideService(): PayrollOverrideService {
  return {
    /**
     * `GET /overrides?subject=&status=` — PD-425's scoped list read: a line's
     * overrides (the subject ref is the natural key) with status, proposer, approver,
     * `applied_value` and `money_effect`. Scoped by the caller's legal entity (PD-191,
     * CONVENTIONS §5). The outer paged query applies the deterministic
     * `proposed_at DESC, id ASC` order after the scope predicate.
     * An unknown query key is refused 422 by the contract's `strictObject` (PD-178).
     */
    async list(ctx: ScopeContext, query: OverrideListQuery): Promise<OverrideListResponse> {
      const conditions: string[] = []
      const values: unknown[] = []
      if (query.subject !== undefined) {
        const parsed = parseListSubject(query.subject)
        values.push(JSON.stringify(parsed))
        conditions.push(`o.subject_ref @> $${values.length}::jsonb`)
      }
      if (query.status !== undefined) {
        values.push(query.status)
        conditions.push(`o.status = $${values.length}`)
      }
      // W3-9 — the A-24 panel asks only for the migrated rows server-side; an ordinary
      // override has a NULL migration_id and never reaches the panel.
      if (query.migrated === true) conditions.push('o.migration_id IS NOT NULL')
      const scopedQuery = scoped(
        {
          text: `SELECT o.id, o.subject_ref, o.applied_value, o.money_effect::text AS money_effect,
                        o.status, o.proposed_by, o.approved_by,
                        proposer.display_name AS proposed_by_display_name,
                        approver.display_name AS approved_by_display_name,
                        reason.name_ar AS reason_code_name_ar,
                        o.migration_id,
                        COALESCE(decision.applied_at, o.proposed_at) AS proposed_at
                   FROM "override" o
                   LEFT JOIN payroll_negative_net_decision decision ON decision.override_id = o.id
                   LEFT JOIN reason_code reason ON reason.id = o.reason_code_id
                   LEFT JOIN user_account proposer ON proposer.id = o.proposed_by
                   LEFT JOIN user_account approver ON approver.id = o.approved_by${conditions.length > 0 ? ` WHERE ${conditions.join(' AND ')}` : ''}`,
          values,
        },
        ctx,
        { legal_entity: 'o.legal_entity_id' },
      )
      const result = await pagedList<PayrollOverrideRow, Record<string, never>>(appPool(), {
        select: 'overrides.*',
        from: '(' + scopedQuery.text + ') AS overrides',
        values: scopedQuery.values,
        orderBy: ['proposed_at DESC', 'id ASC'],
        mapRow: (raw) => mapOverrideListRow(raw as OverrideListDbRow),
        mapTotals: () => ({}),
        page: pageOf(query),
      })
      return result
    },

    /**
     * `GET /overrides/preview?subject=&applied_value=` — the money effect, computed and
     * returned BEFORE approval (spec §2.18). Writes nothing.
     */
    async preview(ctx: ScopeContext, query: OverridePreviewQuery): Promise<OverridePreviewResponse> {
      const subject = JSON.parse(query.subject) as Record<string, unknown>
      const writeCtx: ActorCtx = {
        actorId: ctx.principal.userAccountId,
        actorRole: ctx.principal.roles[0] ?? '',
        realm: ctx.principal.realm,
        requestId: '',
        legalEntityId: ctx.principal.legalEntityId,
      }
      return inTransaction(async (tx) => {
        const effect = await computeEffect(tx, subject, query.applied_value, writeCtx)
        const money: OverrideMoneyEffect = {
          line_delta: effect.moneyEffect,
          slip_net_delta: effect.slipNetDelta.toString(),
          settlement_net_payable_delta: effect.settlementDelta.toString(),
        }
        return { subject, applied_value: query.applied_value, money_effect: money }
      })
    },

    /**
     * `POST /overrides` — computes the effect and writes the phase-0 `override` row
     * (`computed_value`, `applied_value`, `money_effect` at PROPOSAL time, so P-2/P-4 show
     * the cost before approval). The permission and the mandatory reason are the route's;
     * this method never re-implements the state machine.
     */
    async propose(input: ProposeOverrideInput, ctx: WriteContext): Promise<{ id: string }> {
      const subject = input.subject as Record<string, unknown>
      const ssRef = subject['ss_assessment']
      if (ssRef && typeof ssRef === 'object') return proposeSsAssessment(subject, input, ctx)
      const writeCtx = ctx as ActorCtx
      return withTransaction(async (tx) => {
        // P5-FIX-25 (PD-442): a `payslip_line_new` target outside the caller's entity is a
        // 404 at PROPOSAL — never a proposal that apply would later write across entities.
        const newLineSubject = subject['payslip_line_new']
        if (newLineSubject && typeof newLineSubject === 'object') {
          const payslipId = String((newLineSubject as Record<string, unknown>)['payslip_id'] ?? '')
          if (payslipId) await loadOwnSlipId(tx, payslipId, writeCtx)
        }
        const negativeRef = negativeNetSubject(subject)
        const negativeTarget = negativeRef ? await readNegativeNetTarget(tx, subject, writeCtx) : null
        if (negativeRef && !input.decision) {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 422,
            messageAr: 'اختر قرار الصافي السالب',
            messageEn: 'negative-net decision is required',
            details: { field: 'decision' },
          })
        }
        if (negativeRef) await assertPayrollReason(
          tx,
          input.reason_code_id,
          negativeTarget?.legalEntityId ?? writeCtx.legalEntityId ?? '',
          input.decision!,
        )
        const negativeDecision = negativeRef ? input.decision! : null
        if (negativeTarget && !negativeTarget.suspensionId && !['open', 'reopened'].includes(negativeTarget.periodStatus)) {
          throw new PeriodClosed({
            periodId: negativeTarget.periodId,
            yearMonth: negativeTarget.periodRef,
            status: negativeTarget.periodStatus,
          })
        }
        if (negativeTarget?.suspensionId && negativeDecision === 'documented_suspension') {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 409,
            messageAr: 'التعليق مفتوح بالفعل؛ اختر الترحيل أو تحمّل الشركة',
            messageEn: 'this negative net is already suspended; choose carry forward or employer absorption',
            details: { suspension_id: negativeTarget.suspensionId },
          })
        }
        await assertSlipSubjectOpen(tx, subject)
        const lineRef = subject['payslip_line']
        if (typeof lineRef === 'string') {
          const legalEntityId = await callerEntity(tx, writeCtx)
          const { rows } = await tx.query<Pick<LineRow, 'line_type' | 'amount'>>(
            `SELECT line_type, amount::text AS amount
               FROM payslip_line WHERE id = $1 AND legal_entity_id = $2`,
            [lineRef, legalEntityId],
          )
          if (rows[0]) assertAdvanceRepaymentOverrideAllowed(rows[0], input.applied_value)
        }
        let effect: Effect | null = null
        if (negativeRef) {
          effect = await computeEffect(tx, subject, input.applied_value, writeCtx)
        } else {
          try {
            effect = await computeEffect(tx, subject, input.applied_value, writeCtx)
          } catch {
            effect = null
          }
        }
        const override = await createOverrideService().propose({
          subjectRef: negativeRef ? { ...subject, negative_net_decision: negativeDecision } : subject,
          computedValue: effect?.computedValue ?? {},
          appliedValue: effect?.appliedValue ?? input.applied_value,
          moneyEffect: effect?.moneyEffect ?? null,
          reasonCodeId: input.reason_code_id,
          note: input.note ?? undefined,
          proposedBy: ctx.actorId,
        })
        if (negativeTarget) {
          await tx.query(
            `UPDATE "override" SET legal_entity_id = $2, accounting_period_ref = $3 WHERE id = $1`,
            [override.id, negativeTarget.legalEntityId, negativeTarget.periodId || null],
          )
        } else if (writeCtx.legalEntityId) {
          await tx.query(`UPDATE "override" SET legal_entity_id = $2 WHERE id = $1`, [override.id, writeCtx.legalEntityId])
        }
        // H7: a cancelled-advance subject is a ledger-only deviation — no payslip line is
        // written at apply; the record reaches the ledger through the SAME propose →
        // approve (a different actor, §7.3) → apply path as every other override. No
        // system approver: a proposal nobody else saw is not a decision (BR-16).
        return { id: override.id }
      })
    },

    /** `POST /overrides/{id}/approve` — a DIFFERENT actor from the proposer (§7.3). */
    async approve(id: string, ctx: WriteContext): Promise<{ id: string }> {
      const writeCtx = ctx as ActorCtx
      return withTransaction(async (tx) => {
        await assertOverrideVisible(tx, id, writeCtx)
        const { rows } = await tx.query<{ proposed_by: string; status: string; subject_ref: Record<string, unknown> }>(
          `SELECT proposed_by, status, subject_ref FROM "override" WHERE id = $1`,
          [id],
        )
        const row = rows[0]
        if (row && row.proposed_by === ctx.actorId) {
          throw new SameActor({ periodId: id, actorId: ctx.actorId })
        }
        if (row) await assertSlipSubjectOpen(tx, row.subject_ref)
        const reason = ctx.reason ?? (row ? 'اعتماد تجاوز الرواتب' : '')
        const override = await createOverrideService().approve(id, ctx.actorId, reason)
        return { id: override.id }
      })
    },

    /**
     * `POST /overrides/{id}/apply` — the ONLY writer of `payslip_line.is_override` (PD-356).
     * 409 `PeriodClosed` after the period's close or when the addressed run version is frozen;
     * the latter can happen while the accounting period remains open (PD-689).
     */
    async apply(id: string, ctx: WriteContext): Promise<{ id: string }> {
      const writeCtx = ctx as ActorCtx
      const override = await withTransaction(async (tx) => {
        await assertOverrideVisible(tx, id, writeCtx)
        return loadOverride(tx, id)
      })
      const period = await withTransaction((tx) => resolvePeriod(tx, override, writeCtx))
      const negativeRef = negativeNetSubject(override.subject_ref)
      const negativeTarget = negativeRef
        ? await withTransaction((tx) => readNegativeNetTarget(tx, override.subject_ref, writeCtx))
        : null
      if (period && period.status === 'closed' && !negativeTarget?.suspensionId) {
        throw new PeriodClosed({
          periodId: period.id,
          yearMonth: period.year_month,
          status: period.status,
        })
      }
      try {
        return await withTransaction(async (tx) => {
          // PD-356 — the shared writer's one transaction-local gate allows its line update.
          await enableLineOverrideWrite(tx)
          await tx.query(`SELECT set_config('tajwal.ledger_actor_id', $1, true)`, [ctx.actorId])
          const subject = override.subject_ref
          const lineRef = subject['payslip_line']
          const newLine = subject['payslip_line_new']
          let affectedSlip: SlipRow | null = null
          if (negativeRef) {
            const decision = storedNegativeNetDecision(subject)
            const target = await readNegativeNetTarget(tx, subject, writeCtx)
            if (!target.suspensionId && !['open', 'reopened'].includes(target.periodStatus)) {
              throw new PeriodClosed({
                periodId: target.periodId,
                yearMonth: target.periodRef,
                status: target.periodStatus,
              })
            }
            await applyNegativeNetDecision(tx, override, target, decision, writeCtx)
          } else if (typeof lineRef === 'string') {
            // A subject line that is not there is a broken override (its slip was superseded
            // or never existed): a 409 naming the line, never a 500 and never a silent apply.
            let line: LineRow
            try {
              line = await loadLine(tx, lineRef, writeCtx)
            } catch {
              throw new DomainError({
                code: DOMAIN_ERROR_CODES.ValidationFailed,
                status: 409,
                messageAr: 'لا يمكن تطبيق التجاوز: سطر الراتب المستهدف غير موجود',
                messageEn: `override ${override.id} cannot be applied: subject payslip_line ${lineRef} is unresolved`,
                details: { override_id: override.id, payslip_line: lineRef },
              })
            }
            assertAdvanceRepaymentOverrideAllowed(line, String(override.applied_value))
            await writeLineOverride(tx, override, line, String(override.applied_value), ctx.actorId)
            affectedSlip = await loadSlip(tx, line.payslip_id)
          } else if (newLine && typeof newLine === 'object') {
            const lineId = await insertLineOverride(
              tx,
              override,
              newLine as Record<string, unknown>,
              String(override.applied_value),
              ctx.actorId,
              writeCtx,
            )
            const { rows } = await tx.query<{ payslip_id: string }>(
              `SELECT payslip_id FROM payslip_line WHERE id = $1`,
              [lineId],
            )
            if (rows[0]) affectedSlip = await loadSlip(tx, rows[0].payslip_id)
          }
          if (affectedSlip) {
            const totals = await recomputeSlipTotals(tx, affectedSlip.id)
            await tx.query(
              `UPDATE payslip SET gross = $2::numeric, deductions = $3::numeric, net = $4::numeric WHERE id = $1`,
              [affectedSlip.id, totals.gross, totals.deductions, totals.net],
            )
            await supersedeSettlement(tx, affectedSlip.id)
          }
          await createOverrideService().apply(id, ctx.actorId)
          // The deviation is a sensitive act (BR-16): the audit spine records who applied
          // what, and the 0009 trigger keeps the immutable ledger entry.
          await createAuditWriter().write({
            actorId: ctx.actorId,
            legalEntityId: override.legal_entity_id,
            actorRole: ctx.actorRole,
            realm: ctx.realm,
            entityType: 'override',
            entityId: id,
            action: 'apply',
            before: { status: override.status },
            after: { status: 'applied' },
            reason: ctx.reason ?? null,
            reasonCodeId: override.reason_code_id,
            ip: ctx.ip ?? null,
            station: ctx.station ?? null,
            requestId: ctx.requestId,
          })
          return { id }
        })
      } catch (error) {
        if (isSqlState(error, 'P5004')) {
          const resolved = period ?? (await withTransaction((tx) => resolvePeriod(tx, override, writeCtx)))
          throw new PeriodClosed({
            periodId: resolved?.id ?? override.id,
            yearMonth: resolved?.year_month ?? '',
            status: 'closed',
          })
        }
        throw error
      }
    },

    /**
     * `POST /overrides/{id}/void` — the kernel's void (the 0009 trigger writes the reversal)
     * plus the payroll reversal: the line returns to its computed figure. A line the override
     * ADDED keeps its row and `is_override` (INV-10: never DELETE) and is reversed by a NEW
     * negative line carrying the same `override_id`.
     */
    async void(id: string, ctx: WriteContext): Promise<{ id: string }> {
      const writeCtx = ctx as ActorCtx
      const reasonCodeId = (ctx as ActorCtx & { reasonCodeId?: string }).reasonCodeId
      if (!reasonCodeId) {
        throw new DomainError({
          code: DOMAIN_ERROR_CODES.ReasonRequired,
          status: 422,
          messageAr: 'رمز سبب الإبطال مطلوب',
          messageEn: 'override.void requires a reason code',
          details: { override_id: id },
        })
      }
      return withTransaction(async (tx) => {
        await assertOverrideVisible(tx, id, writeCtx)
        const override = await loadOverride(tx, id)
        const negativeDecision = await readNegativeNetDecisionLifecycle(tx, id)
        if (negativeDecision?.status === 'applied') {
          await assertNegativeNetCarryVoidable(tx, id, negativeDecision)
        }
        const subject = override.subject_ref
        const lineRef = subject['payslip_line']
        const newLine = subject['payslip_line_new']
        let affectedSlip: SlipRow | null = null
        if (typeof lineRef === 'string') {
          const line = await loadLine(tx, lineRef, writeCtx)
          const repriced = reprice(line, String(override.computed_value))
          await tx.query(
            `UPDATE payslip_line
                SET quantity_seconds = $2, quantity = $3::numeric, exact_amount = $4::numeric,
                    amount = $5::numeric
              WHERE id = $1`,
            [line.id, repriced.quantitySeconds, repriced.quantity, repriced.exact, builtAmount(repriced.exact)],
          )
          affectedSlip = await loadSlip(tx, line.payslip_id)
        } else if (newLine && typeof newLine === 'object') {
          const slipRef = String((newLine as Record<string, unknown>)['payslip_id'] ?? '')
          if (slipRef) {
            affectedSlip = await loadSlip(tx, slipRef)
            const { rows } = await tx.query<LineRow>(
              `SELECT ${LINE_COLUMNS} FROM payslip_line
                WHERE override_id = $1 AND amount > 0 ORDER BY sequence LIMIT 1`,
              [override.id],
            )
            const added = rows[0]
            if (added) {
              const negative = new Dec(added.exact_amount).neg().toString()
              const { rows: maxRows } = await tx.query<{ max: number | null }>(
                `SELECT MAX(sequence) AS max FROM payslip_line WHERE payslip_id = $1`,
                [slipRef],
              )
              await tx.query(
                `INSERT INTO payslip_line
                   (id, legal_entity_id, payslip_id, line_type, hour_class, quantity_seconds, quantity,
                    unit_rate, exact_amount, amount, is_override, override_id, override_reason_code_id,
                    override_actor_id, sequence, payable, leave_type_id)
                 VALUES ($1, $2, $3, $4, $5, $6, $7::numeric, $8::numeric, $9::numeric, $10::numeric,
                         true, $11, $12, $13, $14, true, $15)`,
                [
                  ulid(),
                  added.legal_entity_id,
                  slipRef,
                  added.line_type,
                  added.hour_class,
                  added.quantity_seconds,
                  added.quantity,
                  added.unit_rate,
                  negative,
                  builtAmount(negative),
                  override.id,
                  override.reason_code_id,
                  ctx.actorId,
                  (maxRows[0]?.max ?? 0) + 1,
                  // The reversal copies the reversed line's own type: NULL for every
                  // non-leave line, and — since `insertLineOverride` never let a typeless
                  // leave_pay line through — always set when `added.line_type` is leave_pay.
                  added.leave_type_id,
                ],
              )
            }
          }
        }
        await createOverrideService().void(id, ctx.actorId, reasonCodeId)
        if (negativeDecision?.status === 'applied') {
          await tx.query(
            `UPDATE payroll_negative_net_decision SET status = 'voided', voided_at = now()
              WHERE override_id = $1 AND status = 'applied'`,
            [id],
          )
          await tx.query(
            `UPDATE payroll_carried_negative_net
                SET status = 'cancelled', cancelled_at = now(), cancelled_reason = 'decision_voided'
              WHERE override_id = $1 AND status = 'active'`,
            [id],
          )
          await tx.query(
            `UPDATE payroll_negative_net_suspension
                SET status = 'cancelled', cancelled_at = now(), cancelled_by_override_id = $1,
                    cancelled_reason = 'decision_voided'
              WHERE source_override_id = $1 AND status = 'open'`,
            [id],
          )
        }
        if (affectedSlip) {
          const totals = await recomputeSlipTotals(tx, affectedSlip.id)
          await tx.query(
            `UPDATE payslip SET gross = $2::numeric, deductions = $3::numeric, net = $4::numeric WHERE id = $1`,
            [affectedSlip.id, totals.gross, totals.deductions, totals.net],
          )
          await supersedeSettlement(tx, affectedSlip.id)
        }
        return { id }
      })
    },
  }
}
