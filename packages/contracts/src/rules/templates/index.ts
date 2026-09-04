import type { ZodTypeAny } from 'zod'
import type { RuleKind } from '../kinds.js'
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
import { leavePolicyParameters } from './leave_policy.js'
import { midnightPhParameters } from './midnight_ph.js'
import { otAuthorizationParameters } from './ot_authorization.js'
import { otRuleParameters } from './ot_rule.js'
import { payModelParameters } from './pay_model.js'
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
export { eosParameters } from './eos.js'
export type { EosParameters } from './eos.js'
export { fingerprintExemptPolicyParameters } from './fingerprint_exempt_policy.js'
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
export { payModelParameters } from './pay_model.js'
export type { PayModelParameters } from './pay_model.js'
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
}
