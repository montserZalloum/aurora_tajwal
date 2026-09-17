import { z } from 'zod'
import type { QueueKind } from '../attendance/enums.js'

/**
 * The closed vocabularies of the payroll module (phase-5 spec §1 and §2; PD-357).
 *
 * Every enum-like column in the DDL is a `TEXT + CHECK (col IN (…))` (CONVENTIONS §3),
 * so it surfaces here as an `as const` array plus a Zod enum — one list, two uses. The
 * lists are the DDL's own values in the DDL's own order, so a migration that widens a
 * CHECK and this file that widens the enum move together.
 *
 * PD-357: payment CHANNELS are ASCII on the wire and in the DB (`bank`, `cash`,
 * `exchange_house`, `wallet`); the Arabic labels are a display map. Payment-instruction
 * STATUSES keep the corpus's Arabic values verbatim plus `incomplete`. The transfer
 * kinds keep their Arabic-coded values because the corpus and the DDL use them.
 */

// ------------------------------------------------------------------ payslips

/** Spec §1.2, 22 values — a CHECK on `payslip_line.line_type`. */
export const PAYSLIP_LINE_TYPES = [
  'basic',
  'rest_entitlement',
  'holiday_allowance',
  'overtime',
  'rest_day_work',
  'holiday_work',
  'allowance_general',
  'allowance_personal',
  'allowance_purpose',
  'bonus',
  'leave_pay',
  'difference_positive',
  'difference_negative',
  'advance_repayment',
  'penalty',
  'ss_employee',
  'ss_employer_display',
  'income_tax',
  'eos_accrual',
  'settlement_component',
  'transfer_in',
  'transfer_out',
] as const
export type PayslipLineType = (typeof PAYSLIP_LINE_TYPES)[number]

/**
 * Spec §1.2 — `payslip_line.hour_class`; NOT NULL exactly for hour-class lines. Named
 * `PAYSLIP_HOUR_CLASSES` and not `HOUR_CLASSES` because phase 1 already exports an
 * `HOUR_CLASSES` (the A-4 price-list matrix axis, `org.ts`) from the same root barrel:
 * two vocabularies for two different axes, and the root cannot hold both under one name.
 */
export const PAYSLIP_HOUR_CLASSES = [
  'basic',
  'overtime',
  'unauthorised_overtime',
  'rest_day',
  'holiday',
  'holiday_allowance',
  'rest_entitlement',
  'leave',
  'transfer',
] as const
export type PayslipHourClass = (typeof PAYSLIP_HOUR_CLASSES)[number]

/** Spec §1.2 PLAN — `payslip.status`. */
export const PAYSLIP_STATUSES = ['computed', 'halted', 'approved', 'settled', 'held'] as const
export type PayslipStatus = (typeof PAYSLIP_STATUSES)[number]

/**
 * Spec §1.2 PLAN / §2.1 — the per-subject halt reasons. Nine values, matching
 * `payslip.halt_reason` and `payroll_run.halt_reasons` (the run stores reasons, the
 * slip stores the one its own evaluation raised). `denominator_inversion` (0515) is
 * INV-16 refused at run time (spec §2.4); `ss_pot_missing` (0516) is a covered person
 * whose registered pot or wage bound is missing (BR-9d).
 */
export const PAYSLIP_HALT_REASONS = [
  'negative_net',
  'continuity',
  'no_rule',
  'ambiguous_rule',
  'tax_brackets_empty',
  'roster_exceeds_nominal',
  'ss_reservation_pending',
  'denominator_inversion',
  'ss_pot_missing',
] as const
export type PayslipHaltReason = (typeof PAYSLIP_HALT_REASONS)[number]

/** Spec §1.2 — `person_month_deduction.line_type`, the four person-level deductions. */
export const PERSON_MONTH_DEDUCTION_TYPES = [
  'ss_employee',
  'income_tax',
  'advance_repayment',
  'eos_accrual',
] as const
export type PersonMonthDeductionType = (typeof PERSON_MONTH_DEDUCTION_TYPES)[number]

/** Spec §1.2 — `person_month_deduction.status`. */
export const DEDUCTION_STATUSES = ['reserved', 'posted'] as const
export type DeductionStatus = (typeof DEDUCTION_STATUSES)[number]

/** Spec §1.3 — `rest_entitlement.proration_kind`. */
export const REST_PRORATION_KINDS = ['weekly', 'monthly', 'none'] as const
export type RestProrationKind = (typeof REST_PRORATION_KINDS)[number]

// ------------------------------------------------------------------ runs

/** Spec §1.1 — `payroll_run.status`. */
export const PAYROLL_RUN_STATUSES = [
  'queued',
  'running',
  'halted',
  'completed',
  'failed',
  'frozen',
] as const
export type PayrollRunStatus = (typeof PAYROLL_RUN_STATUSES)[number]

/** Spec §1.1 — `payroll_run.version_kind`: audit → post_audit → payment (FR-PAY-9). */
export const PAYROLL_VERSION_KINDS = ['audit', 'post_audit', 'payment'] as const
export type PayrollVersionKind = (typeof PAYROLL_VERSION_KINDS)[number]

/** Spec §1.1 — `accounting_period.status`. */
export const ACCOUNTING_PERIOD_STATUSES = ['open', 'proposed', 'closed', 'reopened'] as const
export type AccountingPeriodStatus = (typeof ACCOUNTING_PERIOD_STATUSES)[number]

// ------------------------------------------------------------------ cycles

/** Spec §1.1 — `pay_cycle.kind`: a free-date cycle is first-class (FR-PAY-16). */
export const PAY_CYCLE_KINDS = ['monthly', 'free_date'] as const
export type PayCycleKind = (typeof PAY_CYCLE_KINDS)[number]

/** Spec §1.1 — `pay_cycle.end_mode` (FR-PAY-16). */
export const PAY_CYCLE_END_MODES = ['planned_editable', 'open_closed_by_decision'] as const
export type PayCycleEndMode = (typeof PAY_CYCLE_END_MODES)[number]

/** Spec §1.1 — `pay_cycle.status`. */
export const PAY_CYCLE_STATUSES = ['draft', 'open', 'closed'] as const
export type PayCycleStatus = (typeof PAY_CYCLE_STATUSES)[number]

/** Spec §1.1 PLAN (BR-18) — `pay_cycle_participation.routing`. */
export const PARTICIPATION_ROUTINGS = ['direct', 'على_راتبه'] as const
export type ParticipationRouting = (typeof PARTICIPATION_ROUTINGS)[number]

// ------------------------------------------------------------------ leave

/** Spec §1.4 PLAN — `leave_request.status`. */
export const LEAVE_REQUEST_STATUSES = ['requested', 'approved', 'rejected', 'cancelled'] as const
export type LeaveRequestStatus = (typeof LEAVE_REQUEST_STATUSES)[number]

/** Spec §1.4 PLAN — `leave_balance.source`. */
export const LEAVE_BALANCE_SOURCES = ['opening', 'accrual', 'request', 'adjustment'] as const
export type LeaveBalanceSource = (typeof LEAVE_BALANCE_SOURCES)[number]

/** Spec §1.4 — `leave_accrual_window.window_kind` (DD-15). */
export const LEAVE_ACCRUAL_WINDOWS = ['per_contract_year', 'per_request', 'lifetime'] as const
export type LeaveAccrualWindow = (typeof LEAVE_ACCRUAL_WINDOWS)[number]

/** Spec §1.4 — `leave_type.accrual_rule`. */
export const LEAVE_ACCRUAL_RULES = ['monthly_pro_rata', 'annual_grant', 'none'] as const
export type LeaveAccrualRule = (typeof LEAVE_ACCRUAL_RULES)[number]

// ------------------------------------------------------------------ advances

/** Spec §1.5 — `advance.status`. */
export const ADVANCE_STATUSES = [
  'requested',
  'under_review',
  'approved',
  'disbursed',
  'completed',
  'rejected',
  'cancelled',
] as const
export type AdvanceStatus = (typeof ADVANCE_STATUSES)[number]

/** Spec §1.5 — `advance.recovery_status` (case H2). */
export const ADVANCE_RECOVERY_STATUSES = [
  'none',
  'in_recovery',
  'written_off',
  'recovered',
] as const
export type AdvanceRecoveryStatus = (typeof ADVANCE_RECOVERY_STATUSES)[number]

/** Spec §1.5 — `advance_recovery.stage`. */
export const ADVANCE_RECOVERY_STAGES = [
  'detected',
  'contacted',
  'deduction_scheduled',
  'escalated',
  'legal',
  'closed',
] as const
export type AdvanceRecoveryStage = (typeof ADVANCE_RECOVERY_STAGES)[number]

/** Spec §1.5 — `advance_recovery.outcome`. */
export const ADVANCE_RECOVERY_OUTCOMES = ['recovered', 'written_off'] as const
export type AdvanceRecoveryOutcome = (typeof ADVANCE_RECOVERY_OUTCOMES)[number]

/** Spec §1.5 — `advance.channel`; same ASCII codes as the payment channels (PD-357). */
export const ADVANCE_CHANNELS = ['bank', 'cash', 'exchange_house', 'wallet'] as const
export type AdvanceChannel = (typeof ADVANCE_CHANNELS)[number]

// ------------------------------------------------------------------ social security

/** Spec §1.6 PLAN — `ss_assessment.coverage_basis`. */
export const SS_COVERAGE_BASES = [
  'monthly_salaried',
  'daily_threshold_met',
  'first_month_below_16',
  'below_threshold',
  'not_enrolled',
  'enrolled_override',
] as const
export type SsCoverageBasis = (typeof SS_COVERAGE_BASES)[number]

/** Spec §1.6 PLAN / §2.9 — `ss_assessment.pot_warning` (a warning requires a reason). */
export const SS_POT_WARNINGS = [
  'none',
  'pot_below_actual',
  'pot_above_actual',
  'pot_above_ceiling',
] as const
export type SsPotWarning = (typeof SS_POT_WARNINGS)[number]

// ------------------------------------------------------------------ settlements and payments

/** Spec §1.7 PLAN — `settlement.status`. */
export const SETTLEMENT_STATUSES = ['assembled', 'settled', 'superseded'] as const
export type SettlementStatus = (typeof SETTLEMENT_STATUSES)[number]

/** Spec §1.7 / PD-357 — `payment_instruction.channel` and `payment_file.channel`, ASCII. */
export const PAYMENT_CHANNELS = ['bank', 'cash', 'exchange_house', 'wallet'] as const
export type PaymentChannel = (typeof PAYMENT_CHANNELS)[number]

/** PD-357: the display map — ASCII codes on the wire, Arabic on the screen. */
export const PAYMENT_CHANNEL_LABEL_AR = {
  bank: 'حوالة بنكية',
  cash: 'نقداً',
  exchange_house: 'شركة صرافة (علاونة)',
  wallet: 'محفظة إلكترونية',
} as const satisfies Record<PaymentChannel, string>

/**
 * Spec §1.7 / PD-357 — `payment_instruction.status`. The corpus's Arabic values are
 * kept verbatim (they are what the screens and the imported statements use); `normal`
 * and `incomplete` are the two the system itself assigns (spec §2.16: an instruction
 * whose channel_data fails its schema is LISTED as incomplete, not silently paid).
 */
export const PAYMENT_INSTRUCTION_STATUSES = [
  'incomplete',
  'normal',
  'موقف',
  'موقف_للمخالصة',
  'تمت_المخالصة',
  'transferred_على_راتبه',
] as const
export type PaymentInstructionStatus = (typeof PAYMENT_INSTRUCTION_STATUSES)[number]

/** Spec §1.7 PLAN — `payment_file.status`. */
export const PAYMENT_FILE_STATUSES = ['generated', 'transmitted', 'recalled'] as const
export type PaymentFileStatus = (typeof PAYMENT_FILE_STATUSES)[number]

/** Spec §1.7 PLAN — `suspense_balance.source`. */
export const SUSPENSE_SOURCES = [
  'hold',
  'recall',
  'opening_withheld_unvouchered',
  'opening_held',
] as const
export type SuspenseSource = (typeof SUSPENSE_SOURCES)[number]

/** Spec §1.7 — `internal_transfer.kind` (IR-8 / BR-18). */
export const TRANSFER_KINDS = ['نقل_department_hours', 'على_راتبه_cycle_to_monthly'] as const
export type TransferKind = (typeof TRANSFER_KINDS)[number]

/** Spec §1.7 PLAN — `internal_transfer.status`. */
export const TRANSFER_STATUSES = ['draft', 'applied', 'void'] as const
export type TransferStatus = (typeof TRANSFER_STATUSES)[number]

// ------------------------------------------------------------------ diff, queue, wallet

/**
 * Spec §2.17 — the CLOSED reason vocabulary of `diff(a, b)`: `rule_set_change` (rule
 * ids), `override` (override id), `settlement_component`, `reopened_day` (attendance
 * ids), `transfer`, `input_change`.
 */
export const DIFF_REASONS = [
  'rule_set_change',
  'override',
  'settlement_component',
  'reopened_day',
  'transfer',
  'input_change',
] as const
export type DiffReason = (typeof DIFF_REASONS)[number]

/**
 * Spec §3 — the six queue kinds phase 5 registers, in `QUEUE_KINDS` order (the exact
 * order migration 0500 appends them to the database CHECK). Parallel to
 * `PHASE_3_QUEUE_KINDS` (attendance) and `CLASSIFICATION_QUEUE_KINDS` (classification):
 * a reader can ask which phase shipped a detector without diffing the master list.
 */
export const PAYROLL_QUEUE_KINDS = [
  'negative_net',
  'tax_brackets_missing',
  'roster_exceeds_nominal',
  'cycle_window_breach',
  'ss_pot_divergence',
  'advance_reconciliation_gap',
] as const satisfies readonly QueueKind[]

/** Spec §1.7 PLAN — the two wallet providers the corpus uses (extensible). */
export const WALLET_PROVIDERS = ['orange_money', 'zain_cash'] as const
export type WalletProvider = (typeof WALLET_PROVIDERS)[number]

/** `payroll_setting.negative_net_policy` (INV-12): `halt` is the only value this phase ships. */
export const NEGATIVE_NET_POLICIES = ['halt'] as const
export type NegativeNetPolicy = (typeof NEGATIVE_NET_POLICIES)[number]

// ------------------------------------------------------------------ zod primitives

export const payslipLineType = z.enum(PAYSLIP_LINE_TYPES)
export const payslipHourClass = z.enum(PAYSLIP_HOUR_CLASSES)
export const payslipStatus = z.enum(PAYSLIP_STATUSES)
export const payslipHaltReason = z.enum(PAYSLIP_HALT_REASONS)
export const personMonthDeductionType = z.enum(PERSON_MONTH_DEDUCTION_TYPES)
export const deductionStatus = z.enum(DEDUCTION_STATUSES)
export const restProrationKind = z.enum(REST_PRORATION_KINDS)
export const payrollRunStatus = z.enum(PAYROLL_RUN_STATUSES)
export const payrollVersionKind = z.enum(PAYROLL_VERSION_KINDS)
export const accountingPeriodStatus = z.enum(ACCOUNTING_PERIOD_STATUSES)
export const payCycleKind = z.enum(PAY_CYCLE_KINDS)
export const payCycleEndMode = z.enum(PAY_CYCLE_END_MODES)
export const payCycleStatus = z.enum(PAY_CYCLE_STATUSES)
export const participationRouting = z.enum(PARTICIPATION_ROUTINGS)
export const leaveRequestStatus = z.enum(LEAVE_REQUEST_STATUSES)
export const leaveBalanceSource = z.enum(LEAVE_BALANCE_SOURCES)
export const leaveAccrualWindow = z.enum(LEAVE_ACCRUAL_WINDOWS)
export const leaveAccrualRule = z.enum(LEAVE_ACCRUAL_RULES)
export const advanceStatus = z.enum(ADVANCE_STATUSES)
export const advanceRecoveryStatus = z.enum(ADVANCE_RECOVERY_STATUSES)
export const advanceRecoveryStage = z.enum(ADVANCE_RECOVERY_STAGES)
export const advanceRecoveryOutcome = z.enum(ADVANCE_RECOVERY_OUTCOMES)
export const advanceChannel = z.enum(ADVANCE_CHANNELS)
export const ssCoverageBasis = z.enum(SS_COVERAGE_BASES)
export const ssPotWarning = z.enum(SS_POT_WARNINGS)
export const settlementStatus = z.enum(SETTLEMENT_STATUSES)
export const paymentChannel = z.enum(PAYMENT_CHANNELS)
export const paymentInstructionStatus = z.enum(PAYMENT_INSTRUCTION_STATUSES)
export const paymentFileStatus = z.enum(PAYMENT_FILE_STATUSES)
export const suspenseSource = z.enum(SUSPENSE_SOURCES)
export const transferKind = z.enum(TRANSFER_KINDS)
export const transferStatus = z.enum(TRANSFER_STATUSES)
export const diffReason = z.enum(DIFF_REASONS)
export const walletProvider = z.enum(WALLET_PROVIDERS)
export const negativeNetPolicy = z.enum(NEGATIVE_NET_POLICIES)
