import { Dec } from '@tajwal/contracts'
import type pg from 'pg'
import { appPool } from '../../platform/db/pool.js'
import { currentTx, type Tx } from '../../platform/db/tx.js'

export type ProfitabilityPayrollCostInput = {
  legalEntityId: string
  contractIds: readonly string[]
  period: string
}

export type ProfitabilityPayrollCost = {
  employment_contract_id: string
  gross_cost: string
  employer_ss_cost: string
  overtime_amount: string
  overtime_unit_rates: string[]
  overtime_seconds: number
  payslip_line_count: number
  payroll_run_ids: string[]
}

type PayrollCostDbRow = {
  employment_contract_id: string
  gross_cost: string
  employer_ss_cost: string
  overtime_amount: string
  overtime_unit_rates: string[]
  overtime_seconds: string
  payslip_line_count: string
  payroll_run_ids: string[]
}

type Queryable = Pick<pg.Pool | pg.PoolClient, 'query'>

function queryable(tx?: Tx): Queryable {
  return tx ?? currentTx() ?? appPool()
}

/**
 * Payroll owns the current-run selection. Billing receives only this read-model result;
 * it never reaches into payroll tables, and the payment > post_audit > audit ordering is
 * the same ordering used by paid-hours.reads.ts.
 */
export async function readProfitabilityPayrollCosts(
  input: ProfitabilityPayrollCostInput,
  tx?: Tx,
): Promise<ProfitabilityPayrollCost[]> {
  if (input.contractIds.length === 0) return []

  const { rows } = await queryable(tx).query<PayrollCostDbRow>(
    `WITH current_runs AS (
           SELECT DISTINCT ON (r.accounting_period_id)
                  r.id, r.accounting_period_id
             FROM payroll_run r
             JOIN accounting_period ap
               ON ap.id = r.accounting_period_id
              AND ap.legal_entity_id = r.legal_entity_id
            WHERE r.legal_entity_id = $1
              AND ap.year_month = $3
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
         ), payslip_totals AS (
           SELECT ps.id,
                  ps.employment_contract_id,
                  ps.payroll_run_id,
                  ps.gross::text AS gross_cost,
                  COALESCE(SUM(pl.amount) FILTER (WHERE pl.line_type = 'ss_employer_display'), 0)::text
                    AS employer_ss_cost,
                  COALESCE(SUM(pl.amount) FILTER (WHERE pl.line_type = 'overtime'), 0)::text
                    AS overtime_amount,
                  MAX(pl.unit_rate::text) FILTER (WHERE pl.line_type = 'overtime')
                    AS overtime_unit_rate,
                  COALESCE(SUM(pl.quantity_seconds) FILTER (WHERE pl.line_type = 'overtime'), 0)::text
                    AS overtime_seconds,
                  COUNT(pl.id)::text AS payslip_line_count
             FROM payslip ps
             JOIN current_runs cr ON cr.id = ps.payroll_run_id
             LEFT JOIN payslip_line pl
               ON pl.payslip_id = ps.id
              AND pl.legal_entity_id = ps.legal_entity_id
              AND pl.payable = true
            WHERE ps.legal_entity_id = $1
              AND ps.employment_contract_id = ANY($2::text[])
              AND ps.period_ref = $3
              AND ps.status <> 'halted'
            GROUP BY ps.id, ps.employment_contract_id, ps.payroll_run_id, ps.gross
         )
       SELECT employment_contract_id,
              SUM(gross_cost::numeric)::text AS gross_cost,
              SUM(employer_ss_cost::numeric)::text AS employer_ss_cost,
              SUM(overtime_amount::numeric)::text AS overtime_amount,
              COALESCE(
                array_agg(DISTINCT overtime_unit_rate)
                  FILTER (WHERE overtime_unit_rate IS NOT NULL),
                ARRAY[]::text[]
              ) AS overtime_unit_rates,
              SUM(overtime_seconds::numeric)::text AS overtime_seconds,
              SUM(payslip_line_count::numeric)::text AS payslip_line_count,
              array_agg(DISTINCT payroll_run_id ORDER BY payroll_run_id) AS payroll_run_ids
         FROM payslip_totals
        GROUP BY employment_contract_id
        ORDER BY employment_contract_id`,
    [input.legalEntityId, [...input.contractIds], input.period],
  )

  return rows.map((row) => ({
    employment_contract_id: row.employment_contract_id,
    gross_cost: new Dec(row.gross_cost).toString(),
    employer_ss_cost: new Dec(row.employer_ss_cost).toString(),
    overtime_amount: new Dec(row.overtime_amount).toString(),
    overtime_unit_rates: row.overtime_unit_rates.map((rate) => new Dec(rate).toString()),
    overtime_seconds: Number(row.overtime_seconds),
    payslip_line_count: Number(row.payslip_line_count),
    payroll_run_ids: row.payroll_run_ids,
  }))
}

/**
 * The billing face needs the payroll line's own rate for a non-billable person-day.
 * This read owns the current-run selection and returns only that read model; billing
 * performs the line products with its own amounts module.
 */
export type ProfitabilityPayrollRateInput = {
  legalEntityId: string
  contractIds: readonly string[]
  period: string
}

export type ProfitabilityPayrollRate = {
  employment_contract_id: string
  payslip_id: string
  payroll_run_id: string
  hour_class: string
  unit_rate: string | null
  gross: string
  employer_ss_cost: string
}

type PayrollRateDbRow = {
  employment_contract_id: string
  payslip_id: string
  payroll_run_id: string
  hour_class: string
  unit_rate: string | null
  gross: string
  employer_ss_cost: string
}

/** Read current completed/frozen payslip rates for billing's costed lines. */
export async function readProfitabilityPayrollRates(
  input: ProfitabilityPayrollRateInput,
  tx?: Tx,
): Promise<ProfitabilityPayrollRate[]> {
  if (input.contractIds.length === 0) return []

  const { rows } = await queryable(tx).query<PayrollRateDbRow>(
    `WITH current_runs AS (
           SELECT DISTINCT ON (r.accounting_period_id)
                  r.id, r.accounting_period_id
             FROM payroll_run r
             JOIN accounting_period ap
               ON ap.id = r.accounting_period_id
              AND ap.legal_entity_id = r.legal_entity_id
            WHERE r.legal_entity_id = $1
              AND ap.year_month = $3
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
         ), employer_ss AS (
           SELECT payslip_id,
                  COALESCE(SUM(amount) FILTER (WHERE line_type = 'ss_employer_display'), 0)::text
                    AS employer_ss_cost
             FROM payslip_line
            WHERE legal_entity_id = $1
            GROUP BY payslip_id
         )
       SELECT ps.employment_contract_id,
              ps.id AS payslip_id,
              ps.payroll_run_id,
              pl.hour_class,
              pl.unit_rate::text AS unit_rate,
              ps.gross::text AS gross,
              COALESCE(es.employer_ss_cost, '0') AS employer_ss_cost
         FROM payslip ps
         JOIN current_runs cr ON cr.id = ps.payroll_run_id
         JOIN payslip_line pl
           ON pl.payslip_id = ps.id
          AND pl.legal_entity_id = ps.legal_entity_id
          AND pl.payable = true
          AND pl.hour_class IN ('basic', 'overtime', 'holiday', 'rest_day')
         LEFT JOIN employer_ss es ON es.payslip_id = ps.id
        WHERE ps.legal_entity_id = $1
          AND ps.employment_contract_id = ANY($2::text[])
          AND ps.period_ref = $3
          AND ps.status <> 'halted'
        ORDER BY ps.employment_contract_id, ps.id, pl.hour_class, pl.id`,
    [input.legalEntityId, [...input.contractIds], input.period],
  )

  return rows.map((row) => ({
    employment_contract_id: row.employment_contract_id,
    payslip_id: row.payslip_id,
    payroll_run_id: row.payroll_run_id,
    hour_class: row.hour_class,
    unit_rate: row.unit_rate === null ? null : new Dec(row.unit_rate).toString(),
    gross: new Dec(row.gross).toString(),
    employer_ss_cost: new Dec(row.employer_ss_cost).toString(),
  }))
}
