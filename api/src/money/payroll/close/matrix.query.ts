import type {
  PayrollPeriodBlocking,
  PayrollPeriodListTotals,
  PayrollPeriodRow,
  PayrollPeriodsQuery,
  PayrollPeriodsResponse,
  PayrollRunStatus,
  QueueKind,
} from '@tajwal/contracts'
import { scoped, type ScopeContext } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { pageOf } from '../../../platform/http/pagination.js'
import { today } from '../../../platform/time.js'
import type { PeriodMatrixQuery } from '../index.js'
import { daysLate, monthRange, QueueSlaResolver } from './support.js'
import { queueItemSubject } from '../../../operations/attendance/queues/subject-label.js'
import { readCrossContractOverlapBlocksForDepartmentMonths } from '../../cross-contract-overlap-gate.js'

/**
 * P5-T15 — `PeriodMatrixQuery` (spec §4 `GET /payroll/periods?site=&from=&to=`, P-1).
 *
 * The matrix is the entity's departments (filtered by site) × the months in `[from, to]`.
 * A month with no `accounting_period` row yet is reported `open` — a read NEVER creates the
 * row; the first run's `start()` or a `proposeClose` does (§1.1). The target day is the
 * period's own `target_day_of_month`, else the setting's `close_target_day`; the alert is
 * `days_late > 0 && status <> 'closed'` and is never a lock (§5.5.9, FR-WFL-4).
 *
 * `blocking` groups the OPEN `review_queue_item`s of the department × month by kind with the
 * count and the kind's resolved `escalates_to_role` (A-19), through the same
 * `resolveQueueSla()` PD-122 keeps as the one place the fallback is applied.
 *
 * `payment_run_status` (E2E-008) is approve-close's own precondition, read the way
 * `latestPaymentRun` reads it: the latest `completed`/`frozen` payment run when there is
 * one, else the latest payment run of any status — so a `halted` run shows as not ready.
 */

const DEFAULT_TARGET_DAY = 5

/** `yyyy-MM` arithmetic for the fallback floor, without constructing a local-time Date. */
function shiftMonth(yyyyMM: string, delta: number): string {
  const [year, month] = yyyyMM.split('-').map(Number)
  const index = year! * 12 + (month! - 1) + delta
  return `${Math.floor(index / 12)}-${String(((index % 12) + 12) % 12 + 1).padStart(2, '0')}`
}

/**
 * R02-008: the earliest month that holds payroll-relevant data for the entity — the
 * earlier of the entity's first `accounting_period` and the month of its first
 * `attendance_record.entry_date`. This is deliberately NOT
 * `legal_entity.ot_authorization_gate_from`: PD-13 makes that gate's date the go-live
 * from which the OT-authorisation rule applies, and months before it are PARALLEL-RUN
 * months processed with the gate off (`docs/phases/DECISIONS.md:50`). A real go-live
 * sits after the parallel-run months, so using it would hide exactly the historical
 * catch-up months this navigation exists to reach. `employment_contract.effective_from`
 * is not used either: seeded contracts reach back years before any payroll data, which
 * would inflate the month list for no reason. When neither source has a row the floor
 * is the current month minus two — today's default window.
 */
async function resolveEarliestYearMonth(legalEntityId: string): Promise<string> {
  const { rows } = await appPool().query<{ earliest: string | null }>(
    `SELECT LEAST(
              (SELECT MIN(trim(year_month)) FROM accounting_period WHERE legal_entity_id = $1),
              (SELECT to_char(MIN(entry_date), 'YYYY-MM') FROM attendance_record WHERE legal_entity_id = $1)
            ) AS earliest`,
    [legalEntityId],
  )
  return rows[0]?.earliest ?? shiftMonth(today().slice(0, 7), -2)
}

export function createPeriodMatrixQuery(): PeriodMatrixQuery {
  return {
    async matrix(ctx: ScopeContext, query: PayrollPeriodsQuery): Promise<PayrollPeriodsResponse> {
      const deptValues: unknown[] = []
      const deptConditions = ['TRUE']
      if (query.site) {
        deptValues.push(query.site)
        deptConditions.push(`site_id = $${deptValues.length}`)
      }
      // No `ORDER BY` in the base text: `scoped()` appends its predicate at the END of
      // the statement, and a trailing ORDER BY would leave the scope clause after it.
      const deptQuery = scoped(
        {
          text: `SELECT id FROM department WHERE ${deptConditions.join(' AND ')}`,
          values: deptValues,
        },
        ctx,
        { legal_entity: 'legal_entity_id' },
      )
      const { rows: departments } = await appPool().query<{ id: string }>(
        deptQuery.text,
        deptQuery.values,
      )
      const departmentIds = departments.map((row) => row.id).toSorted()

      const { rows: entityRows } = await appPool().query<{
        code: string
        target_day: number
      }>(
        `SELECT le.code,
                COALESCE(ps.close_target_day, $2::int) AS target_day
           FROM legal_entity le
           LEFT JOIN payroll_setting ps ON ps.legal_entity_id = le.id
          WHERE le.id = $1`,
        [ctx.principal.legalEntityId, DEFAULT_TARGET_DAY],
      )
      const code = entityRows[0]?.code
      const settingTargetDay = entityRows[0]?.target_day ?? DEFAULT_TARGET_DAY

      // R02-008: the floor P-1/P-2 navigate from — the entity's earliest month with
      // payroll-relevant data (see `resolveEarliestYearMonth`; NOT the OT gate date,
      // which sits at go-live, after the parallel-run months).
      const earliestYearMonth = await resolveEarliestYearMonth(ctx.principal.legalEntityId)

      // R02-008: the matrix never emits a month before that floor, even when the caller
      // asks for one — a month with no payroll data is not a payroll month.
      const months = monthRange(query.from, query.to).filter(
        (month) => month >= earliestYearMonth,
      )

      const { rows: periods } = await appPool().query<{
        id: string
        department_id: string
        year_month: string
        status: PayrollPeriodRow['status']
        target_day_of_month: number | null
      }>(
        `SELECT id, department_id, trim(year_month) AS year_month, status, target_day_of_month
           FROM accounting_period
          WHERE department_id = ANY($1::text[]) AND year_month = ANY($2::text[])`,
        [departmentIds, months],
      )
      const byDepartmentMonth = new Map(
        periods.map((row) => [`${row.department_id}|${row.year_month}`, row]),
      )

      const { rows: openItems } = await appPool().query<{
        department_id: string
        period: string
        kind: QueueKind
        site_id: string | null
        subject_ref: Record<string, unknown> | null
        person_name_ar: string | null
        job_no: string | null
        department_name_ar: string | null
        entry_date_label: string | null
      }>(
        `SELECT rqi.department_id, trim(rqi.period) AS period, rqi.kind, rqi.site_id,
                rqi.subject_ref, person.name_ar AS person_name_ar,
                person.master_job_number AS job_no,
                department.name_ar AS department_name_ar,
                CASE
                  WHEN COALESCE(rqi.subject_ref->>'entry_date', rqi.subject_ref->>'date') ~ '^\\d{4}-\\d{2}-\\d{2}$'
                  THEN to_char(COALESCE(rqi.subject_ref->>'entry_date', rqi.subject_ref->>'date')::date, 'DD/MM/YYYY')
                  ELSE NULL
                END AS entry_date_label
           FROM review_queue_item rqi
           LEFT JOIN person ON person.id = rqi.person_id
           LEFT JOIN department ON department.id = rqi.department_id
          WHERE rqi.status <> 'resolved'
            AND rqi.department_id = ANY($1::text[])
            AND rqi.period = ANY($2::text[])`,
        [departmentIds, months],
      )

      const periodIds = periods.map((row) => row.id)
      const { rows: paymentRuns } = await appPool().query<{
        accounting_period_id: string
        status: PayrollRunStatus
      }>(
        `SELECT DISTINCT ON (accounting_period_id) accounting_period_id, status
           FROM payroll_run
          WHERE accounting_period_id = ANY($1::text[]) AND version_kind = 'payment'
          ORDER BY accounting_period_id, (status IN ('completed', 'frozen')) DESC, sequence DESC`,
        [periodIds],
      )
      const paymentRunStatus = new Map(
        paymentRuns.map((row) => [row.accounting_period_id, row.status]),
      )

      const sla = code ? new QueueSlaResolver(code) : null
      const blocking = new Map<string, { owner: string; count: number; subject: string | null }>()
      for (const item of openItems) {
        // This kind is a domain blocker, never a mutable queue-SLA choice. Its department
        // projection comes from the live contract rows below because the item itself has
        // no single department_id.
        if (item.kind === 'cross_contract_overlap') continue
        const key = `${item.department_id}|${item.period}|${item.kind}`
        const resolved = sla ? await sla.for(item.kind, item.site_id) : null
        // P-1 shows what BLOCKS the close (spec §2.17 «blocking counts by kind + owner»);
        // an open item whose SLA does not block the close is T-7's, not this matrix's.
        if (resolved && resolved.blocks_close === false) continue
        const owner = resolved?.escalates_to_role ?? 'department_head'
        const held = blocking.get(key)
        blocking.set(key, {
          owner: held?.owner ?? owner,
          subject: held?.subject ?? queueItemSubject(item),
          count: (held?.count ?? 0) + 1,
        })
      }

      const overlapByDepartmentMonth = await readCrossContractOverlapBlocksForDepartmentMonths(
        appPool(),
        ctx.principal.legalEntityId,
        departmentIds,
        months,
      )
      for (const departmentId of departmentIds) {
        for (const month of months) {
          const period = byDepartmentMonth.get(`${departmentId}|${month}`)
          // A proposed/closed month is frozen history and no longer carries an active gate.
          if (period && period.status !== 'open' && period.status !== 'reopened') continue
          const overlapDays = overlapByDepartmentMonth.get(`${departmentId}|${month}`) ?? []
          if (overlapDays.length === 0) continue
          blocking.set(`${departmentId}|${month}|cross_contract_overlap`, {
            owner: 'payroll_accountant',
            count: overlapDays.length,
            subject: overlapDays.length === 1
              ? queueItemSubject({
                  subject_ref: { entry_date: overlapDays[0]!.entry_date },
                  person_name_ar: overlapDays[0]!.person_name_ar,
                  job_no: overlapDays[0]!.job_no,
                })
              : null,
          })
        }
      }

      const ownerRoles = [...new Set([...blocking.values()].map((entry) => entry.owner))]
      const roleNames = new Map<string, string>()
      if (ownerRoles.length > 0) {
        const { rows } = await appPool().query<{ code: string; name_ar: string }>(
          'SELECT code, name_ar FROM role WHERE code = ANY($1::text[])',
          [ownerRoles],
        )
        for (const row of rows) roleNames.set(row.code, row.name_ar)
      }

      const rows: PayrollPeriodRow[] = []
      for (const departmentId of departmentIds) {
        for (const month of months) {
          const period = byDepartmentMonth.get(`${departmentId}|${month}`)
          const targetDay = period?.target_day_of_month ?? settingTargetDay
          const late = daysLate(month, targetDay)
          const status = period?.status ?? 'open'
          const blockingRows: PayrollPeriodBlocking[] = []
          for (const kind of [...blocking.keys()]
            .filter((key) => key.startsWith(`${departmentId}|${month}|`))
            .map((key) => key.split('|')[2] as QueueKind)) {
            const entry = blocking.get(`${departmentId}|${month}|${kind}`)
            if (entry) {
              blockingRows.push({
                kind,
                owner_role: entry.owner,
                owner_role_name_ar: roleNames.get(entry.owner) ?? null,
                // One item can be named; a group of them is its count, not its first member.
                subject: entry.count === 1 ? entry.subject : null,
                count: entry.count,
              })
            }
          }
          blockingRows.sort((left, right) => left.kind.localeCompare(right.kind))
          rows.push({
            accounting_period_id: period?.id ?? null,
            department_id: departmentId,
            year_month: month,
            status,
            blocking: blockingRows,
            target_day: targetDay,
            days_late: late,
            alert: late > 0 && status !== 'closed',
            payment_run_status: period ? (paymentRunStatus.get(period.id) ?? null) : null,
          })
        }
      }

      const totals: PayrollPeriodListTotals = {
        closed_count: rows.filter((row) => row.status === 'closed').length,
        proposed_count: rows.filter((row) => row.status === 'proposed').length,
        open_count: rows.filter((row) => row.status === 'open').length,
        late_count: rows.filter((row) => row.alert).length,
      }
      const page = pageOf(query)
      return {
        rows: rows.slice(page.offset, page.offset + page.limit),
        total_row_count: rows.length,
        totals,
        earliest_year_month: earliestYearMonth,
      }
    },
  }
}
