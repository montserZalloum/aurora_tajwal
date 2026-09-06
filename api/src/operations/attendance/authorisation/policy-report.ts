import type { OtPolicyReportResponse } from '@tajwal/contracts'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import { owedBy } from '../not-implemented.js'

/**
 * P3-T10 owns this file. See `queues/escalation.job.ts`'s header for why the two free
 * functions were split out of the barrel before this wave: they were the only reason two
 * lanes would have had to edit one file.
 *
 * `GET /api/overtime-authorizations/policy-report?period=` — the `not_required` section of
 * the completeness report (spec §4, added under PD-145).
 *
 * `OtPolicyReportResponse` and `OtPolicyNotRequiredFinding` were fully typed in
 * `authorisation.ts` and no §4 row returned them, so `per-department-policy`'s «`not_required`
 * appears on the completeness report» was unwritable as HTTP. It is a warning and never an
 * error: `not_required` is a legal configuration the client asked for in as many words, and
 * refusing to activate a rule set containing one would be the system arguing with its owner.
 * Reporting it every time, with the hours it let through beside it, is the whole control.
 *
 * `per-department-policy.spec.ts:489` calls the ROUTE, not this function, so the controller
 * P3-T10 registers is what makes the spec green; this signature is what the controller calls.
 */
export async function otPolicyReport(
  ctx: ScopeContext,
  period: string,
): Promise<OtPolicyReportResponse> {
  return owedBy('otPolicyReport', 'P3-T10', { ctx, period })
}
