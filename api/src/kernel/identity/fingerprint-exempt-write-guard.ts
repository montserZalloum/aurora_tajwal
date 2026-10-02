import {
  FingerprintExemptRequiresFixedPay,
  type FingerprintExemptOffendingContract,
} from '@tajwal/contracts'
import { today } from '../../platform/time.js'
import type { Tx } from '../../platform/db/tx.js'

/**
 * PD-673 R9 / study §12.0b (OD-6) — the WRITE-TIME half of the exempt predicate.
 *
 * ## Why this file exists and what it deliberately does NOT contain
 * «fingerprint-exempt» is ONE dated, per-contract predicate implemented at
 * `operations/attendance/facts/fixed-pay-exempt.ts`: the person flag AND
 * `pay_rate_kind = 'monthly'` AND a `fixed_salary_no_premiums` policy resolved for
 * that contract on that date (§12.0). That module is the single answer, and this one
 * does not re-derive it — it asks the one clause that a WRITE can be judged on before
 * any of the three exists yet.
 *
 * The clause is `pay_rate_kind = 'monthly'`, and nothing here reads the policy. That is
 * the whole design: E-2 and E-3 are refusals about a CONTRACT'S RATE, and a rate is
 * knowable from the request and the stored rows alone. The policy clause is dated and
 * rule-resolved, so it cannot be judged at write time without resolving a rule set the
 * write is not even about (a draft set is being edited, not activated) — a policy
 * refusal here would refuse a save for a rule that is not in force, which is why §12.0b
 * puts the policy in **Detect** (the data-quality list, and the A-9/A-10 rule warning)
 * and leaves only the rate in **Prevent**. The two halves are deliberately not merged.
 *
 * A person flagged exempt whose contract FAILS the rate clause is a CONFIGURATION
 * CONFLICT (§12.0), not a business case: their pay IS attendance-based, so the
 * fixed-salary path must never run for them. The contract is attendance-based until the
 * data is corrected, and the remediation (§12.0b) is HR's: clear the flag, or move the
 * contract to monthly fixed pay.
 */

/** Half-open `[from, to)`, the same liveness the contract overlap guard uses. */
const LIVE_ON = `effective_from <= $2 AND (effective_to IS NULL OR effective_to > $2)`

type Queryable = Pick<Tx, 'query'>

/**
 * The person's undated flag. Read on its own rather than through the attendance
 * predicate, because the predicate is per CONTRACT and per DATE: E-2 is about the
 * person, and the contracts that make it impossible are listed by their own read
 * below.
 */
async function personIsFlaggedExempt(
  queryable: Queryable,
  personId: string,
): Promise<boolean> {
  const { rows } = await queryable.query<{ fingerprint_exempt: boolean }>(
    'SELECT fingerprint_exempt FROM person WHERE id = $1',
    [personId],
  )
  return rows[0]?.fingerprint_exempt === true
}

/**
 * E-2's evidence: every LIVE contract of the person whose pay rate kind is not
 * `monthly`, named with its rate kind. «Live» is evaluated ON THE DATE the predicate
 * is dated by, so an amendment effective next month is not refused for a conflict that
 * only starts next month — and one effective today is.
 */
export async function liveNonMonthlyContracts(
  queryable: Queryable,
  personId: string,
  on = today(),
): Promise<FingerprintExemptOffendingContract[]> {
  const { rows } = await queryable.query<{
    id: string
    pay_rate_kind: string
  }>(
    `SELECT id, pay_rate_kind FROM employment_contract
      WHERE person_id = $1 AND pay_rate_kind <> 'monthly' AND ${LIVE_ON}
      ORDER BY id`,
    [personId, on],
  )
  return rows.map((row) => ({
    employment_contract_id: row.id,
    pay_rate_kind: row.pay_rate_kind,
    relation: 'live' as const,
  }))
}

/**
 * E-2 — `PUT /persons/{id}` (and the create path's sibling) setting
 * `fingerprint_exempt = true` on a person holding a live non-monthly contract.
 *
 * Raises the ONE 422 (§12.0b), so E-2 and E-3 read identically to an operator. Called
 * only when the patch actually turns the flag ON: re-saving a person who is already
 * flagged and already in conflict must not be blocked by a conflict the write did not
 * create, or no unrelated field on that person could ever be edited again.
 */
export async function assertExemptFlagAllowed(
  queryable: Queryable,
  personId: string,
  input: { fingerprint_exempt?: boolean | null },
  on = today(),
): Promise<void> {
  if (input.fingerprint_exempt !== true) return
  const contracts = await liveNonMonthlyContracts(queryable, personId, on)
  if (contracts.length === 0) return
  throw new FingerprintExemptRequiresFixedPay({ personId, contracts, refusal: 'E-2' })
}

/**
 * E-3 — creating or amending an employment contract to a non-monthly pay rate kind for
 * a person whose flag is set.
 *
 * ## The «unless the same request clears the flag» branch is NOT EXPRESSIBLE — reported
 * §12.0b allows an amendment that both moves the contract off monthly and clears the
 * flag. This codebase's request shape cannot express that: `createContractSchema`
 * (`packages/contracts/src/identity.ts:432`) and `amendContractSchema` (`:518`, through
 * `contractChangesSchema` at `:486`, a `strictObject` of CONTRACT fields only) carry no
 * person-flag field at all, so a single request can never touch `person.fingerprint_exempt`.
 * Rather than invent a side channel the plan did not ask for, the refusal is implemented
 * as unconditional here and the two-write route (clear the flag on the person, then write
 * the contract) is the operator's path. That is reported as a STOPPED sub-item.
 */
export async function assertPayKindAllowedForFlaggedPerson(
  queryable: Queryable,
  personId: string,
  payRateKind: string,
  relation: 'being_created' | 'being_amended',
): Promise<void> {
  if (payRateKind === 'monthly') return
  if (!(await personIsFlaggedExempt(queryable, personId))) return
  throw new FingerprintExemptRequiresFixedPay({
    personId,
    contracts: [
      {
        // The contract has no id yet on the create path; the write being refused names
        // it through `relation` and the caller's own request.
        employment_contract_id: '',
        pay_rate_kind: payRateKind,
        relation,
      },
    ],
    refusal: 'E-3',
  })
}
