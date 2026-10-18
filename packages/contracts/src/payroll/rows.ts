import { z } from 'zod'
import { dateString, id, moneyString, nameAr, periodString, reasonText } from '../common.js'
import { instantString } from '../attendance/enums.js'
import {
  accountingPeriodStatus,
  advanceChannel,
  advanceRecoveryOutcome,
  advanceRecoveryStage,
  advanceRecoveryStatus,
  advanceStatus,
  deductionStatus,
  leaveAccrualRule,
  leaveAccrualWindow,
  leaveBalanceSource,
  leaveRequestStatus,
  negativeNetPolicy,
  participationRouting,
  payCycleEndMode,
  payCycleKind,
  payCycleStatus,
  paymentChannel,
  paymentFileStatus,
  paymentInstructionStatus,
  payrollRunStatus,
  payrollVersionKind,
  payslipHaltReason,
  payslipHourClass,
  payslipLineType,
  payslipLineSourceStatus,
  payslipStatus,
  personMonthDeductionType,
  restProrationKind,
  settlementStatus,
  ssCoverageBasis,
  ssPotWarning,
  suspenseSource,
  transferKind,
  transferStatus,
} from './enums.js'

/**
 * Row schemas mirroring the phase-5 DDL (migrations 0500–0511) column for column:
 * names, nullability and units are the table's, so a row read from the database
 * validates here without translation. The wire schemas in the sibling files reuse
 * these rows and add only what the route adds.
 *
 * UNITS (CONVENTIONS §3, INV-5): money and rates are decimal STRINGS, never JS
 * numbers; durations are INTEGER SECONDS (`*_seconds`); dates are `yyyy-MM-dd`; periods
 * are `yyyy-MM`; instants are ISO-8601 with an offset. `exact_amount` and `unit_rate`
 * are `NUMERIC(40,20)` and get the 20-dp `exactMoneyString`; `settlement.net_payable`
 * and the payment amounts are `NUMERIC(18,2)` and get `netPayableString`.
 */

/**
 * A signed decimal string with at most `decimals` places. The one generator behind
 * every rate/ratio/days column — a rate is a decimal string for the same reason money
 * is (INV-5), and `NUMERIC(8,6)` is six places, not four.
 */
export function decimalString(decimals: number): z.ZodString {
  return z
    .string()
    .regex(new RegExp(`^-?\\d+(\\.\\d{1,${decimals}})?$`), `a decimal string with up to ${decimals} places`)
}

/** A non-negative decimal string with at most `decimals` places. */
export function nonNegativeDecimalString(decimals: number): z.ZodString {
  return z
    .string()
    .regex(new RegExp(`^\\d+(\\.\\d{1,${decimals}})?$`), `a non-negative decimal string with up to ${decimals} places`)
}

/** `NUMERIC(40,20)` — the full-precision value before INV-6's truncation (PD-355). */
export const exactMoneyString = decimalString(20)

/**
 * The 2-dp money of money that LEAVES the system — `settlement.net_payable` and every
 * `payment_*` amount (PRD-INV-6). Its own regex, because 4 dp here would be a false
 * statement about the type: the value is `trunc(net, 2)` once, and 3 dp is not
 * representable.
 */
export const netPayableString = z
  .string()
  .regex(/^-?\d+\.\d{2}$/, 'a 2-decimal money string, e.g. "1234.50"')

/** A rate/ratio: a decimal string, six places for `NUMERIC(8,6)` columns. */
export const ratioString = decimalString(6)

/** A days quantity: `NUMERIC(8,2)` / `NUMERIC(6,2)`, so two places. */
export const daysString = nonNegativeDecimalString(2)

const int = z.int()
const nonNegativeInt = z.int().nonnegative()
const positiveInt = z.int().positive()

// ------------------------------------------------------------------ cycles

/** `pay_cycle` (0501), column for column. */
export const payCycleRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  kind: payCycleKind,
  period_start: dateString,
  period_end: dateString.nullable(),
  end_mode: payCycleEndMode,
  status: payCycleStatus,
  opened_by: z.string().nullable(),
  closed_by: z.string().nullable(),
  work_package_ids: z.array(id),
  pay_model_rule_id: id.nullable(),
  advance_batch_id: id.nullable(),
  declared_standard_day_hours: positiveInt.nullable(),
  closed_at: instantString.nullable(),
  close_decided_by: z.string().nullable(),
  created_at: instantString,
  participant_count: nonNegativeInt.optional(),
  payslip_count: nonNegativeInt.optional(),
  opened_by_display_name: z.string().nullable().optional(),
  closed_by_display_name: z.string().nullable().optional(),
  close_decided_by_display_name: z.string().nullable().optional(),
})
export type PayCycleRow = z.infer<typeof payCycleRowSchema>

/** `pay_cycle_participation` (0501), column for column. PK `(pay_cycle_id, employment_contract_id)`. */
export const payCycleParticipationRowSchema = z.strictObject({
  pay_cycle_id: id,
  employment_contract_id: id,
  legal_entity_id: id,
  person_id: id,
  work_package_id: id.nullable(),
  routing: participationRouting,
  joined_at: instantString,
  left_at: instantString.nullable(),
  personal_daily_rate: moneyString.nullable(),
  rate_source_document_key: z.string().nullable(),
  person_name_ar: nameAr.nullable().optional(),
  master_job_number: z.string().nullable().optional(),
  job_title_ar: nameAr.nullable().optional(),
  site_name_ar: nameAr.nullable().optional(),
  department_name_ar: nameAr.nullable().optional(),
  start_date: dateString.nullable().optional(),
  rate_source_document_filename: z.string().nullable().optional(),
})
export type PayCycleParticipationRow = z.infer<typeof payCycleParticipationRowSchema>

// ------------------------------------------------------------------ periods, runs

/** `accounting_period` (0502), column for column. */
export const accountingPeriodRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  department_id: id,
  year_month: periodString,
  status: accountingPeriodStatus,
  proposed_by: id.nullable(),
  approved_by: id.nullable(),
  reopened_by: id.nullable(),
  target_day_of_month: z.int().min(1).max(28).nullable(),
  proposed_at: instantString.nullable(),
  approved_at: instantString.nullable(),
  closed_at: instantString.nullable(),
  reopened_at: instantString.nullable(),
  reopen_reason_code_id: id.nullable(),
  reopened_count: nonNegativeInt,
  snapshot_run_id: id.nullable(),
  created_at: instantString,
})
export type AccountingPeriodRow = z.infer<typeof accountingPeriodRowSchema>

/** One append-only source change that made a run's input snapshot outdated (1297). */
export const payrollRunInputChangeEventSchema = z.strictObject({
  id,
  source_kind: z.enum(['allowance', 'leave_correction']),
  source_table: z.enum(['contract_allowance', 'leave_correction']),
  source_id: id,
  operation: z.string().min(1),
  employment_contract_id: id,
  period_ref: periodString,
  changed_from: dateString,
  changed_to: dateString.nullable(),
  actor_id: id.nullable(),
  actor_name: z.string().nullable(),
  recorded_at: instantString,
})
export type PayrollRunInputChangeEvent = z.infer<typeof payrollRunInputChangeEventSchema>

/** `payroll_run` (0503), column for column. */
export const payrollRunRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  accounting_period_id: id.nullable(),
  pay_cycle_id: id.nullable(),
  version_kind: payrollVersionKind,
  sequence: positiveInt,
  status: payrollRunStatus,
  /** Per person: `{person_id, reason, queue_item_id}` (spec §1.1). Deliberately open. */
  halt_reasons: z.array(z.unknown()),
  progress_done: nonNegativeInt,
  progress_total: nonNegativeInt,
  resumed_from_run_id: id.nullable(),
  job_id: z.string().nullable(),
  rule_snapshot_id: id,
  rule_set_version: int,
  input_snapshot_id: id.nullable(),
  allowance_stale_at: instantString.nullable(),
  input_change_at: instantString.nullable().optional(),
  input_change_kind: z.enum(['allowance', 'leave_correction']).nullable().optional(),
  input_change_events: z.array(payrollRunInputChangeEventSchema).optional(),
  frozen: z.boolean(),
  computed_at: instantString.nullable(),
  computed_by: id,
  started_at: instantString,
  finished_at: instantString.nullable(),
  year_month: periodString.nullable().optional(),
  period_start: dateString.nullable().optional(),
  period_end: dateString.nullable().optional(),
  participant_count: nonNegativeInt.optional(),
  payslip_count: nonNegativeInt.optional(),
  computed_by_display_name: z.string().nullable().optional(),
})
export type PayrollRunRow = z.infer<typeof payrollRunRowSchema>

/** `payroll_input_snapshot` (0503), column for column. Append-only (AD-2). */
export const payrollInputSnapshotRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  payroll_run_id: id,
  taken_at: instantString,
  content_hash: z.string().min(1),
  allowance_fingerprint: z.string().nullable(),
  storage_key: z.string().min(1),
  row_counts: z.record(z.string(), nonNegativeInt),
})
export type PayrollInputSnapshotRow = z.infer<typeof payrollInputSnapshotRowSchema>

// ------------------------------------------------------------------ payslips and lines

/** `payslip` (0504), column for column. NO `net_payable` — that lives on the settlement. */
export const negativeNetDecisionStaleNoticeSchema = z.strictObject({
  override_id: id,
  approved_amount: moneyString,
  current_net: moneyString,
})

export const payslipRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  payroll_run_id: id,
  person_id: id,
  employment_contract_id: id,
  is_person_primary: z.boolean(),
  gross: moneyString,
  deductions: moneyString,
  net: moneyString,
  trace_id: id.nullable(),
  status: payslipStatus,
  halt_reason: payslipHaltReason.nullable(),
  /** Leave names carried by measured G-93 queue evidence for this person and period. */
  conflict_leave_type_names_ar: z.array(nameAr).optional(),
  period_ref: periodString,
  negative_net_decision_stale: negativeNetDecisionStaleNoticeSchema.nullable().optional(),
  person_name_ar: nameAr.nullable().optional(),
  master_job_number: z.string().nullable().optional(),
  job_title_ar: nameAr.nullable().optional(),
  site_name_ar: nameAr.nullable().optional(),
  department_name_ar: nameAr.nullable().optional(),
  start_date: dateString.nullable().optional(),
  /** E2E-016: the slip's run is frozen or its accounting period is closed — no line
   *  override may be proposed (the correction is فروقات in a later period). Only the
   *  payslip reads (`GET /payslips/{id}`, the person's assembled slip) carry it. */
  locked: z.boolean().optional(),
})
export type PayslipRow = z.infer<typeof payslipRowSchema>

/** `payslip_line` (0504), column for column. */
export const payslipLineRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  payslip_id: id,
  line_type: payslipLineType,
  /** PD-433: the `leave_pay` line's leave type; null for every other line_type (0519). */
  leave_type_id: id.nullable(),
  /** G-84: non-balance-consuming, 0% sick absence days on this leave-pay line. */
  unpaid_days: daysString,
  description_ar: z.string().nullable(),
  leave_request_id: id.nullable(),
  hour_class: payslipHourClass.nullable(),
  quantity_seconds: nonNegativeInt.nullable(),
  quantity: moneyString.nullable(),
  unit_rate: exactMoneyString.nullable(),
  exact_amount: exactMoneyString,
  amount: moneyString,
  rule_id: id.nullable(),
  rule_set_id: id.nullable(),
  rule_set_version: int.nullable(),
  trace_id: id.nullable(),
  is_override: z.boolean(),
  override_id: id.nullable(),
  override_reason_code_id: id.nullable(),
  override_actor_id: id.nullable(),
  settlement_category_id: id.nullable(),
  transfer_id: id.nullable(),
  attendance_record_id: id.nullable(),
  payable: z.boolean(),
  source_status: payslipLineSourceStatus.nullable(),
  sequence: int,
})
export type PayslipLineRow = z.infer<typeof payslipLineRowSchema>

/** `person_month_deduction` (0504), column for column — the INV-20 ledger. */
export const personMonthDeductionRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  person_id: id,
  year_month: periodString,
  line_type: personMonthDeductionType,
  payslip_line_id: id.nullable(),
  payroll_run_id: id,
  status: deductionStatus,
  reserved_at: instantString.nullable(),
  posted_at: instantString.nullable(),
})
export type PersonMonthDeductionRow = z.infer<typeof personMonthDeductionRowSchema>

// ------------------------------------------------------------------ rest entitlement

/** `rest_entitlement` (0505), column for column. Durations are integer seconds (INV-5). */
export const restEntitlementRowSchema = z.strictObject({
  payslip_id: id,
  legal_entity_id: id,
  employed_days: z.int().min(0).max(31),
  calendar_days: z.int().min(28).max(31),
  roster_seconds: nonNegativeInt,
  nominal_day_seconds: positiveInt,
  gap_seconds: nonNegativeInt,
  proration_kind: restProrationKind,
  /** `NUMERIC(20,12)`, a ratio and the one non-integer quantity in this table. */
  completion_ratio: nonNegativeDecimalString(12),
  entitled_seconds: nonNegativeInt,
  min_qualifying_days: nonNegativeInt,
  /** `[{worked, available}]` per week, for the trace. Deliberately open. */
  weeks: z.array(z.unknown()),
  /** MAY be negative — what `negative_rest_gap` reports instead of a silent clamp. */
  unclamped_gap_seconds: int,
})
export type RestEntitlementRow = z.infer<typeof restEntitlementRowSchema>

// ------------------------------------------------------------------ leave

/** `leave_type` (0506), column for column. */
/** `contract_allowance` (0513, PD-371) — the AMOUNT a contract carries per allowance type, dated. */
export const CONTRACT_ALLOWANCE_SCOPES = ['general', 'personal', 'purpose', 'bonus'] as const
export const contractAllowanceScope = z.enum(CONTRACT_ALLOWANCE_SCOPES)
export type ContractAllowanceScope = (typeof CONTRACT_ALLOWANCE_SCOPES)[number]
export const contractAllowanceRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  employment_contract_id: id,
  /** Optional A-6 catalogue link; NULL for an E-3 recurring allowance (0736). */
  allowance_type_id: id.nullable(),
  scope: contractAllowanceScope,
  amount: nonNegativeDecimalString(4),
  valid_from: dateString,
  valid_to: dateString.nullable(),
  /** E-3's free-text note (0736). The write's reason is the audit event's. */
  note: z.string().nullable().default(null),
  reason_code_id: id.nullable(),
  created_by: id.nullable(),
  created_at: instantString,
})
export type ContractAllowanceRow = z.infer<typeof contractAllowanceRowSchema>

export const leaveTypeRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  kind: z.enum(['annual', 'sick', 'bereavement', 'unpaid', 'other']),
  name_ar: nameAr,
  annual_entitlement_days: daysString,
  accrual_rule: leaveAccrualRule,
  carries_over: z.boolean(),
  expires_with_contract_year: z.boolean(),
  balance_cap_days: daysString.nullable(),
  requires_document: z.boolean(),
  direct_grant: z.boolean(),
  counts_toward_rest_week: z.boolean(),
  archived_at: instantString.nullable(),
  created_at: instantString,
})
export type LeaveTypeRow = z.infer<typeof leaveTypeRowSchema>

/** `leave_tier` (0506), column for column. `condition_kind` is TEXT (`<extensible>`). */
export const leaveTierRowSchema = z.strictObject({
  leave_type_id: id,
  legal_entity_id: id,
  sequence: int,
  from_day: positiveInt,
  to_day: int.nullable(),
  pay_percentage: nonNegativeDecimalString(2),
  condition_kind: z.string().min(1),
  condition_evidence_required: z.boolean(),
})
export type LeaveTierRow = z.infer<typeof leaveTierRowSchema>

/** `leave_accrual_window` (0506), column for column. */
export const leaveAccrualWindowRowSchema = z.strictObject({
  leave_type_id: id,
  legal_entity_id: id,
  window_kind: leaveAccrualWindow,
})
export type LeaveAccrualWindowRow = z.infer<typeof leaveAccrualWindowRowSchema>

/** `leave_balance` (0506), column for column. */
export const leaveBalanceRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  person_id: id,
  leave_type_id: id,
  as_of: dateString,
  opening_days: daysString,
  accrued: daysString,
  taken: daysString,
  /** Sick days recorded at 0% pay; does not reduce the available balance. */
  unpaid_days: daysString,
  adjusted: daysString,
  available: daysString,
  contract_year_anchor: dateString,
  source: leaveBalanceSource,
  reason_code_id: id.nullable(),
  created_at: instantString,
})
export type LeaveBalanceRow = z.infer<typeof leaveBalanceRowSchema>

/** `leave_request` (0506), column for column. */
export const leaveRequestRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  person_id: id,
  employment_contract_id: id,
  leave_type_id: id,
  from_date: dateString,
  to_date: dateString,
  days: daysString,
  /** Paid entitlement days consumed by approval; the available balance cannot go below zero. */
  entitlement_days_taken: daysString,
  /** Sick absence days recorded at 0% pay beyond the available entitlement. */
  unpaid_days: daysString,
  status: leaveRequestStatus,
  document_key: z.string().nullable(),
  approved_by: id.nullable(),
  capped_at_balance: z.boolean(),
  /** Per day: tier sequence, pct, condition evidence key. Deliberately open. */
  tier_applied: z.array(z.unknown()),
  requested_at: instantString,
  decided_at: instantString.nullable(),
  /** NULL until approval resolves it from (scope × leave type) — «not decided yet». */
  counts_toward_rest_week: z.boolean().nullable(),
  person_name_ar: nameAr.nullable().optional(),
  master_job_number: z.string().nullable().optional(),
  job_title_ar: nameAr.nullable().optional(),
  site_name_ar: nameAr.nullable().optional(),
  department_name_ar: nameAr.nullable().optional(),
  start_date: dateString.nullable().optional(),
  approved_by_display_name: z.string().nullable().optional(),
  document_filename: z.string().nullable().optional(),
})
export type LeaveRequestRow = z.infer<typeof leaveRequestRowSchema>

// ------------------------------------------------------------------ advances

/** `advance_request_window` (0507), column for column. */
export const advanceRequestWindowRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  scope_ref: z.string().min(1),
  opens_at: instantString,
  closes_at: instantString,
  opened_by: z.string().min(1),
})
export type AdvanceRequestWindowRow = z.infer<typeof advanceRequestWindowRowSchema>

/** `advance` (0507), column for column. INV-17's voucher half is `voucher_no <> ''`. */
export const advanceRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  person_id: id,
  requested_amount: moneyString,
  approved_amount: moneyString.nullable(),
  voucher_no: z.string().nullish(),
  pay_cycle_id: id.nullable(),
  channel: advanceChannel.nullable(),
  disbursed_at: instantString.nullable(),
  status: advanceStatus,
  recovery_status: advanceRecoveryStatus,
  recovery_opened_at: instantString.nullable(),
  requested_at: instantString,
  reviewed_by: id.nullable(),
  approved_by: id.nullable(),
  statement_ref: z.string().nullable(),
  request_window_id: id.nullable(),
  created_at: instantString,
  // E2E-R02-007: the schedule plan the request captured (all null for a pre-plan advance).
  issue_date: dateString.nullable(),
  first_due_period: periodString.nullable(),
  instalment_mode: z.enum(['count', 'amount']).nullable(),
  instalment_count: int.nullable(),
  instalment_amount: moneyString.nullable(),
  person_name_ar: nameAr.nullable().optional(),
  master_job_number: z.string().nullable().optional(),
  reviewed_by_display_name: z.string().nullable().optional(),
  approved_by_display_name: z.string().nullable().optional(),
})
export type AdvanceRow = z.infer<typeof advanceRowSchema>

/** `advance_installment` (0507), column for column. */
export const advanceInstallmentRowSchema = z.strictObject({
  advance_id: id,
  legal_entity_id: id,
  sequence: int,
  due_period: periodString,
  amount: moneyString,
  posted_payslip_line_id: id.nullable(),
  migration_posted: z.boolean(),
  recovery_events: z.array(z.strictObject({
    event_type: z.enum(['allocation', 'recovered', 'released', 'carried_forward']),
    payroll_run_id: id,
    run_sequence: int.nullable().optional(),
    related_run_id: id.nullable(),
    pay_cycle_id: id.nullable(),
    period_ref: periodString,
    target_period_ref: periodString.nullable(),
    amount: moneyString,
    payslip_line_id: id.nullable(),
    actor_id: id,
    occurred_at: instantString,
  })).optional(),
})
export type AdvanceInstallmentRow = z.infer<typeof advanceInstallmentRowSchema>

/** `advance_recovery` (0507), column for column. */
export const advanceRecoveryRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  advance_id: id,
  opened_at: instantString,
  opened_by: id.nullable(),
  last_known_contact: z.string().nullable(),
  stage: advanceRecoveryStage,
  next_action_due: dateString.nullable(),
  actor_id: id.nullable(),
  outcome: advanceRecoveryOutcome.nullable(),
  written_off_by: id.nullable(),
  write_off_reason_code_id: id.nullable(),
  write_off_approved_by: id.nullable(),
})
export type AdvanceRecoveryRow = z.infer<typeof advanceRecoveryRowSchema>

/** `advance_recovery_event` (0507), column for column. Append-only. */
export const advanceRecoveryEventRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  recovery_id: id,
  at: instantString,
  actor_id: id.nullable(),
  from_stage: advanceRecoveryStage.nullable(),
  to_stage: advanceRecoveryStage,
  note: z.string().nullable(),
})
export type AdvanceRecoveryEventRow = z.infer<typeof advanceRecoveryEventRowSchema>

// ------------------------------------------------------------------ SS, tax, EOS

/** `ss_assessment` (0508), column for column. PK `(person_id, year_month)` — INV-20. */
export const ssAssessmentRowSchema = z.strictObject({
  person_id: id,
  year_month: periodString,
  legal_entity_id: id,
  /**
   * PD-423: the list joins `person`, so P-8 names the assessed worker instead of
   * printing a 26-character id at the payroll clerk. The columns are not on
   * `ss_assessment`; they are the join's.
   */
  person_name_ar: nameAr,
  master_job_number: z.string().min(1).nullable(),
  employment_types: z.array(z.string().min(1)),
  aggregated_days: z.int().min(0).max(31),
  contributing_contract_ids: z.array(id),
  contributing_statement_ids: z.array(id),
  covered: z.boolean(),
  coverage_basis: ssCoverageBasis,
  pot: moneyString.nullable(),
  employee_share: moneyString.nullable(),
  employer_share: moneyString.nullable(),
  posting_payslip_id: id.nullable(),
  contributing_statement_labels: z.array(z.string()).optional(),
  contributing_statement_count: nonNegativeInt.optional(),
  posting_payslip_person_name_ar: nameAr.nullable().optional(),
  posting_payslip_master_job_number: z.string().nullable().optional(),
  posting_payslip_period_ref: periodString.nullable().optional(),
  override_id: id.nullable(),
  trace_id: id.nullable(),
  pot_warning: ssPotWarning,
  warning_reason_code_id: id.nullable(),
  warning_acknowledged_by: z.string().nullable(),
  warning_acknowledged_at: instantString.nullable(),
  ceiling_applied: moneyString.nullable(),
  payroll_run_id: id.nullable(),
})
export type SsAssessmentRow = z.infer<typeof ssAssessmentRowSchema>

/** `ss_wage_bound` (0508), column for column. */
export const ssWageBoundRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  valid_from: dateString,
  valid_to: dateString.nullable(),
  ceiling: moneyString,
  floor: moneyString.nullable(),
  employee_rate: ratioString,
  employer_rate: ratioString,
  source: z.string().min(1),
  confirmed: z.boolean(),
})
export type SsWageBoundRow = z.infer<typeof ssWageBoundRowSchema>

/** `income_tax_bracket` (0509), column for column. */
export const incomeTaxBracketRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  valid_from: dateString,
  valid_to: dateString.nullable(),
  sequence: positiveInt,
  lower: moneyString,
  upper: moneyString.nullable(),
  rate: ratioString,
  annual_exemption: moneyString,
  source: z.string().min(1),
  confirmed: z.boolean(),
})
export type IncomeTaxBracketRow = z.infer<typeof incomeTaxBracketRowSchema>

/** `taxable_base_definition` (0509), column for column. */
export const taxableBaseDefinitionRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  line_types_included: z.array(payslipLineType),
  valid_from: dateString,
  valid_to: dateString.nullable(),
})
export type TaxableBaseDefinitionRow = z.infer<typeof taxableBaseDefinitionRowSchema>

/** `eos_accrual` (0509), column for column. `hire_date` NOT NULL is FR-MIG-2. */
export const eosAccrualRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  person_id: id,
  as_of: dateString,
  hire_date: dateString,
  service_days: nonNegativeInt,
  service_years: ratioString.nullable(),
  last_basic_wage: moneyString.nullable(),
  template_code: z.string().min(1),
  enrolment_date: dateString.nullable(),
  enrolled_service_share: ratioString,
  accrued: moneyString,
  trace_id: id.nullable(),
  confirmed: z.boolean(),
})
export type EosAccrualRow = z.infer<typeof eosAccrualRowSchema>

// ------------------------------------------------------------------ settlements, payments

/** `settlement` (0510), column for column. `net_payable` is 2 dp and NULL until settled. */
export const settlementRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  pay_cycle_id: id.nullable(),
  person_id: id,
  period_ref: periodString,
  payslip_ids: z.array(id).min(1),
  gross: moneyString,
  deductions: moneyString,
  net: moneyString,
  net_payable: netPayableString.nullable(),
  settled_at: instantString.nullable(),
  settled_by: id.nullable(),
  work_package_ids: z.array(id),
  status: settlementStatus,
  superseded_by_settlement_id: id.nullable(),
  person_name_ar: nameAr.nullable().optional(),
  master_job_number: z.string().nullable().optional(),
  settled_by_display_name: z.string().nullable().optional(),
})
export type SettlementRow = z.infer<typeof settlementRowSchema>

/** `payment_instruction` (0510), column for column. `amount` is the settlement's 2-dp net. */
export const paymentInstructionRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  settlement_id: id,
  person_id: id,
  channel: paymentChannel,
  status: paymentInstructionStatus,
  amount: netPayableString,
  /** Per-channel shape (channels.ts); deliberately open at the row layer. */
  channel_data: z.record(z.string(), z.unknown()),
  held_by: id.nullable(),
  held_at: instantString.nullable(),
  held_reason_code_id: id.nullable(),
  released_by: id.nullable(),
  released_at: instantString.nullable(),
  suspense_balance_id: id.nullable(),
  payment_file_id: id.nullable(),
  /**
   * The status of the file this instruction is filed in, when it is in one (E2E-R02-011).
   * A `generated`/`transmitted` file locks the instruction's channel data until the file is
   * voided (generated) or recalled (transmitted); the editor reads this to say which.
   */
  payment_file_status: paymentFileStatus.nullable().optional(),
  person_name_ar: nameAr.nullable().optional(),
  master_job_number: z.string().nullable().optional(),
  settlement_period_ref: periodString.nullable().optional(),
  settlement_status: settlementStatus.nullable().optional(),
  /**
   * The settlement's CURRENT `net_payable` (E2E-R02-014) — never re-derived here, the exact
   * string `settle()`/the refresh wrote. Compared against `amount` for a FILED instruction:
   * unequal means the file that carries this row is stale (its settlement re-assembled from
   * a newer completed run since the file was generated) and must not transmit until it is
   * voided and regenerated (PD-575's void flow). Equal for an unfiled instruction always,
   * because the refresh keeps them in lock-step.
   */
  settlement_net_payable: netPayableString.nullable().optional(),
  held_by_display_name: z.string().nullable().optional(),
  released_by_display_name: z.string().nullable().optional(),
})
export type PaymentInstructionRow = z.infer<typeof paymentInstructionRowSchema>

/** `payment_file` (0510), column for column. */
export const paymentFileRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  channel: paymentChannel,
  scope_ref: z.string().min(1),
  generated_at: instantString,
  generated_by: id,
  storage_key: z.string().min(1),
  instruction_count: nonNegativeInt,
  total: netPayableString,
  status: paymentFileStatus,
  recalled_at: instantString.nullable(),
  recalled_by: id.nullable(),
  recall_reason_code_id: id.nullable(),
  transmitted_at: instantString.nullable(),
  sha256: z.string().min(1),
  voided_at: instantString.nullable(),
  voided_by: id.nullable(),
  void_reason_code_id: id.nullable(),
  original_filename: z.string().nullable().optional(),
  generated_by_display_name: z.string().nullable().optional(),
  recalled_by_display_name: z.string().nullable().optional(),
  voided_by_display_name: z.string().nullable().optional(),
})
export type PaymentFileRow = z.infer<typeof paymentFileRowSchema>

/** `suspense_balance` (0510), column for column. */
export const suspenseBalanceRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  person_id: id,
  amount: netPayableString,
  opened_at: instantString,
  reason: z.string().min(1),
  source: suspenseSource,
  source_ref: z.string().nullable(),
  cleared_at: instantString.nullable(),
  cleared_by: z.string().nullable(),
  cleared_to_ref: z.string().nullable(),
  person_name_ar: nameAr.nullable().optional(),
  master_job_number: z.string().nullable().optional(),
  cleared_by_display_name: z.string().nullable().optional(),
})
export type SuspenseBalanceRow = z.infer<typeof suspenseBalanceRowSchema>

// ------------------------------------------------------------------ transfers, settings

/** `internal_transfer` (0511), column for column. */
export const internalTransferRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  person_id: id,
  from_ref: z.record(z.string(), z.unknown()),
  to_ref: z.record(z.string(), z.unknown()),
  kind: transferKind,
  hours_seconds: positiveInt.nullable(),
  amount: moneyString.nullable(),
  source_attendance_record_ids: z.array(id),
  source_payslip_id: id.nullable(),
  target_payslip_id: id.nullable(),
  decided_by: id,
  decided_at: instantString,
  reason: reasonText,
  status: transferStatus,
  applied_at: instantString.nullable(),
  voided_by: id.nullable(),
  voided_at: instantString.nullable(),
  void_reason: z.string().nullable(),
  person_name_ar: nameAr.nullable().optional(),
  master_job_number: z.string().nullable().optional(),
  decided_by_display_name: z.string().nullable().optional(),
  voided_by_display_name: z.string().nullable().optional(),
  source_payslip_person_name_ar: nameAr.nullable().optional(),
  source_payslip_period_ref: periodString.nullable().optional(),
  target_payslip_person_name_ar: nameAr.nullable().optional(),
  target_payslip_period_ref: periodString.nullable().optional(),
})
export type InternalTransferRow = z.infer<typeof internalTransferRowSchema>

/** `payroll_setting` (0500), column for column. PK IS the legal entity. */
export const payrollSettingRowSchema = z.strictObject({
  legal_entity_id: id,
  advance_recovery_detect_after_periods: positiveInt,
  close_target_day: z.int().min(1).max(28),
  negative_net_policy: negativeNetPolicy,
  created_at: instantString,
  updated_at: instantString,
})
export type PayrollSettingRow = z.infer<typeof payrollSettingRowSchema>
