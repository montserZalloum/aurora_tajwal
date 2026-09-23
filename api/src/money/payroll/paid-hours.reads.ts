import { Dec, type DecimalValue } from '@tajwal/contracts'
import { appPool } from '../../platform/db/pool.js'

type PaidSecondsByPersonInput = {
  legalEntityId: string
  siteId: string
  personRefs: readonly string[]
  period: string
}

type PaidSecondsRow = {
  person_ref: string
  paid_seconds: string
}

// These are the hour-bearing `payslip_line.line_type` values in migration
// 0504_payslip.sql. The reconciliation total is paid work: basic, overtime,
// rest_day_work, and holiday_work. Other vocabulary in that CHECK (allowances,
// leave, deductions, transfers, and settlement/display lines) is not payable
// worked seconds and must not inflate the hours comparison.
const PAID_HOUR_LINE_TYPES = ['basic', 'overtime', 'rest_day_work', 'holiday_work'] as const

// `close/support.ts:latestPaymentRun` only selects a payment version and requires a Tx. This
// read needs the full current-run fallback (payment > post_audit > audit) for a period, so the
// selection stays here and is applied before payslip lines are summed (0503:30-45).

/** Read payroll-owned paid work seconds without exposing payroll tables to billing. */
export async function readPaidSecondsByPerson(
  input: PaidSecondsByPersonInput,
): Promise<Map<string, DecimalValue>> {
  if (input.personRefs.length === 0) return new Map()

  const periodStart = `${input.period}-01`
  const { rows } = await appPool().query<PaidSecondsRow>(
    `WITH current_runs AS (
             SELECT DISTINCT ON (r.accounting_period_id)
                    r.id, r.accounting_period_id
               FROM payroll_run r
               JOIN accounting_period ap
                 ON ap.id = r.accounting_period_id
                AND ap.legal_entity_id = r.legal_entity_id
              WHERE r.legal_entity_id = $2
                AND ap.year_month = to_char($4::date, 'YYYY-MM')
                AND r.pay_cycle_id IS NULL
                AND r.status IN ('completed', 'frozen')
              ORDER BY r.accounting_period_id,
                       CASE r.version_kind
                         WHEN 'payment' THEN 3
                         WHEN 'post_audit' THEN 2
                         WHEN 'audit' THEN 1
                       END DESC,
                       r.sequence DESC,
                       r.id DESC
           )
     SELECT p.master_job_number AS person_ref,
            SUM(pl.quantity_seconds)::text AS paid_seconds
       FROM site s
       JOIN person p
         ON p.legal_entity_id = s.legal_entity_id
        AND p.master_job_number = ANY($3::text[])
       JOIN employment_contract ec
         ON ec.legal_entity_id = s.legal_entity_id
        AND ec.person_id = p.id
        AND ec.site_id = s.id
        AND ec.effective_from < ($4::date + INTERVAL '1 month')
        AND (ec.effective_to IS NULL OR $4::date < ec.effective_to)
       JOIN accounting_period ap
         ON ap.legal_entity_id = s.legal_entity_id
        AND ap.department_id = ec.department_id
        AND ap.year_month = to_char($4::date, 'YYYY-MM')
       JOIN current_runs cr
         ON cr.accounting_period_id = ap.id
       JOIN payslip ps
         ON ps.legal_entity_id = s.legal_entity_id
        AND ps.payroll_run_id = cr.id
        AND ps.person_id = p.id
        AND ps.employment_contract_id = ec.id
        AND ps.period_ref = to_char($4::date, 'YYYY-MM')
        AND ps.status <> 'halted'
       JOIN payslip_line pl
         ON pl.legal_entity_id = s.legal_entity_id
        AND pl.payslip_id = ps.id
        AND pl.line_type = ANY($5::text[])
        AND pl.payable = true
        AND pl.quantity_seconds IS NOT NULL
      WHERE s.id = $1
        AND s.legal_entity_id = $2
      GROUP BY p.master_job_number`,
    [input.siteId, input.legalEntityId, input.personRefs, periodStart, PAID_HOUR_LINE_TYPES],
  )

  return new Map(rows.map((row) => [row.person_ref, new Dec(row.paid_seconds)]))
}
