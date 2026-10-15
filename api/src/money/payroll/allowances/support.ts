import type pg from 'pg'
import { appPool } from '../../../platform/db/pool.js'
import { currentTx } from '../../../platform/db/tx.js'

/**
 * P5-T09 — the small shared read helpers the allowance calculator and the rate-change
 * splitter both need (spec §2.8, §2.13). Not a module boundary: these files live under
 * `money/payroll/allowances/` and are imported by that lane's own factories only.
 *
 * PD-363 says the RUN reads and the pure calculators price. This lane's calculator is
 * not pure — no run is in play in the gate specs (T05's lifecycle is a separate lane),
 * so it reads the contract-period itself. The read shapes here are the contract facts
 * and the period's date bounds; nothing is written.
 */

/** The request's transaction when there is one (`platform/db/tx.ts`), the app pool otherwise. */
export function queryable(): Pick<pg.Pool, 'query'> {
  return currentTx() ?? appPool()
}

/** One contract-period's business-date bounds, `[from, to]` inclusive, from a `yyyy-MM`. */
export function periodBounds(periodRef: string): { from: string; to: string } {
  const match = /^(\d{4})-(\d{2})$/.exec(periodRef)
  if (!match) {
    throw new RangeError(`allowances: ${JSON.stringify(periodRef)} is not a period (yyyy-MM)`)
  }
  const year = Number(match[1])
  const month = Number(match[2])
  if (month < 1 || month > 12) {
    throw new RangeError(`allowances: ${JSON.stringify(periodRef)} is not a period (yyyy-MM)`)
  }
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return {
    from: `${match[1]}-${match[2]}-01`,
    to: `${match[1]}-${match[2]}-${String(last).padStart(2, '0')}`,
  }
}

/** The contract facts the allowance and rate-change reads resolve a subject and price from. */
export type ContractFacts = {
  id: string
  legalEntityId: string
  legalEntityCode: string
  personId: string
  siteId: string
  departmentId: string | null
  jobTitleId: string
  gradeId: string | null
  contractTypeId: string | null
  attendanceType: string
  payRate: string
  payRateKind: string
  effectiveFrom: string
  effectiveTo: string | null
}

type ContractRow = {
  id: string
  legal_entity_id: string
  legal_entity_code: string
  person_id: string
  site_id: string
  department_id: string | null
  job_title_id: string
  grade_id: string | null
  contract_type_id: string | null
  attendance_type: string
  pay_rate: string
  pay_rate_kind: string
  effective_from: string
  effective_to: string | null
}

/** One contract, joined to its legal entity's CODE (what the resolver targets on). */
export async function loadContract(
  q: Pick<pg.Pool, 'query'>,
  contractId: string,
): Promise<ContractFacts | undefined> {
  const { rows } = await q.query<ContractRow>(
    `SELECT c.id, c.legal_entity_id, le.code AS legal_entity_code, c.person_id,
            c.site_id, c.department_id, c.job_title_id, c.grade_id, c.contract_type_id,
            c.attendance_type, c.pay_rate::text AS pay_rate, c.pay_rate_kind,
            c.effective_from::text AS effective_from, c.effective_to::text AS effective_to
       FROM employment_contract c
       JOIN legal_entity le ON le.id = c.legal_entity_id
      WHERE c.id = $1`,
    [contractId],
  )
  const row = rows[0]
  if (!row) return undefined
  return {
    id: row.id,
    legalEntityId: row.legal_entity_id,
    legalEntityCode: row.legal_entity_code,
    personId: row.person_id,
    siteId: row.site_id,
    departmentId: row.department_id,
    jobTitleId: row.job_title_id,
    gradeId: row.grade_id,
    contractTypeId: row.contract_type_id,
    attendanceType: row.attendance_type,
    payRate: row.pay_rate,
    payRateKind: row.pay_rate_kind,
    effectiveFrom: row.effective_from,
    effectiveTo: row.effective_to,
  }
}

/**
 * The period's pattern work days and worked days for one contract, over an inclusive
 * `[from, to]` window (spec §2.8, DD-14).
 *
 * DENOMINATOR — the contract's `pattern_day` work days (`day_kind = 'work'`, never
 * المطلوب), read through `rostering_day()` (0299), which is the override-first walk
 * phase 2 already owns. For daily-wage contracts, a PH overlay on a work pattern day is
 * counted as a normal pattern day (G-64 / requirements §4.4); rest remains rest.
 *
 * NUMERATOR — spec §2.8's `days_with_basic > 0`. Where phase-4 rows exist for the window
 * they are the ONLY source (`day_classification.basic_seconds > 0`): a worked rest day
 * carries its seconds in the rest bucket and is NOT a worked pattern day of the ratio
 * (maint's BA is basic_days ÷ pattern_days — P5-FIX-08 b; the earlier «presence, not
 * bucket» reading counted the Friday and overpaid 1/21). A month with no classification
 * (the gate fixtures' `classify: false`) falls back to the attendance record's own
 * `payable_seconds`. A worked 6 h transition day carries a positive figure and counts as
 * a FULL day; a PH day is excluded from the numerator even when it was worked, because a
 * PH's pay is the holiday machinery's, not this ratio's. Daily-wage PH dates are ordinary
 * work days under §4.4, so their positive basic classification remains in the numerator.
 */
export async function countPatternAndWorked(
  q: Pick<pg.Pool, 'query'>,
  contractId: string,
  from: string,
  to: string,
  /**
   * PD-673 §12.2 item 4 — the fixed-pay exempt numerator. Absent for every attendance-based
   * contract, which keeps the classification/record walk below unchanged.
   */
  fixedPayExempt?: { unpaidLeaveDates: readonly string[] },
  dailyWage = false,
): Promise<{ patternDays: number; workedDays: number }> {
  const pattern = await q.query<{ n: number }>(
    `SELECT count(*)::int AS n
       FROM rostering_day(ARRAY[$1]::text[], $2::date, $3::date)
      WHERE day_kind = 'work'
         OR ($4::boolean AND day_kind = 'public_holiday')`,
    [contractId, from, to, dailyWage],
  )
  const ph = await q.query<{ date: string }>(
    `SELECT date::text AS date
       FROM rostering_day(ARRAY[$1]::text[], $2::date, $3::date)
      WHERE day_kind = 'public_holiday'`,
    [contractId, from, to],
  )
  const publicHolidays = new Set(ph.rows.map((row) => row.date))

  const classified = await q.query<{ date: string }>(
    `SELECT DISTINCT entry_date::text AS date
       FROM day_classification
      WHERE employment_contract_id = $1
        AND entry_date BETWEEN $2::date AND $3::date
        AND basic_seconds > 0`,
    [contractId, from, to],
  )
  const anyClassified = await q.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM day_classification
      WHERE employment_contract_id = $1 AND entry_date BETWEEN $2::date AND $3::date`,
    [contractId, from, to],
  )
  // PD-673 §12.2 item 4 — a fixed-pay exempt contract has NO segments, NO records and NO
  // classification rows, because none is ever created for it (R9/D4: nothing is created to
  // compensate for a missing punch, and its pay never comes from IN/OUT). The classified
  // walk therefore returns 0 and the exempt slip is paid 0 of a general allowance it is
  // plainly entitled to.
  //
  // The numerator for such a contract is its ENTITLED days, read from the same roster walk
  // the denominator already uses: a pattern work day the contract was LIVE on, less the
  // unpaid leave days. That is the day-state reading §12.2 item 4 asks for without a second
  // walk of `day-facts` — for a fixed-pay exempt contract the only day states in play are
  // `not_employed` (outside the employment window, excluded here), `exempt` (a rostered
  // work day, counted) and `leave` (counted when PAID, excluded when the tier pays 0 %,
  // which is what the caller resolved with `kernel/leave/tier-pct.ts`).
  if (fixedPayExempt) {
    const unpaid = new Set(fixedPayExempt.unpaidLeaveDates)
    const { rows: entitled } = await q.query<{ date: string }>(
      `SELECT rd.date::text AS date
         FROM rostering_day(ARRAY[$1]::text[], $2::date, $3::date) rd
         JOIN employment_contract ec ON ec.id = $1
        WHERE (rd.day_kind = 'work'
            OR ($4::boolean AND rd.day_kind = 'public_holiday'))
          AND rd.date >= GREATEST($2::date, ec.effective_from)
          AND rd.date < COALESCE(ec.effective_to, $3::date + 1)
        ORDER BY rd.date`,
      [contractId, from, to, dailyWage],
    )
    return {
      patternDays: pattern.rows[0]?.n ?? 0,
      workedDays: entitled.filter((row) => !unpaid.has(row.date)).length,
    }
  }

  // PD-673 R10 — VERDICT: NO CHANGE, AND THE NUMERATOR LOSES NOTHING. Both arms of this
  // walk were already counting WORKED days rather than RECORDED days, which is why the day
  // states that R10 deletes do not shrink it:
  //   · the classified arm asks for `basic_seconds > 0`, and a typed-zero record's
  //     classification has `basic_seconds = 0` — it was never in this numerator;
  //   · the fallback arm asks for `payable_seconds > 0`, and a typed-zero record is 0 for the
  //     same reason.
  // So a work day with no attendance contributed nothing before and contributes nothing now.
  // What changes is only WHERE the day came from, and for this reader that is unobservable.
  // A reduced day — segments that exist but whose payable an adjustment cut to 0 (R10) — is
  // also correctly still excluded: it is a REDUCED DAY, not a full one, and this ratio has
  // always wanted worked days.
  const worked =
    (anyClassified.rows[0]?.n ?? 0) > 0
      ? classified
      : await q.query<{ date: string }>(
          `SELECT DISTINCT entry_date::text AS date
             FROM attendance_record
            WHERE employment_contract_id = $1
              AND entry_date BETWEEN $2::date AND $3::date
              AND payable_seconds > 0`,
          [contractId, from, to],
        )
  const workedDays = worked.rows.filter((row) => dailyWage || !publicHolidays.has(row.date)).length

  return { patternDays: pattern.rows[0]?.n ?? 0, workedDays }
}
