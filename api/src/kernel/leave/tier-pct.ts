import type pg from 'pg'

/**
 * Leave day pay percentage — the ONE resolution of «is this leave day paid?».
 *
 * ## Why this lives in `kernel/`
 * `leave_tier.pay_percentage` (0506:50-62) is the truth, and resolving it for a given leave
 * day needs the type's own ladder, the `leave_policy` rule's conditional sick schedule, and
 * the request's own `tier_applied`. `money/payroll/leave/pay.calculator.ts` already computes
 * it, but `operations/attendance` may NOT import `money/payroll` (CONVENTIONS §1 — enforced by
 * `api/test/gates/p4/dependency-law.spec.ts`), and PD-673 §12.3b needs the SAME answer on the
 * day fact so the SS day count can tell «unpaid leave» from «not leave».
 *
 * So the resolution is HERE, in a neutral module both may import, and the pay calculator
 * delegates to it. There is one implementation and no new dependency direction; the
 * alternative — a second tier walk inside `day-facts.ts` — is the drift this project treats
 * as a defect (PD-308's `slice-roster-day` note).
 *
 * ## The order, verbatim from the pay calculator
 * 1. the request's own `tier_applied` entry for that day index, when it has one (a decided
 *    request carries its resolved schedule);
 * 2. for `sick`, the `leave_policy` rule's `sick_tiers` schedule (the conditional statutory
 *    ladder — Tadamon's 50 % profile);
 * 3. the type's own `leave_tier` ladder (`condition_kind = 'none'`);
 * 4. `100.00` — an unladdered type is paid in full.
 */

type Queryable = Pick<pg.Pool, 'query'>

export type SickTier = { from_day: number; to_day: number | null; pay_percentage: string }

export type LeaveDayPercentageInput = {
  /** `leave_request.tier_applied`, written by `decide()`; null for a directly-seeded request. */
  tierApplied: Array<Record<string, unknown>> | null
  /** `leave_type.id` — read for the type's own ladder. */
  leaveTypeId: string
  /** Semantic `leave_type.kind`; only `sick` uses the policy's statutory sick schedule. */
  typeKind: string
  /** The resolved `leave_policy` parameters (may be `{}` when no rule is in effect). */
  policyParameters: Record<string, unknown>
  /** 1-based index of the day WITHIN the request. */
  dayIndex: number
}

/** The type's own unconditional ladder. */
async function typeTierPct(q: Queryable, leaveTypeId: string, dayIndex: number): Promise<string | null> {
  const { rows } = await q.query<{ pay_percentage: string }>(
    `SELECT pay_percentage::text AS pay_percentage
       FROM leave_tier
      WHERE leave_type_id = $1 AND condition_kind = 'none' AND archived_at IS NULL
        AND from_day <= $2 AND (to_day IS NULL OR to_day >= $2)
      ORDER BY sequence
      LIMIT 1`,
    [leaveTypeId, dayIndex],
  )
  return rows[0]?.pay_percentage ?? null
}

/** The `leave_policy` rule's conditional sick schedule. */
function sickTierPct(parameters: Record<string, unknown>, dayIndex: number): string | null {
  const tiers = parameters['sick_tiers']
  if (!Array.isArray(tiers)) return null
  const declared = tiers as SickTier[]
  const tier = declared.find(
    (candidate) =>
      dayIndex >= candidate.from_day && (candidate.to_day === null || dayIndex <= candidate.to_day),
  )
  return tier?.pay_percentage ?? null
}

/** The percentage for one leave day, as a decimal STRING (INV-5: never a JS number). */
export async function leaveDayPayPercentage(
  q: Queryable,
  input: LeaveDayPercentageInput,
): Promise<string> {
  const applied = input.tierApplied
  if (Array.isArray(applied) && applied.length >= input.dayIndex) {
    const entry = applied[input.dayIndex - 1]
    if (entry && typeof entry['pct'] === 'string') return entry['pct']
    if (entry && typeof entry['pay_percentage'] === 'string') return entry['pay_percentage']
  }
  if (input.typeKind === 'sick') {
    const fromRule = sickTierPct(input.policyParameters, input.dayIndex)
    if (fromRule !== null) return fromRule
  }
  return (await typeTierPct(q, input.leaveTypeId, input.dayIndex)) ?? '100.00'
}

/**
 * Is this leave day PAID? PD-673 §12.3b: a fixed-pay exempt contract counts every employed day
 * EXCEPT unpaid leave, so the day fact needs the paid/unpaid distinction the status alone
 * never carried.
 *
 * A 0 % tier is unpaid. `NUMERIC(5,2)` is compared as a number here and nowhere else — the
 * DECIMAL the rule text carries crosses the wire as a string everywhere else (INV-5).
 */
export async function leaveDayIsPaid(q: Queryable, input: LeaveDayPercentageInput): Promise<boolean> {
  const pct = await leaveDayPayPercentage(q, input)
  return Number(pct) > 0
}
