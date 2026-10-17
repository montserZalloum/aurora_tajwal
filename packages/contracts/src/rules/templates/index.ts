import type { ZodTypeAny } from 'zod'
import { RULE_KINDS, type RuleKind } from '../kinds.js'
import { allowanceProrationParameters } from './allowance_proration.js'
import { billingOtParameters } from './billing_ot.js'
import { billingRecognitionParameters } from './billing_recognition.js'
import { classificationSourceParameters } from './classification_source.js'
import { correctionPolicyParameters } from './correction_policy.js'
import { eosParameters } from './eos.js'
import { fingerprintExemptPolicyParameters } from './fingerprint_exempt_policy.js'
import { gracePolicyParameters } from './grace_policy.js'
import { holidayAllowanceParameters } from './holiday_allowance.js'
import { incomeTaxParameters } from './income_tax.js'
import { latenessPolicyParameters } from './lateness_policy.js'
import { leavePolicyParameters } from './leave_policy.js'
import { absencePolicyParameters } from './absence_policy.js'
import { midnightPhParameters } from './midnight_ph.js'
import { otAuthorizationParameters } from './ot_authorization.js'
import { otRuleParameters } from './ot_rule.js'
import {
  payModelParameters,
  PAY_MODEL_CODES,
  PAY_MODEL_TEMPLATE_SCHEMAS,
  type PayModelCode,
} from './pay_model.js'
import { phMultiplierParameters } from './ph_multiplier.js'
import { qualifyingDayParameters } from './qualifying_day.js'
import { queueSlaParameters } from './queue_sla.js'
import { restDayMultiplierParameters } from './rest_day_multiplier.js'
import { restProrationParameters } from './rest_proration.js'
import { roundingParameters } from './rounding.js'
import { ssAllocationParameters } from './ss_allocation.js'
import { ssPolicyParameters } from './ss_policy.js'
import { transitionDayParameters } from './transition_day.js'

/**
 * One Zod schema per rule kind, every field carrying a default (guardrail 1).
 *
 * These are the source `rule_template.parameter_schema` is generated from (spec
 * §1.2) and the schemas the A-10 editor builds its parameter forms with
 * (CONVENTIONS §6). The save path validates a rule's parameters against the
 * schema STORED ON THE TEMPLATE ROW, not these directly, so that a new template
 * version can add a parameter without a redeploy — these are what get stored.
 */

export { templateEnabled, templateMoney } from './common.js'

export { allowanceProrationParameters } from './allowance_proration.js'
export type { AllowanceProrationParameters } from './allowance_proration.js'
export { billingOtParameters } from './billing_ot.js'
export type { BillingOtParameters } from './billing_ot.js'
export { billingRecognitionParameters } from './billing_recognition.js'
export type { BillingRecognitionParameters } from './billing_recognition.js'
export { classificationSourceParameters } from './classification_source.js'
export type { ClassificationSourceParameters } from './classification_source.js'
export { correctionPolicyParameters } from './correction_policy.js'
export type { CorrectionPolicyParameters } from './correction_policy.js'
export { eosParameters, EOS_WAGE_BASES, EOS_WAGE_BASE_LABEL_AR } from './eos.js'
export type { EosParameters, EosWageBase } from './eos.js'
export {
  fingerprintExemptPolicyParameters,
  fingerprintExemptPolicySeedParameters,
} from './fingerprint_exempt_policy.js'
export type { FingerprintExemptPolicyParameters } from './fingerprint_exempt_policy.js'
export { gracePolicyParameters } from './grace_policy.js'
export type { GracePolicyParameters } from './grace_policy.js'
export { holidayAllowanceParameters } from './holiday_allowance.js'
export type { HolidayAllowanceParameters } from './holiday_allowance.js'
export { incomeTaxParameters } from './income_tax.js'
export type { IncomeTaxParameters } from './income_tax.js'
export { leavePolicyParameters } from './leave_policy.js'
export type { LeavePolicyParameters } from './leave_policy.js'
export { midnightPhParameters } from './midnight_ph.js'
export type { MidnightPhParameters } from './midnight_ph.js'
export { otAuthorizationParameters } from './ot_authorization.js'
export type { OtAuthorizationParameters } from './ot_authorization.js'
export { otRuleParameters } from './ot_rule.js'
export type { OtRuleParameters } from './ot_rule.js'
export {
  payModelParameters,
  payModelParametersFor,
  payModelMonthlyParameters,
  payModelShiftsParameters,
  payModelDailyWageParameters,
  payModelLumpSumParameters,
  payModelAllOrProrateParameters,
  payModelFlatCycleParameters,
  PAY_MODEL_CODES,
  PAY_MODEL_TEMPLATE_SCHEMAS,
  DAILY_WAGE_DAY_DIVISORS,
} from './pay_model.js'
export type {
  PayModelParameters,
  PayModelCode,
  PayModelMonthlyParameters,
  PayModelShiftsParameters,
  PayModelDailyWageParameters,
  PayModelLumpSumParameters,
  PayModelAllOrProrateParameters,
  PayModelFlatCycleParameters,
} from './pay_model.js'
export { phMultiplierParameters } from './ph_multiplier.js'
export type { PhMultiplierParameters } from './ph_multiplier.js'
export { qualifyingDayParameters } from './qualifying_day.js'
export type { QualifyingDayParameters } from './qualifying_day.js'
export {
  queueSlaParameters,
  queueSlaKindOverride,
  resolveQueueSla,
  QUEUE_KINDS_BLOCKING_CLOSE,
} from './queue_sla.js'
export type { QueueSlaParameters, QueueSlaKindOverride, ResolvedQueueSla } from './queue_sla.js'
export { restDayMultiplierParameters } from './rest_day_multiplier.js'
export type { RestDayMultiplierParameters } from './rest_day_multiplier.js'
export { restProrationParameters } from './rest_proration.js'
export type { RestProrationParameters } from './rest_proration.js'
export {
  roundingParameters,
  LEGACY_UNCONFIRMED_ROUNDING_DEFAULT_NOTE,
  isLegacyUnconfirmedSystemRoundingDefault,
  ROUNDING_GRANULARITIES,
  ROUNDING_APPLIED_AT,
  ROUNDING_STEP_SECONDS,
} from './rounding.js'
export type { RoundingParameters, RoundingGranularity, RoundingAppliedAt } from './rounding.js'
export { ssAllocationParameters } from './ss_allocation.js'
export type { SsAllocationParameters } from './ss_allocation.js'
export { ssPolicyParameters } from './ss_policy.js'
export type { SsPolicyParameters } from './ss_policy.js'
export { transitionDayParameters } from './transition_day.js'
export type { TransitionDayParameters } from './transition_day.js'
export { latenessPolicyParameters, LATENESS_COUNT_MODES } from './lateness_policy.js'
export type { LatenessPolicyParameters, LatenessCountMode } from './lateness_policy.js'
export { absencePolicyParameters, INCOMPLETE_DAY_TREATMENTS } from './absence_policy.js'
export type { AbsencePolicyParameters, IncompleteDayTreatment } from './absence_policy.js'

/** The schema for a kind, so the seed and the editor iterate kinds, not files. */
export const TEMPLATE_PARAMETER_SCHEMAS: Record<RuleKind, ZodTypeAny> = {
  pay_model: payModelParameters,
  rest_proration: restProrationParameters,
  ph_multiplier: phMultiplierParameters,
  rest_day_multiplier: restDayMultiplierParameters,
  holiday_allowance: holidayAllowanceParameters,
  ot_rule: otRuleParameters,
  ot_authorization: otAuthorizationParameters,
  rounding: roundingParameters,
  allowance_proration: allowanceProrationParameters,
  ss_policy: ssPolicyParameters,
  ss_allocation: ssAllocationParameters,
  leave_policy: leavePolicyParameters,
  qualifying_day: qualifyingDayParameters,
  grace_policy: gracePolicyParameters,
  transition_day: transitionDayParameters,
  midnight_ph: midnightPhParameters,
  billing_recognition: billingRecognitionParameters,
  billing_ot: billingOtParameters,
  fingerprint_exempt_policy: fingerprintExemptPolicyParameters,
  queue_sla: queueSlaParameters,
  correction_policy: correctionPolicyParameters,
  income_tax: incomeTaxParameters,
  eos: eosParameters,
  classification_source: classificationSourceParameters,
  lateness_policy: latenessPolicyParameters,
  absence_policy: absencePolicyParameters,
}

/**
 * The template version a NEW rule is authored against, per kind (PD-358). A kind absent
 * from the seed's historical set is at v1; the phase-5 kinds whose parameters or defaults
 * changed are at v2. `queue_sla` is at v3 for PD-542's close blocker and escalation visibility,
 * v4 for PD-661's `cross_contract_overlap` close blocker, and v5 for G-93's sick-leave
 * attendance conflict blocker.
 * `classification_source` was phase 4's v2, and phase 7 moves it to v3
 * beside the billing kinds it calibrates (`billing_ot`, `billing_recognition`,
 * `correction_policy`), which each gain a v2. `grace_policy` is at v2 for PD-546's
 * `roster_mismatch_tolerance_hours`.
 *
 * This lives here, not in the seed, so the A-10 editor can show which version is current
 * without importing the seed. The seed reads it (its own `CURRENT_TEMPLATE_VERSION` was
 * moved here).
 */
export const TEMPLATE_CURRENT_VERSION: Record<RuleKind, number> = {
  pay_model: 1,
  rest_proration: 2,
  ph_multiplier: 1,
  rest_day_multiplier: 2,
  holiday_allowance: 2,
  ot_rule: 2,
  ot_authorization: 1,
  rounding: 2,
  allowance_proration: 2,
  ss_policy: 2,
  ss_allocation: 2,
  leave_policy: 2,
  qualifying_day: 1,
  grace_policy: 2,
  transition_day: 1,
  midnight_ph: 1,
  billing_recognition: 2,
  billing_ot: 2,
  fingerprint_exempt_policy: 2,
  queue_sla: 5,
  correction_policy: 2,
  income_tax: 2,
  eos: 2,
  classification_source: 3,
  lateness_policy: 1,
  absence_policy: 1,
}

/**
 * Every template code's parameter schema, keyed `${kind}.${code}` — the seed's and the
 * editor's lookup. Non-pay_model kinds have exactly one code, `default`; `pay_model` has
 * the six of `PAY_MODEL_CODES`.
 */
export const TEMPLATE_SCHEMAS_BY_CODE: Record<string, ZodTypeAny> = {
  ...Object.fromEntries(
    RULE_KINDS.filter((kind) => kind !== 'pay_model').map((kind) => [
      `${kind}.default`,
      TEMPLATE_PARAMETER_SCHEMAS[kind],
    ]),
  ),
  ...Object.fromEntries(
    PAY_MODEL_CODES.map((code) => [`pay_model.${code}`, PAY_MODEL_TEMPLATE_SCHEMAS[code]]),
  ),
}

/** The schema for a `(kind, code)` template row, or `undefined` for an unknown pair. */
export function templateSchemaFor(kind: RuleKind, code: string): ZodTypeAny | undefined {
  return TEMPLATE_SCHEMAS_BY_CODE[`${kind}.${code}`]
}

/**
 * The schema for a pay-model CODE (the six variants). A thin re-export of
 * `payModelParametersFor`, typed against the closed code set, so a caller that has a
 * `pay_model` template row can get its schema without importing `pay_model.ts`.
 */
export function payTemplateSchemaFor(code: PayModelCode): ZodTypeAny {
  return PAY_MODEL_TEMPLATE_SCHEMAS[code]
}
