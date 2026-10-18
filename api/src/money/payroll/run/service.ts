import { readPayslipMoney } from '../slip-totals.js'
import { payrollVersionOrder } from '../version-order.js'
import { ulid } from 'ulid'
import {
  BlockingItems,
  ClassificationIncomplete,
  DOMAIN_ERROR_CODES,
  DomainError,
  NoRuleResolves,
  dateString,
  type ClassificationIncompleteDetails,
} from '@tajwal/contracts'
import type {
  FreezePayrollRunResponse,
  FreezePayrollRunInput,
  PayrollRunPayslipsQuery,
  PayrollRunPayslipsResponse,
  PayslipListTotals,
  PayrollRunResponse,
  PayrollRunsQuery,
  PayrollRunsResponse,
  PayrollRunRow,
  StartPayrollRunInput,
  StartPayrollRunResponse,
} from '@tajwal/contracts'
import { scoped, type ScopeContext } from '../../../kernel/iam/index.js'
import { createAuditWriter, createOverrideService } from '../../../kernel/audit/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { pageOf, pagedList } from '../../../platform/http/pagination.js'
import { currentTx, requireTx, withTransaction, type Tx } from '../../../platform/db/tx.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import { PeriodClosed } from '../index.js'
import { releaseProvisionalAdvancePostings } from '../advances/service.js'
import {
  capturePayrollClassificationRefreshPairs,
  createClassificationRunnerPort,
  lockClassificationContracts,
  markPayrollClassificationRefreshPairsConsumed,
  reconcileClassificationCoverage,
  readClassificationCoverage,
  readClassificationCoverageGaps,
} from '../../../operations/classification/index.js'
import {
  legalEntityGateScope,
  readUnassessedDayGaps,
  unassessedDayMessageAr,
} from '../../../operations/attendance/facts/unassessed-day-gaps.js'
import { computeRun, ensureActor, markRunFailed, notifyRunFinished } from './compute.js'
import {
  computeInputsHash,
  readPayrollClassificationScope,
  readPayrollAllowanceFingerprint,
  readPayrollInputs,
  type PayrollInputs,
} from './inputs.js'
import { writePayrollInputSnapshot } from './snapshot.js'
import {
  assertPayrollRunAllowanceFresh,
  lockPayrollAllowanceContracts,
  lockPayrollRunSubject,
} from './freshness.js'
import { cycleParticipantContracts } from '../cycles/participant-contracts.js'
import {
  unapprovedDaysBlockerForCycle,
  unapprovedDaysBlockerForPeriodRun,
  type BlockingItem,
} from '../close/support.js'
import { assertBookingMonthOpen, isBookingMonthLocked } from '../close/booking-month-lock.js'

/**
 * P5-T05 — `PayrollRunService` (spec §2.1, §2.17; PD-374/PD-376): start (rule snapshot +
 * input snapshot, then compute inline), the scoped reads, the list and the freeze.
 *
 * RE-ENTRANCY (spec §2.1, runbook 1). A re-run after a `failed`/`halted` run INSERTS a new
 * `payroll_run` with `resumed_from_run_id` and the next sequence; the failed row is never
 * mutated (PD-374). The input snapshot is reused when the fresh read hashes to the stored
 * `content_hash`, otherwise a new snapshot is written and the diff explains why.
 */

const PRECEDING_VERSION_KIND: Record<string, string | null> = {
  audit: null,
  post_audit: 'audit',
  payment: 'post_audit',
}

const PAYROLL_RUN_READ_COLUMNS = `
  r.*,
  (SELECT e.source_kind FROM payroll_run_input_change_event e
    WHERE e.payroll_run_id = r.id
    ORDER BY e.recorded_at DESC, e.id DESC LIMIT 1) AS input_change_kind,
  COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'id', e.id, 'source_kind', e.source_kind, 'source_table', e.source_table,
      'source_id', e.source_id, 'operation', e.operation,
      'employment_contract_id', e.employment_contract_id, 'period_ref', trim(e.period_ref),
      'changed_from', e.changed_from, 'changed_to', e.changed_to,
      'actor_id', e.actor_id, 'actor_name', actor.display_name,
      'recorded_at', e.recorded_at
    ) ORDER BY e.recorded_at DESC, e.id DESC)
      FROM payroll_run_input_change_event e
      LEFT JOIN user_account actor ON actor.id = e.actor_id
      WHERE e.payroll_run_id = r.id), '[]'::jsonb)
      AS input_change_events,
  COALESCE(trim(ap.year_month), to_char(c.period_start, 'YYYY-MM')) AS year_month,
  COALESCE(to_char(c.period_start, 'YYYY-MM-DD'), trim(ap.year_month) || '-01') AS period_start,
  COALESCE(
    to_char(c.period_end, 'YYYY-MM-DD'),
    to_char(c.period_start, 'YYYY-MM-DD'),
    to_char((trim(ap.year_month) || '-01')::date + INTERVAL '1 month - 1 day', 'YYYY-MM-DD')
  ) AS period_end,
  CASE
    WHEN r.pay_cycle_id IS NULL THEN r.progress_total
    ELSE (SELECT count(*)::int
            FROM pay_cycle_participation pp
           WHERE pp.pay_cycle_id = r.pay_cycle_id
             AND pp.legal_entity_id = r.legal_entity_id)
  END AS participant_count,
  (SELECT count(*)::int
     FROM payslip p
    WHERE p.payroll_run_id = r.id
      AND p.legal_entity_id = r.legal_entity_id) AS payslip_count,
  ua.display_name AS computed_by_display_name`

const PAYSLIP_READ_COLUMNS = `
  p.id, p.legal_entity_id, p.payroll_run_id, p.person_id, p.employment_contract_id,
  p.is_person_primary, p.gross::text AS gross, p.deductions::text AS deductions,
  p.net::text AS net, p.trace_id, p.status, p.halt_reason, trim(p.period_ref) AS period_ref,
  COALESCE((
    SELECT array_agg(DISTINCT names.name ORDER BY names.name)
      FROM review_queue_item q
      CROSS JOIN LATERAL jsonb_array_elements_text(CASE
        WHEN jsonb_typeof(q.evidence->'leave_type_names_ar') = 'array'
          THEN q.evidence->'leave_type_names_ar' ELSE '[]'::jsonb END) AS names(name)
     WHERE p.halt_reason = 'sick_leave_attendance_conflict'
       AND q.legal_entity_id = p.legal_entity_id AND q.person_id = p.person_id
       AND q.kind = 'sick_leave_attendance_conflict' AND q.period = trim(p.period_ref)
  ), '{}'::text[]) AS conflict_leave_type_names_ar,
  (SELECT CASE WHEN d.status = 'stale' THEN jsonb_build_object(
            'override_id', d.override_id, 'approved_amount', d.amount::text,
            'current_net', d.stale_current_net::text) END
     FROM payroll_negative_net_decision d
    WHERE d.legal_entity_id = p.legal_entity_id AND d.person_id = p.person_id AND d.period_ref = p.period_ref
    ORDER BY d.applied_at DESC, d.override_id DESC LIMIT 1) AS negative_net_decision_stale,
  person.name_ar AS person_name_ar, person.master_job_number,
  jt.name_ar AS job_title_ar, site.name_ar AS site_name_ar, department.name_ar AS department_name_ar,
  ec.effective_from::text AS start_date`

function lastDayOfMonth(yearMonth: string): string {
  const [year, month] = yearMonth.split('-').map(Number)
  return new Date(Date.UTC(year!, month!, 0)).toISOString().slice(0, 10)
}

function conflictLeaveNamesAr(names: readonly string[] | null | undefined): string {
  return names?.length ? `الإجازة ${names.map((name) => `«${name}»`).join('، ')}` : 'الإجازة المدفوعة'
}

type SubjectScope = {
  legalEntityId: string
  decisionDate: string
  accountingPeriodId: string | null
  payCycleId: string | null
}

async function resolveSubjectScope(input: StartPayrollRunInput, tx: Tx): Promise<SubjectScope> {
  // PD-400: a month named by (department, year_month) is created on its first run — P-1
  // shows such a month as `open` before any row exists, and P-2 starts it from there.
  let periodId = input.accounting_period_id ?? null
  if (periodId === null && input.department_id && input.year_month) {
    const { rows: existing } = await tx.query<{ id: string }>(
      `SELECT id FROM accounting_period WHERE department_id = $1 AND year_month = $2`,
      [input.department_id, input.year_month],
    )
    periodId = existing[0]?.id ?? null
    if (periodId === null) {
      const { rows: departments } = await tx.query<{ legal_entity_id: string }>(
        `SELECT legal_entity_id FROM department WHERE id = $1`,
        [input.department_id],
      )
      if (!departments[0]) throw new Error(`start: department ${input.department_id} does not exist`)
      const created = ulid()
      await tx.query(
        `INSERT INTO accounting_period (id, legal_entity_id, department_id, year_month, status, reopened_count)
         VALUES ($1, $2, $3, $4, 'open', 0)`,
        [created, departments[0].legal_entity_id, input.department_id, input.year_month],
      )
      periodId = created
    }
  }
  if (periodId) {
    const { rows } = await tx.query<{
      id: string
      legal_entity_id: string
      year_month: string
      status: string
    }>(`SELECT id, legal_entity_id, year_month, status FROM accounting_period WHERE id = $1 FOR UPDATE`, [periodId])
    const period = rows[0]
    if (!period) throw new Error(`start: no accounting_period ${periodId}`)
    // PD-629: a monthly run's booking month is its own period — the shared predicate; the
    // refusal keeps spec §4's `PeriodClosed` code for this (period-scoped) start.
    if (isBookingMonthLocked(period.status)) {
      throw new PeriodClosed({
        periodId: period.id,
        yearMonth: period.year_month,
        status: period.status,
      })
    }
    return {
      legalEntityId: period.legal_entity_id,
      decisionDate: lastDayOfMonth(period.year_month),
      accountingPeriodId: period.id,
      payCycleId: null,
    }
  }
  const { rows } = await tx.query<{ id: string; legal_entity_id: string; period_end: string | null; period_start: string }>(
    `SELECT id, legal_entity_id, to_char(period_end, 'YYYY-MM-DD') AS period_end,
            to_char(period_start, 'YYYY-MM-DD') AS period_start
       FROM pay_cycle WHERE id = $1 FOR UPDATE`,
    [input.pay_cycle_id],
  )
  const cycle = rows[0]
  if (!cycle) throw new Error(`start: no pay_cycle ${input.pay_cycle_id}`)
  const end = cycle.period_end ?? cycle.period_start
  const chainEnd = cycle.period_end ?? lastDayOfMonth(cycle.period_start.slice(0, 7))
  // PD-629: a cycle's settlement is booked in its END month (PD-441) — refuse the start when
  // each participating contract segment's department. The start month is irrelevant (a
  // 13 Apr → 17 May cycle runs with April closed); a successor's department still counts.
  const cycleContracts = await cycleParticipantContracts(tx, cycle.id, cycle.legal_entity_id, chainEnd)
  const departmentIds = [...new Set(
    cycleContracts
      .filter(
        (contract) =>
          contract.effective_from <= chainEnd &&
          (contract.effective_to === null || contract.effective_to > cycle.period_start),
      )
      .flatMap((contract) => contract.department_id === null ? [] : [contract.department_id]),
  )]
  await assertBookingMonthOpen(tx, {
    legalEntityId: cycle.legal_entity_id,
    yearMonth: end.slice(0, 7),
    departmentIds,
    action: 'start',
  })
  return {
    legalEntityId: cycle.legal_entity_id,
    decisionDate: end,
    accountingPeriodId: null,
    payCycleId: cycle.id,
  }
}

async function resolveRuleSnapshot(
  scope: SubjectScope,
  tx: Tx,
): Promise<{ id: string; version: number }> {
  const { rows } = await tx.query<{ id: string; version: number }>(
    `SELECT id, version FROM rule_set
      WHERE legal_entity_id = $1 AND kind = 'system' AND status IN ('active', 'superseded')
        AND effective_from <= $2::date
        AND (effective_to IS NULL OR effective_to > $2::date)
      ORDER BY effective_from DESC LIMIT 1`,
    [scope.legalEntityId, scope.decisionDate],
  )
  const ruleSet = rows[0]
  if (!ruleSet) {
    throw new NoRuleResolves({
      kind: 'pay_model',
      subject: { legal_entity: scope.legalEntityId, date: scope.decisionDate },
    })
  }
  return ruleSet
}

type PayrollStartContext = WriteContext & {
  legalEntityId?: string
  /** The HTTP principal's permission set, used for the second permission on overrides. */
  permissions?: readonly string[]
}

function calendarMonths(from: string, to: string): string[] {
  const months: string[] = []
  let [year, month] = from.slice(0, 7).split('-').map(Number)
  const end = to.slice(0, 7)
  while (`${year}-${String(month).padStart(2, '0')}` <= end) {
    months.push(`${year}-${String(month).padStart(2, '0')}`)
    if (month === 12) {
      year = year! + 1
      month = 1
    } else {
      month = month! + 1
    }
  }
  return months
}

/**
 * Re-run the payroll's exact contracts against its frozen rule set, then measure coverage
 * before `readPayrollInputs()` can turn an unclassified date into `hasRecord: false`.
 */
async function classifyAndReadPayrollCoverage(
  runId: string,
  ruleSetId: string,
  ctx: WriteContext,
): Promise<{
  contractIds: string[]
  coverage: Awaited<ReturnType<typeof readClassificationCoverage>>['coverage']
  gaps: Awaited<ReturnType<typeof readClassificationCoverageGaps>>
  reconcileTargets: Array<{ legalEntityId: string; departmentId: string; period: string }>
  window: { from: string; to: string }
}> {
  const payrollScope = await readPayrollClassificationScope(runId)
  const { window, contractIds, departmentMismatchContractIds } = payrollScope
  await lockClassificationContracts(requireTx(), window.legalEntityId, contractIds,
    window.departmentId === null ? undefined : {
      departmentId: window.departmentId, from: window.periodStart, to: window.periodEnd,
    })
  const periods = calendarMonths(window.periodStart, window.periodEnd)
  let departmentIds: string[]
  const contractIdsByDepartment = new Map<string, string[]>()
  let contractScopedIds: string[] = []
  if (window.departmentId !== null) {
    departmentIds = [window.departmentId]
  } else {
    const db = currentTx() ?? appPool()
    const { rows } = await db.query<{ id: string; department_id: string | null }>(
      `SELECT id, department_id FROM employment_contract
        WHERE legal_entity_id = $1 AND id = ANY($2::text[])
        ORDER BY department_id NULLS LAST, id`,
      [window.legalEntityId, contractIds],
    )
    const { rows: attendanceDepartments } = await db.query<{ department_id: string }>(
      `SELECT DISTINCT ar.department_id
         FROM attendance_record ar
         JOIN employment_contract ec
           ON ec.id = ar.employment_contract_id AND ec.legal_entity_id = ar.legal_entity_id
        WHERE ar.legal_entity_id = $1
          AND ar.employment_contract_id = ANY($2::text[])
          AND ar.entry_date BETWEEN $3::date AND $4::date
          AND ar.department_id IS NOT NULL
        ORDER BY ar.department_id`,
      [window.legalEntityId, contractIds, window.periodStart, window.periodEnd],
    )
    const mismatched = new Set(departmentMismatchContractIds)
    departmentIds = [...new Set([
      ...rows.flatMap((row) => row.department_id ? [row.department_id] : []),
      ...attendanceDepartments.map((row) => row.department_id),
    ])].sort()
    for (const row of rows) {
      if (row.department_id === null || mismatched.has(row.id)) {
        contractScopedIds.push(row.id)
        continue
      }
      const departmentContractIds = contractIdsByDepartment.get(row.department_id) ?? []
      departmentContractIds.push(row.id)
      contractIdsByDepartment.set(row.department_id, departmentContractIds)
    }
  }
  const refreshPairs = await capturePayrollClassificationRefreshPairs(contractIds, periods)
  const runner = createClassificationRunnerPort()

  if (contractIds.length > 0 && window.departmentId !== null) {
    for (const period of periods) {
      // Payroll selects by employment_contract.department_id; the runner's department
      // scope selects attendance_record.department_id. Contract-scope the mismatch set so
      // NULL and differently attributed records remain inside this run's guarantee.
      await runner.runInTransaction(
        { scope: 'department', ref: window.departmentId, period },
        ruleSetId,
        ctx,
      )
      for (const contractId of departmentMismatchContractIds) {
        await runner.runInTransaction(
          { scope: 'contract', ref: contractId, period },
          ruleSetId,
          ctx,
        )
      }
    }
  } else if (contractIds.length > 0) {
    // A pay-cycle has no single department. Batch each department's exact participant subset
    // into one set-based run. Contracts with no department attribution or records attributed
    // to another department retain contract scope so the pricing population stays complete.
    for (const period of periods) {
      for (const [departmentId, departmentContractIds] of contractIdsByDepartment) {
        await runner.runInTransaction(
          { scope: 'department', ref: departmentId, period },
          ruleSetId,
          ctx,
          { deferCoverageReconcile: true, contractIds: departmentContractIds },
        )
      }
      for (const contractId of contractScopedIds) {
        await runner.runInTransaction(
          { scope: 'contract', ref: contractId, period },
          ruleSetId,
          ctx,
          { deferCoverageReconcile: true },
        )
      }
      for (const departmentId of departmentIds) {
        await reconcileClassificationCoverage(
          { legalEntityId: window.legalEntityId, departmentId, period },
          { ...ctx, legalEntityId: window.legalEntityId },
        )
      }
    }
  }

  // Read-then-mark only the queue generations captured before classification. A roster
  // write that races the run increments the generation and remains stale for this gate.
  await markPayrollClassificationRefreshPairsConsumed(refreshPairs)

  const input = { contractIds, from: window.periodStart, to: window.periodEnd }
  const { coverage } = await readClassificationCoverage(input)
  const gaps = await readClassificationCoverageGaps({ ...input, limit: 200 })
  const periodsForReconcile = calendarMonths(window.periodStart, window.periodEnd)
  const reconcileTargets = departmentIds.flatMap((departmentId) =>
    periodsForReconcile.map((period) => ({
      legalEntityId: window.legalEntityId,
      departmentId,
      period,
    })),
  )
  return {
    contractIds,
    coverage,
    gaps,
    reconcileTargets,
    window: { from: window.periodStart, to: window.periodEnd },
  }
}

/** PD-542's reserved reason is provisioned for every legal entity by the catalogue seed. */
async function ensureClassificationOverrideReasonCode(
  tx: Tx,
  legalEntityId: string,
): Promise<string> {
  const { rows } = await tx.query<{ id: string }>(
    `SELECT id FROM reason_code
      WHERE legal_entity_id = $1 AND system_key = 'payroll.classification_override' AND retired_at IS NULL`,
    [legalEntityId],
  )
  if (rows[0]) return rows[0].id
  throw new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 409,
    messageAr: 'سبب تجاوز نقص تصنيف أيام الرواتب غير متاح لهذا الكيان',
    messageEn: 'the classification override reason is unavailable for this legal entity',
    details: { legal_entity_id: legalEntityId },
  })
}

/** Resolve an explicit override reason inside the same legal entity, or create a fallback. */
async function resolveClassificationOverrideReasonCode(args: {
  tx: Tx
  legalEntityId: string
  reasonCodeId?: string
  note: string | null
  runId: string
}): Promise<string> {
  if (!args.reasonCodeId && !args.note) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ReasonRequired,
      status: 422,
      messageAr: 'سبب تجاوز نقص تصنيف أيام الرواتب مطلوب (رمز سبب أو ملاحظة)',
      messageEn: 'classification override requires a reason_code_id or a non-empty note',
      details: { payroll_run_id: args.runId },
    })
  }
  if (!args.reasonCodeId) {
    return ensureClassificationOverrideReasonCode(args.tx, args.legalEntityId)
  }
  const { rows } = await args.tx.query<{ id: string; requires_note: boolean }>(
    `SELECT id, requires_note FROM reason_code WHERE id = $1 AND legal_entity_id = $2`,
    [args.reasonCodeId, args.legalEntityId],
  )
  const reason = rows[0]
  if (!reason) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 422,
      messageAr: 'رمز السبب غير موجود في الكيان القانوني نفسه',
      messageEn: 'reason_code_id does not resolve in the caller’s legal entity',
      details: { reason_code_id: args.reasonCodeId, legal_entity_id: args.legalEntityId },
    })
  }
  if (reason.requires_note && !args.note) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ReasonRequired,
      status: 422,
      messageAr: 'رمز السبب يتطلب ملاحظة توضيحية',
      messageEn: 'the selected reason code requires a note',
      details: { reason_code_id: args.reasonCodeId, payroll_run_id: args.runId },
    })
  }
  return reason.id
}

/** Apply the exceptional waiver through the governed override state machine in Tx 1. */
async function applyClassificationOverride(args: {
  tx: Tx
  runId: string
  legalEntityId: string
  accountingPeriodId: string | null
  payCycleId: string | null
  ruleSetId: string
  ruleSetVersion: number
  contractIds: string[]
  coverage: Awaited<ReturnType<typeof readClassificationCoverage>>['coverage']
  /** PD-673 R10 — unassessed work days waived with the record gaps, recorded for the audit. */
  unassessedDays: number
  reasonCodeId: string
  input: NonNullable<StartPayrollRunInput['classification_override']>
  ctx: WriteContext
}): Promise<string> {
  const note = args.input.note?.trim() || null
  const reasonText = note ?? 'تجاوز نقص تصنيف أيام الرواتب بناءً على موافقة مخولة'
  const subjectRef = {
    kind: 'payroll_run_classification',
    ...(args.accountingPeriodId
      ? { accounting_period_id: args.accountingPeriodId }
      : { pay_cycle_id: args.payCycleId }),
    missing: args.coverage.missing,
    stale: args.coverage.stale,
    halted: args.coverage.halted,
    unassessed_days: args.unassessedDays,
    contract_ids: args.contractIds,
  }
  const overrideId = ulid()
  await args.tx.query(
    `INSERT INTO "override"
       (id, legal_entity_id, subject_ref, computed_value, applied_value, money_effect,
        reason_code_id, note, proposed_by, accounting_period_ref)
     VALUES ($1, $2, $3::jsonb, $4::jsonb, $5::jsonb, NULL, $6, $7, $8, $9)`,
    [
      overrideId,
      args.legalEntityId,
      JSON.stringify(subjectRef),
      JSON.stringify({ decision: 'classification_incomplete', missing: args.coverage.missing, stale: args.coverage.stale, unassessed_days: args.unassessedDays }),
      JSON.stringify({ decision: 'classification_gaps_waived', missing: args.coverage.missing, stale: args.coverage.stale, unassessed_days: args.unassessedDays }),
      args.reasonCodeId,
      note,
      args.ctx.actorId,
      args.accountingPeriodId,
    ],
  )

  // Both operations use inTransaction() and join Tx 1 through the shared AsyncLocalStorage;
  // their audit events and the 0009 exception-ledger trigger roll back with the payroll run.
  const overrideService = createOverrideService()
  await overrideService.approve(overrideId, args.ctx.actorId, reasonText)
  await overrideService.apply(overrideId, args.ctx.actorId)

  const at = new Date()
  const traceId = ulid(at.getTime())
  const traceSteps = [
    {
      kind: 'override' as const,
      label: 'Classification coverage gaps waived',
      from: 'payroll_run.classification_override',
      value: JSON.stringify({
        missing: args.coverage.missing,
        stale: args.coverage.stale,
        halted: args.coverage.halted,
      }),
      unit: 'attendance_records',
    },
  ]
  await args.tx.query(
    `INSERT INTO resolution_trace
       (id, computed_at, subject_ref, produced_value, steps,
        rule_set_id, rule_set_version, legal_entity_id)
     VALUES ($1, $2::timestamptz, $3::jsonb, $4::jsonb, $5::jsonb, $6, $7, $8)`,
    [
      traceId,
      at.toISOString(),
      JSON.stringify({ ...subjectRef, payroll_run_id: args.runId, override_id: overrideId }),
      JSON.stringify({ classification_coverage: 'waived', missing: args.coverage.missing, stale: args.coverage.stale }),
      JSON.stringify(traceSteps),
      args.ruleSetId,
      args.ruleSetVersion,
      args.legalEntityId,
    ],
  )
  await args.tx.query(
    `UPDATE payroll_run
        SET classification_override_id = $2,
            classification_override_trace_id = $3
      WHERE id = $1`,
    [args.runId, overrideId, traceId],
  )
  return overrideId
}

async function writeClassificationRefusalAudit(
  runId: string,
  ctx: PayrollStartContext,
  details: ClassificationIncompleteDetails,
  error: unknown,
): Promise<void> {
  // A worker may have inserted the failed run; the synchronous refusal has no row.
  const { rows: runs } = await appPool().query<{ legal_entity_id: string }>(
    'SELECT legal_entity_id FROM payroll_run WHERE id = $1', [runId],
  )
  await createAuditWriter().write({
    legalEntityId: runs[0]?.legal_entity_id ?? ctx.legalEntityId,
    actorId: ctx.actorId,
    actorRole: ctx.actorRole,
    realm: ctx.realm,
    entityType: 'payroll_run',
    entityId: runId,
    action: 'reject',
    before: null,
    after: {
      start_refused: true,
      code: error instanceof DomainError ? error.code : DOMAIN_ERROR_CODES.ClassificationIncomplete,
      ...details,
    },
    reason: 'Payroll start refused because live attendance classification coverage is incomplete.',
    reasonCodeId: null,
    ip: ctx.ip ?? null,
    station: ctx.station ?? null,
    requestId: ctx.requestId,
  })
}

/**
 * PD-542: identify the first 200 refusal gaps on P-2 without an N+1 read.
 * The contract ids came from this payroll run's already-scoped coverage query; the
 * repeated legal-entity predicate keeps person names inside the same payroll boundary.
 */
async function readPayrollClassificationGapPeople(
  tx: Tx,
  legalEntityId: string,
  gaps: readonly { employment_contract_id: string }[],
): Promise<Map<string, { person_name_ar: string | null; job_no: string | null }>> {
  const contractIds = [...new Set(gaps.map((gap) => gap.employment_contract_id))]
  if (contractIds.length === 0) return new Map()
  const { rows } = await tx.query<{
    employment_contract_id: string
    person_name_ar: string | null
    job_no: string | null
  }>(
    `SELECT ec.id AS employment_contract_id,
            p.name_ar AS person_name_ar,
            p.master_job_number AS job_no
       FROM employment_contract ec
       JOIN person p ON p.id = ec.person_id
      WHERE ec.legal_entity_id = $1
        AND ec.id = ANY($2::text[])`,
    [legalEntityId, contractIds],
  )
  return new Map(rows.map((row) => [row.employment_contract_id, {
    person_name_ar: row.person_name_ar,
    job_no: row.job_no,
  }]))
}

/** One slot allocator for all version kinds, including the first run of a month. */
async function lockPayrollStartSubject(tx: Tx, input: StartPayrollRunInput): Promise<void> {
  let key: string
  if (input.pay_cycle_id) {
    key = JSON.stringify(['payroll_start', 'cycle', input.pay_cycle_id])
  } else {
    let departmentId = input.department_id
    let yearMonth = input.year_month
    if (input.accounting_period_id) {
      const { rows } = await tx.query<{ department_id: string; year_month: string }>(
        'SELECT department_id, trim(year_month) AS year_month FROM accounting_period WHERE id = $1',
        [input.accounting_period_id],
      )
      departmentId = rows[0]?.department_id
      yearMonth = rows[0]?.year_month
    }
    key = JSON.stringify(['payroll_start', 'month', departmentId, yearMonth])
  }
  // Taken before creating the period or reading MAX(sequence). Locking a previous run
  // cannot protect an empty slot, and both forms of a monthly request need the same key.
  await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [key])
}

function payrollTransactionError(error: unknown, failedRunId?: string): unknown {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : null
  if (code !== '40P01' && code !== '40001') return error
  // Keep the PostgreSQL detail in server logs. Only called after rollback (and, for
  // compute, after the committed run is marked failed); no money can survive this abort.
  console.error('payroll transaction aborted', error)
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 503,
    messageAr: 'تعذر إكمال احتساب الرواتب بسبب تعارض مؤقت. أعد المحاولة.',
    messageEn: 'Payroll calculation could not finish because of a temporary conflict. Retry the request.',
    details: { retryable: true, ...(failedRunId ? { failed_run_id: failedRunId } : {}) },
  })
}

export function createPayrollRunService() {
  return {
    async start(
      input: StartPayrollRunInput,
      ctx: PayrollStartContext,
    ): Promise<StartPayrollRunResponse> {
      const runId = ulid()
      let inputs: PayrollInputs[] = []
      const refusedCoverage: {
        value: {
          details: ClassificationIncompleteDetails
          error: unknown
          reconcileTargets: Array<{ legalEntityId: string; departmentId: string; period: string }>
        } | null
      } = { value: null }
      try {
        await withTransaction(async (tx) => {
          await lockPayrollStartSubject(tx, input)
          const scope = await resolveSubjectScope(input, tx)
          const ruleSet = await resolveRuleSnapshot(scope, tx)
          // The subject row serializes sequence allocation. Allowance writes and every
          // compute/freeze path take this subject lock before any contract lock.
          const slot = await tx.query<{
            sequence: number
            id: string
            status: string
            frozen: boolean
            input_snapshot_id: string | null
            allowance_stale_at: Date | string | null
            input_change_at: Date | string | null
          }>(
            `SELECT sequence, id, status, frozen, input_snapshot_id, allowance_stale_at, input_change_at FROM payroll_run
              WHERE accounting_period_id IS NOT DISTINCT FROM $1
                AND pay_cycle_id IS NOT DISTINCT FROM $2
                AND version_kind = $3
              ORDER BY ${payrollVersionOrder()} LIMIT 1`,
            [scope.accountingPeriodId, scope.payCycleId, input.version_kind],
          )
          const previous = slot.rows[0]
          const sequence = (previous?.sequence ?? 0) + 1
          const resumedFrom =
            previous && (previous.status === 'failed' || previous.status === 'halted')
              ? previous.id
              : null

          await ensureActor(tx, ctx.actorId, ctx.realm)
          await tx.query(
            `INSERT INTO payroll_run
               (id, legal_entity_id, accounting_period_id, pay_cycle_id, version_kind, sequence,
                status, rule_snapshot_id, rule_set_version, resumed_from_run_id, job_id, computed_by)
             VALUES ($1, $2, $3, $4, $5, $6, 'queued', $7, $8, $9, $1, $10)`,
            [
              runId,
              scope.legalEntityId,
              scope.accountingPeriodId,
              scope.payCycleId,
              input.version_kind,
              sequence,
              ruleSet.id,
              ruleSet.version,
              resumedFrom,
              ctx.actorId,
            ],
          )

          // Hold the subject-first allowance locks before freezing a preceding version or
          // capturing this run's fingerprint. The trigger uses the same order.
          const inputScope = await readPayrollClassificationScope(runId)
          await lockPayrollAllowanceContracts(tx, inputScope.contractIds)

          // Each version kind freezes the one before it (spec §2.17), but a marked
          // predecessor must first be recomputed into a fresh sequence.
          const preceding = PRECEDING_VERSION_KIND[input.version_kind]
          if (preceding) {
            const priorRun = await tx.query<{ id: string; status: string; frozen: boolean }>(
              `SELECT id, status, frozen FROM payroll_run
                WHERE accounting_period_id IS NOT DISTINCT FROM $1
                  AND pay_cycle_id IS NOT DISTINCT FROM $2
                  AND version_kind = $3 AND status IN ('completed', 'frozen')
                ORDER BY ${payrollVersionOrder()} LIMIT 1 FOR UPDATE`,
              [scope.accountingPeriodId, scope.payCycleId, preceding],
            )
            const predecessor = priorRun.rows[0]
            if (predecessor && !predecessor.frozen) {
              await assertPayrollRunAllowanceFresh(tx, predecessor.id)
            }
            await tx.query(
              `UPDATE payroll_run SET frozen = true, status = 'frozen'
                WHERE accounting_period_id IS NOT DISTINCT FROM $1
                  AND pay_cycle_id IS NOT DISTINCT FROM $2
                  AND version_kind = $3 AND status = 'completed'
                  AND allowance_stale_at IS NULL
                  AND input_change_at IS NULL`,
              [scope.accountingPeriodId, scope.payCycleId, preceding],
            )
          }

          // Reclassify before the approval gate: classification can change fingerprinted
          // sheet content, so payment start must see the post-classification approval state.
          const classified = await classifyAndReadPayrollCoverage(runId, ruleSet.id, ctx)
          let approvalBlocker: BlockingItem | null = null
          if (input.version_kind === 'payment') {
            if (scope.accountingPeriodId) {
              const { rows: periods } = await tx.query<{
                legal_entity_id: string
                department_id: string
                year_month: string
              }>(
                'SELECT legal_entity_id, department_id, trim(year_month::text) AS year_month FROM accounting_period WHERE id = $1',
                [scope.accountingPeriodId],
              )
              const period = periods[0]
              approvalBlocker = period ? await unapprovedDaysBlockerForPeriodRun(tx, {
                legalEntityId: period.legal_entity_id,
                departmentId: period.department_id,
                yearMonth: period.year_month,
                employmentContractIds: classified.contractIds,
                runId,
                basisMode: 'capture',
              }) : null
            } else if (scope.payCycleId) {
              approvalBlocker = await unapprovedDaysBlockerForCycle(tx, {
                legalEntityId: scope.legalEntityId,
                payCycleId: scope.payCycleId,
                runId,
                basisMode: 'capture',
              })
            }
          }
          if (approvalBlocker) throw new BlockingItems({ items: [approvalBlocker] })
          // PD-673 R10 — the DAY gaps join the record gaps in this ONE check, so a finished
          // rostered work day with no record and no decision about it stops payroll exactly the
          // way a missing classification does, and is waived by the SAME PD-542 override under
          // the same reason code. The override's behaviour is deliberately unchanged: it still
          // asks for a reason, still requires `payroll.run.override_classification`, and still
          // records the waived counts in the override row (now including the day count).
          const dayGaps = await readUnassessedDayGaps(
            tx,
            legalEntityGateScope(scope.legalEntityId, classified.window.to),
            {
              legalEntityId: scope.legalEntityId,
              contractIds: classified.contractIds,
              from: classified.window.from,
              to: classified.window.to,
            },
          )
          const totalGaps =
            classified.coverage.missing + classified.coverage.stale + dayGaps.length
          if (totalGaps > 0) {
            const gapPeople = await readPayrollClassificationGapPeople(tx, scope.legalEntityId, classified.gaps)
            const refusalDetails: ClassificationIncompleteDetails = {
              missing: classified.coverage.missing,
              stale: classified.coverage.stale,
              halted: classified.coverage.halted,
              unassessed_days: dayGaps.length,
              gaps: [
                ...classified.gaps.map((gap) => ({
                  contract: gap.employment_contract_id,
                  person_name_ar: gapPeople.get(gap.employment_contract_id)?.person_name_ar ?? null,
                  job_no: gapPeople.get(gap.employment_contract_id)?.job_no ?? null,
                  date: gap.entry_date,
                  gap: gap.gap,
                  halt: gap.halt,
                })),
                ...dayGaps.map((gap) => ({
                  contract: gap.employment_contract_id,
                  person_name_ar: gap.person_name_ar,
                  job_no: gap.job_no,
                  date: gap.date,
                  gap: 'unassessed_day' as const,
                  halt: null,
                  message_ar: unassessedDayMessageAr(gap),
                })),
              ],
              total_gaps: totalGaps,
              scope: {
                accounting_period_id: scope.accountingPeriodId,
                pay_cycle_id: scope.payCycleId,
              },
            }
            if (!input.classification_override) {
              const refusal = new ClassificationIncomplete(refusalDetails)
              refusedCoverage.value = {
                details: refusalDetails,
                error: refusal,
                reconcileTargets: classified.reconcileTargets,
              }
              throw refusal
            }
            if (!ctx.permissions?.includes('payroll.run.override_classification')) {
              const refusal = new DomainError({
                code: DOMAIN_ERROR_CODES.PermissionDenied,
                status: 403,
                messageAr: 'لا تملك صلاحية تجاوز نقص تصنيف أيام الرواتب',
                messageEn: 'payroll.run.override_classification is required to waive classification gaps',
                details: { permission: 'payroll.run.override_classification' },
              })
              refusedCoverage.value = {
                details: refusalDetails,
                error: refusal,
                reconcileTargets: classified.reconcileTargets,
              }
              throw refusal
            }
            const note = input.classification_override.note?.trim() || null
            let reasonCodeId: string
            try {
              reasonCodeId = await resolveClassificationOverrideReasonCode({
                tx,
                legalEntityId: scope.legalEntityId,
                reasonCodeId: input.classification_override.reason_code_id,
                note,
                runId,
              })
            } catch (error) {
              if (
                error instanceof DomainError &&
                (error.code === DOMAIN_ERROR_CODES.ReasonRequired ||
                  error.code === DOMAIN_ERROR_CODES.ValidationFailed)
              ) {
                refusedCoverage.value = {
                  details: refusalDetails,
                  error,
                  reconcileTargets: classified.reconcileTargets,
                }
              }
              throw error
            }
            await applyClassificationOverride({
              tx,
              runId,
              legalEntityId: scope.legalEntityId,
              accountingPeriodId: scope.accountingPeriodId,
              payCycleId: scope.payCycleId,
              ruleSetId: ruleSet.id,
              ruleSetVersion: ruleSet.version,
              contractIds: classified.contractIds,
              coverage: classified.coverage,
              unassessedDays: dayGaps.length,
              reasonCodeId,
              input: input.classification_override,
              ctx,
            })
          }

          // G-49 / PD-670: an empty failed successor may sit between the posting owner
          // and this recompute. Release all preceding provisional owners, of any version kind,
          // stopping at a frozen payment boundary; historical slip lines stay intact.
          await releaseProvisionalAdvancePostings(tx, runId, scope.legalEntityId, ctx.actorId, ctx.realm)

          inputs = await readPayrollInputs(runId, ctx)
          const allowance = await readPayrollAllowanceFingerprint(inputs)
          const contentHash = computeInputsHash(inputs, allowance.fingerprint)

          let snapshotId: string | null = null
          if (resumedFrom && previous?.input_snapshot_id) {
            const { rows } = await tx.query<{
              content_hash: string
              allowance_fingerprint: string | null
            }>(
              `SELECT content_hash, allowance_fingerprint FROM payroll_input_snapshot WHERE id = $1`,
              [previous.input_snapshot_id],
            )
            if (
              rows[0]?.content_hash === contentHash &&
              rows[0]?.allowance_fingerprint === allowance.fingerprint
            ) snapshotId = previous.input_snapshot_id
          }
          if (!snapshotId) {
            // The writer re-reads inside the same transaction; we hand it the read we already
            // made so the hash cannot drift between the snapshot and the compute pass.
            const written = await writePayrollInputSnapshot(runId, inputs, {
              ...ctx,
              legalEntityId: scope.legalEntityId,
              allowanceFingerprint: allowance.fingerprint,
              allowanceRowCount: allowance.rowCount,
            })
            snapshotId = written.snapshotId
          }
          await tx.query(`UPDATE payroll_run SET input_snapshot_id = $2 WHERE id = $1`, [
            runId,
            snapshotId,
          ])
        })
      } catch (error) {
        const refusal = refusedCoverage.value
        if (refusal && refusal.error === error) {
          await writeClassificationRefusalAudit(runId, ctx, refusal.details, error)
          for (const target of refusal.reconcileTargets) {
            await reconcileClassificationCoverage(target, {
              ...ctx,
              legalEntityId: target.legalEntityId,
            })
          }
        }
        throw payrollTransactionError(error)
      }

      try {
        await computeRun(runId, ctx, inputs)
      } catch (error) {
        await markRunFailed(runId)
        throw payrollTransactionError(error, runId)
      }

      return { run_id: runId, job_id: runId }
    },

    async get(ctx: ScopeContext, runId: string): Promise<PayrollRunResponse> {
      const run = await loadRunScoped(ctx, runId)
      const counts = await runCounts(run.id)
      const halts = await enrichHalts(ctx, parseHalts(run.halt_reasons))
      const notices = await enrichRunNotices(ctx, parseRunNotices(run.halt_reasons))
      return {
        run,
        halts,
        notices,
        counts,
        rule_snapshot_id: run.rule_snapshot_id,
        rule_set_version: run.rule_set_version,
        input_snapshot_id: run.input_snapshot_id,
      }
    },

    async list(ctx: ScopeContext, query: PayrollRunsQuery): Promise<PayrollRunsResponse> {
      const conditions: string[] = []
      const values: unknown[] = []
      if (query.period) {
        values.push(query.period)
        conditions.push(
          `r.accounting_period_id IN (SELECT id FROM accounting_period WHERE year_month = $${values.length})`,
        )
      }
      if (query.cycle) {
        values.push(query.cycle)
        conditions.push(`r.pay_cycle_id = $${values.length}`)
      }
      // `scoped()` APPENDS its predicate to the text, so no ORDER BY may precede it (the
      // P5-T28 finding: `… ORDER BY sequence AND legal_entity_id IN (…)` is a 42804); the
      // outer paged query applies the deterministic sequence/id order.
      const base = `SELECT ${PAYROLL_RUN_READ_COLUMNS}
                      FROM payroll_run r
                      LEFT JOIN accounting_period ap ON ap.id = r.accounting_period_id
                      LEFT JOIN pay_cycle c ON c.id = r.pay_cycle_id
                      LEFT JOIN user_account ua ON ua.id = r.computed_by
                     WHERE TRUE${
        conditions.length > 0 ? ` AND ${conditions.join(' AND ')}` : ''
      }`
      const scopedQuery = scoped(
        { text: base, values },
        ctx,
        { legal_entity: 'r.legal_entity_id' },
      )
      const result = await pagedList<PayrollRunsResponse['rows'][number], Record<string, never>>(appPool(), {
        select: 'runs.*',
        from: '(' + scopedQuery.text + ') AS runs',
        values: scopedQuery.values,
        orderBy: ['sequence ASC', 'id ASC'],
        mapRow: (raw) => mapRunRow(raw),
        mapTotals: () => ({}),
        page: pageOf(query),
      })
      return result
    },

    async payslips(
      ctx: ScopeContext,
      runId: string,
      query: PayrollRunPayslipsQuery,
    ): Promise<PayrollRunPayslipsResponse> {
      await loadRunScoped(ctx, runId)
      const text = query.halted
        ? `SELECT ${PAYSLIP_READ_COLUMNS}
             FROM payslip p
             JOIN person ON person.id = p.person_id
             JOIN employment_contract ec ON ec.id = p.employment_contract_id
             JOIN job_title jt ON jt.id = ec.job_title_id
             JOIN site ON site.id = ec.site_id
             LEFT JOIN department ON department.id = ec.department_id
            WHERE p.payroll_run_id = $1 AND p.status = 'halted'`
        : `SELECT ${PAYSLIP_READ_COLUMNS}
             FROM payslip p
             JOIN person ON person.id = p.person_id
             JOIN employment_contract ec ON ec.id = p.employment_contract_id
             JOIN job_title jt ON jt.id = ec.job_title_id
             JOIN site ON site.id = ec.site_id
             LEFT JOIN department ON department.id = ec.department_id
            WHERE p.payroll_run_id = $1`
      const scopedQuery = scoped({ text, values: [runId] }, ctx, {
        legal_entity: 'p.legal_entity_id',
      })
      const result = await pagedList<PayrollRunPayslipsResponse['rows'][number], PayslipListTotals>(
        appPool(),
        {
          select: 'payslips.*',
          from: '(' + scopedQuery.text + ') AS payslips',
          values: scopedQuery.values,
          orderBy: ['person_id ASC', 'id ASC'],
          aggregates: {
            gross: "to_char(COALESCE(sum(gross::numeric), 0)::numeric(18,4), 'FM99999999999990.0000')",
            deductions: "to_char(COALESCE(sum(deductions::numeric), 0)::numeric(18,4), 'FM99999999999990.0000')",
            net: "to_char(COALESCE(sum(net::numeric), 0)::numeric(18,4), 'FM99999999999990.0000')",
          },
          mapRow: (raw) => mapPayslipRow(raw),
          mapTotals: (raw) => ({
            gross: readPayslipMoney(raw, 'gross'),
            deductions: readPayslipMoney(raw, 'deductions'),
            net: readPayslipMoney(raw, 'net'),
          }),
          page: pageOf(query),
        },
      )
      return result
    },

    async freeze(runId: string, input: FreezePayrollRunInput, ctx: WriteContext): Promise<FreezePayrollRunResponse> {
      const scope = scopeFromWrite(ctx)
      const reason = input.reason.trim()
      if (reason.length < 3 || reason.length > 1000) {
        throw new DomainError({
          code: DOMAIN_ERROR_CODES.ValidationFailed,
          status: 422,
          messageAr: 'سبب تجميد نسخة الدفع مطلوب وواضح',
          messageEn: 'a freeze reason between 3 and 1000 characters is required',
          details: { field: 'reason' },
        })
      }
      await withTransaction(async (tx) => {
        const freshnessScope = await readPayrollClassificationScope(runId)
        await lockPayrollRunSubject(tx, runId)
        await lockPayrollAllowanceContracts(tx, freshnessScope.contractIds)
        const runQuery = scoped(
          {
            text: `SELECT id, legal_entity_id, accounting_period_id, pay_cycle_id,
                          version_kind, sequence, status, allowance_stale_at
                     FROM payroll_run WHERE id = $1`,
            values: [runId],
          },
          scope,
          { legal_entity: 'legal_entity_id' },
        )
        const { rows: runs } = await tx.query<{
          id: string
          legal_entity_id: string
          accounting_period_id: string | null
          pay_cycle_id: string | null
          version_kind: string
          sequence: number
          status: string
          allowance_stale_at: Date | string | null
        }>(`${runQuery.text} FOR UPDATE`, runQuery.values)
        const run = runs[0]
        if (!run) throw new Error(`payroll run ${runId} does not exist`)
        if (run.version_kind !== 'payment' || run.status !== 'completed') {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 409,
            messageAr: 'لا يمكن تجميد إلا نسخة دفع مكتملة',
            messageEn: 'only a completed payment run can be frozen',
            details: { run_id: run.id, version_kind: run.version_kind, status: run.status },
          })
        }
        await assertPayrollRunAllowanceFresh(tx, run.id)

        const { rows: latestRuns } = await tx.query<{ id: string }>(
          `SELECT id FROM payroll_run
            WHERE accounting_period_id IS NOT DISTINCT FROM $1
              AND pay_cycle_id IS NOT DISTINCT FROM $2
              AND version_kind = 'payment'
              AND status <> 'failed'
            ORDER BY ${payrollVersionOrder()} LIMIT 1`,
          [run.accounting_period_id, run.pay_cycle_id],
        )
        if (latestRuns[0]?.id !== run.id) {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 409,
            messageAr: 'لا يمكن تجميد إلا أحدث نسخة دفع في النطاق',
            messageEn: 'only the latest live payment run in this scope can be frozen',
            details: { run_id: run.id, latest_run_id: latestRuns[0]?.id ?? null },
          })
        }

        const { rows: pending } = await tx.query<{ count: number }>(
          `SELECT count(*)::int AS count FROM payslip_line l
            JOIN payslip p ON p.id = l.payslip_id
            WHERE p.payroll_run_id = $1 AND l.adjustment_status = 'pending'`,
          [run.id],
        )
        if ((pending[0]?.count ?? 0) > 0) {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 409,
            messageAr: 'اعتمد التعديلات المالية المعلّقة أو ألغها قبل تجميد نسخة الدفع',
            messageEn: 'pending adjustments must be approved or cancelled before payment freeze',
            details: { run_id: run.id, pending_adjustments: pending[0]!.count },
          })
        }

        const { rows: staleSickConflictSlips } = await tx.query<{
          id: string; person_id: string; leave_type_names_ar: string[]
        }>(
          `SELECT p.id, p.person_id,
                  COALESCE((
                    SELECT array_agg(DISTINCT names.name ORDER BY names.name)
                      FROM review_queue_item q
                      CROSS JOIN LATERAL jsonb_array_elements_text(CASE
                        WHEN jsonb_typeof(q.evidence->'leave_type_names_ar') = 'array'
                          THEN q.evidence->'leave_type_names_ar' ELSE '[]'::jsonb END) AS names(name)
                     WHERE p.halt_reason = 'sick_leave_attendance_conflict'
                       AND q.legal_entity_id = p.legal_entity_id AND q.person_id = p.person_id
                       AND q.kind = 'sick_leave_attendance_conflict' AND q.period = trim(p.period_ref)
                  ), '{}'::text[]) AS leave_type_names_ar
             FROM payslip p
            WHERE p.payroll_run_id = $1 AND p.halt_reason = 'sick_leave_attendance_conflict'
            ORDER BY p.person_id, p.id LIMIT 1`,
          [run.id],
        )
        if (staleSickConflictSlips[0]) {
          const leaveNames = conflictLeaveNamesAr(staleSickConflictSlips[0].leave_type_names_ar)
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.SickLeaveAttendanceConflict,
            status: 409,
            messageAr:
              `لا يمكن تجميد نسخة ما زالت تتضمن تعارض الحضور مع ${leaveNames}. ` +
              'إذا كان الحضور غير صحيح، فخفّض ساعات الأجر من شاشة «شبكة الدوام الشهرية» مع تسجيل السبب، ثم أعد تشغيل الرواتب. ' +
              'أمّا إذا كان الموظف قد عمل فعلاً، فصحّح الإجازة المعتمدة من شاشة «طلبات الإجازات والأرصدة» ← «تصحيح إجازة معتمدة» (يتطلب موافقة مستخدم ثانٍ).',
            messageEn:
              'this run still contains a paid-leave/attendance conflict halt; if attendance is incorrect, reduce payable hours with a recorded reason and start a fresh run; if the employee worked, correct the approved leave through the second-user correction workflow before starting a fresh run',
            details: {
              run_id: run.id,
              payslip_id: staleSickConflictSlips[0].id,
              person_id: staleSickConflictSlips[0].person_id,
            },
          })
        }

        const { rows: unresolvedSickConflicts } = await tx.query<{
          id: string
          person_id: string
          entry_date: string
          leave_type_names_ar: string[]
        }>(
          `SELECT q.id, q.person_id, q.subject_ref->>'entry_date' AS entry_date,
                  ARRAY(
                    SELECT jsonb_array_elements_text(CASE
                      WHEN jsonb_typeof(q.evidence->'leave_type_names_ar') = 'array'
                        THEN q.evidence->'leave_type_names_ar' ELSE '[]'::jsonb END)
                  ) AS leave_type_names_ar
             FROM review_queue_item q
             JOIN payslip p
               ON p.payroll_run_id = $1
              AND p.person_id = q.person_id
              AND trim(p.period_ref) = q.period
              AND q.subject_ref->>'entry_date' = to_char((q.subject_ref->>'entry_date')::date, 'YYYY-MM-DD')
             JOIN payroll_run matched_run ON matched_run.id = p.payroll_run_id
             LEFT JOIN accounting_period accounting_period
               ON accounting_period.id = matched_run.accounting_period_id
             LEFT JOIN pay_cycle cycle
               ON cycle.id = matched_run.pay_cycle_id
            WHERE q.legal_entity_id = $2
              AND q.kind = 'sick_leave_attendance_conflict'
              AND q.status <> 'resolved'
              AND (
                (accounting_period.id IS NOT NULL
                  AND (q.subject_ref->>'entry_date')::date >= to_date(trim(accounting_period.year_month::text) || '-01', 'YYYY-MM-DD')
                  AND (q.subject_ref->>'entry_date')::date < to_date(trim(accounting_period.year_month::text) || '-01', 'YYYY-MM-DD') + interval '1 month')
                OR
                (cycle.id IS NOT NULL
                  AND (q.subject_ref->>'entry_date')::date >= GREATEST(
                    cycle.period_start,
                    to_date(trim(p.period_ref) || '-01', 'YYYY-MM-DD'))
                  AND (q.subject_ref->>'entry_date')::date <= LEAST(
                    COALESCE(cycle.period_end, date_trunc('month', cycle.period_start)::date + interval '1 month' - interval '1 day'),
                    to_date(trim(p.period_ref) || '-01', 'YYYY-MM-DD') + interval '1 month' - interval '1 day'))
              )
            ORDER BY q.person_id, q.subject_ref->>'entry_date', q.id
            LIMIT 1`,
          [run.id, run.legal_entity_id],
        )
        if (unresolvedSickConflicts[0]) {
          const leaveNames = conflictLeaveNamesAr(unresolvedSickConflicts[0].leave_type_names_ar)
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.SickLeaveAttendanceConflict,
            status: 409,
            messageAr:
              `لا يمكن تجميد النسخة بسبب تعارض الحضور مع ${leaveNames} في ${unresolvedSickConflicts[0].entry_date}. ` +
              'إذا كان الحضور غير صحيح، فخفّض ساعات الأجر من شاشة «شبكة الدوام الشهرية» مع تسجيل السبب، ثم أعد تشغيل الرواتب. ' +
              'أمّا إذا كان الموظف قد عمل فعلاً، فصحّح الإجازة المعتمدة من شاشة «طلبات الإجازات والأرصدة» ← «تصحيح إجازة معتمدة» (يتطلب موافقة مستخدم ثانٍ).',
            messageEn:
              `the payroll run has an unresolved paid-leave/attendance conflict on ${unresolvedSickConflicts[0].entry_date}; if attendance is incorrect, reduce payable hours with a recorded reason and rerun; if the employee worked, correct the approved leave through the second-user correction workflow before freezing`,
            details: {
              run_id: run.id,
              queue_item_id: unresolvedSickConflicts[0].id,
              person_id: unresolvedSickConflicts[0].person_id,
              entry_date: unresolvedSickConflicts[0].entry_date,
            },
          })
        }

        let blocker: BlockingItem | null = null
        if (run.accounting_period_id) {
          const { rows: periods } = await tx.query<{
            legal_entity_id: string
            department_id: string
            year_month: string
          }>(
            'SELECT legal_entity_id, department_id, trim(year_month::text) AS year_month FROM accounting_period WHERE id = $1',
            [run.accounting_period_id],
          )
          const period = periods[0]
          blocker = period ? await unapprovedDaysBlockerForPeriodRun(tx, {
            legalEntityId: period.legal_entity_id,
            departmentId: period.department_id,
            yearMonth: period.year_month,
            runId: run.id,
            basisMode: 'compare',
          }) : null
        } else if (run.pay_cycle_id) {
          blocker = await unapprovedDaysBlockerForCycle(tx, {
            legalEntityId: run.legal_entity_id,
            payCycleId: run.pay_cycle_id,
            runId: run.id,
            basisMode: 'compare',
          })
        }
        if (blocker) throw new BlockingItems({ items: [blocker] })

        const { rowCount } = await tx.query(
          `UPDATE payroll_run SET frozen = true, status = 'frozen'
            WHERE id = $1 AND legal_entity_id = $2
              AND version_kind = 'payment' AND status = 'completed'`,
          [run.id, run.legal_entity_id],
        )
        if (rowCount !== 1) {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 409,
            messageAr: 'تغيّرت حالة نسخة الدفع — أعد تحميلها قبل التجميد',
            messageEn: 'payment run status changed before freeze; reload and retry',
            details: { run_id: run.id },
          })
        }
        await tx.query(
          `SELECT set_config('tajwal.payroll_input_actor_id', $1, true)`,
          [ctx.actorId ?? ''],
        )
        await tx.query('SELECT payroll_create_transmitted_differences_for_run($1)', [run.id])
        await createAuditWriter().write({
          actorId: ctx.actorId,
          legalEntityId: run.legal_entity_id,
          actorRole: ctx.actorRole,
          realm: ctx.realm,
          entityType: 'payroll_run',
          entityId: run.id,
          action: 'approve',
          before: { status: 'completed', frozen: false },
          after: { status: 'frozen', frozen: true },
          reason,
          reasonCodeId: null,
          ip: ctx.ip ?? null,
          station: ctx.station ?? null,
          requestId: ctx.requestId,
        })
      })
      // PD-656 makes a frozen payment version the settlement source. Re-run the finish
      // reaction now that this version is visible to the settlement selector.
      await notifyRunFinished(runId, ctx)
      return { run_id: runId, frozen: true, status: 'frozen' }
    },
  }
}

/** A `ScopeContext` for an in-process write (the service specs call without a session). */
function scopeFromWrite(ctx: WriteContext & { legalEntityId?: string }): ScopeContext {
  return {
    principal: {
      userAccountId: ctx.actorId,
      realm: ctx.realm,
      roles: [ctx.actorRole],
      permissions: [],
      legalEntityId: ctx.legalEntityId ?? '00000000000000000000000000',
    },
    scopes: ctx.legalEntityId
      ? [{ kind: 'legal_entity', ref: ctx.legalEntityId }]
      : [{ kind: 'legal_entity', ref: '00000000000000000000000000' }],
    asOf: new Date().toISOString().slice(0, 10),
  }
}

async function loadRunScoped(ctx: ScopeContext, runId: string): Promise<PayrollRunRow> {
  const scopedQuery = scoped(
    {
      text: `SELECT ${PAYROLL_RUN_READ_COLUMNS}
               FROM payroll_run r
               LEFT JOIN accounting_period ap ON ap.id = r.accounting_period_id
               LEFT JOIN pay_cycle c ON c.id = r.pay_cycle_id
               LEFT JOIN user_account ua ON ua.id = r.computed_by
              WHERE r.id = $1`,
      values: [runId],
    },
    ctx,
    { legal_entity: 'r.legal_entity_id' },
  )
  const { rows } = await appPool().query(scopedQuery.text, scopedQuery.values)
  const row = rows[0]
  if (!row) throw new Error(`payroll run ${runId} does not exist`)
  return mapRunRow(row)
}

async function runCounts(runId: string): Promise<{
  contracts: number
  slips: number
  lines: number
  halted: number
}> {
  const { rows } = await appPool().query<{
    contracts: string
    slips: string
    lines: string
    halted: string
  }>(
    `SELECT
       (SELECT progress_total FROM payroll_run WHERE id = $1)::text AS contracts,
       (SELECT count(*) FROM payslip WHERE payroll_run_id = $1)::text AS slips,
       (SELECT count(*) FROM payslip_line l JOIN payslip p ON p.id = l.payslip_id
         WHERE p.payroll_run_id = $1)::text AS lines,
       (SELECT count(*) FROM payslip WHERE payroll_run_id = $1 AND status = 'halted')::text AS halted`,
    [runId],
  )
  const row = rows[0]
  return {
    contracts: Number(row?.contracts ?? '0'),
    slips: Number(row?.slips ?? '0'),
    lines: Number(row?.lines ?? '0'),
    halted: Number(row?.halted ?? '0'),
  }
}

function parseHalts(haltReasons: unknown): Array<{
  person_id: string
  employment_contract_id?: string
  reason: PayrollRunResponse['halts'][number]['reason']
  queue_item_id: string | null
  conflict_item_ids?: string[]
  conflict_dates?: string[]
  conflict_leave_type_names_ar?: string[]
  rule_ids?: string[]
}> {
  const valid = new Set([
    'negative_net',
    'continuity',
    'no_rule',
    'ambiguous_rule',
    'tax_brackets_empty',
    'roster_exceeds_nominal',
    'ss_reservation_pending',
    'denominator_inversion',
    'ss_pot_missing',
    'override_unmatched',
    'negative_net_suspended',
    'segment_conflict',
    'sick_leave_attendance_conflict',
    'required_seconds_zero',
    'pay_model_error',
  ])
  if (!Array.isArray(haltReasons)) return []
  const halts: Array<{
    person_id: string
    employment_contract_id?: string
    reason: PayrollRunResponse['halts'][number]['reason']
    queue_item_id: string | null
    conflict_item_ids?: string[]
    conflict_dates?: string[]
    conflict_leave_type_names_ar?: string[]
    rule_ids?: string[]
    summed_net?: string
    payslip_id?: string
  }> = []
  for (const entry of haltReasons) {
    if (entry === null || typeof entry !== 'object') continue
    const reason = (entry as { reason?: unknown }).reason
    const personId = (entry as { person_id?: unknown }).person_id
    if (typeof reason !== 'string' || !valid.has(reason)) continue
    if (typeof personId !== 'string') continue
    const queueItemId = (entry as { queue_item_id?: unknown }).queue_item_id
    const contractId = (entry as { employment_contract_id?: unknown }).employment_contract_id
    halts.push({
      person_id: personId,
      ...(typeof contractId === 'string' ? { employment_contract_id: contractId } : {}),
      reason: reason as PayrollRunResponse['halts'][number]['reason'],
      queue_item_id: typeof queueItemId === 'string' ? queueItemId : null,
      ...((entry as { conflict_item_ids?: unknown }).conflict_item_ids instanceof Array
        ? { conflict_item_ids: ((entry as { conflict_item_ids: unknown[] }).conflict_item_ids).filter((id): id is string => typeof id === 'string') }
        : {}),
      ...((entry as { conflict_dates?: unknown }).conflict_dates instanceof Array
        ? {
            conflict_dates: ((entry as { conflict_dates: unknown[] }).conflict_dates)
              .filter((date): date is string => typeof date === 'string' && dateString.safeParse(date).success)
              .sort(),
          }
        : {}),
      ...((entry as { conflict_leave_type_names_ar?: unknown }).conflict_leave_type_names_ar instanceof Array
        ? {
            conflict_leave_type_names_ar: ((entry as { conflict_leave_type_names_ar: unknown[] }).conflict_leave_type_names_ar)
              .filter((name): name is string => typeof name === 'string')
              .sort(),
          }
        : {}),
      ...((entry as { rule_ids?: unknown }).rule_ids instanceof Array
        ? { rule_ids: ((entry as { rule_ids: unknown[] }).rule_ids).filter((id): id is string => typeof id === 'string') }
        : {}),
      ...(typeof (entry as { summed_net?: unknown }).summed_net === 'string'
        ? { summed_net: String((entry as { summed_net: string }).summed_net) }
        : {}),
      ...(typeof (entry as { payslip_id?: unknown }).payslip_id === 'string'
        ? { payslip_id: String((entry as { payslip_id: string }).payslip_id) }
        : {}),
    })
  }
  return halts
}

function parseRunNotices(haltReasons: unknown): Array<{
  person_id: string
  reason: 'negative_net_decision_stale'
  override_id: string
  approved_amount: string
  current_net: string
}> {
  if (!Array.isArray(haltReasons)) return []
  return haltReasons.flatMap((entry) => {
    if (entry === null || typeof entry !== 'object') return []
    const row = entry as Record<string, unknown>
    if (
      row['reason'] !== 'negative_net_decision_stale' ||
      typeof row['person_id'] !== 'string' ||
      typeof row['override_id'] !== 'string' ||
      typeof row['approved_amount'] !== 'string' ||
      typeof row['current_net'] !== 'string'
    ) return []
    return [{
      person_id: row['person_id'],
      reason: 'negative_net_decision_stale' as const,
      override_id: row['override_id'],
      approved_amount: row['approved_amount'],
      current_net: row['current_net'],
    }]
  })
}

async function enrichHalts(
  ctx: ScopeContext,
  halts: ReturnType<typeof parseHalts>,
): Promise<PayrollRunResponse['halts']> {
  const ids = [...new Set(halts.map((halt) => halt.person_id))]
  if (ids.length === 0) return []
  const query = scoped(
    {
      text: `SELECT p.id, p.name_ar, p.master_job_number
               FROM person p
              WHERE p.id = ANY($1::text[])`,
      values: [ids],
    },
    ctx,
    { legal_entity: 'p.legal_entity_id' },
  )
  const { rows } = await appPool().query<{ id: string; name_ar: string; master_job_number: string | null }>(
    query.text,
    query.values,
  )
  const names = new Map(rows.map((row) => [row.id, row]))
  return halts.map((halt) => ({
    ...halt,
    person_name_ar: names.get(halt.person_id)?.name_ar ?? null,
    master_job_number: names.get(halt.person_id)?.master_job_number ?? null,
  }))
}

async function enrichRunNotices(
  ctx: ScopeContext,
  notices: ReturnType<typeof parseRunNotices>,
): Promise<NonNullable<PayrollRunResponse['notices']>> {
  const ids = [...new Set(notices.map((notice) => notice.person_id))]
  if (ids.length === 0) return []
  const query = scoped(
    {
      text: `SELECT p.id, p.name_ar FROM person p WHERE p.id = ANY($1::text[])`,
      values: [ids],
    },
    ctx,
    { legal_entity: 'p.legal_entity_id' },
  )
  const { rows } = await appPool().query<{ id: string; name_ar: string }>(query.text, query.values)
  const names = new Map(rows.map((row) => [row.id, row.name_ar]))
  return notices.map((notice) => ({
    ...notice,
    person_name_ar: names.get(notice.person_id) ?? null,
  }))
}

function instant(value: unknown): string | null {
  if (value === null || value === undefined) return null
  if (value instanceof Date) return value.toISOString()
  return String(value)
}

function mapRunRow(row: Record<string, unknown>): PayrollRunRow {
  return {
    id: String(row['id']),
    legal_entity_id: String(row['legal_entity_id']),
    accounting_period_id: (row['accounting_period_id'] as string | null) ?? null,
    pay_cycle_id: (row['pay_cycle_id'] as string | null) ?? null,
    version_kind: row['version_kind'] as PayrollRunRow['version_kind'],
    sequence: Number(row['sequence']),
    status: row['status'] as PayrollRunRow['status'],
    halt_reasons: (row['halt_reasons'] as unknown[]) ?? [],
    progress_done: Number(row['progress_done'] ?? 0),
    progress_total: Number(row['progress_total'] ?? 0),
    resumed_from_run_id: (row['resumed_from_run_id'] as string | null) ?? null,
    job_id: (row['job_id'] as string | null) ?? null,
    rule_snapshot_id: String(row['rule_snapshot_id']),
    rule_set_version: Number(row['rule_set_version']),
    input_snapshot_id: (row['input_snapshot_id'] as string | null) ?? null,
    allowance_stale_at: instant(row['allowance_stale_at']),
    input_change_at: instant(row['input_change_at']),
    input_change_kind: (row['input_change_kind'] as PayrollRunRow['input_change_kind']) ?? null,
    input_change_events: (row['input_change_events'] as PayrollRunRow['input_change_events']) ?? [],
    frozen: Boolean(row['frozen']),
    computed_at: instant(row['computed_at']),
    computed_by: String(row['computed_by']),
    started_at: instant(row['started_at']) ?? new Date().toISOString(),
    finished_at: instant(row['finished_at']),
    year_month: (row['year_month'] as string | null) ?? null,
    period_start: (row['period_start'] as string | null) ?? null,
    period_end: (row['period_end'] as string | null) ?? null,
    participant_count: row['participant_count'] === null || row['participant_count'] === undefined
      ? undefined
      : Number(row['participant_count']),
    payslip_count: row['payslip_count'] === null || row['payslip_count'] === undefined
      ? undefined
      : Number(row['payslip_count']),
    computed_by_display_name: (row['computed_by_display_name'] as string | null) ?? null,
  }
}

function mapPayslipRow(row: Record<string, unknown>): PayrollRunPayslipsResponse['rows'][number] {
  return {
    id: String(row['id']),
    legal_entity_id: String(row['legal_entity_id']),
    payroll_run_id: String(row['payroll_run_id']),
    person_id: String(row['person_id']),
    employment_contract_id: String(row['employment_contract_id']),
    is_person_primary: Boolean(row['is_person_primary']),
    gross: readPayslipMoney(row, 'gross'),
    deductions: readPayslipMoney(row, 'deductions'),
    net: readPayslipMoney(row, 'net'),
    trace_id: (row['trace_id'] as string | null) ?? null,
    status: row['status'] as PayrollRunPayslipsResponse['rows'][number]['status'],
    halt_reason:
      (row['halt_reason'] as PayrollRunPayslipsResponse['rows'][number]['halt_reason']) ?? null,
    period_ref: String(row['period_ref']),
    negative_net_decision_stale:
      row['negative_net_decision_stale'] && typeof row['negative_net_decision_stale'] === 'object'
        ? row['negative_net_decision_stale'] as { override_id: string; approved_amount: string; current_net: string }
        : null,
    conflict_leave_type_names_ar: Array.isArray(row['conflict_leave_type_names_ar'])
      ? (row['conflict_leave_type_names_ar'] as unknown[]).filter((name): name is string => typeof name === 'string')
      : [],
    person_name_ar: (row['person_name_ar'] as string | null) ?? null,
    master_job_number: (row['master_job_number'] as string | null) ?? null,
    job_title_ar: (row['job_title_ar'] as string | null) ?? null,
    site_name_ar: (row['site_name_ar'] as string | null) ?? null,
    department_name_ar: (row['department_name_ar'] as string | null) ?? null,
    start_date: (row['start_date'] as string | null) ?? null,
  }
}
