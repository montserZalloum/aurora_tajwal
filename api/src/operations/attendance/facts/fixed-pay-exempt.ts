import type { Tx } from '../../../platform/db/tx.js'

/**
 * ONE hook, ONE call site, ONE owner — and today the answer is always «no» (PD-673 R7's
 * last sentence, study §15.4: «A fixed-pay exempt contract never gets a `segment_conflict`,
 * halt or hold from its stray punches», R9).
 *
 * ## Why this file exists as a stub rather than not existing
 * WS-C's arrival matrix has a carve-out that depends on WS-X's `isFixedPayExempt`
 * (`api/src/operations/attendance/facts/fixed-pay-exempt.ts` on the WS-X1 branch, §12.0).
 * Writing the held-or-effective decision without the carve-out would give every
 * fingerprint-exempt worker a critical `segment_conflict` ticket for punches R9 says must
 * raise nothing — and writing the predicate HERE would fork §12.0's one definition into a
 * second implementation that could not be dated, could not read the resolved
 * `fingerprint_exempt_policy` rule, and would silently disagree with payroll.
 *
 * So the call site exists NOW, named for what it decides, with the answer hard-coded to
 * «no exempt» and the TODO naming the branch that owns the real one. The orchestrator wires
 * the WS-X1 body in at merge; until then the carve-out is unreachable and the matrix is
 * exactly R7 without it.
 *
 * ## What the real implementation must keep
 * `isFixedPayExempt` is PER CONTRACT AND PER DATE, not per person: a person flagged exempt
 * who holds a monthly contract and a يوميات contract is exempt on the first and
 * attendance-based on the second (§12.0). The contract under test is therefore the one the
 * held segment is being attributed to, and the date is the segment's own `entry_date` — not
 * the punch instant and not «today».
 */
export async function conflictExemptForPerson(
  tx: Pick<Tx, 'query'>,
  _personId: string,
  _contractId: string,
  _entryDate: string,
): Promise<boolean> {
  // TODO(WS-X1): replace with the dated per-contract predicate of §12.0 —
  //   person.fingerprint_exempt AND employment_contract.pay_rate_kind = 'monthly' AND the
  //   resolved fingerprint_exempt_policy on `_entryDate` = 'fixed_salary_no_premiums'.
  // Until that branch lands, every contract is attendance-based here, so the arrival matrix
  // runs for exempt workers too. That is a TIGHTER, never a looser, behaviour: a held
  // segment and a review ticket are evidence-keeping acts, and R9's carve-out is about not
  // raising a queue item, halt or hold over stray punches — none of which this stub does.
  void tx
  return false
}
