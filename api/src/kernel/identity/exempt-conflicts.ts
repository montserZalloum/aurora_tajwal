import type { ExemptFailureReason } from '../../operations/attendance/index.js'
import { fixedPayExemptVerdicts } from '../../operations/attendance/index.js'
import { appPool } from '../../platform/db/pool.js'
import { today } from '../../platform/time.js'
import { scoped, type ScopeContext } from '../iam/index.js'
/**
 * PD-673 R9 / study §12.0b **Detect** — the data-quality read surface for exempt/pay
 * CONFIGURATION CONFLICTS.
 *
 * ## What it lists
 * Every CONTRACT whose person carries `fingerprint_exempt` while the §12.0 predicate
 * fails on the requested date, with the clause that failed. A flagged person on a
 * `يوميّات`/hourly contract is attendance-based in fact (§12.0): segments required,
 * missing punches raise the normal exceptions, pay follows its policy, billing comes
 * from attendance. The write-time refusals (E-2/E-3, `fingerprint-exempt-write-guard.ts`)
 * stop NEW conflicts; this lists the ones already in the data, which is the only way HR
 * can find them — §12.0b's remediation is «clear the flag, or move the contract to
 * monthly fixed pay», and neither is discoverable without the list.
 *
 * ## Why the predicate is CALLED and not re-derived
 * `fixedPayExemptVerdicts` is the ONE dated, per-contract answer (§12.0), and it is asked
 * here rather than reimplemented, exactly as payroll, day-facts and the pairing queue ask
 * it. Two of the three reasons (`policy_not_fixed`, `policy_missing_on_date`) cannot be
 * computed at all without resolving a dated rule set — the whole reason §12.0b puts
 * Detect in a rule-resolving module rather than in the write guard.
 *
 * ## Why it lives here
 * It is a CONTRACT list with a person on it, so it belongs beside the person and contract
 * reads. CONVENTIONS §1 keeps `kernel/identity` from importing `operations/attendance`
 * (the `onboarding/` hook registries are how the two normally meet), so this module
 * imports the attendance barrel for the ONE predicate rather than re-deriving it — the
 * same narrow cross-module import `kernel/identity/merge/movers.ts` already makes for
 * `operations/attendance/cross-contract-overlap-live.js`. A registry would be the heavier
 * answer, and this read has exactly one consumer.
 *
 * ## Candidates are the contracts LIVE ON `on`
 * A contract that is not in force on the requested date cannot be a conflict an operator
 * should fix today, and §12.0b's remediation («clear the flag, or move THIS contract to
 * monthly fixed pay») is about contracts that are running. So the candidate set is the
 * half-open `[effective_from, effective_to)` window, the same liveness the E-2/E-3 write
 * guard uses — one definition of "live" for both halves of §12.0b.
 *
 * ## The scope
 * Scoped by legal entity ONLY, through the same `scoped()`/`SCOPE_COLUMNS` pair the
 * contract reads use, for the same reason named there: naming more dimensions fails CLOSED
 * and would answer «no rows» to every staff context. The predicate itself is not
 * tenant-filtered, so the scope predicate is what keeps one entity's conflicts out of
 * another's list.
 */

/** A contract-level conflict, as the remediation list needs it: who, which contract, why. */
/**
 * The §12.0b report's `reason` vocabulary. It is the predicate's OWN vocabulary minus
 * `not_flagged` — a contract whose person is not flagged is not a conflict and is never
 * listed — and never `null`, which the predicate returns only together with `exempt: true`.
 * The wire schema declares exactly these three, so the row type says the same thing rather
 * than being merely assignable to it.
 */
export type ExemptConflictReason = Exclude<ExemptFailureReason, 'not_flagged'>

export type ExemptConflictRow = {
  person_id: string
  person_name_ar: string
  master_job_number: string | null
  employment_contract_id: string
  pay_rate_kind: string
  /** The §12.0 clause that failed. */
  reason: ExemptConflictReason
  effective_from: string
  effective_to: string | null
}

const SCOPE_COLUMNS = { legal_entity: 'c.legal_entity_id' } as const

/**
 * `on` defaults to today. The predicate is DATED (§12.0), so this is a real parameter
 * and not a convenience: a cohort that was correct last month and conflicts this month
 * only answers when the caller says which month to ask about.
 */
export async function listExemptConflicts(
  ctx: ScopeContext,
  on: string = today(),
): Promise<ExemptConflictRow[]> {
  // Candidates first, scoped: every contract of a FLAGGED person in the caller's legal
  // entity. The predicate then decides, so a contract that passes is not listed.
  const candidates = scoped(
    {
      text: `SELECT c.id, c.person_id, c.pay_rate_kind,
                    c.effective_from::text AS effective_from,
                    c.effective_to::text AS effective_to,
                    p.name_ar, p.master_job_number
               FROM employment_contract c
               JOIN person p ON p.id = c.person_id
              WHERE p.fingerprint_exempt = true
                AND c.effective_from <= $1::date
                AND (c.effective_to IS NULL OR c.effective_to > $1::date)`,
      values: [on],
    },
    ctx,
    SCOPE_COLUMNS,
  )
  const { rows } = await appPool().query<{
    id: string
    person_id: string
    pay_rate_kind: string
    effective_from: string
    effective_to: string | null
    name_ar: string
    master_job_number: string | null
  }>(`${candidates.text} ORDER BY c.person_id, c.id`, candidates.values)

  if (rows.length === 0) return []

  // ONE batched predicate call for every candidate (§12.0's answer, not a re-derivation).
  const verdicts = await fixedPayExemptVerdicts(
    rows.map((row) => row.id),
    on,
    on,
  )

  const out: ExemptConflictRow[] = []
  for (const row of rows) {
    const verdict = verdicts.get(`${row.id}|${on}`)
    if (!verdict) continue
    // `not_flagged` cannot happen (the query filters on the flag) and an exempt contract
    // is not a conflict. Excluding both explicitly rather than relying on the query means
    // a future change to the candidate SQL cannot silently start listing a passing
    // contract as broken.
    if (verdict.exempt) continue
    const reason = verdict.reason
    if (reason === null || reason === 'not_flagged') continue
    out.push({
      person_id: row.person_id,
      person_name_ar: row.name_ar,
      master_job_number: row.master_job_number,
      employment_contract_id: row.id,
      pay_rate_kind: row.pay_rate_kind,
      reason,
      effective_from: row.effective_from,
      effective_to: row.effective_to,
    })
  }
  return out
}
