import { NotFoundException } from '@nestjs/common'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  type DailySheetReadinessBlocker,
  type DailySheetReadinessQuery,
  type DailySheetReadinessResponse,
} from '@tajwal/contracts'
import type { ScopeContext } from '../../kernel/iam/index.js'
import { scoped } from '../../kernel/iam/index.js'
import { inTransaction, type Tx } from '../../platform/db/tx.js'
import { readPresenceHoldingItems } from './facts/day-facts.js'
import {
  legalEntityGateScope,
  readUnassessedDayGaps,
} from './facts/unassessed-day-gaps.js'

type Runner = Pick<Tx, 'query'>

type SheetDay = {
  departmentId: string
  siteId: string
  date: string
  legalEntityId: string
}

type ContractEmployee = {
  id: string
  person_id: string
  display_name: string | null
  employee_number: string | null
}

type ReviewQueueRow = {
  id: string
  kind: string
  person_id: string
  employment_contract_id: string | null
  display_name: string | null
  employee_number: string | null
}

export const DAILY_SHEET_READINESS_QUEUE_KINDS = [
  'over_20h_span',
  'over_24h_person_day',
  'segment_conflict',
  'cross_contract_overlap',
  'geographic_implausibility',
  'sync_conflict',
  'stale_reference_disagreement',
  'midnight_ph_choice',
  'unauthorised_overtime',
] as const

export function classificationReadinessKind(input: {
  gap: 'missing' | 'stale'
  halt: Record<string, unknown> | null
  latest_run_status?: 'running' | 'complete' | 'failed' | null
  latest_request_status?: 'pending' | 'running' | 'complete' | 'failed' | null
}): DailySheetReadinessBlocker['kind'] {
  if (input.latest_request_status === 'running' || input.latest_run_status === 'running') {
    return 'classification_in_progress'
  }
  if (input.halt !== null || input.latest_run_status === 'failed') return 'classification_failed'
  return input.gap === 'stale' ? 'classification_stale' : 'classification_missing'
}

function href(path: string, params: Record<string, string>): string {
  return `${path}?${new URLSearchParams(params).toString()}`
}

function makeBlocker(
  input: {
    kind: DailySheetReadinessBlocker['kind']
    employee: ContractEmployee
    date: string
    description: string
    label: string
    path: string
    params: Record<string, string>
    reviewQueueItemId?: string | null
  },
): DailySheetReadinessBlocker {
  return {
    kind: input.kind,
    employee: {
      id: input.employee.person_id,
      employment_contract_id: input.employee.id,
      display_name: input.employee.display_name ?? 'اسم العامل غير متاح',
      employee_number: input.employee.employee_number,
    },
    day: input.date,
    description: input.description,
    resolution: { label: input.label, href: href(input.path, input.params) },
    review_queue_item_id: input.reviewQueueItemId ?? null,
  }
}

function t2Params(siteId: string, departmentId: string, date: string, employeeId: string): Record<string, string> {
  return { site: siteId, department: departmentId, date, person: employeeId }
}

function queueDescription(kind: string): string | null {
  switch (kind) {
    case 'over_20h_span': return 'امتداد بصمة يتجاوز 20 ساعة وينتظر إصلاح الزوج أو حسمه.'
    case 'over_24h_person_day': return 'إجمالي دوام العامل تجاوز 24 ساعة في اليوم ويحتاج مراجعة حرجة قبل الإرسال.'
    case 'segment_conflict': return 'فترة حضور تتعارض مع فترة معتمدة أخرى وينتظر التعارض قرارًا.'
    case 'cross_contract_overlap': return 'تداخل حضور العامل بين عقدين في اليوم نفسه ينتظر المراجعة.'
    case 'geographic_implausibility': return 'تسلسل البصمات لا يتفق مع زمن الانتقال المتوقع وينتظر المراجعة.'
    case 'sync_conflict': return 'يوجد تعديل حضور من المزامنة لم يُطبّق بسبب تعارض مع السجل الحالي.'
    case 'stale_reference_disagreement': return 'سُجّل الحضور اعتمادًا على بيانات مرجعية قديمة وتنتظر الحالة الحسم.'
    case 'midnight_ph_choice': return 'لم يُحسم توزيع الساعات التي تعبر منتصف الليل أو العطلة الرسمية.'
    case 'unauthorised_overtime': return 'الساعات الإضافية تنتظر قرار التفويض أو حسم عدم التفويض.'
    default: return null
  }
}

function queueResolution(
  kind: string,
  queueId: string,
  departmentId: string,
  date: string,
  employeeId: string,
  contractId: string | null,
): { label: string; path: string; params: Record<string, string> } {
  if (kind === 'unauthorised_overtime') {
    return {
      label: 'فتح قرار الإضافي',
      path: '/attendance/queues',
      params: { item: queueId },
    }
  }
  if (kind === 'over_20h_span' || kind === 'geographic_implausibility') {
    return {
      label: 'فحص البصمة والزوج',
      path: '/attendance/punch-inspector',
      params: { date, person: employeeId },
    }
  }
  if (kind === 'classification_missing' || kind === 'classification_stale' || kind === 'classification_failed') {
    return {
      label: 'فتح سجل العامل لهذا الشهر',
      path: '/attendance/employee-month',
      params: { person: employeeId, period: date.slice(0, 7) },
    }
  }
  if (kind === 'sync_conflict' || kind === 'stale_reference_disagreement') {
    return {
      label: 'فتح بند المراجعة',
      path: '/attendance/queues',
      params: { item: queueId },
    }
  }
  return {
    label: 'فتح بند المراجعة',
    path: '/attendance/queues',
    params: { item: queueId, department: departmentId, date, contract: contractId ?? '' },
  }
}

function employeeFor(
  contract: ContractEmployee | undefined,
  fallback: { person_id: string; employment_contract_id?: string | null; display_name?: string | null; employee_number?: string | null },
): ContractEmployee {
  return contract ?? {
    id: fallback.employment_contract_id ?? fallback.person_id,
    person_id: fallback.person_id,
    display_name: fallback.display_name ?? null,
    employee_number: fallback.employee_number ?? null,
  }
}

/**
 * Compute one department-day from the current database snapshot. All sources below are
 * decision-bearing attendance facts; general queue volume and period-only alerts are not
 * used as a proxy for readiness.
 */
export async function computeDailySheetReadiness(
  tx: Runner,
  sheet: SheetDay,
): Promise<DailySheetReadinessResponse> {
  const { rows: contractRows } = await tx.query<{
    id: string
    person_id: string
    display_name: string | null
    employee_number: string | null
  }>(
    `SELECT ec.id, ec.person_id, p.name_ar AS display_name,
            p.master_job_number AS employee_number
       FROM employment_contract ec
       JOIN person p ON p.id = ec.person_id
      WHERE ec.legal_entity_id = $1
        AND ec.effective_from <= $3::date
        AND (ec.effective_to IS NULL OR ec.effective_to > $3::date)
        AND (
          ec.department_id = $2
          OR EXISTS (
            SELECT 1 FROM attendance_record scoped_record
             WHERE scoped_record.legal_entity_id = ec.legal_entity_id
               AND scoped_record.employment_contract_id = ec.id
               AND scoped_record.department_id = $2
               AND scoped_record.entry_date = $3::date
               AND NOT scoped_record.voided_by_reattribution
          )
        )
      ORDER BY p.name_ar, ec.id`,
    [sheet.legalEntityId, sheet.departmentId, sheet.date],
  )
  const contractEmployees = contractRows.map((row) => ({
    id: row.id,
    person_id: row.person_id,
    display_name: row.display_name,
    employee_number: row.employee_number,
  }))
  const employeeByPerson = new Map<string, ContractEmployee>()
  const employeeByContract = new Map<string, ContractEmployee>()
  for (const employee of contractEmployees) {
    employeeByPerson.set(employee.person_id, employee)
    employeeByContract.set(employee.id, employee)
  }
  const contractIds = contractEmployees.map((employee) => employee.id)
  const blockers: DailySheetReadinessBlocker[] = []

  const { rows: outOfRosterRows } = contractIds.length === 0
    ? { rows: [] as Array<{
        employment_contract_id: string
        person_id: string
        display_name: string | null
        employee_number: string | null
      }> }
    : await tx.query<{
        employment_contract_id: string
        person_id: string
        display_name: string | null
        employee_number: string | null
      }>(
        `SELECT DISTINCT ar.employment_contract_id, ar.person_id,
                p.name_ar AS display_name, p.master_job_number AS employee_number
           FROM attendance_record ar
           JOIN person p ON p.id = ar.person_id
          WHERE ar.legal_entity_id = $1
            AND ar.employment_contract_id = ANY($2::text[])
            AND ar.entry_date = $3::date
            AND ar.department_id = $4
            AND NOT ar.voided_by_reattribution
            AND ar.out_of_roster = true
            AND ar.out_of_roster_accepted_at IS NULL`,
        [sheet.legalEntityId, contractIds, sheet.date, sheet.departmentId],
      )
  for (const row of outOfRosterRows) {
    const employee = employeeFor(employeeByContract.get(row.employment_contract_id), row)
    blockers.push(makeBlocker({
      kind: 'out_of_roster_not_accepted',
      employee,
      date: sheet.date,
      description: 'سُجّل حضور خارج جدول العامل ولم يُقبل بعد.',
      label: 'فتح خلية الحضور',
      path: '/attendance/daily-sheet',
      params: t2Params(sheet.siteId, sheet.departmentId, sheet.date, employee.person_id),
    }))
  }

  const gaps = await readUnassessedDayGaps(
    tx,
    legalEntityGateScope(sheet.legalEntityId, sheet.date),
    {
      legalEntityId: sheet.legalEntityId,
      contractIds,
      from: sheet.date,
      to: sheet.date,
    },
  )
  for (const gap of gaps) {
    const employee = employeeByContract.get(gap.employment_contract_id)
    if (!employee) continue
    blockers.push(makeBlocker({
      kind: 'manual_attendance_missing',
      employee: { ...employee, display_name: gap.person_name_ar ?? employee.display_name, employee_number: gap.job_no ?? employee.employee_number },
      date: gap.date,
      description: gap.hasHold
        ? 'يوم العمل ما زال ينتظر حسم مراجعة الحضور.'
        : 'لا يوجد سجل حضور أو قرار يومي لهذا اليوم الذي يتطلب الحضور.',
      label: 'إكمال يوم العامل في T-2',
      path: '/attendance/daily-sheet',
      params: t2Params(sheet.siteId, sheet.departmentId, gap.date, employee.person_id),
    }))
  }

  const personIds = [...employeeByPerson.keys()]
  const presenceItems = await readPresenceHoldingItems(tx, personIds, sheet.date, sheet.date)
  const presenceDescriptions: Record<string, string> = {
    unpaired_punch: 'بصمة تنتظر العثور على الزوج أو حسم طريقة ربطها.',
    orphan_out: 'بصمة خروج بلا بصمة دخول تقابلها.',
    punch_state_breach: 'تتابع حالات البصمة غير صحيح وينتظر التصحيح.',
    attribution_ambiguous: 'لم يُحسم العقد أو القسم الذي تنتمي إليه فترات هذا اليوم.',
  }
  for (const item of presenceItems) {
    const employee = employeeByPerson.get(item.person_id)
    const description = presenceDescriptions[item.kind]
    if (!employee || !description) continue
    blockers.push(makeBlocker({
      kind: item.kind as DailySheetReadinessBlocker['kind'],
      employee,
      date: item.date,
      description,
      label: 'فتح بند المراجعة',
      path: '/attendance/queues',
      params: { item: item.id },
      reviewQueueItemId: item.id,
    }))
  }

  const { rows: queueRows } = personIds.length === 0
    ? { rows: [] as ReviewQueueRow[] }
    : await tx.query<ReviewQueueRow>(
        `SELECT q.id, q.kind,
                COALESCE(q.person_id, ar.person_id, pe.person_id, pp.person_id,
                         NULLIF(q.subject_ref ->> 'person_id', ''), ec.person_id) AS person_id,
                COALESCE(ar.employment_contract_id, pp.employment_contract_id,
                         NULLIF(q.subject_ref ->> 'employment_contract_id', ''),
                         NULLIF(q.evidence ->> 'employment_contract_id', '')) AS employment_contract_id,
                p.name_ar AS display_name, p.master_job_number AS employee_number
           FROM review_queue_item q
           LEFT JOIN attendance_record ar
             ON ar.id = COALESCE(q.subject_ref ->> 'attendance_record_id', q.evidence ->> 'attendance_record_id')
            AND ar.legal_entity_id = q.legal_entity_id
           LEFT JOIN punch_event pe
             ON pe.id = q.subject_ref ->> 'punch_event_id'
            AND pe.legal_entity_id = q.legal_entity_id
           LEFT JOIN punch_pair pp
             ON pp.id = q.subject_ref ->> 'punch_pair_id'
            AND pp.legal_entity_id = q.legal_entity_id
           LEFT JOIN employment_contract ec
             ON ec.id = NULLIF(q.subject_ref ->> 'employment_contract_id', '')
            AND ec.legal_entity_id = q.legal_entity_id
           LEFT JOIN person p
             ON p.id = COALESCE(q.person_id, ar.person_id, pe.person_id, pp.person_id,
                                NULLIF(q.subject_ref ->> 'person_id', ''), ec.person_id)
          WHERE q.legal_entity_id = $1
            AND q.kind = ANY($2::text[])
            AND q.status <> 'resolved'
            AND COALESCE(ar.entry_date, pe.entry_date_provisional, pp.entry_date,
                         NULLIF(q.subject_ref ->> 'entry_date', '')::date,
                         NULLIF(q.evidence ->> 'entry_date', '')::date) = $3::date
            AND (q.department_id = $4 OR
                 COALESCE(q.person_id, ar.person_id, pe.person_id, pp.person_id,
                          NULLIF(q.subject_ref ->> 'person_id', ''), ec.person_id) = ANY($5::text[]))
            -- A T-6 replacement may pre-date the queue-resolution fix. Keep its old alert
            -- from blocking the sheet only when the active end of that replacement chain is
            -- within the alert's own threshold (legacy rows default to 20 hours). A still-long
            -- replacement, a missing successor, or a broken chain remains a real blocker.
            AND NOT (
              q.kind = 'over_20h_span'
              AND pp.superseded_by_pair_id IS NOT NULL
              AND EXISTS (
                WITH RECURSIVE replacement_chain AS (
                  SELECT next_pair.id::text AS id,
                         next_pair.superseded_by_pair_id::text AS superseded_by_pair_id,
                         next_pair.duration_seconds,
                         ARRAY[next_pair.id::text] AS visited
                    FROM punch_pair next_pair
                   WHERE next_pair.id = pp.superseded_by_pair_id
                     AND next_pair.legal_entity_id = q.legal_entity_id
                  UNION ALL
                  SELECT next_pair.id::text, next_pair.superseded_by_pair_id::text,
                         next_pair.duration_seconds, chain.visited || next_pair.id::text
                    FROM punch_pair next_pair
                    JOIN replacement_chain chain
                      ON next_pair.id::text = chain.superseded_by_pair_id
                   WHERE next_pair.legal_entity_id = q.legal_entity_id
                     AND NOT next_pair.id::text = ANY(chain.visited)
                )
                SELECT 1
                  FROM replacement_chain terminal
                 WHERE terminal.superseded_by_pair_id IS NULL
                   AND terminal.duration_seconds <=
                       COALESCE(NULLIF(q.evidence ->> 'max_span_hours', '')::integer, 20) * 3600
              )
            )
          ORDER BY q.kind, q.id`,
        [sheet.legalEntityId, [...DAILY_SHEET_READINESS_QUEUE_KINDS], sheet.date, sheet.departmentId, personIds],
      )
  for (const row of queueRows) {
    const description = queueDescription(row.kind)
    if (!description) continue
    const fallback = {
      person_id: row.person_id,
      employment_contract_id: row.employment_contract_id,
      display_name: row.display_name,
      employee_number: row.employee_number,
    }
    if (!row.person_id) continue
    const employee = employeeFor(employeeByPerson.get(row.person_id), fallback)
    const target = queueResolution(
      row.kind,
      row.id,
      sheet.departmentId,
      sheet.date,
      employee.person_id,
      row.employment_contract_id,
    )
    blockers.push(makeBlocker({
      kind: row.kind as DailySheetReadinessBlocker['kind'],
      employee,
      date: sheet.date,
      description,
      label: target.label,
      path: target.path,
      params: target.params,
      reviewQueueItemId: row.id,
    }))
  }

  // Do not rely only on coverage gaps here: a running classification can change
  // decision-bearing queue items even when this record's coverage hash is still fresh.
  const inProgressRows = contractIds.length === 0
    ? { rows: [] as Array<{ employment_contract_id: string }> }
    : await tx.query<{ employment_contract_id: string }>(
        `SELECT DISTINCT ON (ec.id) ec.id AS employment_contract_id
           FROM classification_request cr
           JOIN employment_contract ec
             ON ec.legal_entity_id = cr.legal_entity_id
            AND ec.id = ANY($2::text[])
            AND ec.effective_from <= $4::date
            AND (ec.effective_to IS NULL OR ec.effective_to > $4::date)
          WHERE cr.legal_entity_id = $1
            AND cr.period = to_char($4::date, 'YYYY-MM')
            AND cr.status = 'running'
            AND (
              (cr.scope_kind = 'contract' AND cr.scope_ref = ec.id)
              OR EXISTS (
                SELECT 1
                  FROM attendance_record ar
                 WHERE ar.legal_entity_id = cr.legal_entity_id
                   AND ar.employment_contract_id = ec.id
                   AND ar.entry_date = $4::date
                   AND NOT ar.voided_by_reattribution
                   AND (ar.department_id = $3 OR ec.department_id = $3)
                   AND (
                     (cr.scope_kind = 'legal_entity' AND cr.scope_ref = cr.legal_entity_id)
                     OR (cr.scope_kind = 'department' AND cr.scope_ref = ar.department_id)
                     OR (cr.scope_kind = 'site' AND cr.scope_ref = ar.site_id)
                     OR (cr.scope_kind = 'person' AND cr.scope_ref = ar.person_id)
                     OR (cr.scope_kind = 'contract' AND cr.scope_ref = ar.employment_contract_id)
                     OR (cr.scope_kind = 'record' AND cr.scope_ref = ar.id)
                   )
              )
            )
          ORDER BY ec.id, cr.requested_at DESC, cr.id DESC`,
        [sheet.legalEntityId, contractIds, sheet.departmentId, sheet.date],
      )
  const inProgressContractIds = new Set<string>()
  for (const row of inProgressRows.rows) {
    const employee = employeeByContract.get(row.employment_contract_id)
    if (!employee) continue
    inProgressContractIds.add(row.employment_contract_id)
    blockers.push(makeBlocker({
      kind: 'classification_in_progress',
      employee,
      date: sheet.date,
      description: 'يجري تصنيف الحضور لهذا العامل؛ لا يمكن إرسال كشف الدوام قبل اكتمال المعالجة.',
      label: 'فتح سجل العامل لهذا الشهر',
      path: '/attendance/employee-month',
      params: { person: employee.person_id, period: sheet.date.slice(0, 7) },
    }))
  }

  const { rows: classificationRows } = contractIds.length === 0
    ? { rows: [] as Array<{
      employment_contract_id: string
      gap: 'missing' | 'stale'
      halt: Record<string, unknown> | null
      latest_run_status: 'running' | 'complete' | 'failed' | null
      latest_request_status: 'pending' | 'running' | 'complete' | 'failed' | null
    }> }
    : await tx.query<{
        attendance_record_id: string
        employment_contract_id: string
        gap: 'missing' | 'stale'
        halt: Record<string, unknown> | null
        latest_run_status: 'running' | 'complete' | 'failed' | null
        latest_request_status: 'pending' | 'running' | 'complete' | 'failed' | null
      }>(
        `SELECT gap.attendance_record_id, gap.employment_contract_id, gap.gap, gap.halt,
                latest_run.status AS latest_run_status, latest_request.status AS latest_request_status
           FROM classification_coverage_gaps($1::text[], $2::date, $2::date) gap
           JOIN attendance_record ar
             ON ar.id = gap.attendance_record_id
            AND ar.legal_entity_id = $3
            AND ar.employment_contract_id = ANY($1::text[])
            AND ar.entry_date = $2::date
            AND ar.department_id = $4
            AND NOT ar.voided_by_reattribution
           LEFT JOIN LATERAL (
             SELECT cr.status
               FROM classification_run cr
              WHERE cr.legal_entity_id = ar.legal_entity_id
                AND cr.period = to_char(ar.entry_date, 'YYYY-MM')
                AND (cr.selection_contract_ids IS NULL
                  OR ar.employment_contract_id = ANY(cr.selection_contract_ids))
                AND (
                  (cr.scope_kind = 'legal_entity' AND cr.scope_ref = ar.legal_entity_id)
                  OR (cr.scope_kind = 'department' AND cr.scope_ref = ar.department_id)
                  OR (cr.scope_kind = 'site' AND cr.scope_ref = ar.site_id)
                  OR (cr.scope_kind = 'person' AND cr.scope_ref = ar.person_id)
                  OR (cr.scope_kind = 'contract' AND cr.scope_ref = ar.employment_contract_id)
                  OR (cr.scope_kind = 'record' AND cr.scope_ref = ar.id)
                )
              ORDER BY cr.started_at DESC, cr.id DESC
              LIMIT 1
           ) latest_run ON true
           LEFT JOIN LATERAL (
             SELECT cr.status
               FROM classification_request cr
              WHERE cr.legal_entity_id = ar.legal_entity_id
                AND cr.period = to_char(ar.entry_date, 'YYYY-MM')
                AND (
                  (cr.scope_kind = 'legal_entity' AND cr.scope_ref = ar.legal_entity_id)
                  OR (cr.scope_kind = 'department' AND cr.scope_ref = ar.department_id)
                  OR (cr.scope_kind = 'site' AND cr.scope_ref = ar.site_id)
                  OR (cr.scope_kind = 'person' AND cr.scope_ref = ar.person_id)
                  OR (cr.scope_kind = 'contract' AND cr.scope_ref = ar.employment_contract_id)
                  OR (cr.scope_kind = 'record' AND cr.scope_ref = ar.id)
                )
              ORDER BY cr.requested_at DESC, cr.id DESC
              LIMIT 1
           ) latest_request ON true
          ORDER BY gap.employment_contract_id, gap.attendance_record_id`,
        [contractIds, sheet.date, sheet.legalEntityId, sheet.departmentId],
      )
  for (const row of classificationRows) {
    const employee = employeeByContract.get(row.employment_contract_id)
    if (!employee) continue
    const kind = classificationReadinessKind(row)
    if (kind === 'classification_in_progress' && inProgressContractIds.has(row.employment_contract_id)) continue
    if (kind === 'classification_in_progress') inProgressContractIds.add(row.employment_contract_id)
    const failed = kind === 'classification_failed'
    const inProgress = kind === 'classification_in_progress'
    blockers.push(makeBlocker({
      kind,
      employee,
      date: sheet.date,
      description: inProgress
        ? 'يجري تصنيف الحضور لهذا العامل؛ لا يمكن إرسال كشف الدوام قبل اكتمال المعالجة.'
        : failed
        ? 'تعذّر تصنيف سجل الحضور لهذا اليوم.'
        : row.latest_request_status === 'pending' || row.latest_request_status === 'running' || row.latest_run_status === 'running'
          ? 'يجري تحديث تصنيف الحضور لهذا اليوم؛ أعد التحقق بعد اكتمال المعالجة.'
        : row.gap === 'stale'
          ? 'تصنيف الحضور أقدم من السجل الحالي ويجب تحديثه.'
          : 'لم يُنشأ تصنيف لسجل الحضور في هذا اليوم.',
      label: 'فتح سجل العامل لهذا الشهر',
      path: '/attendance/employee-month',
      params: { person: employee.person_id, period: sheet.date.slice(0, 7) },
    }))
  }

  blockers.sort((a, b) =>
    a.employee.display_name.localeCompare(b.employee.display_name, 'ar') ||
    a.kind.localeCompare(b.kind) ||
    (a.review_queue_item_id ?? '').localeCompare(b.review_queue_item_id ?? ''),
  )
  return {
    department_id: sheet.departmentId,
    date: sheet.date,
    ready: blockers.length === 0,
    blockers,
    checked_at: new Date().toISOString(),
  }
}

export async function readDailySheetReadiness(
  scope: ScopeContext,
  query: DailySheetReadinessQuery,
): Promise<DailySheetReadinessResponse> {
  return inTransaction(async (tx) => {
    const departmentQuery = scoped(
      {
        text: 'SELECT id, site_id, legal_entity_id FROM department d WHERE d.id = $1',
        values: [query.department_id],
      },
      scope,
      { legal_entity: 'd.legal_entity_id' },
    )
    const { rows } = await tx.query<{ id: string; site_id: string; legal_entity_id: string }>(
      departmentQuery.text,
      departmentQuery.values,
    )
    const department = rows[0]
    if (!department) throw new NotFoundException(`department ${query.department_id} does not exist`)
    return computeDailySheetReadiness(tx, {
      departmentId: department.id,
      siteId: department.site_id,
      date: query.date,
      legalEntityId: department.legal_entity_id,
    })
  })
}

export async function assertDailySheetReady(
  tx: Runner,
  sheet: SheetDay,
): Promise<DailySheetReadinessResponse> {
  const readiness = await computeDailySheetReadiness(tx, sheet)
  if (readiness.ready) return readiness
  throw new DomainError({
    code: DOMAIN_ERROR_CODES.DailySheetNotReady,
    status: 409,
    messageAr: 'لا يمكن إرسال أو اعتماد كشف الدوام قبل حسم قرارات الحضور الظاهرة أدناه.',
    messageEn: 'the department-day attendance is not ready for approval',
    details: {
      department_id: readiness.department_id,
      date: readiness.date,
      blockers: readiness.blockers,
    },
  })
}
