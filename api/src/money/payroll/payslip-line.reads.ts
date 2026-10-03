import type { Tx } from '../../platform/db/tx.js'
import { readUnworkedHolidayAllowances } from '../../operations/holiday/allowance.reads.js'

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

/**
 * The last day of a `YYYY-MM` period, inclusive. The holiday computation reads a closed
 * window, so the end is inclusive here — `readUnworkedHolidayAllowances` takes `from`/`to`
 * as dates, not the half-open `entry_date < start + 1 month` the old SQL used.
 */
function periodEndOf(period: string): string {
  const [year, month] = period.split('-').map((part) => Number.parseInt(part, 10))
  if (year === undefined || month === undefined || Number.isNaN(year) || Number.isNaN(month)) {
    throw new Error(`payslip-line.reads: '${period}' is not a YYYY-MM period`)
  }
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10)
}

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
      // PD-673 §12.4b option (a). The DATED figures come from the shared per-date
      // computation (`readUnworkedHolidayAllowances`), which reads roster + leave + attendance
      // and is the same function payroll's own entitlement is built from. They used to come
      // from `day_classification.ph_allowance_seconds`, which only exists for a day that has
      // an `attendance_record` — and after cut-over an unworked holiday has none (R10), so
      // that source made the `holiday_unworked` line silently disappear.
      //
      // Payroll's AGGREGATE `holiday_allowance` line stays exactly what it was: the
      // cross-check. It is not the quantity's source, because it is monthly-only (BR-23:
      // `enabled = false` or a non-`شهري` type yields 0) and because whether the EMPLOYEE is
      // paid an allowance is not the same question as whether the CLIENT is billed for an
      // unworked holiday — that one is the client's recognition, applied by the billing run.
      // So an absent or zero aggregate is a normal state, not an empty answer, and the dated
      // figures are still returned. `reconciled` / `unmatchedSeconds` keep their meaning: they
      // report the gap when there IS an aggregate to compare against.
      const dated = await readUnworkedHolidayAllowances(
        tx,
        input.employmentContractId,
        `${input.period}-01`,
        periodEndOf(input.period),
      )
      const runId = await runFor(input)
      if (!runId) {
        return dated.map((allowance) => ({
          holidayDate: allowance.holidayDate,
          quantitySeconds: allowance.allowanceSeconds,
          aggregateSeconds: 0,
          reconciled: true,
          unmatchedSeconds: 0,
        }))
      }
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
      if (total === 0n && dated.length === 0) return []

      // The per-date figures are the shared computation's (above), so recognition is
      // evaluated per holiday rather than per contract. The aggregate stays the
      // cross-check, and an aggregate with no dated row behind it still reports as one
      // unreconciled row exactly as before — the billing run reads `unmatchedSeconds` to
      // refuse to bill an allowance payroll cannot account for.
      const datedRows = dated.map((allowance) => ({
        holidayDate: allowance.holidayDate,
        quantitySeconds: allowance.allowanceSeconds,
      }))
      const datedTotal = datedRows.reduce(
        (sum, row) => sum + BigInt(String(row.quantitySeconds)),
        0n,
      )
      const reconciled = total === 0n ? true : datedTotal === total
      const unmatched = total >= datedTotal ? total - datedTotal : datedTotal - total
      if (datedRows.length === 0) {
        return [{
          holidayDate: null,
          quantitySeconds: Number(total),
          aggregateSeconds: Number(total),
          reconciled: false,
          unmatchedSeconds: Number(total),
        }]
      }
      return datedRows.map((row) => ({
        ...row,
        aggregateSeconds: Number(total),
        reconciled,
        unmatchedSeconds: Number(unmatched),
      }))
    },
  }
}
