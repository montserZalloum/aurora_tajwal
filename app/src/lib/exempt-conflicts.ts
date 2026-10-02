/**
 * The Arabic of the fingerprint-exempt CONFIGURATION CONFLICT (PD-673 R9, study
 * §12.0 / §12.0b), in ONE place, because three screens now say the same thing about
 * the same fault and a fourth translation is how they come to disagree.
 *
 * The fault itself is a dated, per-contract predicate: a person carries the
 * `fingerprint_exempt` flag AND the contract's `pay_rate_kind` is `monthly` AND a
 * `fixed_salary_no_premiums` policy resolves on that date. When the flag is set and the
 * predicate fails, the contract is **attendance-based in fact** — segments required,
 * missing punches raise the normal exceptions, pay follows its policy — and the pair
 * is a DATA fault to be corrected by HR, never a business case to accommodate. That is
 * why the wording below is «تعارض إعداد» (a conflict in the setup) and never an
 * accusation about the person.
 *
 * ## Why the reason vocabulary is a CLOSED map and not prose from the server
 * `EXEMPT_CONFLICT_REASONS` (`packages/contracts/src/identity.ts`) is three closed
 * values, and the row carries no Arabic of its own: `GET /contracts/exempt-conflicts`
 * answers a client that may be any of three languages, so the wording is the screen's.
 * A `Record<ExemptConflictReason, string>` typed against that union is what makes a
 * fourth reason a compile error rather than a screen that renders `undefined` beside
 * an operator's name.
 *
 * ## The refusal is the SAME sentence on E-2 and E-3
 * `FingerprintExemptRequiresFixedPay` is one class for one fault, so an operator is
 * told one thing regardless of which form they were on. `exemptRefusalAr` reads the
 * error's `code` — never `messageEn`, and never the prose of a status it did not
 * check — and names the offending contracts by their pay-rate label, because the
 * remediation (§12.0b) is «clear the flag, or move THESE contracts to monthly fixed
 * pay» and the person doing it needs to know which.
 */
import { EXEMPT_CONFLICT_REASONS, type Node as TargetingNode } from '@tajwal/contracts'
import { ApiError } from '../api/client'

/**
 * The reason vocabulary, derived from the CONTRACT's own constant rather than written
 * out again here: a fourth reason added server-side then lands in this file as a
 * compile error on the `Record` below, instead of rendering as `undefined` next to an
 * operator's name. (`ExemptConflictReason` exists in `api/src` for the same union, but
 * the client must take its vocabulary from the wire contract, not from the server's
 * internal alias.)
 */
export type ExemptConflictReason = (typeof EXEMPT_CONFLICT_REASONS)[number]

/**
 * Why a flagged person's contract fails the exempt predicate (§12.0), in the plain
 * words of somebody who does not know what a policy resolution is.
 *
 * `policy_not_fixed` is the one that needs care: the operator's remedy is to set the
 * exempt cohort's policy to fixed pay (A-9/A-10), not to touch the contract, so the
 * wording points at the policy rather than describing the clause that failed.
 */
export const EXEMPT_CONFLICT_REASON_AR: Record<ExemptConflictReason, string> = {
  pay_not_monthly: 'الأجر ليس شهريًا',
  policy_not_fixed: 'سياسة الإعفاء ليست راتبًا ثابتًا',
  policy_missing_on_date: 'لا توجد سياسة إعفاء سارية في هذا التاريخ',
}

/**
 * The one-line verdict a contract row carries (§12.0b's «تعارض إعداد: معفى بأجر غير
 * شهري»): the label plus the reason, so the row explains itself without a second read.
 */
export function exemptConflictVerdictAr(reason: ExemptConflictReason): string {
  return `تعارض إعداد: معفى بأجر غير شهري — ${EXEMPT_CONFLICT_REASON_AR[reason]}`
}

/**
 * The Arabic a reason renders as in a list cell, on its own. Split from
 * `exemptConflictVerdictAr` because the data-quality list puts the reason in its own
 * column and repeating «تعارض إعداد» on every row would be noise — the column header
 * already says what the list is.
 */
export function exemptConflictReasonAr(reason: ExemptConflictReason): string {
  return EXEMPT_CONFLICT_REASON_AR[reason]
}

/**
 * A rule's targeting tree, in the screen's own words: does it cover the fingerprint-exempt
 * cohort?
 *
 * ## The value is compared as a STRING on purpose
 * `packages/contracts/src/rules/targeting.ts` states the equivalence itself: «Both halves
 * of the compiler stringify before comparing, so `{attr: 'fingerprint_exempt', op: 'eq',
 * value: true}` and the same condition written `value: 'true'` are one condition». The
 * A-10 form stores whatever the value picker gave it, and for a boolean attribute that is
 * the STRING `'true'` — `conditionSchema` is a `z.union` of scalars with no coercion.
 * So the screen must accept both spellings or it would fail to warn on a rule authored
 * through its own UI.
 *
 * ## Known divergence from the server, reported rather than papered over
 * `targetsExemptCohort` in `api/src/kernel/rules/rule.service.ts` compares
 * `node.value === true` — strictly, boolean only. A rule saved from this screen therefore
 * reaches the server with a string and its own guard does not recognise the cohort, so the
 * A-9/A-10 `ReasonRequired` does not fire for it while this warning still does. The screen
 * is right per the contract and the server guard is the narrower of the two; changing that
 * guard is an api/ write-rule change outside this lane's scope, so it is reported to the
 * orchestrator rather than silently diverged around.
 */
export function targetsExemptCohort(node: TargetingNode): boolean {
  if ('all' in node) return node.all.some((child) => targetsExemptCohort(child))
  if ('any' in node) return node.any.some((child) => targetsExemptCohort(child))
  if ('not' in node) return !targetsExemptCohort(node.not)
  return (
    node.attr === 'fingerprint_exempt' &&
    node.op === 'eq' &&
    (node.value === true || node.value === 'true')
  )
}

/**
 * The A-9/A-10 warning, decided from what the operator has on the form — §12.0b's
 * "Prevent" half for the POLICY clause, which the E-2/E-3 write guard deliberately leaves
 * to this screen and the data-quality list because a policy is dated and rule-resolved.
 *
 * The three conditions are the server's own, in its order
 * (`assertExemptPolicyConflictReasoned`): the kind, then the policy parameter, then the
 * cohort. `fixed_salary_no_premiums` returns early, so a correctly-configured cohort never
 * sees the warning — a warning that fires on the right configuration is a warning operators
 * learn to dismiss, which is how a real one gets missed.
 */
export function exemptStandardPolicyWarning(
  kind: string,
  parameters: Record<string, unknown> | undefined,
  targeting: TargetingNode,
): boolean {
  if (kind !== 'fingerprint_exempt_policy') return false
  if (parameters?.['policy'] === 'fixed_salary_no_premiums') return false
  return targetsExemptCohort(targeting)
}

/**
 * The refusal the Arabic is chosen BY CODE, never by `messageEn`, and never by the status
 * alone: `ReasonRequired` also covers other rules' mandatory reasons, and a screen that
 * answered every one of them with this sentence would explain a payroll-scope reason to
 * somebody editing a classification rule.
 */
export function isExemptPolicyReasonRequired(error: ApiError | null | undefined): boolean {
  if (!error) return false
  if (error.code !== 'ReasonRequired') return false
  const warning = (error.details as { warning?: unknown } | undefined)?.warning
  return warning === 'fingerprint_exempt_standard_on_exempt_cohort'
}

/**
 * The refusal, chosen BY ERROR CODE (§12.0b). Returns `null` for any other error so a
 * caller can show this beside its own handling rather than instead of it.
 *
 * `details.contracts[]` is the server's own list of the offending contracts, each
 * with a `pay_rate_kind`; they are named by their Arabic label from
 * `app/src/api/identity.ts`'s `PAY_RATE_KIND_AR`, never by id, because an ULID on
 * screen is unreadable and §12.0b's remediation is a decision about a rate, not about
 * a row.
 *
 * The two-step remedy is stated here rather than left to the operator to work out: this
 * codebase's contract writes cannot also clear the person flag in one request
 * (`fingerprint-exempt-write-guard.ts` records that as a stopped sub-item), so «clear
 * the flag first, then amend» is the ONLY route, and an operator who is not told will
 * try the amend again.
 */
export function exemptRefusalAr(error: ApiError | null | undefined): string | null {
  if (!error) return null
  if (error.code !== 'FingerprintExemptRequiresFixedPay') return null

  const details = error.details as
    | { contracts?: { pay_rate_kind?: string }[] }
    | undefined
  const kinds = Array.isArray(details?.contracts)
    ? [...new Set(details.contracts.map((c) => c?.pay_rate_kind).filter((k): k is string => !!k))]
    : []

  // Named by label, de-duplicated, and only when the server actually named any — a
  // refusal with no readable contract is still a refusal, and inventing a list would
  // be a claim the screen cannot support.
  const named = kinds.length > 0 ? ` (${kinds.join('، ')})` : ''
  return (
    `${error.messageAr || 'الإعفاء من البصمة يتطلب أجرًا شهريًا ثابتًا'}${named}. ` +
    'لإتمام التعديل: امسح علامة «معفى من البصمة» من ملف الموظف أولًا، ثم عد إلى هنا واحفظ العقد.'
  )
}
