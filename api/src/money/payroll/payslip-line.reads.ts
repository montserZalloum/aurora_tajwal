import type { Tx } from '../../platform/db/tx.js'

/**
 * The billing sibling's narrow payroll read (P7-T09, W2-5 / delta item 6).  Payroll
 * owns the choice of the current run: completed/frozen only, payment before post_audit
 * before audit, then highest sequence.  Billing receives facts, not a second payroll
 * query, so a second payroll version can never double a rest or holiday line.
 */
export type CurrentPayrollPrice = {
  id: string
  unitRate: string | null
  amount: string | null
}

export type CurrentPayrollHolidayAllowance = {
  holidayDate: string | null
  quantitySeconds: number
  aggregateSeconds: number
  /** False means the dated rows did not account for the aggregate payroll line. */
  reconciled: boolean
  /** Aggregate seconds not represented by a dated classification row. */
  unmatchedSeconds: number
}

export type CurrentPayrollPeriodRead = {
  currentRunIdsFor(input: {
    legalEntityId: string
    employmentContractIds: readonly string[]
    period: string
  }): Promise<ReadonlyMap<string, string | null>>
  priceFor(input: {
    legalEntityId: string
    employmentContractId: string
    period: string
    hourClass: string
  }): Promise<CurrentPayrollPrice | null>
  restEntitlementSeconds(input: {
    legalEntityId: string
    employmentContractId: string
    period: string
  }): Promise<number>
  holidayAllowance(input: {
    legalEntityId: string
    employmentContractId: string
    period: string
  }): Promise<CurrentPayrollHolidayAllowance[]>
}

const VERSION_PRIORITY = `CASE pr.version_kind WHEN 'payment' THEN 3 WHEN 'post_audit' THEN 2 ELSE 1 END`

async function currentRunId(
  tx: Tx,
  legalEntityId: string,
  employmentContractId: string,
  period: string,
): Promise<string | null> {
  const { rows } = await tx.query<{ id: string }>(
    `SELECT pr.id
       FROM payslip ps
       JOIN payroll_run pr ON pr.id = ps.payroll_run_id
      WHERE ps.legal_entity_id = $1
        AND ps.employment_contract_id = $2
        AND trim(ps.period_ref) = $3
        AND pr.status IN ('completed', 'frozen')
        AND ps.status <> 'halted'
      ORDER BY ${VERSION_PRIORITY} DESC, pr.sequence DESC, pr.id DESC
      LIMIT 1`,
    [legalEntityId, employmentContractId, period],
  )
  return rows[0]?.id ?? null
}

function payrollHourClass(hourClass: string): string {
  switch (hourClass) {
    case 'regular':
      return 'basic'
    case 'overtime_holiday':
      return 'holiday'
    case 'rest_pay':
      return 'rest_entitlement'
    case 'holiday_unworked':
      return 'holiday_allowance'
    default:
      return hourClass
  }
}

export function createCurrentPayrollPeriodRead(tx: Tx): CurrentPayrollPeriodRead {
  // Accounting periods are department-grain (0502:28), so the current payment
  // version must be cached per employment contract, not once per entity/month.
  const runCache = new Map<string, Promise<string | null>>()
  const runFor = (input: { legalEntityId: string; employmentContractId: string; period: string }) => {
    const key = `${input.legalEntityId}:${input.employmentContractId}:${input.period}`
    const cached = runCache.get(key)
    if (cached !== undefined) return cached
    const promise = currentRunId(tx, input.legalEntityId, input.employmentContractId, input.period)
    runCache.set(key, promise)
    return promise
  }

  return {
    async currentRunIdsFor(input) {
      const employmentContractIds = [...new Set(input.employmentContractIds)]
      const missingContractIds = employmentContractIds.filter((employmentContractId) => {
        const key = `${input.legalEntityId}:${employmentContractId}:${input.period}`
        return !runCache.has(key)
      })
      if (missingContractIds.length > 0) {
        const { rows } = await tx.query<{ employment_contract_id: string; id: string }>(
          `SELECT DISTINCT ON (ps.employment_contract_id)
                  ps.employment_contract_id, pr.id
             FROM payslip ps
             JOIN payroll_run pr ON pr.id = ps.payroll_run_id
            WHERE ps.legal_entity_id = $1
              AND ps.employment_contract_id = ANY($2::text[])
              AND trim(ps.period_ref) = $3
              AND pr.status IN ('completed', 'frozen')
              AND ps.status <> 'halted'
            ORDER BY ps.employment_contract_id,
                     ${VERSION_PRIORITY} DESC, pr.sequence DESC, pr.id DESC`,
          [input.legalEntityId, missingContractIds, input.period],
        )
        const currentRuns = new Map(rows.map((row) => [row.employment_contract_id, row.id]))
        for (const employmentContractId of missingContractIds) {
          const key = `${input.legalEntityId}:${employmentContractId}:${input.period}`
          runCache.set(key, Promise.resolve(currentRuns.get(employmentContractId) ?? null))
        }
      }

      return new Map(await Promise.all(employmentContractIds.map(async (employmentContractId) => {
        const key = `${input.legalEntityId}:${employmentContractId}:${input.period}`
        return [employmentContractId, await runCache.get(key)!] as const
      })))
    },

    async priceFor(input) {
      const runId = await runFor(input)
      if (!runId) return null
      const { rows } = await tx.query<{ id: string; unit_rate: string | null; amount: string | null }>(
        `SELECT psl.id, psl.unit_rate::text AS unit_rate, psl.amount::text AS amount
           FROM payslip_line psl
           JOIN payslip ps ON ps.id = psl.payslip_id
          WHERE ps.legal_entity_id = $1
            AND ps.payroll_run_id = $2
            AND ps.employment_contract_id = $3
            AND trim(ps.period_ref) = $4
            AND ps.status <> 'halted'
            AND psl.hour_class = $5
          ORDER BY psl.sequence ASC, psl.id ASC
          LIMIT 1`,
        [
          input.legalEntityId,
          runId,
          input.employmentContractId,
          input.period,
          payrollHourClass(input.hourClass),
        ],
      )
      const row = rows[0]
      return row === undefined
        ? null
        : { id: row.id, unitRate: row.unit_rate, amount: row.amount }
    },

    async restEntitlementSeconds(input) {
      const runId = await runFor(input)
      if (!runId) return 0
      const { rows } = await tx.query<{ entitled_seconds: number | string }>(
        `SELECT re.entitled_seconds
           FROM rest_entitlement re
           JOIN payslip ps ON ps.id = re.payslip_id
          WHERE ps.legal_entity_id = $1
            AND ps.payroll_run_id = $2
            AND ps.employment_contract_id = $3
            AND trim(ps.period_ref) = $4
            AND ps.status <> 'halted'
          LIMIT 1`,
        [input.legalEntityId, runId, input.employmentContractId, input.period],
      )
      return Number(rows[0]?.entitled_seconds ?? 0)
    },

    async holidayAllowance(input) {
      const runId = await runFor(input)
      if (!runId) return []
      const { rows } = await tx.query<{
        line_id: string
        quantity_seconds: number | string
      }>(
        `SELECT psl.id AS line_id, psl.quantity_seconds
           FROM payslip_line psl
           JOIN payslip ps ON ps.id = psl.payslip_id
          WHERE ps.legal_entity_id = $1
            AND ps.payroll_run_id = $2
            AND ps.employment_contract_id = $3
            AND trim(ps.period_ref) = $4
            AND ps.status <> 'halted'
            AND psl.line_type = 'holiday_allowance'
          ORDER BY psl.sequence ASC, psl.id ASC
          LIMIT 1`,
        [input.legalEntityId, runId, input.employmentContractId, input.period],
      )
      const total = BigInt(String(rows[0]?.quantity_seconds ?? 0))
      if (total === 0n) return []

      // Payroll persists one aggregate holiday-allowance line.  The day classification
      // keeps the per-date allowance seconds used to build it; use those dates when they
      // are available so recognition is evaluated per holiday rather than per contract.
      const byDate = await tx.query<{ holiday_date: string; quantity_seconds: number | string }>(
        `SELECT dc.entry_date::text AS holiday_date, dc.ph_allowance_seconds AS quantity_seconds
           FROM day_classification dc
           JOIN employment_contract ec ON ec.id = dc.employment_contract_id
          WHERE dc.legal_entity_id = $1
            AND ec.legal_entity_id = $1
            AND dc.employment_contract_id = $2
            AND dc.entry_date >= $3::date
            AND dc.entry_date < ($3::date + INTERVAL '1 month')
            AND dc.ph_allowance_seconds > 0
          ORDER BY dc.entry_date ASC, dc.id ASC`,
        [input.legalEntityId, input.employmentContractId, `${input.period}-01`],
      )
      const dated = byDate.rows.map((row) => ({
        holidayDate: row.holiday_date,
        quantitySeconds: Number(row.quantity_seconds),
      }))
      const datedTotal = dated.reduce(
        (sum, row) => sum + BigInt(String(row.quantitySeconds)),
        0n,
      )
      const reconciled = dated.length > 0 && datedTotal === total
      const unmatched = total >= datedTotal ? total - datedTotal : datedTotal - total
      if (dated.length === 0) {
        return [{
          holidayDate: null,
          quantitySeconds: Number(total),
          aggregateSeconds: Number(total),
          reconciled: false,
          unmatchedSeconds: Number(total),
        }]
      }
      return dated.map((row) => ({
        ...row,
        aggregateSeconds: Number(total),
        reconciled,
        unmatchedSeconds: Number(unmatched),
      }))
    },
  }
}
