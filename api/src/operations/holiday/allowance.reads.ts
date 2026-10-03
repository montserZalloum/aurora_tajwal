import { rosterDays } from '../rostering/index.js'
import type { Tx } from '../../platform/db/tx.js'
import {
  unworkedHolidayAllowances,
  type AllowanceDayState,
  type AllowanceRosterDay,
  type UnworkedHolidayAllowance,
} from './unworked-allowance.js'

/**
 * Reads the three facts the unworked-holiday rule needs — roster cover, the leave/absence
 * verdict and whether the day was worked — and hands them to the ONE pure function in
 * `unworked-allowance.ts`. This is the reader both money consumers share, so the payroll
 * aggregate and the billing per-date lines are computed from the same three inputs rather
 * than from a classification row that stops existing at cut-over (PD-673 R10, §12.4b).
 *
 * The three facts, and why each is read from where it is read:
 *
 *   - ROSTER, from `rosterDays(... 'payroll')` — the same walk `run/inputs.ts` already
 *     classifies from, so the day kind and the day's own seconds cannot disagree between the
 *     two consumers. The `payroll` face is deliberate: the holiday allowance is a payroll
 *     entitlement, and a `billing`-face special period is a billing adjustment that must not
 *     manufacture or suppress an allowance.
 *   - LEAVE, from approved `leave_request` rows — a leave day is `leave_pay`'s subject
 *     (PD-673 §12.2), so the allowance must not be raised for it a second time. PAID and
 *     UNPAID leave alike are refused here: the day is accounted for either way, and the paid
 *     flag decides only whether the fixed-pay exempt path deducts it (R13, §12.2 item 3).
 *   - WORKED, from `attendance_record.payable_seconds > 0` — the exact test the classification
 *     arm used (`roster-comparison.ts`: `phAllowance: actual === 0 ? roster.seconds : 0`, with
 *     `actual` being `payable_seconds`). Reading it from the record PRESERVES today's treatment
 *     rather than restating it: no record ⇒ unworked, a record reduced to zero by an adjustment
 *     ⇒ still unworked (R10 calls that «a reduced day, not a state», and it is priced as
 *     worked hours at the premium), a worked day ⇒ no allowance, its hours are the
 *     `holiday_work` line's business instead.
 *
 * `voided_by_reattribution` shells (PD-619) carry no segments and are not attendance (R10), so
 * they are excluded from the worked test — a re-attributed day is not worked time.
 *
 * The employment window comes from the contract row rather than a second source: R9's day-state
 * precedence puts `not_employed` first, and a date the contract does not cover is not the
 * person's holiday.
 */
export async function readUnworkedHolidayAllowances(
  tx: Tx,
  employmentContractId: string,
  from: string,
  to: string,
): Promise<UnworkedHolidayAllowance[]> {
  const { rows: contractRows } = await tx.query<{
    effective_from: string
    effective_to: string | null
  }>(
    `SELECT to_char(ec.effective_from, 'YYYY-MM-DD') AS effective_from,
            to_char(ec.effective_to, 'YYYY-MM-DD') AS effective_to
       FROM employment_contract ec
      WHERE ec.id = $1`,
    [employmentContractId],
  )
  const contract = contractRows[0]
  if (contract === undefined) return []

  const { rows: workedRows } = await tx.query<{ entry_date: string }>(
    `SELECT to_char(ar.entry_date, 'YYYY-MM-DD') AS entry_date
       FROM attendance_record ar
      WHERE ar.employment_contract_id = $1
        AND ar.entry_date >= $2::date
        AND ar.entry_date <= $3::date
        AND ar.payable_seconds > 0
        AND NOT COALESCE(ar.voided_by_reattribution, false)
      ORDER BY ar.entry_date`,
    [employmentContractId, from, to],
  )
  const workedDates = new Set(workedRows.map((row) => row.entry_date))

  const { rows: leaveRows } = await tx.query<{ from_date: string; to_date: string }>(
    `SELECT to_char(lr.from_date, 'YYYY-MM-DD') AS from_date,
            to_char(lr.to_date, 'YYYY-MM-DD') AS to_date
       FROM leave_request lr
      WHERE lr.employment_contract_id = $1
        AND lr.status = 'approved'
        AND lr.from_date <= $3::date
        AND lr.to_date >= $2::date
      ORDER BY lr.from_date`,
    [employmentContractId, from, to],
  )

  const roster = await rosterDays([employmentContractId], from, to, 'payroll', tx)
  const days: AllowanceRosterDay[] = roster.map((day) => ({
    date: day.date,
    dayKind: day.day_kind,
    rosterSeconds: day.roster_seconds,
  }))

  // The roster is authoritative and is the WHOLE story after cut-over: it needs no record,
  // which is the point. But a day that DOES carry a classification row has already had the
  // same question answered once, by `roster-comparison.ts`, and that answer is what the day
  // is worth — for a reduced day (segments exist, an adjustment took the payable to zero)
  // and for any pre-cut-over row the roster is not marked for. Dropping it would make the
  // two sources disagree on a day where both have an opinion, so the classified days are
  // MERGED in as a second source of the same fact rather than a second rule: the key is the
  // date, so a day both sources call a holiday is still one day, and its own classified
  // allowance seconds are what the pure function carries.
  const { rows: classifiedRows } = await tx.query<{ entry_date: string; ph_allowance_seconds: number | string }>(
    `SELECT to_char(dc.entry_date, 'YYYY-MM-DD') AS entry_date, dc.ph_allowance_seconds
       FROM day_classification dc
       JOIN employment_contract ec ON ec.id = dc.employment_contract_id
      WHERE dc.legal_entity_id = (SELECT ec2.legal_entity_id FROM employment_contract ec2 WHERE ec2.id = $1)
        AND dc.employment_contract_id = $1
        AND dc.entry_date >= $2::date
        AND dc.entry_date <= $3::date
        AND dc.ph_allowance_seconds > 0
      ORDER BY dc.entry_date ASC, dc.id ASC`,
    [employmentContractId, from, to],
  )
  const byDate = new Map(days.map((day) => [day.date, day]))
  for (const row of classifiedRows) {
    const existing = byDate.get(row.entry_date)
    if (existing === undefined) {
      byDate.set(row.entry_date, {
        date: row.entry_date,
        dayKind: 'public_holiday',
        rosterSeconds: Number(row.ph_allowance_seconds),
      })
    } else if (existing.dayKind !== 'public_holiday' && existing.rosterSeconds <= 0) {
      // The roster knows the day but not as a holiday with seconds of its own; the
      // classified allowance is the day's worth, and it is the number that was already
      // being billed.
      byDate.set(row.entry_date, {
        date: row.entry_date,
        dayKind: 'public_holiday',
        rosterSeconds: Number(row.ph_allowance_seconds),
      })
    }
  }

  return unworkedHolidayAllowances([...byDate.values()], (day): AllowanceDayState => ({
    employed: day.date >= contract.effective_from && (contract.effective_to === null || day.date < contract.effective_to),
    onLeave: leaveRows.some((row) => row.from_date <= day.date && day.date <= row.to_date),
    worked: workedDates.has(day.date),
  }))
}
