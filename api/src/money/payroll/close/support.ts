import { payrollVersionOrder } from '../version-order.js'
import {
  queueSlaParameters,
  resolveQueueSla,
  type PayslipHaltReason,
  type QueueKind,
  type ResolvedQueueSla,
  type UnapprovedDay,
  UNAPPROVED_DAYS_BLOCKER,
} from '@tajwal/contracts'
import { createAuditWriter } from '../../../kernel/audit/index.js'
import { scoped, type ScopeContext } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import type { Tx } from '../../../platform/db/tx.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import { today } from '../../../platform/time.js'
import { cycleEffectiveEnd } from '../run/inputs.js'
import { cycleParticipantContracts } from '../cycles/participant-contracts.js'
import {
  readAttendanceDayApprovalPredicate,
  type AttendanceApprovalScope,
  type AttendanceApprovalReason,
} from '../../../kernel/approval/index.js'
import { resolveQueueSlaForEntity } from '../../../operations/attendance/index.js'
import {
  CLASSIFICATION_MISSING_DEFAULTS,
  readClassificationCoverage,
} from '../../../operations/classification/index.js'
import { queueItemSubject } from '../../../operations/attendance/queues/subject-label.js'
// PD-673 R7 — the exempt carve-out for the `segment_conflict` close blocker.
import { isFixedPayExempt } from '../../../operations/attendance/facts/fixed-pay-exempt.js'

/**
 * P5-T15 — the shared machinery of the close (`accounting_period` is T15's; spec §1.1,
 * §2.17, §3; PD-122, PD-353).
 *
 * Ordinary queue-kind blocking comes from `resolveQueueSlaForEntity` + `resolveQueueSla()` —
 * PD-122's one place — never from a bare `blocks_close` column read without the rule behind
 * it. Classification coverage is the PD-542 exception: the live 0408 department-month read
 * controls that invariant, so a historical rule or stale item's flag cannot turn it off.
 */

/** A `WriteContext` that carries the caller's legal entity (the controllers hand it in). */
export type ActorCtx = WriteContext & { legalEntityId?: string }

/** The reserved default «الشركة» — the same fallback `run/service.ts`'s own helper uses. */
const DEFAULT_LEGAL_ENTITY = '00000000000000000000000000'

/** A `ScopeContext` for an in-process write (the service specs call without a session). */
export function scopeFromWrite(ctx: ActorCtx): ScopeContext {
  const ref = ctx.legalEntityId ?? DEFAULT_LEGAL_ENTITY
  return {
    principal: {
      userAccountId: ctx.actorId,
      realm: ctx.realm,
      roles: [ctx.actorRole],
      permissions: [],
      legalEntityId: ref,
    },
    scopes: [{ kind: 'legal_entity', ref }],
    asOf: today(),
  }
}

export type PeriodRow = {
  id: string
  legal_entity_id: string
  department_id: string
  year_month: string
  status: string
  proposed_by: string | null
  approved_by: string | null
  target_day_of_month: number | null
  snapshot_run_id: string | null
}

export type BlockingItem = {
  /** PD-656: `unapproved_days` is the one blocker kind that is not a queue kind. */
  kind: QueueKind | typeof UNAPPROVED_DAYS_BLOCKER
  owner_role: string
  owner_permission?: string | null
  owner_role_name_ar: string | null
  subject: string | null
  queue_item_id: string
  /** E2E-008: a halted slip's own reason; null for a queue item or the classification gate. */
  halt_reason: PayslipHaltReason | null
  /** PD-656: set on the `unapproved_days` entry only. */
  day_count?: number
  reason_counts?: Partial<Record<Exclude<AttendanceApprovalReason, 'approved'>, number>>
  reason_owners?: Partial<Record<Exclude<AttendanceApprovalReason, 'approved'>, string>>
  reason_permissions?: Partial<Record<Exclude<AttendanceApprovalReason, 'approved'>, string>>
  days?: UnapprovedDay[]
}

const PERIOD_COLUMNS = `id, legal_entity_id, department_id, year_month, status, proposed_by,
       approved_by, target_day_of_month, snapshot_run_id`

/**
 * Loads the period in the CALLER's entity. A row in another entity is the same
 * does-not-exist a missing id is (404, never 403; PD-191): the scoped predicate is what
 * makes a foreign instance's id indistinguishable from an unknown one.
 */
export async function loadPeriodScoped(
  ctx: ScopeContext,
  periodId: string,
): Promise<PeriodRow> {
  const query = scoped(
    { text: `SELECT ${PERIOD_COLUMNS} FROM accounting_period WHERE id = $1`, values: [periodId] },
    ctx,
    { legal_entity: 'legal_entity_id' },
  )
  const { rows } = await appPool().query<PeriodRow>(query.text, query.values)
  const row = rows[0]
  if (!row) throw new Error(`accounting period ${periodId} does not exist`)
  return row
}

/** The same load, inside a transaction, locked against a concurrent close. */
export async function lockPeriodScoped(
  tx: Tx,
  ctx: ScopeContext,
  periodId: string,
): Promise<PeriodRow> {
  const query = scoped(
    { text: `SELECT ${PERIOD_COLUMNS} FROM accounting_period WHERE id = $1`, values: [periodId] },
    ctx,
    { legal_entity: 'legal_entity_id' },
  )
  const { rows } = await tx.query<PeriodRow>(`${query.text} FOR UPDATE`, query.values)
  const row = rows[0]
  if (!row) throw new Error(`accounting period ${periodId} does not exist`)
  return row
}

async function legalEntityCode(tx: Tx, legalEntityId: string): Promise<string> {
  const { rows } = await tx.query<{ code: string }>(
    'SELECT code FROM legal_entity WHERE id = $1',
    [legalEntityId],
  )
  const row = rows[0]
  if (!row) throw new Error(`no legal_entity ${legalEntityId}`)
  return row.code
}

/**
 * A per-call memo so the matrix does not resolve the same `queue_sla` rule once per row.
 * The resolver itself is not cached across calls: a rule activation between two requests
 * must move the answer (0302:10-12).
 */
export class QueueSlaResolver {
  private readonly cache = new Map<string, ResolvedQueueSla>()

  constructor(private readonly code: string) {}

  async for(kind: QueueKind, site: string | null): Promise<ResolvedQueueSla> {
    const key = `${kind}|${site ?? ''}`
    const held = this.cache.get(key)
    if (held) return held
    const resolved = await resolveQueueSlaForEntity(this.code, kind, site ?? undefined)
    const sla = resolved?.sla ?? resolveQueueSla(queueSlaParameters.parse({}), kind)
    this.cache.set(key, sla)
    return sla
  }
}

/**
 * A halted slip's reason is not always a queue kind; name the ones that are (spec §3). A
 * reason with no queue kind of its own falls back to `negative_net` for the OWNER/SLA lookup
 * only — the item carries the slip's `halt_reason`, which is what names the cause (E2E-008:
 * an `ss_pot_missing` slip was shown to the accountant as «صافي سالب»).
 */
const HALT_QUEUE_KIND: Record<string, QueueKind> = {
  negative_net: 'negative_net',
  tax_brackets_empty: 'tax_brackets_missing',
  roster_exceeds_nominal: 'roster_exceeds_nominal',
  override_unmatched: 'negative_net',
  // PD-673 §15.4 — a real kind, not a fallback: the halted slip links back to the very
  // `segment_conflict` item that stopped it, so the owner/SLA lookup resolves the ticket the
  // supervisor actually has to clear. Falling back to `negative_net` would point the accountant
  // at an unrelated queue and leave the conflict with no owner on T-7.
  segment_conflict: 'segment_conflict',
  sick_leave_attendance_conflict: 'sick_leave_attendance_conflict',
}

/**
 * P6-T11 / PD-460: the `queue_item_id`s the close-blocker override route has waved
 * through for this period — an open item whose id is in this set is not a blocker.
 * `subject_ref` is free-form JSONB (0004); this file's own convention (M8's own pin,
 * matched here) is `{kind: 'accounting_period', accounting_period_id, queue_item_id}`,
 * and `accounting_period_ref` (0004) is ALSO set so the lookup does not depend on the
 * JSONB shape alone. Only `approved`/`applied` counts — a `proposed` override has not
 * taken effect yet (0004's state machine), and `rejected`/`void` never did.
 */
async function overriddenQueueItemIds(tx: Tx, periodId: string): Promise<Set<string>> {
  const { rows } = await tx.query<{ queue_item_id: string | null }>(
    `SELECT subject_ref->>'queue_item_id' AS queue_item_id
       FROM "override"
      WHERE accounting_period_ref = $1
        AND status IN ('approved', 'applied')`,
    [periodId],
  )
  return new Set(rows.map((row) => row.queue_item_id).filter((id): id is string => id !== null))
}

/** PD-656: how many pending department-day sheets the blocker lists (the count is whole). */
const UNAPPROVED_DAYS_LISTED = 50
const NO_CHAIN_OWNER_ROLE = 'super_admin'
const NO_CHAIN_OWNER_PERMISSION = 'workflow.approval_chain.update'
type UnapprovedReason = Exclude<AttendanceApprovalReason, 'approved'>

const UNAPPROVED_REASON_LABEL_AR: Record<Exclude<AttendanceApprovalReason, 'approved'>, string> = {
  unsigned: 'غير موقّع',
  no_sheet: 'لا يوجد كشف',
  in_chain: 'في سلسلة الاعتماد',
  returned: 'مُعاد',
  no_chain: 'بلا سلسلة اعتماد سارية',
  no_department: 'سجل بلا قسم — لا كشف يومي له',
  changed_after_approval: 'تغيّر بعد الاعتماد',
  changed_since_run_start: 'تغيّر الكشف بعد احتساب الدفعة — أعِد احتساب دفعة جديدة',
}

type UnapprovedApprovalDay = {
  attendance_record_id: string
  person_id: string
  person_name_ar: string | null
  job_no: string | null
  entry_date: string
  department_id: string | null
  department_name_ar: string | null
  daily_sheet_id: string | null
  current_station_id: string | null
  current_station_since: string | null
  current_station_name_ar: string | null
  reason: UnapprovedReason
}

type UnapprovedDaysResult = {
  count: number
  days: UnapprovedDay[]
  reasonCounts: Partial<Record<UnapprovedReason, number>>
  reasonOwners: Partial<Record<UnapprovedReason, string>>
  reasonPermissions: Partial<Record<UnapprovedReason, string>>
  /** Internal only: inserted as immutable run evidence after a clean payment start gate. */
  approvalBasis: Array<{
    daily_sheet_id: string
    approval_instance_id: string
    approved_fingerprint: string
  }>
}

function periodEnd(yearMonth: string): string {
  const [year, month] = yearMonth.split('-').map(Number)
  return new Date(Date.UTC(year!, month!, 0)).toISOString().slice(0, 10)
}

/**
 * PD-656: every department-day with attendance, including a day no one opened in T-2. The
 * predicate resolves the record's own department/date and checks current fingerprints in one
 * batched TypeScript pass.
 */
export async function readUnapprovedDaysForScope(
  tx: Pick<Tx, 'query'>,
  scope: AttendanceApprovalScope,
): Promise<UnapprovedDaysResult> {
  const approvals = await readAttendanceDayApprovalPredicate(tx, scope)
  return unapprovedDaysFromApprovals(approvals)
}

function unapprovedDaysFromApprovals(
  approvals: Awaited<ReturnType<typeof readAttendanceDayApprovalPredicate>>,
  changedSinceRunStart = new Set<string>(),
): UnapprovedDaysResult {
  const byDepartmentDay = new Map<string, UnapprovedApprovalDay[]>()
  for (const approval of approvals) {
    const approvalReason: AttendanceApprovalReason = approval.daily_sheet_id && changedSinceRunStart.has(approval.daily_sheet_id)
      ? 'changed_since_run_start'
      : approval.reason
    if (approvalReason === 'approved') continue
    const reason = approvalReason as UnapprovedReason
    const day: UnapprovedApprovalDay = {
      attendance_record_id: approval.attendance_record_id,
      person_id: approval.person_id,
      person_name_ar: approval.person_name_ar,
      job_no: approval.job_no,
      entry_date: approval.entry_date,
      department_id: approval.department_id,
      department_name_ar: approval.department_name_ar,
      daily_sheet_id: approval.daily_sheet_id,
      current_station_id: approval.current_station_id,
      current_station_since: approval.current_station_since,
      current_station_name_ar: approval.current_station_name_ar,
      reason,
    }
    const key = `${approval.department_id ?? '__no_department__'}:${approval.entry_date}`
    const rows = byDepartmentDay.get(key) ?? []
    rows.push(day)
    byDepartmentDay.set(key, rows)
  }

  const sheetDays = [...byDepartmentDay.values()].map((rows) => ({
    rows,
    first: rows[0]!,
    workerCount: new Set(rows.map((row) => row.person_id)).size,
  })).sort((left, right) =>
    left.first.entry_date.localeCompare(right.first.entry_date) ||
    (left.first.department_id ?? '').localeCompare(right.first.department_id ?? ''),
  )

  const reasonCounts: UnapprovedDaysResult['reasonCounts'] = {}
  for (const { first } of sheetDays) reasonCounts[first.reason] = (reasonCounts[first.reason] ?? 0) + 1
  const reasonOwners: UnapprovedDaysResult['reasonOwners'] = {}
  const reasonPermissions: UnapprovedDaysResult['reasonPermissions'] = {}
  for (const reason of Object.keys(reasonCounts) as Array<keyof typeof reasonCounts>) {
    reasonOwners[reason] = reason === 'no_chain' ? NO_CHAIN_OWNER_ROLE : CLASSIFICATION_MISSING_DEFAULTS.ownerRole
    if (reason === 'no_chain') reasonPermissions[reason] = NO_CHAIN_OWNER_PERMISSION
  }

  const approvalBasis = new Map<string, UnapprovedDaysResult['approvalBasis'][number]>()
  for (const approval of approvals) {
    if (
      approval.approved && approval.daily_sheet_id && approval.approval_instance_id &&
      approval.approved_fingerprint
    ) {
      approvalBasis.set(approval.daily_sheet_id, {
        daily_sheet_id: approval.daily_sheet_id,
        approval_instance_id: approval.approval_instance_id,
        approved_fingerprint: approval.approved_fingerprint,
      })
    }
  }

  return {
    count: sheetDays.length,
    reasonCounts,
    reasonOwners,
    reasonPermissions,
    approvalBasis: [...approvalBasis.values()],
    days: sheetDays.slice(0, UNAPPROVED_DAYS_LISTED).map(({ first, workerCount }) => ({
      attendance_record_id: first.attendance_record_id,
      person_name_ar: first.person_name_ar,
      job_no: first.job_no,
      entry_date: first.entry_date,
      status: first.reason,
      department_id: first.department_id,
      department_name_ar: first.department_name_ar,
      daily_sheet_id: first.daily_sheet_id,
      reason: first.reason,
      worker_count: workerCount,
      current_station_id: first.current_station_id,
      current_station_since: first.current_station_since,
      current_station_name_ar: first.current_station_name_ar,
      station_name_ar: first.current_station_name_ar,
      reason_owner_role: reasonOwners[first.reason]!,
      reason_owner_permission: reasonPermissions[first.reason] ?? null,
    })),
  }
}

export async function readUnapprovedDays(
  tx: Pick<Tx, 'query'>,
  args: { legalEntityId: string; departmentId: string; yearMonth: string },
): Promise<UnapprovedDaysResult> {
  return readUnapprovedDaysForScope(tx, {
    legalEntityId: args.legalEntityId,
    departmentId: args.departmentId,
    fromDate: `${args.yearMonth}-01`,
    toDate: periodEnd(args.yearMonth),
  })
}

async function makeUnapprovedDaysBlocker(
  tx: Pick<Tx, 'query'>,
  result: UnapprovedDaysResult,
  args: { queueItemId: string; periodLabel: string },
): Promise<BlockingItem | null> {
  if (result.count === 0) return null
  const departmentIds = [...new Set(result.days.flatMap((day) => day.department_id ? [day.department_id] : []))]
  const clientByDepartment = new Map<string, { id: string; name_ar: string }>()
  if (departmentIds.length > 0) {
    const { rows } = await tx.query<{ department_id: string; client_id: string; client_name_ar: string }>(
      `SELECT d.id AS department_id, c.id AS client_id, c.name_ar AS client_name_ar
         FROM department d
         JOIN site s ON s.id = d.site_id
         JOIN client c ON c.id = s.client_id
        WHERE d.id = ANY($1::text[])`,
      [departmentIds],
    )
    for (const row of rows) clientByDepartment.set(row.department_id, { id: row.client_id, name_ar: row.client_name_ar })
  }
  const hasMissingChain = (result.reasonCounts.no_chain ?? 0) > 0
  const ownerRole = hasMissingChain ? NO_CHAIN_OWNER_ROLE : CLASSIFICATION_MISSING_DEFAULTS.ownerRole
  const roleName = (await tx.query<{ name_ar: string }>(
    'SELECT name_ar FROM role WHERE code = $1',
    [ownerRole],
  )).rows[0]?.name_ar ?? null
  const breakdown = (Object.entries(result.reasonCounts) as Array<[keyof typeof UNAPPROVED_REASON_LABEL_AR, number]>)
    .map(([reason, count]) => `${UNAPPROVED_REASON_LABEL_AR[reason]}: ${count}`)
    .join('، ')
  const days = result.days.map((day) => {
    const client = day.department_id ? clientByDepartment.get(day.department_id) : undefined
    return { ...day, client_id: client?.id ?? null, client_name_ar: client?.name_ar ?? null }
  })
  return {
    kind: UNAPPROVED_DAYS_BLOCKER,
    owner_role: ownerRole,
    owner_role_name_ar: roleName,
    owner_permission: hasMissingChain ? NO_CHAIN_OWNER_PERMISSION : null,
    subject: `${result.count} كشف يومي لم يكتمل اعتماده${breakdown ? ` — ${breakdown}` : ''} (${args.periodLabel})`,
    queue_item_id: args.queueItemId,
    halt_reason: null,
    day_count: result.count,
    reason_counts: result.reasonCounts,
    reason_owners: result.reasonOwners,
    reason_permissions: result.reasonPermissions,
    days,
  }
}

type ApprovalBasisMode = 'capture' | 'compare'

async function mismatchedRunApprovalSheets(
  tx: Pick<Tx, 'query'>,
  runId: string,
  legalEntityId: string,
  approvals: Awaited<ReturnType<typeof readAttendanceDayApprovalPredicate>>,
): Promise<Set<string>> {
  const { rows: basis } = await tx.query<{
    daily_sheet_id: string
    approval_instance_id: string
    approved_fingerprint: string
  }>(
    `SELECT daily_sheet_id, approval_instance_id, approved_fingerprint
       FROM payroll_run_approval_basis
      WHERE payroll_run_id = $1 AND legal_entity_id = $2`,
    [runId, legalEntityId],
  )
  const basisBySheet = new Map(basis.map((row) => [row.daily_sheet_id, row]))
  const currentBySheet = new Map<string, (typeof approvals)[number]>()
  for (const approval of approvals) {
    if (approval.daily_sheet_id) currentBySheet.set(approval.daily_sheet_id, approval)
  }

  const mismatched = new Set<string>()
  for (const [sheetId, current] of currentBySheet) {
    const captured = basisBySheet.get(sheetId)
    if (current.approved && (
      !captured || current.approval_instance_id !== captured.approval_instance_id ||
      current.approved_fingerprint !== captured.approved_fingerprint
    )) mismatched.add(sheetId)
  }
  for (const sheetId of basisBySheet.keys()) {
    if (!currentBySheet.has(sheetId)) mismatched.add(sheetId)
  }
  return mismatched
}

async function persistRunApprovalBasis(
  tx: Pick<Tx, 'query'>,
  runId: string,
  legalEntityId: string,
  basis: UnapprovedDaysResult['approvalBasis'],
): Promise<void> {
  if (basis.length === 0) return
  await tx.query(
    `INSERT INTO payroll_run_approval_basis
       (legal_entity_id, payroll_run_id, daily_sheet_id, approval_instance_id, approved_fingerprint)
     SELECT $1, $2, source.daily_sheet_id, source.approval_instance_id, source.approved_fingerprint
       FROM unnest($3::text[], $4::text[], $5::text[])
            AS source(daily_sheet_id, approval_instance_id, approved_fingerprint)`,
    [
      legalEntityId,
      runId,
      basis.map((row) => row.daily_sheet_id),
      basis.map((row) => row.approval_instance_id),
      basis.map((row) => row.approved_fingerprint),
    ],
  )
}

async function approvalBlockerForScope(
  tx: Pick<Tx, 'query'>,
  args: {
    scope: AttendanceApprovalScope
    queueItemId: string
    periodLabel: string
    runId?: string
    basisMode?: ApprovalBasisMode
  },
): Promise<BlockingItem | null> {
  const approvals = await readAttendanceDayApprovalPredicate(tx, args.scope)
  const changedSheets = args.basisMode === 'compare' && args.runId
    ? await mismatchedRunApprovalSheets(tx, args.runId, args.scope.legalEntityId, approvals)
    : new Set<string>()
  const result = unapprovedDaysFromApprovals(approvals, changedSheets)
  const blocker = await makeUnapprovedDaysBlocker(tx, result, args)
  if (!blocker && args.basisMode === 'capture' && args.runId) {
    await persistRunApprovalBasis(tx, args.runId, args.scope.legalEntityId, result.approvalBasis)
  }
  return blocker
}

/** One department-month close blocker (PD-656); shared by close, payment start and freeze. */
export async function unapprovedDaysBlocker(
  tx: Pick<Tx, 'query'>,
  period: Pick<PeriodRow, 'legal_entity_id' | 'department_id' | 'year_month'>,
): Promise<BlockingItem | null> {
  const fromDate = `${period.year_month}-01`
  const toDate = periodEnd(period.year_month)
  const { rows: contracts } = await tx.query<{ id: string }>(
    `SELECT id FROM employment_contract
      WHERE legal_entity_id = $1 AND department_id = $2
        AND effective_from <= $3::date
        AND (effective_to IS NULL OR effective_to > $4::date)`,
    [period.legal_entity_id, period.department_id, toDate, fromDate],
  )
  return approvalBlockerForScope(tx, {
    scope: {
      legalEntityId: period.legal_entity_id,
      departmentId: period.department_id,
      fromDate,
      toDate,
      employmentContractIds: contracts.map((row) => row.id),
    },
    queueItemId: `${UNAPPROVED_DAYS_BLOCKER}:${period.department_id}:${period.year_month}`,
    periodLabel: `عن شهر ${period.year_month}`,
  })
}

/** Payment run gate over the union the run would price, capturing or checking its sheet basis. */
export async function unapprovedDaysBlockerForPeriodRun(
  tx: Pick<Tx, 'query'>,
  args: {
    legalEntityId: string
    departmentId: string
    yearMonth: string
    employmentContractIds?: readonly string[]
    runId: string
    basisMode: ApprovalBasisMode
  },
): Promise<BlockingItem | null> {
  const fromDate = `${args.yearMonth}-01`
  const toDate = periodEnd(args.yearMonth)
  const contractIds = args.employmentContractIds ?? (await tx.query<{ id: string }>(
    `SELECT id FROM employment_contract
      WHERE legal_entity_id = $1 AND department_id = $2
        AND effective_from <= $3::date
        AND (effective_to IS NULL OR effective_to > $4::date)`,
    [args.legalEntityId, args.departmentId, toDate, fromDate],
  )).rows.map((row) => row.id)
  return approvalBlockerForScope(tx, {
    scope: {
      legalEntityId: args.legalEntityId,
      departmentId: args.departmentId,
      fromDate,
      toDate,
      employmentContractIds: contractIds,
    },
    queueItemId: `${UNAPPROVED_DAYS_BLOCKER}:${args.departmentId}:${args.yearMonth}`,
    periodLabel: `عن شهر ${args.yearMonth}`,
    runId: args.runId,
    basisMode: args.basisMode,
  })
}

/** One cycle blocker over attendance rows for every participating contract and cycle date. */
export async function unapprovedDaysBlockerForCycle(
  tx: Pick<Tx, 'query'>,
  args: {
    legalEntityId: string
    payCycleId: string
    runId?: string
    basisMode?: ApprovalBasisMode
  },
): Promise<BlockingItem | null> {
  const { rows: cycles } = await tx.query<{ period_start: string; period_end: string | null }>(
    'SELECT period_start::text, period_end::text FROM pay_cycle WHERE id = $1 AND legal_entity_id = $2',
    [args.payCycleId, args.legalEntityId],
  )
  const cycle = cycles[0]
  if (!cycle) throw new Error(`unapprovedDaysBlockerForCycle: no pay_cycle ${args.payCycleId}`)
  const cycleToDate = cycleEffectiveEnd(cycle.period_start, cycle.period_end)
  const participantContracts = await cycleParticipantContracts(
    tx,
    args.payCycleId,
    args.legalEntityId,
    cycleToDate,
  )
  const participantIds = participantContracts
    .filter(
      (contract) =>
        contract.effective_from <= cycleToDate &&
        (contract.effective_to === null || contract.effective_to > cycle.period_start),
    )
    .map((contract) => contract.id)
  return approvalBlockerForScope(tx, {
    scope: {
      legalEntityId: args.legalEntityId,
      fromDate: cycle.period_start,
      toDate: cycleToDate,
      employmentContractIds: participantIds,
    },
    queueItemId: `${UNAPPROVED_DAYS_BLOCKER}:cycle:${args.payCycleId}`,
    periodLabel: `عن دورة ${args.payCycleId}`,
    runId: args.runId,
    basisMode: args.basisMode,
  })
}

/**
 * The blocking list of `spec.md:600-607` §2.17:
 *
 *  (a) open non-classification `review_queue_item`s of the department × month whose resolved
 *      `blocks_close` is true (a site profile may add or remove kinds), plus one
 *      classification item when live 0408 coverage has a gap — listed BY KIND WITH OWNER
 *      (A-19). Classification uses its open item id or a stable synthetic id;
 *  (b) halted slips in the period's latest run. Their halt reason maps to a queue kind where
 *      one exists; `roster_exceeds_nominal` is the halt that raises no queue item, so its
 *      entry is named from the slip itself. Deduplicated by `queue_item_id` against (a).
 *
 *  (c) PD-656: one `unapproved_days` entry when a department-day lacks a current,
 *      fingerprint-matching completed approval (never overridable).
 *
 * P6-T11 / PD-460: an item in `overriddenQueueItemIds` (an approved/applied `override`
 * row naming it) is skipped in BOTH lists — `POST .../override-blocker` waves a single
 * item through, never a whole kind.
 */
export async function collectBlockers(
  tx: Tx,
  period: Pick<PeriodRow, 'legal_entity_id' | 'department_id' | 'year_month'> & { id: string | null },
): Promise<BlockingItem[]> {
  const code = await legalEntityCode(tx, period.legal_entity_id)
  const sla = new QueueSlaResolver(code)
  const overridden = period.id ? await overriddenQueueItemIds(tx, period.id) : new Set<string>()
  const items: BlockingItem[] = []
  const seen = new Set<string>()

  const { rows: openItems } = await tx.query<{
    id: string
    kind: QueueKind
    site_id: string | null
    owner_role_code: string | null
    subject_ref: Record<string, unknown> | null
    period: string | null
    person_name_ar: string | null
    job_no: string | null
    department_name_ar: string | null
    entry_date_label: string | null
    conflict_contract_id: string | null
    conflict_entry_date: string | null
  }>(
    `SELECT rqi.id, rqi.kind, rqi.site_id, r.code AS owner_role_code,
            rqi.subject_ref, rqi.period,
            person.name_ar AS person_name_ar,
            person.master_job_number AS job_no,
            department.name_ar AS department_name_ar,
            CASE
              WHEN COALESCE(rqi.subject_ref->>'entry_date', rqi.subject_ref->>'date') ~ '^\\d{4}-\\d{2}-\\d{2}$'
              THEN to_char(COALESCE(rqi.subject_ref->>'entry_date', rqi.subject_ref->>'date')::date, 'DD/MM/YYYY')
              ELSE NULL
            END AS entry_date_label,
            -- PD-673 §15.4: a segment_conflict is ABOUT a held pair, so the pair names the
            -- contract and the day the exemption must be judged on. Read here rather than in a
            -- follow-up query so the loop below stays a pure in-memory pass over one result set.
            conflict_pair.employment_contract_id AS conflict_contract_id,
            conflict_pair.entry_date::text AS conflict_entry_date
       FROM review_queue_item rqi
       LEFT JOIN role r ON r.id = rqi.escalates_to_role_id
       LEFT JOIN person ON person.id = rqi.person_id
       LEFT JOIN department ON department.id = rqi.department_id
       LEFT JOIN punch_pair conflict_pair
         ON rqi.kind = 'segment_conflict'
        AND conflict_pair.id = rqi.subject_ref->>'punch_pair_id'
      WHERE rqi.status <> 'resolved'
        AND rqi.legal_entity_id = $1
        AND (
          rqi.department_id = $2
          OR (rqi.kind = 'sick_leave_attendance_conflict' AND EXISTS (
                SELECT 1 FROM employment_contract affected_contract
                 WHERE affected_contract.legal_entity_id = rqi.legal_entity_id
                   AND affected_contract.person_id = rqi.person_id
                   AND affected_contract.department_id = $2
                   AND affected_contract.effective_from <= (rqi.subject_ref->>'entry_date')::date
                   AND (affected_contract.effective_to IS NULL
                        OR (rqi.subject_ref->>'entry_date')::date < affected_contract.effective_to)
              ))
          OR (rqi.kind = 'sick_leave_attendance_conflict' AND EXISTS (
                SELECT 1
                  FROM jsonb_array_elements_text(rqi.evidence->'attendance_record_ids') AS evidence_record(record_id)
                  JOIN attendance_record affected_record
                    ON affected_record.id = evidence_record.record_id
                   AND affected_record.legal_entity_id = rqi.legal_entity_id
                   AND affected_record.entry_date = (rqi.subject_ref->>'entry_date')::date
                   AND affected_record.department_id = $2
                   AND NOT affected_record.voided_by_reattribution
                   AND affected_record.payable_seconds > 0
              ))
        )
        AND rqi.period = $3`,
    [period.legal_entity_id, period.department_id, period.year_month],
  )
  for (const item of openItems) {
    // Classification blockers come from the live 0408 coverage read below. A historical
    // queue_sla v2 row can have blocks_close=false, but it cannot switch off PD-542's close
    // invariant or create a duplicate beside the coverage-derived blocker.
    if (item.kind === 'classification_missing') continue
    // PD-673 §15.4 · R7 — a fixed-pay exempt contract NEVER blocks close for a conflict. The
    // arrival path already refuses to raise one for such a contract; this covers the case where
    // the conflict was raised while the contract was attendance-based and the payroll policy has
    // since flipped to fixed pay, leaving a ticket nobody can act on by paying. Without this a
    // department would be stuck behind a blocker whose only resolution contradicts its own
    // policy. The predicate is DATED (WS-X1), so it is judged on the conflicted day.
    //
    // Judged on the HELD PAIR's contract, not on any contract the person holds: a person may be
    // exempt on one contract and attendance-based on another, and only the pair the conflict is
    // about determines whether THIS blocker means anything.
    if (
      item.kind === 'segment_conflict'
      && item.conflict_contract_id !== null
      && item.conflict_entry_date !== null
      && (await isFixedPayExempt(item.conflict_contract_id, item.conflict_entry_date))
    ) {
      continue
    }
    // PD-673 §15.4 · NOT OVERRIDABLE. `POST .../override-blocker` must never wave one of these
    // through: the item is not a judgement call about how to record a day, it is the statement
    // that the day is still contested, and «approved» would only silence the evidence that it is
    // contested. `overriddenQueueItemIds` is therefore consulted for every other kind and NOT
    // for this one — the same asymmetry as `unapprovedDaysBlocker`, which never consults it at
    // all. The route that ACCEPTS such a request refuses it there (§ `overrideBlocker`), so this
    // is the second of two walls, not the only one.
    const forcedSickConflict = item.kind === 'sick_leave_attendance_conflict'
    if (item.kind !== 'segment_conflict' && !forcedSickConflict && overridden.has(item.id)) continue
    const resolved = await sla.for(item.kind, item.site_id)
    // PD-673 §15.4 — `segment_conflict` is forced, NOT resolved from `queue_sla`, and this is the
    // loop that has to say so. The item is INSERTED with `blocks_close = true` precisely because a
    // domain invariant must not be switchable from a mutable rule, and `queue.service.ts`'s rail
    // already forces it for the same reason — but this loop never read the column, it asked the
    // SLA resolver, and a brand-new kind has no SLA rule yet, so the resolver answered
    // `blocks_close = false` and every real conflict was silently dropped from the close. Reading
    // the flag off the rule would have made §15.4's guarantee depend on a site adding a row.
    if (item.kind !== 'segment_conflict' && !forcedSickConflict && !resolved.blocks_close) continue
    // PD-470: the item's OWN escalation role — written at detection from the rule that
    // applied then (P3-FIX-05) — is its owner; the active rule set is the fallback for an
    // item detected before that column was written.
    items.push({
      kind: item.kind,
      owner_role: item.owner_role_code ?? resolved.escalates_to_role,
      owner_role_name_ar: null,
      subject: queueItemSubject(item),
      queue_item_id: item.id,
      halt_reason: null,
    })
    seen.add(item.id)
  }

  const [year, month] = period.year_month.split('-').map(Number)
  const from = `${period.year_month}-01`
  const to = new Date(Date.UTC(year!, month!, 0)).toISOString().slice(0, 10)
  const { rows: coverageContracts } = await tx.query<{ id: string }>(
    `SELECT ec.id
       FROM employment_contract ec
      WHERE ec.legal_entity_id = $1 AND ec.department_id = $2
        AND ec.effective_from <= $3::date
        AND (ec.effective_to IS NULL OR ec.effective_to > $4::date)
      ORDER BY ec.id`,
    [period.legal_entity_id, period.department_id, to, from],
  )
  const coverage = await readClassificationCoverage({
    contractIds: coverageContracts.map((row) => row.id),
    from,
    to,
  })
  if (coverage.coverage.missing + coverage.coverage.stale > 0) {
    const classificationItem = openItems.find((item) => item.kind === 'classification_missing')
    const queueItemId =
      classificationItem?.id ?? `classification_missing:${period.department_id}:${period.year_month}`
    if (!overridden.has(queueItemId)) {
      if (classificationItem) {
        items.push({
          kind: 'classification_missing',
          owner_role: classificationItem.owner_role_code ?? CLASSIFICATION_MISSING_DEFAULTS.ownerRole,
          owner_role_name_ar: null,
          subject: queueItemSubject(classificationItem),
          queue_item_id: classificationItem.id,
          halt_reason: null,
        })
        seen.add(classificationItem.id)
      } else {
        const { rows: departmentRows } = await tx.query<{ name_ar: string }>(
          'SELECT name_ar FROM department WHERE id = $1 AND legal_entity_id = $2',
          [period.department_id, period.legal_entity_id],
        )
        items.push({
          kind: 'classification_missing',
          owner_role: CLASSIFICATION_MISSING_DEFAULTS.ownerRole,
          owner_role_name_ar: null,
          subject: `تصنيف سجلات الحضور لقسم «${departmentRows[0]?.name_ar ?? period.department_id}» عن شهر ${period.year_month}`,
          queue_item_id: queueItemId,
          halt_reason: null,
        })
      }
    }
  }

  const { rows: runs } = period.id
    ? await tx.query<{ id: string; halt_reasons: unknown }>(
        `SELECT id, halt_reasons FROM payroll_run
          WHERE accounting_period_id = $1
          ORDER BY ${payrollVersionOrder()} LIMIT 1`,
        [period.id],
      )
    : { rows: [] as Array<{ id: string; halt_reasons: unknown }> }
  const latest = runs[0]
  if (latest) {
    const { rows: halted } = await tx.query<{
      id: string
      person_id: string
      halt_reason: PayslipHaltReason
      site_id: string | null
      person_name_ar: string | null
      job_no: string | null
      department_name_ar: string | null
    }>(
      `SELECT p.id, p.person_id, p.halt_reason, ec.site_id,
              halted_person.name_ar AS person_name_ar,
              halted_person.master_job_number AS job_no,
              halted_department.name_ar AS department_name_ar
         FROM payslip p
         JOIN employment_contract ec ON ec.id = p.employment_contract_id
         LEFT JOIN person halted_person ON halted_person.id = p.person_id
         LEFT JOIN department halted_department ON halted_department.id = ec.department_id
        WHERE p.payroll_run_id = $1 AND p.status = 'halted'`,
      [latest.id],
    )
    const haltByPerson = new Map<string, { queue_item_id?: string | null }>(
      (Array.isArray(latest.halt_reasons) ? (latest.halt_reasons as Array<Record<string, unknown>>) : [])
        .filter((entry) => typeof entry['person_id'] === 'string')
        .map((entry) => [String(entry['person_id']), entry as { queue_item_id?: string | null }]),
    )
    for (const slip of halted) {
      const kind = HALT_QUEUE_KIND[slip.halt_reason] ?? 'negative_net'
      const resolved = await sla.for(kind, slip.site_id)
      const queueItemId = haltByPerson.get(slip.person_id)?.queue_item_id ?? slip.id
      if (seen.has(queueItemId)) continue
      // PD-673 §15.4 — not overridable here either, for the same reason as loop (a): an
      // approved override on a `segment_conflict` must not unblock the close.
      if (kind !== 'segment_conflict' && kind !== 'sick_leave_attendance_conflict' && overridden.has(queueItemId)) continue
      // No exempt check on this branch, and that is deliberate rather than an oversight: the
      // R7 carve-out is enforced at the SOURCE (`readSegmentConflictHalt` in
      // `payroll/run/inputs.ts`, which asks `isFixedPayExempt` per conflicted day), so a
      // `segment_conflict` slip can only exist for a day the contract was NOT exempt on. Asking
      // again here would duplicate a policy decision in a place that cannot see the other
      // conflicts, and a slip is halted for the person — the wrong place to re-judge one day of
      // their month.
      items.push({
        kind,
        owner_role: resolved.escalates_to_role,
        owner_role_name_ar: null,
        subject: queueItemSubject({
          period: period.year_month,
          person_name_ar: slip.person_name_ar,
          job_no: slip.job_no,
          department_name_ar: slip.department_name_ar,
        }),
        queue_item_id: queueItemId,
        halt_reason: slip.halt_reason,
      })
      seen.add(queueItemId)
    }
  }

  // PD-656: department-day sheets not yet approved through the full client chain. Never
  // overridable — the override set is not consulted: sheets are approved, not waved through.
  const unapproved = await unapprovedDaysBlocker(tx, period)
  if (unapproved) items.push(unapproved)

  const ownerRoles = [...new Set(items.map((item) => item.owner_role))]
  const roleNames = new Map<string, string>()
  if (ownerRoles.length > 0) {
    const { rows } = await tx.query<{ code: string; name_ar: string }>(
      'SELECT code, name_ar FROM role WHERE code = ANY($1::text[])',
      [ownerRoles],
    )
    for (const row of rows) roleNames.set(row.code, row.name_ar)
  }
  for (const item of items) {
    item.owner_role_name_ar = item.owner_role_name_ar ?? roleNames.get(item.owner_role) ?? null
  }
  return items
}

/** The latest non-failed `payment` run for the accounting period. */
export async function latestPaymentRun(
  tx: Tx,
  accountingPeriodId: string,
): Promise<{ id: string; status: string } | null> {
  const { rows } = await tx.query<{ id: string; status: string }>(
    `SELECT id, status FROM payroll_run
      WHERE accounting_period_id = $1 AND version_kind = 'payment'
        AND status <> 'failed'
      ORDER BY ${payrollVersionOrder()} LIMIT 1`,
    [accountingPeriodId],
  )
  return rows[0] ?? null
}

/**
 * P6-T11b — `departmentLocation`/`actorHoldsRoleInDepartment`/`roleCodeById` (P6-T11's
 * close-policy role-check helpers) MOVED to `surfaces/workflow/subscriptions/close.ts`:
 * only that file's `before_propose`/`before_approve` hook subscriber ever called them
 * (CONVENTIONS §1 — the arrow is `WFL → PAY`; `money/payroll` keeps only what
 * `collectBlockers` itself uses, below and above).
 */

export async function writePeriodAudit(args: {
  ctx: ActorCtx
  entityId: string
  legalEntityId: string
  action: 'update' | 'approve'
  before: Record<string, unknown>
  after: Record<string, unknown>
  reasonCodeId: string | null
}): Promise<void> {
  await createAuditWriter().write({
    actorId: args.ctx.actorId,
    legalEntityId: args.legalEntityId,
    actorRole: args.ctx.actorRole,
    realm: args.ctx.realm,
    entityType: 'accounting_period',
    entityId: args.entityId,
    action: args.action,
    before: args.before,
    after: args.after,
    reason: args.ctx.reason ?? null,
    reasonCodeId: args.reasonCodeId,
    ip: args.ctx.ip ?? null,
    station: args.ctx.station ?? null,
    requestId: args.ctx.requestId,
  })
}

/** The months `[from, to]` inclusive, both `yyyy-MM`; either absent means «this month». */
export function monthRange(from: string | undefined, to: string | undefined): string[] {
  const thisMonth = today().slice(0, 7)
  const start = from ?? thisMonth
  const end = to ?? start
  const months: string[] = []
  let cursor = start
  // A bounded walk: a malformed range cannot spin (the schema already guarantees the shape).
  for (let i = 0; i < 600; i++) {
    months.push(cursor)
    if (cursor >= end) break
    cursor = addMonth(cursor)
  }
  return months
}

/** `yyyy-MM` → the next month. */
export function addMonth(yearMonth: string): string {
  const year = Number(yearMonth.slice(0, 4))
  const month = Number(yearMonth.slice(5, 7))
  if (month === 12) return `${year + 1}-01`
  return `${year}-${String(month + 1).padStart(2, '0')}`
}

/**
 * `days_late` — the target day is the day of the FOLLOWING month by which the month closes
 * (§1.1/§5.5.9: «the target is the day of the next month by which the month closes», the
 * corpus's own reading). For `2026-05` with target 5 the deadline is `2026-06-05`; a month
 * with no target day is never late (the alert is only raised when there is one).
 */
export function daysLate(yearMonth: string, targetDay: number | null, now = today()): number {
  if (targetDay === null) return 0
  const deadline = `${addMonth(yearMonth)}-${String(targetDay).padStart(2, '0')}`
  return Math.max(0, diffDays(now, deadline))
}

function diffDays(later: string, earlier: string): number {
  const a = Date.UTC(
    Number(later.slice(0, 4)),
    Number(later.slice(5, 7)) - 1,
    Number(later.slice(8, 10)),
  )
  const b = Date.UTC(
    Number(earlier.slice(0, 4)),
    Number(earlier.slice(5, 7)) - 1,
    Number(earlier.slice(8, 10)),
  )
  // Two UTC midnights differ by a whole number of days: an exact integer division, no
  // rounding of any kind touches this module (INV-6's grep is the gate).
  return (a - b) / 86_400_000
}
