import {
  Dec,
  HeldLines,
  Money,
  UseCorrection,
  billingLineListRowSchema,
  billingLinesListResponseSchema,
  billingTraceResponseSchema,
  type BillingLineResponse,
  type BillingLineListRow,
  type BillingLineRow,
  type BillingLineSetBillableRequest,
  type BillingLineSetTitleOverrideRequest,
  type BillingLinesListQuery,
  type BillingLinesListResponse,
  type BillingTraceResponse,
  type BillingClassificationRow,
} from '@tajwal/contracts'
import { NotFoundException } from '@nestjs/common'

import { createAuditWriter, createOverrideService } from '../../../kernel/audit/index.js'
import { MASKED_VALUE, project, scoped, type ScopeContext } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { withTransaction, type Tx } from '../../../platform/db/tx.js'
import { pagedList, pageOf } from '../../../platform/http/pagination.js'
import { billingClassificationRowSchema } from '@tajwal/contracts'
import {
  createLinePricer,
  type BillingLineService,
  type LinePricerContext,
} from '../index.js'
import {
  entityFromWrite,
  insertTrace,
  mapBillingLine,
  newTraceId,
  nullableString,
  type BillingWriteContext,
} from './shared.js'
import { lockBillingContractPeriod } from './lock.js'
import { createCurrentPayrollPeriodRead } from '../../payroll/index.js'
import {
  acceptedUnauthorisedOvertimeItemId,
  loadLatestUnauthorisedOvertimeReviews,
} from '../pricing/unauthorised-overtime-review.js'
// PD-673 R7 — the exempt carve-out for the `segment_conflict` hold.
import { isFixedPayExempt } from '../../../operations/attendance/facts/fixed-pay-exempt.js'
import {
  insertBillingLine,
  payrollTraceStep,
  resolveBillingNoRateItems,
  type AttendanceCandidate,
} from './service.js'

const LINE_SELECT = `
  SELECT ${[
    `bl.id`,
    `bl.legal_entity_id`,
    `bl.source_kind`,
    `bl.attendance_record_id`,
    `bl.billing_classification_id`,
    `bl.person_id`,
    `bl.employment_contract_id`,
    `bl.entry_date::text AS entry_date`,
    `trim(bl.period_of_work) AS period_of_work`,
    `bl.work_package_id`,
    `bl.commercial_contract_id`,
    `bl.department_id`,
    `bl.billing_title_id`,
    `bl.grade_id`,
    `bl.hour_class`,
    `bl.classification_source`,
    `bl.quantity_seconds`,
    `bl.quantity::text AS quantity`,
    `bl.uom`,
    `bl.unit_rate::text AS unit_rate`,
    `bl.rate_source`,
    `bl.price_list_item_id`,
    `bl.non_labor_usage_id`,
    `bl.exact_amount::text AS exact_amount`,
    `bl.amount::text AS amount`,
    `bl.billable`,
    `bl.cost_charged_to_department_id`,
    `bl.billing_title_override_reason`,
    `bl.hold_reason`,
    `bl.invoice_id`,
    `bl.adjusts_billing_line_id`,
    `bl.credit_note_id`,
    `bl.status`,
    `bl.trace_id`,
    `bl.run_id`,
    `bl.created_at`,
  ].join(', ')}`

function scopeColumns(ctx: ScopeContext): Partial<Record<'legal_entity' | 'client' | 'site' | 'department' | 'work_package', string>> {
  const columns: Partial<Record<'legal_entity' | 'client' | 'site' | 'department' | 'work_package', string>> = {
    legal_entity: 'bl.legal_entity_id',
  }
  if (ctx.scopes.some((scope) => scope.kind === 'client')) columns.client = 'cc.client_id'
  if (ctx.scopes.some((scope) => scope.kind === 'site')) columns.site = 'ar.site_id'
  if (ctx.scopes.some((scope) => scope.kind === 'department')) columns.department = 'bl.department_id'
  if (ctx.scopes.some((scope) => scope.kind === 'work_package')) columns.work_package = 'bl.work_package_id'
  return columns
}

function lineFromRow(row: Record<string, unknown>): BillingLineRow {
  return mapBillingLine(row)
}

function listLineFromRow(row: Record<string, unknown>): BillingLineListRow {
  return billingLineListRowSchema.parse({
    ...mapBillingLine(row),
    person_name_ar: nullableString(row.person_name_ar),
  })
}

function money4(value: unknown): string {
  return Money.of(String(value ?? '0'), 4).toString()
}

function projectLine(row: BillingLineRow, ctx: ScopeContext): BillingLineRow {
  return project('billing_line', row as unknown as Record<string, unknown>, ctx) as unknown as BillingLineRow
}

function projectListLine(row: BillingLineListRow, ctx: ScopeContext): BillingLineListRow {
  return project('billing_line', row as unknown as Record<string, unknown>, ctx) as unknown as BillingLineListRow
}

function lineFromQuery(query: BillingLinesListQuery, values: unknown[]): string[] {
  const clauses: string[] = []
  if (query.contract) {
    values.push(query.contract)
    clauses.push(`bl.commercial_contract_id = $${values.length}`)
  }
  if (query.package) {
    values.push(query.package)
    clauses.push(`bl.work_package_id = $${values.length}`)
  }
  if (query.department) {
    values.push(query.department)
    clauses.push(`bl.department_id = $${values.length}`)
  }
  if (query.period) {
    values.push(query.period)
    clauses.push(`bl.period_of_work = $${values.length}`)
  }
  if (query.hour_class) {
    values.push(query.hour_class)
    clauses.push(`bl.hour_class = $${values.length}`)
  }
  if (query.billable !== undefined) {
    values.push(query.billable)
    clauses.push(`bl.billable = $${values.length}`)
  }
  if (query.status) {
    values.push(query.status)
    clauses.push(`bl.status = $${values.length}`)
  }
  if (query.invoice) {
    values.push(query.invoice)
    clauses.push(`bl.invoice_id = $${values.length}`)
  }
  if (query.person) {
    values.push(query.person)
    clauses.push(`bl.person_id = $${values.length}`)
  }
  return clauses
}

async function listFromScope(ctx: ScopeContext, query: BillingLinesListQuery): Promise<BillingLinesListResponse> {
  const values: unknown[] = []
  const filters = lineFromQuery(query, values)
  const base = `
    ${LINE_SELECT}, person.name_ar AS person_name_ar
    FROM billing_line bl
    JOIN commercial_contract cc ON cc.id = bl.commercial_contract_id
    LEFT JOIN attendance_record ar ON ar.id = bl.attendance_record_id
    LEFT JOIN person ON person.id = bl.person_id AND person.legal_entity_id = bl.legal_entity_id
    ${filters.length > 0 ? `WHERE ${filters.join(' AND ')}` : ''}`
  const filtered = scoped({ text: base, values }, ctx, scopeColumns(ctx))
  const result = await pagedList(appPool(), {
    select: 'filtered.*',
    from: `(${filtered.text}) AS filtered`,
    values: filtered.values,
    orderBy: ['created_at DESC', 'id'],
    aggregates: {
      by_hour_class: `COALESCE((
        SELECT jsonb_object_agg(x.hour_class, x.total)
        FROM (
          SELECT hour_class,
                 to_char(COALESCE(SUM(amount::numeric) FILTER (WHERE status <> 'void' AND billable), 0), 'FM999999999999990.0000') AS total
          FROM filtered GROUP BY hour_class
        ) x
      ), '{}'::jsonb)`,
      by_cost_department: `COALESCE((
        SELECT jsonb_object_agg(x.department_id, x.total)
        FROM (
          SELECT COALESCE(cost_charged_to_department_id, 'unassigned') AS department_id,
                 to_char(COALESCE(SUM(amount::numeric) FILTER (WHERE status <> 'void' AND billable), 0), 'FM999999999999990.0000') AS total
          FROM filtered GROUP BY COALESCE(cost_charged_to_department_id, 'unassigned')
        ) x
      ), '{}'::jsonb)`,
      revenue: `to_char(COALESCE(SUM(amount::numeric) FILTER (WHERE status <> 'void' AND billable), 0), 'FM999999999999990.0000')`,
      unbilled: `to_char(COALESCE(SUM(amount::numeric) FILTER (WHERE status <> 'void' AND NOT billable), 0), 'FM999999999999990.0000')`,
    },
    mapRow: listLineFromRow,
    mapTotals: (raw) => ({
      by_hour_class: Object.fromEntries(
        Object.entries((raw.by_hour_class ?? {}) as Record<string, unknown>).map(([key, value]) => [key, money4(value)]),
      ),
      by_cost_department: Object.fromEntries(
        Object.entries((raw.by_cost_department ?? {}) as Record<string, unknown>).map(([key, value]) => [key, money4(value)]),
      ),
      revenue: money4(raw.revenue),
      unbilled: money4(raw.unbilled),
    }),
    page: pageOf(query),
  })
  const parsed = billingLinesListResponseSchema.parse(result)
  // Parse the unprojected row shape before field visibility replaces money with the
  // house mask.  The mask is intentionally not a decimal string and must not be
  // forced through the wire row schema (PD-25).
  if (ctx.fieldVisibility?.billing_line?.amount === 'visible' || ctx.fieldVisibility?.billing_line?.amount === undefined) {
    return { ...parsed, rows: parsed.rows.map((row) => projectListLine(row, ctx)) }
  }
  return {
    ...parsed,
    rows: parsed.rows.map((row) => projectListLine(row, ctx)),
    totals: {
      by_hour_class: Object.fromEntries(Object.keys(parsed.totals.by_hour_class).map((key) => [key, MASKED_VALUE])),
      by_cost_department: Object.fromEntries(Object.keys(parsed.totals.by_cost_department).map((key) => [key, MASKED_VALUE])),
      revenue: MASKED_VALUE,
      unbilled: MASKED_VALUE,
    } as BillingLinesListResponse['totals'],
  }
}

async function loadLine(ctx: ScopeContext, lineId: string): Promise<BillingLineRow> {
  const query = scoped(
    {
      text: `${LINE_SELECT}
             FROM billing_line bl
             JOIN commercial_contract cc ON cc.id = bl.commercial_contract_id
             LEFT JOIN attendance_record ar ON ar.id = bl.attendance_record_id
             WHERE bl.id = $1`,
      values: [lineId],
    },
    ctx,
    scopeColumns(ctx),
  )
  const { rows } = await appPool().query<Record<string, unknown>>(query.text, query.values)
  const row = rows[0]
  if (!row) throw new NotFoundException('billing line not found')
  return projectLine(lineFromRow(row), ctx)
}

async function traceFor(ctx: ScopeContext, traceId: string): Promise<BillingTraceResponse> {
  const query = scoped(
    {
      text: `SELECT rt.id, rt.steps
             FROM resolution_trace rt
             JOIN billing_line bl ON bl.trace_id = rt.id
             WHERE rt.id = $1
               AND rt.computed_at = (
                 SELECT MAX(latest.computed_at)
                 FROM resolution_trace latest
                 JOIN billing_line latest_line ON latest_line.trace_id = latest.id
                 WHERE latest.id = rt.id
                   AND latest_line.legal_entity_id = bl.legal_entity_id
               )`,
      values: [traceId],
    },
    ctx,
    { legal_entity: 'bl.legal_entity_id' },
  )
  const { rows } = await appPool().query<{ id: string; steps: unknown }>(query.text, query.values)
  const row = rows[0]
  if (!row) throw new NotFoundException('billing trace not found')
  return billingTraceResponseSchema.parse({ trace_id: row.id, steps: row.steps })
}

async function loadWriteLine(
  tx: Tx,
  entityId: string,
  lineId: string,
  forUpdate = true,
): Promise<Record<string, unknown>> {
  const { rows } = await tx.query<Record<string, unknown>>(
    `${LINE_SELECT}
     FROM billing_line bl
     WHERE bl.id = $1 AND bl.legal_entity_id = $2
     ${forUpdate ? 'FOR UPDATE' : ''}`,
    [lineId, entityId],
  )
  const row = rows[0]
  if (!row) throw new NotFoundException('billing line not found')
  return row
}

function reasonFor(input: { note?: string | null; reason_code_id: string }): string {
  return input.note?.trim() || input.reason_code_id
}

async function setBillable(
  lineId: string,
  input: BillingLineSetBillableRequest,
  ctx: BillingWriteContext,
): Promise<BillingLineRow> {
  return withTransaction(async (tx) => {
    const entityId = await entityFromWrite(tx, ctx)
    const beforeForLock = await loadWriteLine(tx, entityId, lineId, false)
    await lockBillingContractPeriod(
      tx,
      entityId,
      String(beforeForLock.commercial_contract_id),
      String(beforeForLock.period_of_work).trim(),
    )
    const before = await loadWriteLine(tx, entityId, lineId)
    if (before.status !== 'draft' && before.status !== 'held') {
      throw new UseCorrection({ billingLineId: lineId, status: String(before.status) })
    }
    if (before.source_kind !== 'attendance' || before.attendance_record_id === null) {
      throw new UseCorrection({ billingLineId: lineId, status: String(before.status) })
    }
    if (before.status === 'held' && input.billable) {
      throw new HeldLines({ count: 1, holdReasons: [String(before.hold_reason ?? 'held')] })
    }
    const hasCost = Object.prototype.hasOwnProperty.call(input, 'cost_charged_to_department_id')
    const costChargedToDepartmentId = hasCost
      ? input.cost_charged_to_department_id
      : before.cost_charged_to_department_id
    const override = await createOverrideService().propose({
      subjectRef: {
        attendance_record_id: String(before.attendance_record_id),
        billing_line_id: lineId,
        kind: 'billable',
        hour_class: String(before.hour_class),
      },
      computedValue: {
        billable: before.billable,
        cost_charged_to_department_id: before.cost_charged_to_department_id,
      },
      appliedValue: {
        hour_class: String(before.hour_class),
        billable: input.billable,
        cost_charged_to_department_id: costChargedToDepartmentId ?? null,
      },
      moneyEffect: null,
      reasonCodeId: input.reason_code_id,
      note: input.note ?? input.reason_code_id,
      proposedBy: ctx.actorId,
      legalEntityId: entityId,
    })
    await createOverrideService().approve(override.id, ctx.actorId, reasonFor(input))
    await createOverrideService().apply(override.id, ctx.actorId)
    const updated = await tx.query<Record<string, unknown>>(
      `UPDATE billing_line
          SET billable = $3,
              cost_charged_to_department_id = $4
        WHERE id = $1 AND legal_entity_id = $2
      RETURNING *`,
      [lineId, entityId, input.billable, costChargedToDepartmentId ?? null],
    )
    const row = updated.rows[0]
    if (!row) throw new NotFoundException('billing line not found')
    await createAuditWriter().write({
      actorId: ctx.actorId,
      legalEntityId: entityId,
      actorRole: ctx.actorRole,
      realm: ctx.realm,
      entityType: 'billing_line',
      entityId: lineId,
      action: 'update',
      before,
      after: row,
      reason: reasonFor(input),
      reasonCodeId: input.reason_code_id,
      ip: ctx.ip ?? null,
      station: ctx.station ?? null,
      requestId: ctx.requestId,
    })
    return mapBillingLine(row)
  })
}

async function loadOverrideContext(
  tx: Tx,
  entityId: string,
  line: Record<string, unknown>,
): Promise<{ candidate: AttendanceCandidate; classification: BillingClassificationRow; contractPriceListId: string | null }> {
  const { rows } = await tx.query<AttendanceCandidate & { price_list_id: string | null; client_id: string; bills_rest_pay: boolean; contract_currency: string }>(
    `SELECT ar.id, ar.legal_entity_id, ar.entry_date::text AS entry_date, ar.version,
            ar.source_flag AS source, NULL::text AS manual_reason,
            ar.payable_seconds, ar.billable, ar.cost_charged_to_department_id,
            ec.id AS employment_contract_id, ec.billing_rate::text AS employment_billing_rate,
            COALESCE(ar.work_package_id, ec.work_package_id) AS work_package_id,
            cc.id AS commercial_contract_id, cc.price_list_id AS price_list_id,
            CASE
              WHEN ec.billing_title_id IS NOT NULL THEN ec.billing_title_id
              -- Phase-1 FR-BIL-1: a job title is a billing title only when flagged so.
              WHEN billing_job_title.is_billing_title THEN ec.job_title_id
              ELSE NULL
            END AS billing_title_id,
            ec.grade_id, cc.billing_class_multipliers,
            ar.person_id, ar.site_id, ar.department_id, cc.client_id,
            cc.bills_rest_pay, cc.currency AS contract_currency
       FROM attendance_record ar
       JOIN employment_contract ec ON ec.id = ar.employment_contract_id
       JOIN job_title billing_job_title ON billing_job_title.id = ec.job_title_id
       JOIN work_package wp ON wp.id = COALESCE(ar.work_package_id, ec.work_package_id)
       JOIN commercial_contract cc ON cc.id = wp.commercial_contract_id
      WHERE ar.id = $1 AND ar.legal_entity_id = $2`,
    [line.attendance_record_id, entityId],
  )
  const candidate = rows[0]
  if (!candidate) throw new NotFoundException('attendance record for billing line not found')
  const classificationResult = await tx.query<Record<string, unknown>>(
    `SELECT id, legal_entity_id, attendance_record_id, employment_contract_id, person_id,
            entry_date::text AS entry_date, source_code, face, actual_seconds, regular_seconds,
            overtime_seconds, overtime_holiday_seconds, held_overtime_seconds, rule_set_id,
            rule_set_version, trace_id, superseded_at, computed_at
       FROM billing_classification
      WHERE id = $1 AND legal_entity_id = $2`,
    [line.billing_classification_id, entityId],
  )
  const rawClassification = classificationResult.rows[0]
  if (!rawClassification) throw new NotFoundException('billing classification not found')
  const toInstant = (value: unknown): string | null =>
    value === null || value === undefined
      ? null
      : value instanceof Date
        ? value.toISOString()
        : String(value)
  const classification = billingClassificationRowSchema.parse({
    ...rawClassification,
    superseded_at: toInstant(rawClassification.superseded_at),
    computed_at: toInstant(rawClassification.computed_at),
  })
  return { candidate, classification, contractPriceListId: candidate.price_list_id }
}

async function loadBillableDecisions(
  tx: Tx,
  entityId: string,
  attendanceRecordId: string,
): Promise<Map<string, { billable: boolean; costChargedToDepartmentId: string | null | undefined }>> {
  const { rows } = await tx.query<{ subject_ref: unknown; applied_value: unknown }>(
    `SELECT subject_ref, applied_value
       FROM "override"
      WHERE legal_entity_id = $1
        AND status = 'applied'
        AND subject_ref->>'attendance_record_id' = $2
        AND applied_value ? 'billable'
      ORDER BY applied_at DESC, id DESC`,
    [entityId, attendanceRecordId],
  )
  const decisions = new Map<string, { billable: boolean; costChargedToDepartmentId: string | null | undefined }>()
  for (const row of rows) {
    const subject = (row.subject_ref ?? {}) as Record<string, unknown>
    const applied = (row.applied_value ?? {}) as Record<string, unknown>
    if (typeof applied.billable !== 'boolean') continue
    const hourClass = String(subject.hour_class ?? applied.hour_class ?? '*')
    if (decisions.has(hourClass)) continue
    decisions.set(hourClass, {
      billable: applied.billable,
      costChargedToDepartmentId: Object.prototype.hasOwnProperty.call(applied, 'cost_charged_to_department_id')
        ? applied.cost_charged_to_department_id === null
          ? null
          : String(applied.cost_charged_to_department_id)
        : undefined,
    })
  }
  return decisions
}

async function setTitleOverride(
  lineId: string,
  input: BillingLineSetTitleOverrideRequest,
  ctx: BillingWriteContext,
): Promise<BillingLineRow> {
  return withTransaction(async (tx) => {
    const entityId = await entityFromWrite(tx, ctx)
    const beforeForLock = await loadWriteLine(tx, entityId, lineId, false)
    await lockBillingContractPeriod(
      tx,
      entityId,
      String(beforeForLock.commercial_contract_id),
      String(beforeForLock.period_of_work).trim(),
    )
    const before = await loadWriteLine(tx, entityId, lineId)
    if (before.status !== 'draft' && before.status !== 'held') {
      throw new UseCorrection({ billingLineId: lineId, status: String(before.status) })
    }
    if (before.source_kind !== 'attendance' || !before.billing_classification_id) {
      throw new NotFoundException('title override requires an attendance billing line')
    }
    const recordLinesResult = await tx.query<Record<string, unknown>>(
      `${LINE_SELECT}
       FROM billing_line bl
      WHERE bl.legal_entity_id = $1
        AND bl.attendance_record_id = $2
        AND bl.adjusts_billing_line_id IS NULL
        AND bl.status IN ('draft', 'held')
      ORDER BY bl.hour_class, bl.id
      FOR UPDATE`,
      [entityId, before.attendance_record_id],
    )
    const recordLines = recordLinesResult.rows
    const invoiced = await tx.query<{ id: string }>(
      `SELECT id
         FROM billing_line
        WHERE legal_entity_id = $1
          AND attendance_record_id = $2
          AND adjusts_billing_line_id IS NULL
          AND status = 'invoiced'
        LIMIT 1`,
      [entityId, before.attendance_record_id],
    )
    if (invoiced.rows[0]) {
      throw new UseCorrection({ billingLineId: lineId, status: 'invoiced' })
    }
    if (recordLines.length === 0) {
      throw new NotFoundException('no live draft or held lines for attendance record')
    }
    const billableDecisions = await loadBillableDecisions(
      tx,
      entityId,
      String(before.attendance_record_id),
    )
    const midnightChoice = await tx.query<{ id: string }>(
      `SELECT id
         FROM review_queue_item
        WHERE legal_entity_id = $1
          AND kind = 'midnight_ph_choice'
          AND status NOT IN ('resolved', 'void')
          AND subject_ref->>'attendance_record_id' = $2
        LIMIT 1`,
      [entityId, before.attendance_record_id],
    )
    const segmentConflict = await tx.query<{ id: string; entry_date: string }>(
      `SELECT rqi.id, ar.entry_date::text AS entry_date
         FROM review_queue_item rqi
         JOIN attendance_record ar
           ON ar.id = $2
          AND ar.person_id = rqi.person_id
          AND ar.entry_date = (rqi.subject_ref->>'entry_date')::date
        WHERE rqi.legal_entity_id = $1
          AND rqi.kind = 'segment_conflict'
          AND rqi.status NOT IN ('resolved', 'void')
        LIMIT 1`,
      [entityId, before.attendance_record_id],
    )
    const context = await loadOverrideContext(tx, entityId, before)
    const latestUnauthorisedOvertimeReview = (
      await loadLatestUnauthorisedOvertimeReviews(
        entityId,
        [context.candidate.id],
        tx,
      )
    ).get(context.candidate.id)
    // PD-673 R7 — same carve-out as the run, for the same reason: this reprice is a fresh
    // decision about money, so it re-reads live rather than inheriting the run's snapshot, and a
    // fixed-pay exempt contract is never frozen by a conflict. The predicate is DATED (WS-X1), so
    // it is asked about the conflicted day and not about the record or the month.
    const conflictHolds =
      segmentConflict.rows[0] !== undefined &&
      !(await isFixedPayExempt(
        String(context.candidate.employment_contract_id),
        segmentConflict.rows[0].entry_date,
      ))
    const payrollRead = createCurrentPayrollPeriodRead(tx)
    const pricingContext: LinePricerContext = {
      commercialContractId: context.candidate.commercial_contract_id,
      personId: context.candidate.person_id,
      employmentContractId: context.candidate.employment_contract_id,
      billingTitleId: input.billing_title_id,
      gradeId: context.candidate.grade_id,
      workPackageId: context.candidate.work_package_id,
      departmentId: context.candidate.department_id,
      periodOfWork: String(before.period_of_work).trim(),
      priceListId: context.contractPriceListId,
      billingTitleOverrideId: input.billing_title_id,
      billingTitleOverrideReason: `${input.evidence_key}: ${input.note ?? input.reason_code_id}`,
      acceptedUnauthorisedOvertimeItemId: acceptedUnauthorisedOvertimeItemId(
        latestUnauthorisedOvertimeReview,
      ),
    }
    const drafts = await createLinePricer().price(context.classification, pricingContext)
    const usedDrafts = new Set<number>()
    const replacements = recordLines.map((oldLine) => {
      const sameStateIndex = drafts.findIndex((draft, index) =>
        !usedDrafts.has(index)
        && draft.hour_class === oldLine.hour_class
        && (draft.hold_reason !== null) === (oldLine.hold_reason !== null),
      )
      const draftIndex = sameStateIndex >= 0
        ? sameStateIndex
        : drafts.findIndex((draft, index) => !usedDrafts.has(index) && draft.hour_class === oldLine.hour_class)
      if (draftIndex < 0) throw new NotFoundException('title override could not reprice the attendance record')
      usedDrafts.add(draftIndex)
      const replacement = { ...drafts[draftIndex]! }
      const decision = billableDecisions.get(String(oldLine.hour_class)) ?? billableDecisions.get('*')
      replacement.billable = replacement.status === 'held' ? false : decision?.billable ?? replacement.billable
      // PD-673 §15.4 — an open conflict freezes this reprice the same way it froze the run, and
      // for the same reason: the override may change WHICH title prices the line, but it cannot
      // settle WHOSE hours they are, so repricing a contested day would produce a number nobody
      // has agreed to. `hold_reason === null` keeps an existing `no_rate` reason intact.
      if (conflictHolds && replacement.hold_reason === null) {
        replacement.hold_reason = 'segment_conflict'
        replacement.status = 'held'
        replacement.billable = false
        replacement.trace_steps = [
          ...replacement.trace_steps,
          {
            kind: 'parameter',
            label: 'segment conflict pending',
            from: 'review_queue_item:segment_conflict',
            value: 'false',
            unit: 'boolean',
          },
        ]
      }
      if (midnightChoice.rows[0] && replacement.hold_reason === null) {
        replacement.hold_reason = 'midnight_choice_pending'
        replacement.status = 'held'
        replacement.billable = false
        replacement.trace_steps = [
          ...replacement.trace_steps,
          {
            kind: 'parameter',
            label: 'midnight PH choice pending',
            from: 'review_queue_item:midnight_ph_choice',
            value: 'false',
            unit: 'boolean',
          },
        ]
      }
      return { oldLine, replacement }
    })
    let moneyEffect = new Dec(0)
    let hasMoneyEffect = false
    for (const { oldLine, replacement } of replacements) {
      if (oldLine.amount !== null && replacement.amount !== null) {
        moneyEffect = moneyEffect.add(new Dec(String(replacement.amount)).sub(new Dec(String(oldLine.amount))))
        hasMoneyEffect = true
      }
    }
    const override = await createOverrideService().propose({
      subjectRef: {
        attendance_record_id: String(before.attendance_record_id),
        billing_line_id: lineId,
        billing_title_id: input.billing_title_id,
      },
      computedValue: {
        billing_title_id: before.billing_title_id,
        line_ids: recordLines.map((line) => line.id),
      },
      appliedValue: {
        billing_title_id: input.billing_title_id,
        evidence_key: input.evidence_key,
        note: input.note,
        line_ids: recordLines.map((line) => line.id),
      },
      moneyEffect: hasMoneyEffect ? moneyEffect.toString() : null,
      reasonCodeId: input.reason_code_id,
      note: input.note ?? input.evidence_key,
      proposedBy: ctx.actorId,
      legalEntityId: entityId,
    })
    await createOverrideService().approve(override.id, ctx.actorId, reasonFor(input))
    await createOverrideService().apply(override.id, ctx.actorId)

    const voided = await tx.query<{ id: string }>(
      `UPDATE billing_line SET status = 'void'
       WHERE legal_entity_id = $1
         AND attendance_record_id = $2
         AND adjusts_billing_line_id IS NULL
         AND status IN ('draft', 'held')
       RETURNING id`,
      [entityId, before.attendance_record_id],
    )
    await resolveBillingNoRateItems(tx, entityId, voided.rows.map((row) => row.id), ctx)
    const traceId = newTraceId()
    const newLines: Record<string, unknown>[] = []
    const traceSteps: import('@tajwal/contracts').ResolutionTraceStep[] = []
    for (const { oldLine, replacement } of replacements) {
      const newLine = await insertBillingLine(
        tx,
        entityId,
        String(before.run_id),
        traceId,
        context.candidate,
        replacement,
        `${input.evidence_key}: ${input.note ?? input.reason_code_id}`,
        null,
        oldLine.cost_charged_to_department_id === null
          ? billableDecisions.get(String(oldLine.hour_class))?.costChargedToDepartmentId ?? null
          : billableDecisions.get(String(oldLine.hour_class))?.costChargedToDepartmentId
            ?? String(oldLine.cost_charged_to_department_id),
      )
      newLines.push(newLine)
      traceSteps.push(
        {
          kind: 'formula',
          label: 'billing price',
          from: replacement.price_list_item_id ?? replacement.rate_source ?? 'held',
          value: JSON.stringify({
            hour_class: replacement.hour_class,
            unit_rate: replacement.unit_rate,
            amount: replacement.amount,
          }),
          unit: 'money',
        },
        ...replacement.trace_steps,
        await payrollTraceStep(payrollRead, context.candidate, replacement.hour_class),
      )
    }
    await insertTrace(
      tx,
      traceId,
      { attendance_record_id: String(before.attendance_record_id), billing_line_id: String(newLines[0]?.id ?? '') },
      { line_ids: newLines.map((line) => String(line.id)) },
      traceSteps,
      context.classification.rule_set_id ?? 'billing',
      context.classification.rule_set_version ?? 1,
    )
    await createAuditWriter().write({
      actorId: ctx.actorId,
      legalEntityId: entityId,
      actorRole: ctx.actorRole,
      realm: ctx.realm,
      entityType: 'billing_line',
      entityId: lineId,
      action: 'update',
      before,
      after: newLines[0] ?? null,
      reason: reasonFor(input),
      reasonCodeId: input.reason_code_id,
      ip: ctx.ip ?? null,
      station: ctx.station ?? null,
      requestId: ctx.requestId,
    })
    const returnedLine = newLines.find((line) => String(line.id) === lineId) ?? newLines[0]
    if (!returnedLine) throw new NotFoundException('title override did not create a billing line')
    return mapBillingLine(returnedLine)
  })
}

export function createBillingLineService(): BillingLineService {
  return {
    list: listFromScope,
    async get(ctx, lineId): Promise<BillingLineResponse> {
      const line = await loadLine(ctx, lineId)
      const trace = await traceFor(ctx, String(line.trace_id))
      return { line, trace: trace.steps }
    },
    trace: traceFor,
    setBillable,
    setTitleOverride,
  }
}
