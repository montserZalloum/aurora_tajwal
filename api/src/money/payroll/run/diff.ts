import { Money } from '@tajwal/contracts'
import type {
  DiffReasonRef,
  PayrollRunDiffResponse,
  PayrollRunDiffRow,
  PayrollRunRow,
} from '@tajwal/contracts'
import { scoped, type ScopeContext } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'

/**
 * P5-T05 — `createPayrollDiffService()` (spec §2.17): per person, per line_type,
 * `{before, after, delta, reason}` between two runs of the same period/cycle. The reason
 * vocabulary is the contracts' CLOSED `DIFF_REASONS`; `reason_ref` carries the ids the
 * reason points at.
 */

type Aggregated = {
  personId: string
  contractId: string
  personNameAr: string | null
  masterJobNumber: string | null
  jobTitleAr: string | null
  siteNameAr: string | null
  departmentNameAr: string | null
  startDate: string | null
  lineType: string
  amount: string
  isOverride: boolean
  overrideId: string | null
  transferId: string | null
  ruleIds: string[]
  attendanceRecordIds: string[]
}

async function loadRunScoped(ctx: ScopeContext, runId: string): Promise<PayrollRunRow> {
  const query = scoped(
    { text: `SELECT * FROM payroll_run WHERE id = $1`, values: [runId] },
    ctx,
    { legal_entity: 'legal_entity_id' },
  )
  const { rows } = await appPool().query(query.text, query.values)
  const row = rows[0]
  if (!row) throw new Error(`payroll run ${runId} does not exist`)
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
    frozen: Boolean(row['frozen']),
    allowance_stale_at: row['allowance_stale_at'] instanceof Date
      ? row['allowance_stale_at'].toISOString()
      : (row['allowance_stale_at'] as string | null) ?? null,
    computed_at: row['computed_at'] instanceof Date ? row['computed_at'].toISOString() : (row['computed_at'] as string | null),
    computed_by: String(row['computed_by']),
    started_at:
      row['started_at'] instanceof Date ? row['started_at'].toISOString() : String(row['started_at']),
    finished_at:
      row['finished_at'] instanceof Date ? row['finished_at'].toISOString() : (row['finished_at'] as string | null),
  }
}

async function aggregate(runId: string): Promise<Map<string, Aggregated>> {
  const { rows } = await appPool().query<{
    person_id: string
    employment_contract_id: string
    line_type: string
    amount: string
    is_override: boolean
    override_id: string | null
    transfer_id: string | null
    rule_ids: string[] | null
    attendance_record_ids: string[] | null
    person_name_ar: string | null
    master_job_number: string | null
    job_title_ar: string | null
    site_name_ar: string | null
    department_name_ar: string | null
    start_date: string | null
  }>(
    `SELECT p.person_id, p.employment_contract_id, l.line_type,
            person.name_ar AS person_name_ar, person.master_job_number,
            jt.name_ar AS job_title_ar, site.name_ar AS site_name_ar,
            department.name_ar AS department_name_ar, ec.effective_from::text AS start_date,
            COALESCE(SUM(l.amount), 0)::text AS amount,
            bool_or(l.is_override) AS is_override,
            max(l.override_id) AS override_id,
            max(l.transfer_id) AS transfer_id,
            COALESCE(array_agg(DISTINCT l.rule_id) FILTER (WHERE l.rule_id IS NOT NULL), '{}') AS rule_ids,
            COALESCE(array_agg(DISTINCT l.attendance_record_id)
                       FILTER (WHERE l.attendance_record_id IS NOT NULL), '{}') AS attendance_record_ids
       FROM payslip p
       JOIN payslip_line l ON l.payslip_id = p.id
       JOIN person ON person.id = p.person_id
       JOIN employment_contract ec ON ec.id = p.employment_contract_id
       JOIN job_title jt ON jt.id = ec.job_title_id
       JOIN site ON site.id = ec.site_id
       LEFT JOIN department ON department.id = ec.department_id
      WHERE p.payroll_run_id = $1
      GROUP BY p.person_id, p.employment_contract_id, l.line_type,
               person.name_ar, person.master_job_number, jt.name_ar, site.name_ar,
               department.name_ar, ec.effective_from`,
    [runId],
  )
  const map = new Map<string, Aggregated>()
  for (const row of rows) {
    map.set(`${row.person_id}|${row.employment_contract_id}|${row.line_type}`, {
      personId: row.person_id,
      contractId: row.employment_contract_id,
      personNameAr: row.person_name_ar,
      masterJobNumber: row.master_job_number,
      jobTitleAr: row.job_title_ar,
      siteNameAr: row.site_name_ar,
      departmentNameAr: row.department_name_ar,
      startDate: row.start_date,
      lineType: row.line_type,
      amount: row.amount,
      isOverride: row.is_override,
      overrideId: row.override_id,
      transferId: row.transfer_id,
      ruleIds: row.rule_ids ?? [],
      attendanceRecordIds: row.attendance_record_ids ?? [],
    })
  }
  return map
}

async function snapshotMeta(
  snapshotId: string | null,
): Promise<{ hash: string | null; dayRows: number | null }> {
  if (!snapshotId) return { hash: null, dayRows: null }
  const { rows } = await appPool().query<{ content_hash: string; row_counts: Record<string, number> }>(
    `SELECT content_hash, row_counts FROM payroll_input_snapshot WHERE id = $1`,
    [snapshotId],
  )
  const row = rows[0]
  return {
    hash: row?.content_hash ?? null,
    dayRows: row?.row_counts?.['day_classification'] ?? null,
  }
}

export function createPayrollDiffService() {
  return {
    async diff(ctx: ScopeContext, runA: string, runB: string): Promise<PayrollRunDiffResponse> {
      const a = await loadRunScoped(ctx, runA)
      const b = await loadRunScoped(ctx, runB)
      const [before, after] = await Promise.all([aggregate(a.id), aggregate(b.id)])
      const [metaA, metaB] = await Promise.all([
        snapshotMeta(a.input_snapshot_id),
        snapshotMeta(b.input_snapshot_id),
      ])
      const sameRuleSet =
        a.rule_snapshot_id === b.rule_snapshot_id && a.rule_set_version === b.rule_set_version
      const inputsChanged =
        metaA.hash !== null && metaB.hash !== null && metaA.hash !== metaB.hash
      const daysChanged =
        metaA.dayRows !== null && metaB.dayRows !== null && metaA.dayRows !== metaB.dayRows

      const keys = new Set([...before.keys(), ...after.keys()])
      const rows: PayrollRunDiffRow[] = []
      for (const key of keys) {
        const left = before.get(key)
        const right = after.get(key)
        if (!left && !right) continue
        const reference = right ?? left!
        const beforeAmount = left ? Money.of(left.amount, 4) : null
        const afterAmount = right ? Money.of(right.amount, 4) : null
        const delta =
          afterAmount && beforeAmount
            ? afterAmount.sub(beforeAmount)
            : (afterAmount ?? beforeAmount!.neg())
        if (delta.cmp(Money.zero(4)) === 0 && Boolean(left) === Boolean(right)) continue

        const reasonRef: DiffReasonRef = {}
        let reason: PayrollRunDiffRow['reason']
        if ((left?.isOverride ?? false) !== (right?.isOverride ?? false) ||
          (left?.overrideId ?? null) !== (right?.overrideId ?? null)) {
          reason = 'override'
          const overrideId = right?.overrideId ?? left?.overrideId
          if (overrideId) reasonRef.override_id = overrideId
        } else if (reference.lineType === 'settlement_component') {
          reason = 'settlement_component'
        } else if ((left?.transferId ?? null) !== (right?.transferId ?? null)) {
          reason = 'transfer'
          const transferId = right?.transferId ?? left?.transferId
          if (transferId) reasonRef.transfer_id = transferId
        } else if (!sameRuleSet) {
          reason = 'rule_set_change'
          const ruleIds = [...new Set([...(left?.ruleIds ?? []), ...(right?.ruleIds ?? [])])]
          if (ruleIds.length > 0) reasonRef.rule_ids = ruleIds
        } else if (daysChanged) {
          reason = 'reopened_day'
          const ids = [...new Set([...(left?.attendanceRecordIds ?? []), ...(right?.attendanceRecordIds ?? [])])]
          if (ids.length > 0) reasonRef.attendance_record_ids = ids
        } else if (inputsChanged) {
          reason = 'input_change'
        } else {
          reason = 'input_change'
        }

        rows.push({
          person_id: reference.personId,
          employment_contract_id: reference.contractId,
          person_name_ar: reference.personNameAr,
          master_job_number: reference.masterJobNumber,
          job_title_ar: reference.jobTitleAr,
          site_name_ar: reference.siteNameAr,
          department_name_ar: reference.departmentNameAr,
          start_date: reference.startDate,
          line_type: reference.lineType as PayrollRunDiffRow['line_type'],
          before: beforeAmount ? beforeAmount.toString() : null,
          after: afterAmount ? afterAmount.toString() : null,
          delta: delta.toString(),
          reason,
          reason_ref: reasonRef,
        })
      }

      rows.sort((x, y) =>
        `${x.person_id}|${x.employment_contract_id}|${x.line_type}`.localeCompare(
          `${y.person_id}|${y.employment_contract_id}|${y.line_type}`,
        ),
      )

      const beforeTotal = Money.sum(
        rows.map((row) => (row.before === null ? Money.zero(4) : Money.of(row.before, 4))),
        4,
      )
      const afterTotal = Money.sum(
        rows.map((row) => (row.after === null ? Money.zero(4) : Money.of(row.after, 4))),
        4,
      )
      return {
        rows,
        total_row_count: rows.length,
        totals: {
          before: beforeTotal.toString(),
          after: afterTotal.toString(),
          delta: afterTotal.sub(beforeTotal).toString(),
        },
      }
    },
  }
}
