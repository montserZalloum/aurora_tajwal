import { payrollVersionKey, payrollVersionOrder } from '../version-order.js'
import { refreshMeasuredQueueEvidence } from '../../../operations/attendance/queues/evidence.js'
import { ulid } from 'ulid'
import { releaseProvisionalAdvancePostings } from '../advances/service.js'
import {
  AmbiguousRuleResolution,
  ContinuityViolation,
  Dec,
  DomainError,
  Money,
  NoRuleResolves,
  TaxBracketsMissing,
  holidayAllowanceParameters,
  type PayModelCode,
  type ResolutionTraceStep,
} from '@tajwal/contracts'
import { appPool } from '../../../platform/db/pool.js'
import { withTransaction, currentTx, type Tx } from '../../../platform/db/tx.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import { createAuditWriter } from '../../../kernel/audit/index.js'
import { createTraceStore } from '../../../kernel/rules/index.js'
import { leaveDayIsPaid } from '../../../kernel/leave/tier-pct.js'
import {
  raiseQueueItems,
  fixedPayExemptVerdict,
  scheduleQueueRecheck,
  type QueueItemSla,
} from '../../../operations/attendance/index.js'
import { payrollQueueSlaFor } from '../queue-sla.js'
import { publishEvent } from '../../../platform/sse.js'
import {
  createAdvanceService,
} from '../advances.factories.js'
import { createPayrollEvaluator } from '../pay-model.factories.js'
import { createAllowanceCalculator } from '../allowances.factories.js'
import { createLeavePayCalculator } from '../leave.factories.js'
import {
  createHolidayAllowanceCalculator,
  createRestEntitlementCalculator,
} from '../rest.factories.js'
import { holidayDayContribution } from '../templates/holiday-allowance.js'
import { RequiredSecondsZeroError } from '../templates/pay-model/shifts.js'
import { createSsAssessmentService } from '../ss.factories.js'
import { SsPotMissing, SsWageBoundMissing } from '../ss/assessment.service.js'
import { createIncomeTaxCalculator } from '../tax-eos.factories.js'
import { toPayslipLine } from '../templates/line-builder.js'
import { buildPremiumLines } from '../templates/premiums.js'
import type {
  ContractDayInput,
  EvaluatedLine,
  HolidayAllowanceWindowInput,
  PayModelEvaluationInput,
  PayslipLine,
  PersonLevelPassInput,
} from '../index.js'
import { readPayrollInputs, type PayrollInputs } from './inputs.js'
import {
  assertPayrollRunAllowanceFresh,
  lockPayrollAllowanceContracts,
  lockPayrollRunSubject,
} from './freshness.js'
import {
  reconcileSickLeaveAttendanceConflicts,
  type SickLeaveAttendanceConflict,
} from '../sick-leave-attendance-conflict.js'
import { runFinishedHooks } from './run-hooks.js'
import { readSlipTotals, rederiveSlipTotals, slipTotalsOf } from '../slip-totals.js'
import {
  applyPayrollDecisionLineOverride,
  reapplyPayrollLineOverride,
  supersedeSettlement,
} from '../overrides/service.js'

/**
 * P5-T05 — `computeRun` (spec §2.1; PD-363/PD-376): iterate the live contracts in batches
 * of 50, price each contract-period through T06's evaluator, persist the slip, its lines,
 * its `rest_entitlement` and its trace, then run the person-level pass and evaluate INV-12.
 *
 * THE T07 SEAM. For a monthly contract that is not `fingerprint_exempt`, the run builds the
 * `ContractDayInput[]` and calls T07's rest and holiday calculators (both pure over their
 * inputs); every other attendance type gets 0 / 0 / null detail. T07 LANDED with P5-T06
 * (commit e418f71), so the calculators are real; the seam still exists so a later pay-model
 * change cannot reach into the run.
 *
 * THE PERSON-LEVEL STEPS. T10 (SS), T11 (advances) and T12 (tax) all LANDED: their steps
 * call the real services directly. T10's `assess` writes the `ss_assessment` and the
 * `person_month_deduction` reservation and returns the lines to append; a covered person
 * with no registered pot throws `SsPotMissing` and the run halts that person. T12 maps the
 * calculator's `TaxBracketsMissing` to the `tax_brackets_empty` halt and the
 * `tax_brackets_missing` queue item (spec §2.10, DD-5); T11 posts the person's capped
 * repayment line and then names the instalments' posting line via `markPosted` (BR-12).
 */

const BATCH_SIZE = 50


/**
 * PD-389: the taxable base when no `taxable_base_definition` governs the period — spec
 * §1.6's PLAN default, «every earning line except ss_employer_display and transfer_out»
 * (the deduction lines are not earnings). The seed ships the same list as a row.
 */
const DEFAULT_TAXABLE_LINE_TYPES = [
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
  'settlement_component',
  'transfer_in',
]

/** PD-388: the line types the INV-20 ledger tracks (0504's CHECK). */
const LEDGER_LINE_TYPES = new Set(['ss_employee', 'income_tax', 'advance_repayment', 'eos_accrual'])

const REAL_HALT_REASONS = new Set([
  'negative_net',
  'continuity',
  'no_rule',
  'ambiguous_rule',
  'tax_brackets_empty',
  'roster_exceeds_nominal',
  'ss_reservation_pending',
  'denominator_inversion',
  'ss_pot_missing',
  'override_unmatched',
  'required_seconds_zero',
  'pay_model_error',
])

type RunHalt = {
  person_id?: string
  employment_contract_id?: string
  reason: string
  queue_item_id?: string | null
  /** PD-673 §15.4 — EVERY open `segment_conflict` that halted this person, not just the one
   * `queue_item_id` can name. Absent for every other reason, which has at most one ticket. */
  conflict_item_ids?: string[]
  /** G-93 dates measured for the person-window sick-leave halt. */
  conflict_dates?: string[]
  /** Configured Arabic leave type names behind the person-window conflict. */
  conflict_leave_type_names_ar?: string[]
  rule_ids?: string[]
  summed_net?: string
  payslip_id?: string
}

type NegativeNetDecisionNotice = {
  person_id: string
  reason: 'negative_net_decision_stale'
  override_id: string
  approved_amount: string
  current_net: string
}

type StaleDecisionEvidence = {
  overrideId: string
  approvedAmount: string
  currentNet: string
}

type PersistedSlip = {
  payslipId: string
  personId: string
  contractId: string
  input: PayrollInputs
  payModelInput?: PayModelEvaluationInput
  monthlyBasicGapSeconds?: number
  monthlyLeaveWeightedSecondsByRequest?: ReadonlyMap<string, string>
  net: string
  status: 'computed' | 'halted' | 'suspended'
}

type CarriedSettlementComponent = {
  sourceLineId: string
  personId: string
  contractId: string
  periodRef: string
  hourClass: string | null
  quantitySeconds: number | null
  quantity: string | null
  unitRate: string | null
  exactAmount: string
  amount: string
  ruleId: string | null
  ruleSetId: string | null
  ruleSetVersion: number | null
  traceId: string | null
  isOverride: boolean
  overrideId: string | null
  overrideReasonCodeId: string | null
  overrideActorId: string | null
  settlementCategoryId: string
  transferId: string | null
  attendanceRecordId: string | null
  payable: boolean
  sourceStatus: 'transferred' | null
  leaveTypeId: string | null
  payrollTransmittedDifferenceId: string | null
}

/**
 * P-7 writes a signed component onto the CURRENT version's payslip — the highest kind/sequence
 * completed/halted/frozen run of the subject, of any version kind (reads.ts `assembled`).
 * A replacement version (audit → post-audit → payment, or a re-run) writes new payslip
 * ids, so each new slip carries the P-7 lines of the most recent preceding version whose
 * slip for the same person, contract and period was actually computed (has lines; a
 * halted run's empty shell slip is skipped), before final-net checks. Failed versions are
 * never a source. An unmarked frozen PAYMENT version is the closed history boundary (PD-374),
 * but a frozen payment run marked by an input change still has money owed in the successor
 * sequence (PD-774). Starting a version kind freezes the kind before it (service.ts, §2.17),
 * so frozen audit/post-audit sources remain eligible as before (PD-721).
 */
async function carryForwardUnfrozenSettlementComponents(
  tx: Tx,
  runId: string,
  legalEntityId: string,
  slips: PersistedSlip[],
  ctx: WriteContext,
): Promise<void> {
  const { rows: components } = await tx.query<CarriedSettlementComponent & {
    sourceRunSequence: number
    sourceVersionKind: string
    adjustmentId: string | null
    adjustmentStatus: string | null
    adjustmentRequest: Record<string, unknown> | null
    adjustmentProposedBy: string | null
    adjustmentApprovedBy: string | null
    adjustmentReason: string | null
    adjustmentSuspenseBalanceId: string | null
  }>(
    `WITH current_run AS (
       SELECT id, accounting_period_id, pay_cycle_id, version_kind, sequence FROM payroll_run WHERE id = $1
     ), source AS (
       SELECT DISTINCT ON (p.person_id, p.employment_contract_id, p.period_ref)
              p.id AS payslip_id, r.sequence, r.version_kind, r.status, r.input_change_at
         FROM current_run c
         JOIN payroll_run r
           ON r.accounting_period_id IS NOT DISTINCT FROM c.accounting_period_id
          AND r.pay_cycle_id IS NOT DISTINCT FROM c.pay_cycle_id
          AND r.id <> c.id
          AND r.status IN ('completed', 'halted', 'frozen')
          AND ${payrollVersionKey('r')} < ${payrollVersionKey('c')}
         JOIN payslip p ON p.payroll_run_id = r.id
        WHERE EXISTS (SELECT 1 FROM payslip_line computed WHERE computed.payslip_id = p.id)
        ORDER BY p.person_id, p.employment_contract_id, p.period_ref, ${payrollVersionOrder('r')}
     )
     SELECT l.id AS "sourceLineId", p.person_id AS "personId",
            p.employment_contract_id AS "contractId", trim(p.period_ref::text) AS "periodRef",
            l.hour_class AS "hourClass", l.quantity_seconds AS "quantitySeconds",
            l.quantity::text AS quantity, l.unit_rate::text AS "unitRate",
            l.exact_amount::text AS "exactAmount", l.amount::text AS amount,
            l.rule_id AS "ruleId", l.rule_set_id AS "ruleSetId",
            l.rule_set_version AS "ruleSetVersion", l.trace_id AS "traceId",
            l.is_override AS "isOverride", l.override_id AS "overrideId",
            l.override_reason_code_id AS "overrideReasonCodeId",
            l.override_actor_id AS "overrideActorId",
            l.settlement_category_id AS "settlementCategoryId",
            l.transfer_id AS "transferId", l.attendance_record_id AS "attendanceRecordId",
            l.payable, l.source_status AS "sourceStatus", l.leave_type_id AS "leaveTypeId",
            l.payroll_transmitted_difference_id AS "payrollTransmittedDifferenceId",
            source.sequence AS "sourceRunSequence", source.version_kind AS "sourceVersionKind",
            l.adjustment_id AS "adjustmentId", l.adjustment_status AS "adjustmentStatus",
            l.adjustment_request AS "adjustmentRequest", l.adjustment_proposed_by AS "adjustmentProposedBy",
            l.adjustment_approved_by AS "adjustmentApprovedBy", l.adjustment_reason AS "adjustmentReason",
            l.adjustment_suspense_balance_id AS "adjustmentSuspenseBalanceId"
       FROM source
       JOIN payslip p ON p.id = source.payslip_id
       JOIN payslip_line l ON l.payslip_id = source.payslip_id
      WHERE NOT (source.version_kind = 'payment' AND source.status = 'frozen'
                 AND source.input_change_at IS NULL)
        AND l.line_type = 'settlement_component'
      ORDER BY p.person_id, p.employment_contract_id, p.period_ref, l.sequence, l.id`,
    [runId],
  )
  if (components.length === 0) return

  const traceStore = createTraceStore()
  for (const component of components) {
    const target = slips.find((slip) =>
      slip.personId === component.personId &&
      slip.contractId === component.contractId &&
      slip.input.periodRef === component.periodRef,
    )
    if (!target) continue

    const lineId = ulid()
    const { rows: sequenceRows } = await tx.query<{ next_sequence: number }>(
      'SELECT COALESCE(MAX(sequence), 0) + 1 AS next_sequence FROM payslip_line WHERE payslip_id = $1',
      [target.payslipId],
    )
    const sequence = sequenceRows[0]?.next_sequence ?? 1
    const sourceTrace = component.traceId ? await traceStore.get(component.traceId) : undefined
    const traceId = sourceTrace
      ? await traceStore.record({
          subject: { payslip_line: lineId, payslip_id: target.payslipId },
          producedValue: sourceTrace.producedValue,
          steps: [
            ...sourceTrace.steps,
            {
              kind: 'input',
              label: 'source_run_version',
              value: `${component.sourceVersionKind} ${component.sourceRunSequence}`,
              from: 'the most recent preceding computed version of this payslip, including an outdated frozen payment source',
            },
          ],
          ruleSetId: sourceTrace.ruleSetId,
          ruleSetVersion: sourceTrace.ruleSetVersion,
        })
      : null

    await tx.query(
      `INSERT INTO payslip_line
         (id, legal_entity_id, payslip_id, line_type, hour_class, quantity_seconds, quantity,
          unit_rate, exact_amount, amount, rule_id, rule_set_id, rule_set_version, trace_id,
          is_override, override_id, override_reason_code_id, override_actor_id,
          settlement_category_id, transfer_id, attendance_record_id, payable, source_status,
          sequence, leave_type_id, adjustment_id, adjustment_status, adjustment_request,
          adjustment_proposed_by, adjustment_approved_by, adjustment_reason, adjustment_suspense_balance_id,
          payroll_transmitted_difference_id)
       VALUES ($1, $2, $3, 'settlement_component', $4, $5, $6::numeric, $7::numeric,
               $8::numeric, $9::numeric, $10, $11, $12, $13, $14, $15, $16, $17,
               $18, $19, $20, $21, $22, $23, $24, $25, $26, $27::jsonb, $28, $29, $30, $31, $32)`,
      [
        lineId,
        legalEntityId,
        target.payslipId,
        component.hourClass,
        component.quantitySeconds,
        component.quantity,
        component.unitRate,
        component.exactAmount,
        component.amount,
        component.ruleId,
        component.ruleSetId,
        component.ruleSetVersion,
        traceId,
        component.isOverride,
        component.overrideId,
        component.overrideReasonCodeId,
        component.overrideActorId,
        component.settlementCategoryId,
        component.transferId,
        component.attendanceRecordId,
        component.payable,
        component.sourceStatus,
        sequence,
        component.leaveTypeId,
        component.adjustmentId,
        component.adjustmentStatus,
        component.adjustmentRequest ? JSON.stringify(component.adjustmentRequest) : null,
        component.adjustmentProposedBy,
        component.adjustmentApprovedBy,
        component.adjustmentReason,
        component.adjustmentSuspenseBalanceId,
        component.payrollTransmittedDifferenceId,
      ],
    )
    const totals = await rederiveSlipTotals(tx, target.payslipId)
    target.net = totals.net

    const reasonStep = sourceTrace?.steps.find((step) => step.label === 'reason')
    const reason = reasonStep?.value ?? `Carried from ${component.sourceVersionKind} run sequence ${component.sourceRunSequence}`
    await createAuditWriter().write({
      actorId: ctx.actorId,
      legalEntityId,
      actorRole: ctx.actorRole,
      realm: ctx.realm,
      entityType: 'payslip_line',
      entityId: lineId,
      action: 'create',
      before: null,
      after: {
        id: lineId,
        payslip_id: target.payslipId,
        line_type: 'settlement_component',
        settlement_category_id: component.settlementCategoryId,
        exact_amount: component.exactAmount,
        carried_from_payslip_line_id: component.sourceLineId,
        source_run_version_kind: component.sourceVersionKind,
        source_run_sequence: component.sourceRunSequence,
      },
      reason,
      reasonCodeId: null,
      ip: ctx.ip ?? null,
      station: ctx.station ?? null,
      requestId: ctx.requestId,
    })
  }
}

type PayModelCarryLine = {
  id: string
  payslipId: string
  personId: string
  contractId: string
  periodRef: string
  lineType: string
  hourClass: string | null
  quantitySeconds: number | null
  quantity: string | null
  unitRate: string | null
  exactAmount: string
  amount: string
  ruleId: string | null
  ruleSetId: string | null
  ruleSetVersion: number | null
  traceId: string | null
  sequence: number
  leaveRequestId: string | null
}

/** Stable JSON for pricing signatures, independent of object insertion order. */
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`).join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

function monthlyBasicBasis(slip: PersistedSlip): string | null {
  const input = slip.payModelInput
  if (
    slip.status !== 'computed' || !input || input.fingerprintExempt ||
    input.templateCode !== 'monthly' || input.payRateKind !== 'monthly'
  ) return null
  const holidayWindows = slip.input.holidayAllowanceWindowParams?.map((window) => [
    window.ruleSetId,
    window.ruleSetVersion,
    window.parameters,
  ])
  return stableJson({
    templateCode: input.templateCode,
    attendanceType: input.attendanceType,
    payRate: input.payRate,
    parameters: input.parameters,
    ruleId: input.ruleId,
    ruleSetId: input.ruleSetId,
    ruleSetVersion: input.ruleSetVersion,
    periodRef: input.periodRef,
    calendarDays: input.calendarDays,
    restProrationRule: [
      slip.input.resolved.rest_proration?.ruleId ?? null,
      slip.input.resolved.rest_proration?.parameters ?? {},
    ],
    qualifyingDayRule: [
      slip.input.resolved.qualifying_day?.ruleId ?? null,
      slip.input.resolved.qualifying_day?.parameters ?? {},
    ],
    leavePolicyRule: [
      slip.input.resolved.leave_policy?.ruleId ?? null,
      slip.input.resolved.leave_policy?.parameters ?? {},
    ],
    roundingRule: [
      slip.input.resolved.rounding?.ruleId ?? null,
      slip.input.resolved.rounding?.parameters ?? {},
    ],
    holidayAllowanceRule: [
      slip.input.resolved.holiday_allowance?.ruleId ?? null,
      slip.input.resolved.holiday_allowance?.parameters ?? {},
      holidayWindows ?? null,
    ],
  })
}

/** The formula and resolved premium rules must remain the same across a carry segment. */
function monthlyPremiumBasis(slip: PersistedSlip, lineType: 'overtime' | 'rest_day_work'): string | null {
  const input = slip.payModelInput
  if (
    slip.status !== 'computed' || !input || input.fingerprintExempt ||
    input.templateCode !== 'monthly' || input.payRateKind !== 'monthly'
  ) return null
  const windowRules = input.premiumWindows?.map((window) => lineType === 'overtime'
    ? [window.ruleSetId, window.ruleSetVersion, window.otRuleParameters]
    : [window.ruleSetId, window.ruleSetVersion, window.otRuleParameters, window.restDayMultiplier, window.restDayFlatHourly, window.restDayRuleId])
  return stableJson({
    payRate: input.payRate,
    templateCode: input.templateCode,
    parameters: input.parameters,
    ruleId: input.ruleId,
    ruleSetId: input.ruleSetId,
    ruleSetVersion: input.ruleSetVersion,
    periodRef: input.periodRef,
    calendarDays: input.calendarDays,
    authorisationGateOff: input.authorisationGateOff,
    ...(lineType === 'overtime'
      ? { otRuleParameters: input.otRuleParameters, windowRules }
      : { otRuleParameters: input.otRuleParameters, restDayMultiplier: input.restDayMultiplier,
          restDayFlatHourly: input.restDayFlatHourly, restDayRuleId: input.restDayRuleId, windowRules }),
  })
}

function adjacentGroups<T>(items: readonly T[], keyOf: (item: T) => string | null): T[][] {
  const groups: T[][] = []
  let current: T[] = []
  let currentKey: string | null = null
  for (const item of items) {
    const key = keyOf(item)
    if (key === null) {
      if (current.length > 0) groups.push(current)
      current = []
      currentKey = null
      continue
    }
    if (current.length > 0 && currentKey !== key) {
      groups.push(current)
      current = []
    }
    current.push(item)
    currentKey = key
  }
  if (current.length > 0) groups.push(current)
  return groups
}

function gcd(a: bigint, b: bigint): bigint {
  let left = a < 0n ? -a : a
  let right = b < 0n ? -b : b
  while (right !== 0n) [left, right] = [right, left % right]
  return left === 0n ? 1n : left
}

type ExactFraction = { numerator: bigint; denominator: bigint }

type MonthlyRestRatio = {
  workedSum: number
  availableSum: number
  completionRatio: string
  weeks: Array<{ worked: number; available: number }>
} | null

function fraction(numerator: bigint, denominator = 1n): ExactFraction {
  if (denominator === 0n) throw new Error('monthly pay exact fraction has a zero denominator')
  const sign = denominator < 0n ? -1n : 1n
  const positiveDenominator = denominator * sign
  const signedNumerator = numerator * sign
  const divisor = gcd(signedNumerator, positiveDenominator)
  return { numerator: signedNumerator / divisor, denominator: positiveDenominator / divisor }
}

function decimalFraction(value: string | number): ExactFraction {
  const rendered = String(value).trim()
  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(rendered)
  if (!match) throw new Error(`monthly pay exact fraction cannot parse decimal ${rendered}`)
  const sign = match[1] === '-' ? -1n : 1n
  const digits = `${match[2]}${match[3] ?? ''}`
  const denominator = 10n ** BigInt((match[3] ?? '').length)
  return fraction(sign * BigInt(digits), denominator)
}

function addFractions(left: ExactFraction, right: ExactFraction): ExactFraction {
  return fraction(
    left.numerator * right.denominator + right.numerator * left.denominator,
    left.denominator * right.denominator,
  )
}

function multiplyFractions(left: ExactFraction, right: ExactFraction): ExactFraction {
  return fraction(left.numerator * right.numerator, left.denominator * right.denominator)
}

function divideFractions(left: ExactFraction, right: ExactFraction): ExactFraction {
  return fraction(left.numerator * right.denominator, left.denominator * right.numerator)
}

function compareFractions(left: ExactFraction, right: ExactFraction): number {
  const difference = left.numerator * right.denominator - right.numerator * left.denominator
  return difference < 0n ? -1 : difference > 0n ? 1 : 0
}

function fractionDecimal(value: ExactFraction, scale = 20): string {
  const fourDpNumerator = value.numerator * 10_000n
  if (fourDpNumerator % value.denominator === 0n) {
    return scaledIntegerToDecimal(fourDpNumerator / value.denominator, 4)
  }
  const scaled = value.numerator * (10n ** BigInt(scale)) / value.denominator
  return scaledIntegerToDecimal(scaled, scale)
}

function scaledIntegerToDecimal(value: bigint, scale: number): string {
  const negative = value < 0n
  const digits = (negative ? -value : value).toString().padStart(scale + 1, '0')
  return `${negative ? '-' : ''}${digits.slice(0, -scale)}.${digits.slice(-scale)}`
}

function monthlyBasicExact(
  slip: PersistedSlip,
  ratio: MonthlyRestRatio,
  foldedBasicSeconds: number,
): ExactFraction {
  const input = slip.payModelInput
  if (!input) throw new Error('monthly basic carry has a missing pay-model input')
  const rest = ratio && ratio.availableSum > 0
    ? fraction(
        BigInt(slip.monthlyBasicGapSeconds ?? input.restEntitlementRational?.gapSeconds ?? 0) * BigInt(ratio.workedSum),
        BigInt(ratio.availableSum),
      )
    : fraction(BigInt(input.restEntitlementSeconds))
  const seconds = addFractions(
    fraction(BigInt(foldedBasicSeconds) + BigInt(input.holidayAllowanceSeconds)),
    rest,
  )
  const nominalSeconds = multiplyFractions(
    decimalFraction(String(input.parameters['denominator_hours_per_day'])),
    fraction(BigInt(input.calendarDays) * 3600n),
  )
  return divideFractions(multiplyFractions(decimalFraction(input.payRate), seconds), nominalSeconds)
}

function monthlyLeaveExact(slip: PersistedSlip, weightedSeconds: string): ExactFraction {
  const input = slip.payModelInput
  if (!input) throw new Error('monthly leave carry has a missing pay-model input')
  const hourlyDenominatorSeconds = monthlyLeaveDenominatorSeconds(slip)
  if (hourlyDenominatorSeconds.numerator === 0n) return fraction(0n)
  return divideFractions(
    multiplyFractions(decimalFraction(input.payRate), decimalFraction(weightedSeconds)),
    multiplyFractions(hourlyDenominatorSeconds, fraction(100n)),
  )
}

function monthlyLeaveDenominatorSeconds(slip: PersistedSlip): ExactFraction {
  const input = slip.payModelInput
  if (!input) throw new Error('monthly leave carry has a missing pay-model input')
  const nominalSeconds = multiplyFractions(
    decimalFraction(String(input.parameters['denominator_hours_per_day'])),
    fraction(BigInt(input.calendarDays) * 3600n),
  )
  const requiredSeconds = fraction(BigInt(input.requiredSeconds))
  return compareFractions(nominalSeconds, requiredSeconds) >= 0 ? nominalSeconds : requiredSeconds
}

function monthlyGroupWholeExact(
  group: readonly PersistedSlip[],
  rows: readonly PayModelCarryLine[],
  ratio: MonthlyRestRatio,
  slipsById: ReadonlyMap<string, PersistedSlip>,
): ExactFraction {
  let whole = fraction(0n)
  const basicSlipIds = new Set<string>()
  for (const row of rows) {
    const slip = slipsById.get(row.payslipId)
    if (!slip) throw new Error(`monthly pay carry cannot find payslip ${row.payslipId}`)
    if (row.lineType === 'basic') {
      if (basicSlipIds.has(slip.payslipId)) {
        throw new Error(`monthly pay carry found multiple basic lines on ${slip.payslipId}`)
      }
      basicSlipIds.add(slip.payslipId)
      if (row.quantitySeconds === null) {
        throw new Error(`monthly basic carry has no evaluated seconds for line ${row.id}`)
      }
      whole = addFractions(whole, monthlyBasicExact(slip, ratio, row.quantitySeconds))
      continue
    }
    if (row.lineType !== 'leave_pay') continue
    const requestId = row.leaveRequestId
    const weightedSeconds = requestId
      ? slip.monthlyLeaveWeightedSecondsByRequest?.get(requestId)
      : undefined
    if (weightedSeconds === undefined) {
      throw new Error(`monthly leave carry has no exact weighted seconds for line ${row.id}`)
    }
    whole = addFractions(whole, monthlyLeaveExact(slip, weightedSeconds))
  }
  // The selected rows are the legitimate basic and paid-leave lines that receive this one
  // person-month figure. `group` is an explicit guard that the rows belong to the same chain.
  if (rows.some((row) => !group.some((slip) => slip.payslipId === row.payslipId))) {
    throw new Error('monthly pay carry rows escaped their contract chain')
  }
  return whole
}

function monthlyRestRatio(group: readonly PersistedSlip[]): MonthlyRestRatio {
  const first = group[0]
  if (!first) return null
  const rest = createRestEntitlementCalculator().compute({
    employmentContractId: first.contractId,
    personId: first.personId,
    periodRef: first.input.periodRef,
    attendanceType: first.input.contract.attendanceType,
    calendarDays: first.input.calendarDays,
    employedDays: group.reduce((sum, slip) => sum + slip.input.employedDays, 0),
    rosterSeconds: group.reduce((sum, slip) => sum + slip.input.rosterSeconds, 0),
    days: group.flatMap((slip) => contractDays(slip.input)),
    parameters: first.input.resolved.rest_proration?.parameters ?? {},
    ruleId: first.input.resolved.rest_proration?.ruleId ?? null,
  })
  const rational = rest.entitledRational
  if (!rational || rational.availableSum <= 0) return null
  return {
    workedSum: rational.workedSum,
    availableSum: rational.availableSum,
    completionRatio: rest.completionRatio,
    weeks: rest.weeks,
  }
}

async function persistMonthlyRestRatio(
  tx: Tx,
  group: readonly PersistedSlip[],
  ratio: MonthlyRestRatio,
  traceStore: ReturnType<typeof createTraceStore>,
  stepsBySlip: Map<string, ResolutionTraceStep[]>,
): Promise<void> {
  if (!ratio || group.length === 0) return
  let wholeEntitlement = fraction(0n)
  const segmentEntitlements = group.map((slip) => {
    const gapSeconds = slip.monthlyBasicGapSeconds ?? 0
    const exact = fraction(BigInt(gapSeconds) * BigInt(ratio.workedSum), BigInt(ratio.availableSum))
    wholeEntitlement = addFractions(wholeEntitlement, exact)
    return exact
  })
  const wholeStoredSeconds = wholeEntitlement.numerator / wholeEntitlement.denominator
  let earlierStoredSeconds = 0n
  for (let index = 0; index < group.length; index += 1) {
    const slip = group[index]!
    const exact = segmentEntitlements[index]!
    const entitledSeconds = index === group.length - 1
      ? wholeStoredSeconds - earlierStoredSeconds
      : exact.numerator / exact.denominator
    earlierStoredSeconds += index === group.length - 1 ? 0n : entitledSeconds
    const persisted = await tx.query(
      `UPDATE rest_entitlement
          SET completion_ratio = $2::numeric, entitled_seconds = $3
        WHERE payslip_id = $1`,
      [slip.payslipId, ratio.completionRatio, entitledSeconds.toString()],
    )
    if (persisted.rowCount !== 1) {
      throw new Error(`monthly rest carry expected one entitlement row for ${slip.payslipId}`)
    }

    const { rows: restLines } = await tx.query<{
      id: string
      trace_id: string | null
      rule_set_id: string | null
      rule_set_version: number | null
    }>(
      `SELECT id, trace_id, rule_set_id, rule_set_version
         FROM payslip_line
        WHERE payslip_id = $1 AND line_type = 'rest_entitlement'
        ORDER BY sequence`,
      [slip.payslipId],
    )
    if (restLines.length !== 1) {
      throw new Error(`monthly rest carry expected one rest-entitlement line for ${slip.payslipId}`)
    }
    const restLine = restLines[0]!
    const sourceTrace = restLine.trace_id ? await traceStore.get(restLine.trace_id) : undefined
    const restStep: ResolutionTraceStep = {
      kind: 'formula',
      label: 'person_month_rest_entitlement',
      expr: `${slip.monthlyBasicGapSeconds ?? 0}s × ${ratio.workedSum}/${ratio.availableSum}`,
      value: `${entitledSeconds}s`,
      from: 'G-92: a same-rate contract chain stores the shared person-month rest completion on both the rest row and payslip line',
    }
    const traceId = await traceStore.record({
      subject: sourceTrace?.subject ?? {
        entity: 'payslip_line',
        payslip_line_id: restLine.id,
        employment_contract_id: slip.contractId,
        person_id: slip.personId,
        period_ref: slip.input.periodRef,
      },
      producedValue: { line_type: 'rest_entitlement', quantity_seconds: entitledSeconds.toString() },
      steps: [...(sourceTrace?.steps ?? []), restStep],
      ruleSetId: sourceTrace?.ruleSetId ?? restLine.rule_set_id ?? slip.input.ruleSnapshotId,
      ruleSetVersion: sourceTrace?.ruleSetVersion ?? restLine.rule_set_version ?? slip.input.ruleSetVersion,
    })
    await tx.query(
      `UPDATE payslip_line SET quantity_seconds = $2, trace_id = $3 WHERE id = $1`,
      [restLine.id, entitledSeconds.toString(), traceId],
    )
    const steps = stepsBySlip.get(slip.payslipId) ?? []
    steps.push(restStep)
    stepsBySlip.set(slip.payslipId, steps)
  }
}

async function carryMonthlyEntitlementLineGroup(
  tx: Tx,
  rows: readonly PayModelCarryLine[],
  group: readonly PersistedSlip[],
  ratio: MonthlyRestRatio,
  slipsById: ReadonlyMap<string, PersistedSlip>,
  traceStore: ReturnType<typeof createTraceStore>,
  stepsBySlip: Map<string, ResolutionTraceStep[]>,
): Promise<void> {
  if (rows.length === 0) return
  const wholeExact = monthlyGroupWholeExact(group, rows, ratio, slipsById)
  let earlierStored = fraction(0n)

  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index]!
    const slip = slipsById.get(row.payslipId)
    if (!slip) throw new Error(`monthly pay carry cannot find payslip ${row.payslipId}`)
    let ownExact: ExactFraction
    if (row.lineType === 'basic') {
      if (row.quantitySeconds === null) {
        throw new Error(`monthly basic carry has no evaluated seconds for line ${row.id}`)
      }
      ownExact = monthlyBasicExact(slip, ratio, row.quantitySeconds)
    } else {
      const requestId = row.leaveRequestId
      const weightedSeconds = requestId
        ? slip.monthlyLeaveWeightedSecondsByRequest?.get(requestId)
        : undefined
      if (weightedSeconds === undefined) {
        throw new Error(`monthly leave carry has no exact weighted seconds for line ${row.id}`)
      }
      ownExact = monthlyLeaveExact(slip, weightedSeconds)
    }
    const isLast = index === rows.length - 1
    const assignedExact = isLast
      ? addFractions(wholeExact, fraction(-earlierStored.numerator, earlierStored.denominator))
      : ownExact
    const built = toPayslipLine({
      lineType: row.lineType,
      hourClass: row.hourClass,
      quantitySeconds: row.quantitySeconds,
      quantity: row.quantity,
      unitRate: row.unitRate,
      exactAmount: fractionDecimal(assignedExact),
      ruleId: row.ruleId,
      ruleSetId: row.ruleSetId,
      ruleSetVersion: row.ruleSetVersion,
      sequence: row.sequence,
    })

    const restExpression = ratio && ratio.availableSum > 0
      ? `${slip.monthlyBasicGapSeconds ?? 0}s × ${ratio.workedSum}/${ratio.availableSum}`
      : `${slip.payModelInput!.restEntitlementSeconds}s`
    const restWeeks = ratio?.weeks.length ? `; person-month weeks ${JSON.stringify(ratio.weeks)}` : ''
    const formula: ResolutionTraceStep = row.lineType === 'basic'
      ? {
          kind: 'formula',
          label: 'person_month_basic_entitlement',
          expr: `${slip.payModelInput!.payRate} × (evaluated basic ${row.quantitySeconds}s + holiday ${slip.payModelInput!.holidayAllowanceSeconds}s + rest ${restExpression}) ÷ (${String(slip.payModelInput!.parameters['denominator_hours_per_day'])} × ${slip.payModelInput!.calendarDays} × 3600)`,
          value: isLast ? fractionDecimal(ownExact) : built.exactAmount,
          from: `G-92: each contract segment uses its own basic and holiday seconds with the person-month rest-completion ratio${restWeeks}; a salary change keeps that segment’s own pay rate`,
          unit: 'money',
        }
      : {
          kind: 'formula',
          label: 'person_month_paid_leave_entitlement',
          expr: `${slip.payModelInput!.payRate} × ${slip.monthlyLeaveWeightedSecondsByRequest?.get(row.leaveRequestId ?? '') ?? '0'} weighted seconds ÷ (${fractionDecimal(monthlyLeaveDenominatorSeconds(slip))} × 100)`,
          value: isLast ? fractionDecimal(ownExact) : built.exactAmount,
          from: 'G-91: paid leave is priced from exact weighted seconds and remains a separate leave_pay line within the same monthly entitlement',
          unit: 'money',
        }
    const sourceTrace = row.traceId ? await traceStore.get(row.traceId) : undefined
    const traceSteps: ResolutionTraceStep[] = [...(sourceTrace?.steps ?? []), formula]
    if (isLast) {
      const carry: ResolutionTraceStep = {
        kind: 'formula',
        label: 'split_truncation_carry',
        expr: `${fractionDecimal(ownExact)} + ${fractionDecimal(addFractions(assignedExact, fraction(-ownExact.numerator, ownExact.denominator)))}`,
        value: built.exactAmount,
        from: `G-91/G-92: the last existing basic or paid-leave line carries the person-month remainder after earlier stored lines so the entitlement is cut once to 4 dp`,
        unit: 'money',
      }
      traceSteps.push(carry)
    }
    const rounding: ResolutionTraceStep = {
      kind: 'rounding',
      label: 'line_amount',
      value: built.amount,
      from: 'INV-6: the allocated exact amount truncates toward zero to 4 dp at the line builder',
      unit: 'money',
    }
    traceSteps.push(rounding)
    const lineTraceId = await traceStore.record({
      subject: {
        entity: 'payslip_line',
        payslip_line_id: row.id,
        employment_contract_id: row.contractId,
        person_id: row.personId,
        period_ref: row.periodRef,
      },
      producedValue: { line_type: row.lineType, exact_amount: built.exactAmount, amount: built.amount },
      steps: traceSteps,
      ruleSetId: sourceTrace?.ruleSetId ?? row.ruleSetId ?? slip.input.ruleSnapshotId,
      ruleSetVersion: sourceTrace?.ruleSetVersion ?? row.ruleSetVersion ?? slip.input.ruleSetVersion,
    })
    await tx.query(
      `UPDATE payslip_line SET exact_amount = $2::numeric, amount = $3::numeric, trace_id = $4 WHERE id = $1`,
      [row.id, built.exactAmount, built.amount, lineTraceId],
    )
    if (!isLast) earlierStored = addFractions(earlierStored, decimalFraction(built.amount))
    const steps = stepsBySlip.get(row.payslipId) ?? []
    steps.push(formula, ...(isLast ? traceSteps.slice(-2, -1) : []), rounding)
    stepsBySlip.set(row.payslipId, steps)
  }
}

function monthlyPremiumWholeExact(
  lineType: 'overtime' | 'rest_day_work',
  rows: readonly PayModelCarryLine[],
  group: readonly PersistedSlip[],
): string | null {
  const firstLine = rows[0]
  const representative = group.find((slip) => slip.contractId === firstLine?.contractId)?.payModelInput
  if (!firstLine || !representative) return null
  const window = representative.premiumWindows?.find((candidate) =>
    candidate.ruleSetId === firstLine.ruleSetId && candidate.ruleSetVersion === firstLine.ruleSetVersion,
  )
  const seconds = rows.reduce((total, row) => total + (row.quantitySeconds ?? 0), 0)
  const priced = buildPremiumLines({
    ...representative,
    premiumWindows: undefined,
    overtimeSeconds: lineType === 'overtime' ? seconds : 0,
    authorisedOvertimeSeconds: lineType === 'overtime' ? seconds : 0,
    unauthorisedOvertimeSeconds: 0,
    restDaySeconds: lineType === 'rest_day_work' ? seconds : 0,
    holidaySeconds: 0,
    otRuleParameters: window?.otRuleParameters ?? representative.otRuleParameters,
    restDayMultiplier: window?.restDayMultiplier ?? representative.restDayMultiplier,
    restDayFlatHourly: window?.restDayFlatHourly ?? representative.restDayFlatHourly,
    restDayRuleId: window?.restDayRuleId ?? representative.restDayRuleId,
    phMultiplier: null,
  }).find((line) => line.lineType === lineType && line.hourClass === firstLine.hourClass)
  return priced?.exactAmount ?? null
}

async function carryPayModelLineGroup(
  tx: Tx,
  rows: readonly PayModelCarryLine[],
  wholeExact: string,
  slipsById: ReadonlyMap<string, PersistedSlip>,
  traceStore: ReturnType<typeof createTraceStore>,
  stepsBySlip: Map<string, ResolutionTraceStep[]>,
): Promise<void> {
  const last = rows.at(-1)
  if (!last) return
  const earlierStored = rows.slice(0, -1).reduce((sum, row) => sum.add(row.amount), new Dec(0))
  const ownExact = new Dec(last.exactAmount)
  const carriedExact = new Dec(wholeExact).sub(earlierStored)
  const built = toPayslipLine({
    lineType: last.lineType,
    hourClass: last.hourClass,
    quantitySeconds: last.quantitySeconds,
    quantity: last.quantity,
    unitRate: last.unitRate,
    exactAmount: carriedExact.toString(),
    ruleId: last.ruleId,
    ruleSetId: last.ruleSetId,
    ruleSetVersion: last.ruleSetVersion,
    sequence: last.sequence,
  })
  const step: ResolutionTraceStep = {
    kind: 'formula',
    label: 'split_truncation_carry',
    expr: `${ownExact.toString()} + ${carriedExact.sub(ownExact).toString()}`,
    value: built.exactAmount,
    from: `G-60: the last of ${rows.length} same-rate contract segments is the whole monthly pay-model figure less the earlier segments' stored amounts, so the split is cut to 4 dp once`,
    unit: 'money',
  }
  const rounding: ResolutionTraceStep = {
    kind: 'rounding',
    label: 'line_amount',
    value: built.amount,
    from: 'INV-6: the carried exact amount truncates toward zero to 4 dp at the line builder',
    unit: 'money',
  }
  const sourceTrace = last.traceId ? await traceStore.get(last.traceId) : undefined
  const slip = slipsById.get(last.payslipId)
  if (!slip) throw new Error(`G-60 carry cannot find payslip ${last.payslipId}`)
  const lineTraceId = await traceStore.record({
    subject: {
      entity: 'payslip_line',
      payslip_line_id: last.id,
      employment_contract_id: last.contractId,
      person_id: last.personId,
      period_ref: last.periodRef,
    },
    producedValue: { line_type: last.lineType, exact_amount: built.exactAmount, amount: built.amount },
    steps: [...(sourceTrace?.steps ?? []), step, rounding],
    ruleSetId: sourceTrace?.ruleSetId ?? last.ruleSetId ?? slip.input.ruleSnapshotId,
    ruleSetVersion: sourceTrace?.ruleSetVersion ?? last.ruleSetVersion ?? slip.input.ruleSetVersion,
  })
  await tx.query(
    `UPDATE payslip_line SET exact_amount = $2::numeric, amount = $3::numeric, trace_id = $4 WHERE id = $1`,
    [last.id, built.exactAmount, built.amount, lineTraceId],
  )
  const steps = stepsBySlip.get(last.payslipId) ?? []
  steps.push(step, rounding)
  stepsBySlip.set(last.payslipId, steps)
}

/**
 * G-60/G-91/G-92 — reconcile monthly basic and paid-leave lines over each uninterrupted,
 * same-policy contract chain. Basic and leave are recomputed as one exact person-month
 * entitlement; each salary segment keeps its own rate and the final existing line receives
 * the 4-dp remainder. Premium lines retain G-60's same-rate groups. Concurrent roots never
 * join one another.
 */
async function carryForwardSplitPayModelLines(tx: Tx, runId: string, slips: PersistedSlip[]): Promise<void> {
  const computed = slips.filter((slip) => slip.status === 'computed' && slip.payModelInput)
  if (computed.length === 0) return
  const contractIds = computed.map((slip) => slip.contractId)
  const { rows: contractRows } = await tx.query<{ id: string; supersedes_contract_id: string | null }>(
    `SELECT id, supersedes_contract_id FROM employment_contract WHERE id = ANY($1::text[])`,
    [contractIds],
  )
  const parentById = new Map(contractRows.map((row) => [row.id, row.supersedes_contract_id]))
  const byPersonPeriod = new Map<string, PersistedSlip[]>()
  for (const slip of computed) {
    const key = `${slip.personId}\u0000${slip.input.periodRef}`
    const samePeriod = byPersonPeriod.get(key) ?? []
    samePeriod.push(slip)
    byPersonPeriod.set(key, samePeriod)
  }
  const chains: PersistedSlip[][] = []
  for (const samePeriod of byPersonPeriod.values()) {
    const byContract = new Map(samePeriod.map((slip) => [slip.contractId, slip]))
    const children = new Map<string, PersistedSlip[]>()
    for (const slip of samePeriod) {
      const parent = parentById.get(slip.contractId)
      if (!parent || !byContract.has(parent)) continue
      const descendants = children.get(parent) ?? []
      descendants.push(slip)
      children.set(parent, descendants)
    }
    const roots = samePeriod.filter((slip) => {
      const parent = parentById.get(slip.contractId)
      return !parent || !byContract.has(parent)
    }).sort((a, b) => a.input.contract.effectiveFrom.localeCompare(b.input.contract.effectiveFrom))
    const visited = new Set<string>()
    for (const root of roots) {
      const chain: PersistedSlip[] = []
      let current: PersistedSlip | undefined = root
      while (current && !visited.has(current.contractId)) {
        visited.add(current.contractId)
        chain.push(current)
        const nextSlips: PersistedSlip[] = children.get(current.contractId) ?? []
        current = nextSlips.length === 1 ? nextSlips[0] : undefined
      }
      if (chain.length > 0) chains.push(chain)
    }
    for (const slip of samePeriod) {
      if (!visited.has(slip.contractId)) chains.push([slip])
    }
  }
  const { rows: lineRows } = await tx.query<PayModelCarryLine>(
    `SELECT l.id, p.id AS "payslipId", p.person_id AS "personId",
            p.employment_contract_id AS "contractId", trim(p.period_ref::text) AS "periodRef",
            l.line_type AS "lineType", l.hour_class AS "hourClass",
            l.quantity_seconds AS "quantitySeconds", l.quantity::text AS quantity,
            l.unit_rate::text AS "unitRate", l.exact_amount::text AS "exactAmount",
            l.amount::text AS amount, l.rule_id AS "ruleId", l.rule_set_id AS "ruleSetId",
            l.rule_set_version AS "ruleSetVersion", l.trace_id AS "traceId", l.sequence,
            l.leave_request_id AS "leaveRequestId"
       FROM payslip_line l
       JOIN payslip p ON p.id = l.payslip_id
      WHERE p.payroll_run_id = $1 AND p.status = 'computed'
        AND l.line_type = ANY($2::text[])
      ORDER BY p.employment_contract_id, l.sequence`,
    [runId, ['basic', 'leave_pay', 'overtime', 'rest_day_work']],
  )
  const linesBySlip = new Map<string, PayModelCarryLine[]>()
  for (const row of lineRows) {
    const group = linesBySlip.get(row.payslipId) ?? []
    group.push(row)
    linesBySlip.set(row.payslipId, group)
  }
  const slipsById = new Map(computed.map((slip) => [slip.payslipId, slip]))
  const stepsBySlip = new Map<string, ResolutionTraceStep[]>()
  const traceStore = createTraceStore()

  for (const chain of chains) {
    for (const group of adjacentGroups(chain, monthlyBasicBasis)) {
      const rows = group.flatMap((slip) => (linesBySlip.get(slip.payslipId) ?? [])
        .filter((line) => line.lineType === 'basic' || line.lineType === 'leave_pay'))
      if (rows.length < 2) continue
      const ratio = monthlyRestRatio(group)
      // Single-slip rest rows already use the established Hours.scale truncation. Recomputing
      // them through the exact ratio can move billing by one second, so only chains receive
      // the person-month rest-row and display-line rewrite.
      if (group.length > 1) await persistMonthlyRestRatio(tx, group, ratio, traceStore, stepsBySlip)
      await carryMonthlyEntitlementLineGroup(tx, rows, group, ratio, slipsById, traceStore, stepsBySlip)
    }

    for (const lineType of ['overtime', 'rest_day_work'] as const) {
      for (const group of adjacentGroups(chain, (slip) => monthlyPremiumBasis(slip, lineType))) {
        if (group.length < 2) continue
        const byLineBasis = new Map<string, PayModelCarryLine[]>()
        for (const slip of group) {
          for (const line of linesBySlip.get(slip.payslipId) ?? []) {
            if (line.lineType !== lineType || (lineType === 'overtime' && line.hourClass !== 'overtime')) continue
            const key = stableJson([line.hourClass, line.ruleId, line.ruleSetId, line.ruleSetVersion, line.unitRate])
            const matching = byLineBasis.get(key) ?? []
            matching.push(line)
            byLineBasis.set(key, matching)
          }
        }
        for (const rows of byLineBasis.values()) {
          if (rows.length < 2) continue
          const wholeExact = monthlyPremiumWholeExact(lineType, rows, group)
          if (wholeExact !== null) await carryPayModelLineGroup(tx, rows, wholeExact, slipsById, traceStore, stepsBySlip)
        }
      }
    }
  }

  for (const [payslipId, steps] of stepsBySlip) {
    const slip = slipsById.get(payslipId)
    if (!slip) continue
    const totals = await rederiveSlipTotals(tx, payslipId)
    slip.net = totals.net
    const { rows } = await tx.query<{ trace_id: string | null }>(
      'SELECT trace_id FROM payslip WHERE id = $1', [payslipId],
    )
    const sourceTrace = rows[0]?.trace_id ? await traceStore.get(rows[0].trace_id) : undefined
    const traceId = await traceStore.record({
      subject: sourceTrace?.subject ?? {
        entity: 'payslip',
        employment_contract_id: slip.contractId,
        person_id: slip.personId,
        period_ref: slip.input.periodRef,
      },
      producedValue: { gross: totals.gross, deductions: totals.deductions, net: totals.net },
      steps: [...(sourceTrace?.steps ?? []), ...steps],
      ruleSetId: sourceTrace?.ruleSetId ?? slip.input.ruleSnapshotId,
      ruleSetVersion: sourceTrace?.ruleSetVersion ?? slip.input.ruleSetVersion,
    })
    await tx.query('UPDATE payslip SET trace_id = $2 WHERE id = $1', [payslipId, traceId])
  }
}

function moneyOf(value: string): Money {
  return Money.of(value, 4)
}

function sums(lines: readonly PayslipLine[]): { gross: Money; deductions: Money; net: Money } {
  // PD-397: the one slip-totals rule, shared with every later writer of the slip's lines.
  const totals = slipTotalsOf(lines.map((line) => ({ lineType: line.lineType, amount: line.amount })))
  return { gross: moneyOf(totals.gross), deductions: moneyOf(totals.deductions), net: moneyOf(totals.net) }
}

function isEmployedOn(input: PayrollInputs, date: string): boolean {
  return (
    input.contract.effectiveFrom <= date &&
    (input.contract.effectiveTo === null || date < input.contract.effectiveTo)
  )
}

function isoWeekday(date: string): number {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay()
  return day === 0 ? 7 : day
}

/**
 * PD-384: the pay model is the RESOLVED rule's template code — the system set carries one
 * pay_model rule per attendance type (seed) and a site profile overrides it; the run never
 * maps an attendance type to a code. A contract whose cohort resolves NO pay_model is the
 * `no_rule` halt, exactly as for every other kind.
 */
function payModelCodeFor(resolvedCode: string | null, contractId: string): PayModelCode {
  if (resolvedCode === null) {
    throw new Error(`payroll run: contract ${contractId} resolved no pay_model — a no_rule halt, never a default`)
  }
  return resolvedCode as PayModelCode
}

/** The approved leave inside the priced window, priced by T08's calculator over the run's values. */
/**
 * PD-673 §12.2 item 3 — the UNPAID leave days a fixed-pay exempt salary is reduced by.
 *
 * The paid/unpaid answer comes from `kernel/leave/tier-pct.ts`'s `leaveDayIsPaid`, which
 * is the SAME call the `leave_pay` calculator makes for a day (it was extracted there for
 * exactly this reason). Deciding «unpaid» anywhere else would create a second reading of
 * the tier ladder, and the two would disagree the first time a sick-leave tier or a
 * `tier_applied` ladder is involved.
 *
 * A day counts when it falls inside the priced window, carries roster seconds (a day with
 * no roster is not a worked-or-leave day of this contract's pattern) and resolves UNPAID.
 * Paid days are deliberately not counted: their money is already inside the salary.
 */
async function unpaidLeaveDates(input: PayrollInputs): Promise<string[]> {
  if (input.leaveRequests.length === 0) return []
  const rosterSecondsByDate: Record<string, number> = {}
  for (const [date, day] of input.rosterByDate) rosterSecondsByDate[date] = day.rosterSeconds
  const policyParameters = input.resolved.leave_policy?.parameters ?? {}
  const unpaid: string[] = []
  for (const request of input.leaveRequests) {
    const from = Date.parse(`${request.fromDate}T00:00:00Z`)
    const to = Date.parse(`${request.toDate}T00:00:00Z`)
    let dayIndex = 0
    for (let cursor = from; cursor <= to; cursor += 86_400_000) {
      dayIndex += 1
      const date = new Date(cursor).toISOString().slice(0, 10)
      // A request may straddle a month; a day outside the window is another slip's.
      if (date < input.periodStart || date > input.periodEnd) continue
      if ((rosterSecondsByDate[date] ?? 0) <= 0) continue
      const paid = await leaveDayIsPaid(currentTx() ?? appPool(), {
        tierApplied: (request.tierApplied as Array<Record<string, unknown>> | null) ?? null,
        leaveTypeId: request.leaveTypeId,
        typeKind: request.leaveTypeKind,
        policyParameters,
        dayIndex,
      })
      if (!paid) unpaid.push(date)
    }
  }
  return unpaid
}

async function leavePayLines(
  input: PayrollInputs,
  templateCode: PayModelCode,
  ctx: WriteContext,
): Promise<{ lines: EvaluatedLine[]; weightedSecondsByRequest: Map<string, string> }> {
  const weightedSecondsByRequest = new Map<string, string>()
  if (input.leaveRequests.length === 0) return { lines: [], weightedSecondsByRequest }
  const rosterSecondsByDate: Record<string, number> = {}
  for (const [date, day] of input.rosterByDate) rosterSecondsByDate[date] = day.rosterSeconds
  const pass = {
    periodStart: input.periodStart,
    periodEnd: input.periodEnd,
    calendarDays: input.calendarDays,
    payRate: input.contract.payRate,
    payRateKind: input.contract.payRateKind,
    templateCode,
    payModelParameters: input.resolved.pay_model?.parameters ?? {},
    requiredSeconds: input.requiredSeconds,
    rosterSecondsByDate,
    leavePolicy: {
      ruleId: input.resolved.leave_policy?.ruleId ?? null,
      parameters: input.resolved.leave_policy?.parameters ?? {},
    },
    onMonthlyWeightedSeconds: (leaveRequestId: string, weightedSeconds: string) => {
      weightedSecondsByRequest.set(leaveRequestId, weightedSeconds)
    },
  }
  const lines: EvaluatedLine[] = []
  for (const request of input.leaveRequests) {
    lines.push(
      ...(await createLeavePayCalculator().compute(
        { leaveRequestId: request.id, employmentContractId: input.contract.id, pass },
        ctx,
      )),
    )
  }
  // A request whose days all fall outside the window prices nothing: no empty line.
  return { lines: lines.filter((entry) => entry.quantitySeconds !== 0), weightedSecondsByRequest }
}

/** T09's allowance lines under the run's resolved `allowance_proration` rule. */
async function allowanceLines(
  input: PayrollInputs,
  fingerprintExempt: boolean,
  exemptUnpaidLeaveDates: readonly string[],
  ctx: WriteContext,
): Promise<EvaluatedLine[]> {
  const resolved = input.resolved.allowance_proration
  return createAllowanceCalculator().compute(
    {
      employmentContractId: input.contract.id,
      personId: input.person.id,
      periodRef: input.periodRef,
      // Use the contract's snapshotted pay_model: PH dates remain pattern/worked days for K.
      dailyWage: input.resolved.pay_model?.code === 'daily_wage',
      ...(resolved && resolved.ruleId
        ? { resolved: { ruleId: resolved.ruleId, parameters: resolved.parameters } }
        : {}),
      ...(fingerprintExempt
        ? { fixedPayExempt: true, unpaidLeaveDates: [...exemptUnpaidLeaveDates] }
        : {}),
    },
    ctx,
  )
}

function contractDays(input: PayrollInputs): ContractDayInput[] {
  return input.classifiedDays.map((day) => {
    const pattern = input.rosterByDate.get(day.date)
    const leave = input.leaveRequests.find(
      (request) => request.fromDate <= day.date && request.toDate >= day.date,
    )
    return {
      date: day.date,
      isoWeekday: isoWeekday(day.date),
      rosterDayKind: day.rosterDayKind,
      patternSeconds: pattern?.rosterSeconds ?? null,
      hasRecord: day.hasRecord,
      basicSeconds: day.basicSeconds,
      actualSeconds: day.actualSeconds,
      qualifiesAsWorkedDay: day.qualifiesAsWorkedDay,
      approvedLeave: leave
        ? {
            countsTowardRestWeek: leave.countsTowardRestWeek ?? true,
          }
        : null,
      employed: isEmployedOn(input, day.date),
      ruleSetId: day.ruleSetId,
    }
  })
}

/**
 * PD-562 follow-up (26 Sep 2026) — `holiday_allowance`'s own per-window PH-day
 * contributions. `input.holidayAllowanceWindowParams` (`run/inputs.ts`) names each window's
 * resolved parameters; this groups the REAL `ContractDayInput[]` PH days
 * (`day.rosterDayKind === 'public_holiday' && day.employed`, the SAME predicate
 * `createHolidayAllowanceCalculator`'s own `holidayDays` filter uses) by `day.ruleSetId`
 * and sums each group with `holidayDayContribution` — the SAME per-day arithmetic
 * `compute()`'s single-window loop calls, so the two paths cannot drift. Returns
 * `undefined` when there is nothing to window (absent `holidayAllowanceWindowParams`, or
 * the period's own continuity/denial-cutoff verdict already forfeits the WHOLE
 * allowance) — the caller then falls back to `holiday.allowanceSeconds`, unchanged.
 *
 * PD-673 §12.4b: the `ruleSetId === null` skip below is NOT "a day with no rule set" any
 * more. Before the cut-over an unworked holiday carried a zero-hour record, so
 * classification stamped a set on it and it grouped like any other PH day. After the
 * cut-over it has no record and no classification row at all, and skipping every null day
 * dropped it from the windows while the aggregate — which counts all employed PH days
 * regardless of the set — kept it, so the windows no longer summed to the aggregate and the
 * allowance silently vanished from a multi-rule-set month. The set now arrives on the day
 * instead: `run/inputs.ts`'s `ruleSetInForceOn` resolves, for an unrecorded holiday, the set
 * in force on ITS OWN date, using the same `classification_source` resolution the classifier
 * stamps. A date that genuinely resolves no set still lands here as `null` and is still
 * skipped — that is the truthful answer, not a defect to paper over.
 */
function holidayAllowanceWindowsFor(
  input: PayrollInputs,
  days: readonly ContractDayInput[],
  denied: 'discontinuity' | 'denial_cutoff' | null,
): HolidayAllowanceWindowInput[] | undefined {
  const windowParams = input.holidayAllowanceWindowParams
  if (!windowParams || windowParams.length === 0 || denied !== null) return undefined
  const phDaysByRuleSet = new Map<string, ContractDayInput[]>()
  for (const day of days) {
    if (!day.employed || day.rosterDayKind !== 'public_holiday' || day.ruleSetId === null) continue
    const bucket = phDaysByRuleSet.get(day.ruleSetId) ?? []
    bucket.push(day)
    phDaysByRuleSet.set(day.ruleSetId, bucket)
  }
  return windowParams.map((window) => {
    const parsed = holidayAllowanceParameters.parse(window.parameters ?? {})
    const phDays = phDaysByRuleSet.get(window.ruleSetId) ?? []
    // The SAME top-level gate `compute()` applies before its own per-day loop
    // (`holiday-allowance.ts:87`) — a window with `enabled: false` contributes nothing,
    // never `holidayDayContribution`'s `source`-driven default.
    const seconds = parsed.enabled
      ? phDays.reduce((sum, day) => sum + holidayDayContribution(day, parsed), 0)
      : 0
    return { ruleSetId: window.ruleSetId, ruleSetVersion: window.ruleSetVersion, seconds }
  })
}

function haltReasonFor(error: unknown): string | null {
  // A deliberate refusal keeps its own status and message, and a database error has
  // already aborted the transaction, so a halted slip could not be written after it.
  if (error instanceof DomainError) return null
  if (error instanceof Error && typeof (error as { code?: unknown }).code === 'string'
      && 'severity' in error) return null
  if (error instanceof RequiredSecondsZeroError) return 'required_seconds_zero'
  if (error instanceof ContinuityViolation) return 'continuity'
  if (error instanceof NoRuleResolves) return 'no_rule'
  if (error instanceof AmbiguousRuleResolution) return 'ambiguous_rule'
  // INV-16 at run time (spec §2.4, 0515): the resolved ot_rule's premium denominator is
  // above the basic one — the RULE is the subject, so the reason names it.
  if (error instanceof Error && error.name === 'PremiumDenominatorInversion') return 'denominator_inversion'
  // An evaluator/pricer exception is scoped to this person's contract. Persist a named
  // halt instead of failing the whole payroll start with an unexpected HTTP 500.
  return 'pay_model_error'
}

export async function ensureActor(tx: Tx, actorId: string, realm: 'staff' | 'external'): Promise<void> {
  await tx.query(
    `INSERT INTO user_account (id, realm, login, display_name, status, created_by)
     VALUES ($1, $2, $1, $1, 'active', 'p5-t05')
     ON CONFLICT (id) DO NOTHING`,
    [actorId, realm],
  )
}

type RestRow = {
  employedDays: number
  calendarDays: number
  rosterSeconds: number
  nominalDaySeconds: number
  unclampedGapSeconds: number
  gapSeconds: number
  prorationKind: 'weekly' | 'monthly' | 'none'
  completionRatio: string
  entitledSeconds: number
  minQualifyingDays: number
  weeks: unknown
}

/** A parameter of a resolved rule, or `undefined` when the rule is absent or `enabled: false`. */
function enabledParameter(parameters: Record<string, unknown> | undefined, key: string): unknown {
  if (!parameters || parameters['enabled'] === false) return undefined
  return parameters[key]
}

function buildEvaluatorInput(
  input: PayrollInputs,
  fingerprintExempt: boolean,
  fixedPayUnpaidLeaveDays: number,
  restSeconds: number,
  holidaySeconds: number,
  restRational: { gapSeconds: number; workedSum: number; availableSum: number } | null,
  restDetail: Record<string, unknown> | null,
  templateCode: PayModelCode,
  holidayAllowanceWindows: HolidayAllowanceWindowInput[] | undefined,
): PayModelEvaluationInput {
  const payModel = input.resolved.pay_model
  if (!payModel) {
    throw new NoRuleResolves({ kind: 'pay_model', subject: { person_id: input.person.id } })
  }
  // P5-FIX-08 (a): a rule with `enabled: false` is NO rule — the resolver merges the
  // template's defaults, so a disabled multiplier still carries `1.5000`; the evaluator
  // must see null so PD-407's fold prices the worked hours as basic.
  const restDayParameters = input.resolved.rest_day_multiplier?.parameters
  const restDayVariant = restDayParameters?.['variant']
  const restMultiplier = restDayVariant === 'flat_per_hour'
    ? undefined
    : enabledParameter(restDayParameters, 'multiplier')
  const restFlatHourly = restDayVariant === 'flat_per_hour'
    ? enabledParameter(restDayParameters, 'flat_hourly')
    : undefined
  const phMultiplier = enabledParameter(input.resolved.ph_multiplier?.parameters, 'multiplier')
  return {
    employmentContractId: input.contract.id,
    personId: input.person.id,
    periodRef: input.periodRef,
    calendarDays: input.calendarDays,
    employedDays: input.employedDays,
    attendanceType: input.contract.attendanceType,
    payRateKind: input.contract.payRateKind,
    payRate: input.contract.payRate,
    personalDailyRate: input.participation?.personalDailyRate ?? null,
    basicSeconds: input.rollup.basicSeconds,
    authorisedOvertimeSeconds: input.rollup.authorisedOvertimeSeconds,
    unauthorisedOvertimeSeconds: input.rollup.unauthorisedOvertimeSeconds,
    restDaySeconds: input.rollup.restDaySeconds,
    holidaySeconds: input.rollup.holidaySeconds,
    phAllowanceSeconds: input.rollup.phAllowanceSeconds,
    requiredSeconds: input.requiredSeconds,
    rosterSeconds: input.rosterSeconds,
    restEntitlementSeconds: restSeconds,
    holidayAllowanceSeconds: holidaySeconds,
    holidayAllowanceWindows,
    restEntitlementRational: restRational,
    templateCode,
    parameters: payModel.parameters,
    ruleId: payModel.ruleId,
    ruleSetId: input.ruleSnapshotId,
    ruleSetVersion: input.ruleSetVersion,
    otRuleParameters: input.resolved.ot_rule?.parameters ?? null,
    restDayMultiplier: typeof restMultiplier === 'string' ? restMultiplier : null,
    restDayRuleId: input.resolved.rest_day_multiplier?.ruleId ?? null,
    restDayFlatHourly: typeof restFlatHourly === 'string' ? restFlatHourly : null,
    phMultiplier: typeof phMultiplier === 'string' ? phMultiplier : null,
    // PD-562 (RE-010) — passthrough only; absent for the common single-window case.
    premiumWindows: input.premiumWindows,
    authorisationGateOff: input.authorisationGateOff,
    overtimeSeconds: input.rollup.overtimeSeconds,
    actualSeconds: input.rollup.actualSeconds,
    fingerprintExempt,
    fixedPayUnpaidLeaveDays,
    resolutionFrom: payModel.from,
    restEntitlementDetail: restDetail,
  }
}

async function evaluateAndPersist(
  tx: Tx,
  runId: string,
  legalEntityId: string,
  input: PayrollInputs,
  ctx: WriteContext,
): Promise<{ slip: PersistedSlip; halts: RunHalt[] }> {
  const halts: RunHalt[] = []

  if (input.halt) {
    const slip = await persistHaltedSlip(tx, runId, legalEntityId, input, input.halt.reason)
    halts.push({
      person_id: input.person.id,
      employment_contract_id: input.contract.id,
      reason: input.halt.reason,
      rule_ids: input.halt.ruleIds,
      // PD-673 §15.4 — `queue_item_id` is the run's link back to the ticket that stopped this
      // person, and T-3 renders it as the action behind the halt. A person can have SEVERAL open
      // conflicts in one period, and the column is single-valued by design (spec §1.1 predates
      // this reason), so the EARLIEST-ORDERED conflict wins the field and the rest ride in
      // `conflict_item_ids`. Both ids are in the halt row; choosing only one and dropping the
      // rest would leave the second conflict with no way back from the run, and a supervisor
      // reading the halt would see one ticket and assume it was the whole story.
      ...(input.halt.conflictItemIds !== undefined
        ? {
            queue_item_id: input.halt.conflictItemIds[0] ?? null,
            conflict_item_ids: input.halt.conflictItemIds,
          }
        : {}),
      ...(input.halt.conflictDates !== undefined
        ? { conflict_dates: input.halt.conflictDates }
        : {}),
      ...(input.halt.conflictLeaveTypeNamesAr !== undefined
        ? { conflict_leave_type_names_ar: input.halt.conflictLeaveTypeNamesAr }
        : {}),
    })
    return { slip, halts }
  }

  // PD-673 R9 / §12.2 item 1 — the ONE dated, per-contract predicate replaces the local
  // flag+policy test that used to live here.
  //
  // The old two-clause read was `person.fingerprint_exempt && policy === 'fixed'`. It was
  // wrong twice over, and both errors are the reason the predicate exists (§12.0):
  //   · it never checked the CONTRACT's pay rate kind, so a person flagged exempt who
  //     holds a `يوميات`/hourly contract ran the fixed-salary path and was paid ONE DAY's
  //     `pay_rate` for the whole month (OD-6: such a contract is a configuration conflict
  //     and is attendance-based until corrected);
  //   · it ignored `parameters.enabled`, so a policy switched off still read as exempt.
  // Both are now decided in one place, so payroll and every other exempt-aware path cannot
  // disagree about the same contract on the same day.
  //
  // The date is `input.decisionDate` — the period end, which is the same anchor
  // `resolveRules` already resolved this run's own rules at (`inputs.ts:513`, `:1262`).
  const exemptVerdict = await fixedPayExemptVerdict(input.contract.id, input.decisionDate)
  const fingerprintExempt = exemptVerdict.exempt
  // Resolved ONCE and read by both consumers: the salary deduction (§12.2 item 3/4) and
  // the general allowance's entitled-day numerator (§12.2 item 4). Two walks of the leave
  // requests would be two chances to disagree about which day is unpaid.
  const exemptUnpaidLeave = fingerprintExempt ? await unpaidLeaveDates(input) : []

  const monthly = input.contract.attendanceType === 'شهري' && !fingerprintExempt
  let restSeconds = 0
  let holidaySeconds = 0
  let restRational: { gapSeconds: number; workedSum: number; availableSum: number } | null = null
  let restDetail: Record<string, unknown> | null = null
  let restRow: RestRow | null = null
  let restFlags: string[] = []
  let holidayAllowanceWindows: HolidayAllowanceWindowInput[] | undefined

  const days = contractDays(input)
  if (monthly) {
    const rest = createRestEntitlementCalculator().compute({
      employmentContractId: input.contract.id,
      personId: input.person.id,
      periodRef: input.periodRef,
      attendanceType: input.contract.attendanceType,
      calendarDays: input.calendarDays,
      employedDays: input.employedDays,
      rosterSeconds: input.rosterSeconds,
      days,
      parameters: input.resolved.rest_proration?.parameters ?? {},
      ruleId: input.resolved.rest_proration?.ruleId ?? null,
    })
    const holiday = createHolidayAllowanceCalculator().compute({
      employmentContractId: input.contract.id,
      periodRef: input.periodRef,
      attendanceType: input.contract.attendanceType,
      days,
      parameters: input.resolved.holiday_allowance?.parameters ?? {},
      ruleId: input.resolved.holiday_allowance?.ruleId ?? null,
    })
    restSeconds = rest.entitledSeconds
    // PD-562 follow-up (26 Sep 2026) — closes the `holiday_allowance` limitation PD-562
    // originally flagged. The DENIAL verdict (`discontinuity`/`denial_cutoff`) above is a
    // period-wide continuity decision and stays at the decision-date parameters, UNCHANGED
    // — but when it is NOT denied, each PH day's own allowance is priced under the rule
    // set that governed ITS OWN date, not the flat decision-date one, mirroring
    // `premiumWindows`' treatment of `ot_rule`/`rest_day_multiplier`/`ph_multiplier`.
    holidayAllowanceWindows = holidayAllowanceWindowsFor(input, days, holiday.denied)
    holidaySeconds =
      holidayAllowanceWindows !== undefined
        ? holidayAllowanceWindows.reduce((sum, w) => sum + w.seconds, 0)
        : holiday.allowanceSeconds
    restRational = rest.entitledRational
    restDetail = rest.traceDetail
    restFlags = rest.flags
    restRow = {
      employedDays: rest.employedDays,
      calendarDays: rest.calendarDays,
      rosterSeconds: rest.rosterSeconds,
      nominalDaySeconds: rest.nominalDaySeconds,
      unclampedGapSeconds: rest.unclampedGapSeconds,
      gapSeconds: rest.gapSeconds,
      prorationKind: rest.prorationKind,
      completionRatio: rest.completionRatio,
      entitledSeconds: rest.entitledSeconds,
      minQualifyingDays: rest.minQualifyingDays,
      weeks: rest.weeks,
    }
  }

  const templateCode = payModelCodeFor(input.resolved.pay_model?.code ?? null, input.contract.id)
  const evaluatorInput = buildEvaluatorInput(
    input,
    fingerprintExempt,
    exemptUnpaidLeave.length,
    restSeconds,
    holidaySeconds,
    restRational,
    restDetail,
    templateCode,
    holidayAllowanceWindows,
  )

  let evaluated: { lines: PayslipLine[]; trace: ResolutionTraceStep[] }
  try {
    evaluated = await createPayrollEvaluator().evaluate(evaluatorInput, ctx)
  } catch (error) {
    const reason = haltReasonFor(error)
    if (reason === null) throw error
    const slip = await persistHaltedSlip(tx, runId, legalEntityId, input, reason)
    halts.push({ person_id: input.person.id, employment_contract_id: input.contract.id, reason })
    return { slip, halts }
  }
  // PD-619: place the exact-to-rounded class/window inputs before the price formula.
  // Absent on per_day runs, so their stored trace stays byte-identical.
  if (input.roundingTrace) evaluated.trace = [...input.roundingTrace, ...evaluated.trace]

  // T08 / T09 through the run (PD-363): the leave-pay and allowance lines join the
  // contract's slip after the pricer's, each calculator handed the values the run
  // resolved from its snapshot (PD-377) — never the active set.
  // PD-673 §12.2 item 3 — PAID leave is INSIDE a fixed-pay exempt salary, so the line is
  // suppressed there. Every other contract keeps it: the monthly `basic` is priced from
  // classified basic seconds, which a paid leave day does not carry, so the monthly path
  // genuinely owes this line on top. UNPAID leave deducts instead, through
  // `fixedPayUnpaidLeaveDays` above.
  const leavePay = fingerprintExempt
    ? { lines: [], weightedSecondsByRequest: new Map<string, string>() }
    : await leavePayLines(input, templateCode, ctx)
  const leaveLines = leavePay.lines
  const monthlyLeaveWeightedSecondsByRequest = leavePay.weightedSecondsByRequest
  const allowanceExtras = await allowanceLines(input, fingerprintExempt, exemptUnpaidLeave, ctx)
  let nextSequence = evaluated.lines.length + 1
  const allowanceSequences = new Set<number>()
  for (const extra of leaveLines) {
    evaluated.lines.push(toPayslipLine({ ...extra, sequence: nextSequence }))
    nextSequence += 1
  }
  for (const extra of allowanceExtras) {
    evaluated.lines.push(toPayslipLine({ ...extra, sequence: nextSequence }))
    allowanceSequences.add(nextSequence)
    nextSequence += 1
  }

  const rosterHalt = restFlags.includes('roster_exceeds_nominal')
  const slipId = ulid()
  const totals = sums(evaluated.lines)
  const traceId = await createTraceStore().record({
    subject: {
      entity: 'payslip',
      employment_contract_id: input.contract.id,
      person_id: input.person.id,
      period_ref: input.periodRef,
    },
    producedValue: { gross: totals.gross.toString(), deductions: totals.deductions.toString(), net: totals.net.toString() },
    steps: evaluated.trace,
    ruleSetId: input.ruleSnapshotId,
    ruleSetVersion: input.ruleSetVersion,
  })

  await tx.query(
    `INSERT INTO payslip
       (id, legal_entity_id, payroll_run_id, person_id, employment_contract_id, is_person_primary,
        gross, deductions, net, trace_id, status, halt_reason, period_ref)
     VALUES ($1, $2, $3, $4, $5, false, $6::numeric, $7::numeric, $8::numeric, $9, $10, $11, $12)`,
    [
      slipId,
      legalEntityId,
      runId,
      input.person.id,
      input.contract.id,
      totals.gross.toString(),
      totals.deductions.toString(),
      totals.net.toString(),
      traceId,
      rosterHalt ? 'halted' : 'computed',
      rosterHalt ? 'roster_exceeds_nominal' : null,
      input.periodRef,
    ],
  )

  for (const line of evaluated.lines) {
    const lineId = ulid()
    // BD-B10 / PRD §4.5: P-4 follows the line's trace_id. A split allowance has its
    // own calendar-day share; the contract salary trace cannot explain that amount.
    const lineTraceId = allowanceSequences.has(line.sequence)
      ? await createTraceStore().record({
          subject: {
            entity: 'payslip_line',
            payslip_line_id: lineId,
            employment_contract_id: input.contract.id,
            person_id: input.person.id,
            period_ref: input.periodRef,
          },
          producedValue: { line_type: line.lineType, exact_amount: line.exactAmount, amount: line.amount },
          steps: [
            ...(line.trace ?? []),
            { kind: 'rounding', label: 'line_amount', value: line.amount, unit: 'money', from: 'INV-6: exact allowance amount truncated toward zero to 4 dp by the line builder' },
          ],
          ruleSetId: input.ruleSnapshotId,
          ruleSetVersion: input.ruleSetVersion,
        })
      : traceId
    await tx.query(
      `INSERT INTO payslip_line
         (id, legal_entity_id, payslip_id, line_type, hour_class, quantity_seconds, quantity,
          unit_rate, exact_amount, amount, rule_id, rule_set_id, rule_set_version, trace_id, sequence, payable,
          leave_type_id, unpaid_days, description_ar, leave_request_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7::numeric, $8::numeric, $9::numeric, $10::numeric,
               $11, $12, $13, $14, $15, true, $16, $17::numeric, $18, $19)`,
      [
        lineId,
        legalEntityId,
        slipId,
        line.lineType,
        line.hourClass,
        line.quantitySeconds,
        line.quantity,
        line.unitRate,
        line.exactAmount,
        line.amount,
        line.ruleId,
        // PD-562 (RE-010) — a premium line priced from a `premiumWindows` entry carries ITS
        // OWN rule set; every other line (basic, SS, …) falls back to the run's
        // decision-date snapshot, unchanged.
        line.ruleSetId ?? input.ruleSnapshotId,
        line.ruleSetVersion ?? input.ruleSetVersion,
        lineTraceId,
        line.sequence,
        line.leaveTypeId ?? null,
        line.unpaidDays ?? '0',
        line.descriptionAr ?? null,
        line.leaveRequestId ?? null,
      ],
    )
  }

  if (restRow) {
    await tx.query(
      `INSERT INTO rest_entitlement
         (payslip_id, legal_entity_id, employed_days, calendar_days, roster_seconds, nominal_day_seconds,
          gap_seconds, proration_kind, completion_ratio, entitled_seconds, min_qualifying_days, weeks,
          unclamped_gap_seconds)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::numeric, $10, $11, $12::jsonb, $13)`,
      [
        slipId,
        legalEntityId,
        restRow.employedDays,
        restRow.calendarDays,
        restRow.rosterSeconds,
        restRow.nominalDaySeconds,
        restRow.gapSeconds,
        restRow.prorationKind,
        restRow.completionRatio,
        restRow.entitledSeconds,
        restRow.minQualifyingDays,
        JSON.stringify(restRow.weeks),
        restRow.unclampedGapSeconds,
      ],
    )
  }

  if (restFlags.includes('negative_rest_gap')) {
    await raiseHaltQueue(tx, legalEntityId, input, 'negative_rest_gap', {
      unclamped_gap_seconds: restRow?.unclampedGapSeconds ?? 0,
    })
  }
  if (rosterHalt) {
    halts.push({
      person_id: input.person.id,
      employment_contract_id: input.contract.id,
      reason: 'roster_exceeds_nominal',
      queue_item_id: null,
    })
  }

  return {
    slip: {
      payslipId: slipId,
      personId: input.person.id,
      contractId: input.contract.id,
      input,
      payModelInput: evaluatorInput,
      monthlyBasicGapSeconds: restRow?.gapSeconds ?? 0,
      monthlyLeaveWeightedSecondsByRequest,
      net: totals.net.toString(),
      status: rosterHalt ? 'halted' : 'computed',
    },
    halts,
  }
}

async function persistHaltedSlip(
  tx: Tx,
  runId: string,
  legalEntityId: string,
  input: PayrollInputs,
  reason: string,
): Promise<PersistedSlip> {
  const slipId = ulid()
  await tx.query(
    `INSERT INTO payslip
       (id, legal_entity_id, payroll_run_id, person_id, employment_contract_id, is_person_primary,
        gross, deductions, net, status, halt_reason, period_ref)
     VALUES ($1, $2, $3, $4, $5, false, 0, 0, 0, 'halted', $6, $7)`,
    [slipId, legalEntityId, runId, input.person.id, input.contract.id, reason, input.periodRef],
  )
  return {
    payslipId: slipId,
    personId: input.person.id,
    contractId: input.contract.id,
    input,
    net: '0.0000',
    status: 'halted',
  }
}

async function raiseHaltQueue(
  tx: Tx,
  legalEntityId: string,
  input: PayrollInputs,
  kind: 'negative_rest_gap' | 'roster_exceeds_nominal' | 'negative_net',
  evidence: Record<string, unknown>,
): Promise<string | null> {
  const subjectRef =
    kind === 'negative_net'
      ? { person_id: input.person.id, period: input.periodRef }
      : { employment_contract_id: input.contract.id, period: input.periodRef }
  // An item the system closed (`condition_cleared`, `queues/auto-close.ts`) was never
  // reviewed: a recurrence after it must raise a new item, so it does not count here. LOCKED
  // (and not LIMITed, so a row the lock re-check drops does not hide another): the queue
  // sweep holds an item from its measurement to its commit, and «an item exists» read in that
  // window would skip the raise the sweep's closure then leaves undone.
  const before = await tx.query<{ id: string }>(
    `SELECT id FROM review_queue_item
      WHERE kind = $1 AND subject_key = md5($2::jsonb::text)
        AND resolution_kind IS DISTINCT FROM 'condition_cleared'
      ORDER BY detected_at, id
      FOR UPDATE`,
    [kind, JSON.stringify(subjectRef)],
  )
  if (before.rows[0]) {
    if (kind === 'negative_rest_gap') {
      await refreshMeasuredQueueEvidence(tx, [{ legal_entity_id: legalEntityId, kind,
        subject_ref: subjectRef, evidence }])
    }
    return before.rows[0].id
  }
  await raiseQueueItems(
    tx,
    [
      {
        kind,
        // The subject_ref keys are the contracts' own `subjectRefKeysFor` set; `kind`
        // narrows the union, so this cast is the value the writer will read.
        subjectRef: subjectRef as never,
        evidence,
        personId: input.person.id,
        departmentId: input.contract.departmentId,
        siteId: input.contract.siteId,
        period: input.periodRef,
        legalEntityId,
      },
    ],
    // P5-FIX-19: the SLA the entity's queue_sla rule resolves for this kind (PD-426).
    await payrollSla(tx, legalEntityId, kind, true),
  )
  const after = await tx.query<{ id: string }>(
    `SELECT id FROM review_queue_item WHERE kind = $1 AND subject_key = md5($2::jsonb::text) ORDER BY detected_at DESC LIMIT 1`,
    [kind, JSON.stringify(subjectRef)],
  )
  return after.rows[0]?.id ?? null
}

type RunScope = {
  runId: string
  legalEntityId: string
  accountingPeriodId: string | null
  payCycleId: string | null
}

async function runPersonLevelPass(
  tx: Tx,
  scope: RunScope,
  slips: PersistedSlip[],
  ctx: WriteContext,
): Promise<{ halts: RunHalt[]; inv12Groups: Array<{ slips: PersistedSlip[]; anchor: PayrollInputs }> }> {
  const { runId, legalEntityId } = scope
  const halts: RunHalt[] = []
  const inv12Groups: Array<{ slips: PersistedSlip[]; anchor: PayrollInputs }> = []
  const byPerson = new Map<string, PersistedSlip[]>()
  // A halted slip keeps its own reason and carries no lines: the person-level pass runs
  // over the COMPUTED slips only, so a tax or SS step never overwrites `no_rule` or
  // `denominator_inversion` with its own halt. PD-399: a cycle run prices one slip per
  // contract per calendar-month HALF, and the person-level money (SS, tax, advances —
  // INV-20 is per person-MONTH) is passed per (person, month), never across halves.
  for (const slip of slips.filter((candidate) => candidate.status === 'computed')) {
    const key = `${slip.personId}\u0000${slip.input.periodRef}`
    const list = byPerson.get(key) ?? []
    list.push(slip)
    byPerson.set(key, list)
  }

  for (const [key, personSlips] of byPerson) {
    const personId = key.slice(0, key.indexOf('\u0000'))
    // PD-391: the person-level lines post to the PRIMARY contract's slip. When that
    // contract's period is not in this run there is no slip to post to here — the
    // services reserve (INV-20) and the primary's own run posts. The anchor for the
    // pass's parameters and INV-12 is then this run's first slip of the person.
    const primary = await choosePrimarySlip(tx, personSlips)
    const anchor = primary ?? personSlips[0]!
    inv12Groups.push({ slips: personSlips, anchor: anchor.input })
    if (primary) {
      await tx.query(`UPDATE payslip SET is_person_primary = true WHERE id = $1`, [primary.payslipId])
    }

    const resolved: Record<string, Record<string, unknown> | null> = {}
    const resolvedRuleIds: Record<string, string | null> = {}
    for (const [kind, rule] of Object.entries(anchor.input.resolved)) {
      resolved[kind] = rule?.parameters ?? null
      resolvedRuleIds[kind] = rule?.ruleId ?? null
    }
    const taxableBase = await taxableBaseOf(tx, scope, personId, anchor.input, personSlips)
    const passInput: PersonLevelPassInput = {
      personId,
      yearMonth: anchor.input.periodRef,
      payrollRunId: runId,
      slips: personSlips.map((slip) => ({
        payslipId: slip.payslipId,
        employmentContractId: slip.contractId,
        accountingPeriodId: scope.accountingPeriodId,
        payCycleId: scope.payCycleId,
        netSoFar: slip.net,
        isPersonPrimary: primary !== null && slip.payslipId === primary.payslipId,
      })),
      primaryPayslipId: primary?.payslipId ?? null,
      resolved,
      resolvedRuleIds,
      taxableBase: taxableBase.toString(),
    }

    const ssEnabled = anchor.input.resolved.ss_policy?.parameters['enabled'] !== false
    const taxEnabled = anchor.input.resolved.income_tax?.parameters['applies'] !== false

    let appended = false

    if (ssEnabled) {
      try {
        const outcome = await createSsAssessmentService().assess(passInput, ctx)
        if (outcome.lines.length > 0) {
          await appendLines(tx, legalEntityId, anchor.input, requirePrimary(primary, 'ss'), outcome.lines, runId)
          appended = true
        }
      } catch (error) {
        // A covered person whose registered pot is missing is a data defect: the run
        // halts the person, never posts a silent zero (spec §2.9, BR-9d).
        if (!(error instanceof SsPotMissing || error instanceof SsWageBoundMissing)) throw error
        // 0516: the pot (or the bound that validates it) is missing — the person halts
        // under its own name and the P-8 row says which.
        halts.push({ person_id: personId, reason: 'ss_pot_missing' })
        await tx.query(
          `UPDATE payslip SET status = 'halted', halt_reason = 'ss_pot_missing'
            WHERE id = ANY($1::text[]) AND status = 'computed'`,
          [personSlips.map((slip) => slip.payslipId)],
        )
      }
    }

    // T12 — the tax step no longer hides behind the scaffold. An empty bracket set is a
    // HALT (spec §2.10, DD-5): the person's slips stay halted `tax_brackets_empty` and one
    // `tax_brackets_missing` queue item is raised; nothing is paid untaxed by default.
    if (taxEnabled) {
      try {
        const taxLines = await createIncomeTaxCalculator().compute(passInput, ctx)
        if (taxLines.length > 0) {
          await appendLines(tx, legalEntityId, anchor.input, requirePrimary(primary, 'income_tax'), taxLines, runId)
          appended = true
        }
      } catch (error) {
        if (!(error instanceof TaxBracketsMissing)) throw error
        const queueItemId = await raiseTaxBracketsMissing(tx, legalEntityId, anchor.input, passInput)
        halts.push({ person_id: personId, reason: 'tax_brackets_empty', queue_item_id: queueItemId })
        await tx.query(
          `UPDATE payslip SET status = 'halted', halt_reason = 'tax_brackets_empty'
            WHERE id = ANY($1::text[])`,
          [personSlips.map((slip) => slip.payslipId)],
        )
      }
    }

    // T11 LANDED (no scaffold): the person's due instalments — current and OVERDUE — capped
    // by the net so far. A shortfall stays unposted and due next month with a stated reason
    // (BR-9e); the line's own trace steps ride the person-level trace (PD-390).
    // PD-394: the cap is the person's summed net BEFORE the advance — i.e. AFTER the SS
    // and tax lines just appended — so the slips' net is re-read here, never the figure
    // the pass started with.
    if (appended && primary) {
      const totals = await recomputeSlipTotals(tx, primary.payslipId)
      for (const slip of passInput.slips) {
        if (slip.payslipId === primary.payslipId) slip.netSoFar = totals.net
      }
    }
    const advanceContext = { ...ctx, legalEntityId, payrollRunId: runId }
    const advanceLines = await createAdvanceService().repaymentLines(passInput, advanceContext)
    if (advanceLines.length > 0) {
      await appendLines(
        tx,
        legalEntityId,
        anchor.input,
        requirePrimary(primary, 'advances'),
        advanceLines,
        runId,
      )
      appended = true
      // PD-388 / BR-12: after the lines are persisted, name the line that withheld each
      // instalment, so `balance = approved − Σ POSTED` follows what actually posted.
      const instalmentIds = advanceLines.flatMap((line) => line.advanceInstallmentIds)
      if (primary && instalmentIds.length > 0) {
        const { rows: minted } = await tx.query<{ id: string }>(
          `SELECT id FROM payslip_line
            WHERE payslip_id = $1 AND line_type = 'advance_repayment'
            ORDER BY sequence DESC LIMIT 1`,
          [primary.payslipId],
        )
        const lineId = minted[0]?.id
        if (lineId) {
          await createAdvanceService().markPosted(
            [{ advanceInstallmentIds: instalmentIds, payslipLineId: lineId }],
            advanceContext,
          )
        }
      }
    }

    if (appended && primary) {
      const totals = await recomputeSlipTotals(tx, primary.payslipId)
      primary.net = totals.net
      await tx.query(
        `UPDATE payslip SET gross = $2::numeric, deductions = $3::numeric, net = $4::numeric WHERE id = $1`,
        [primary.payslipId, totals.gross, totals.deductions, totals.net],
      )
    }

  }
  return { halts, inv12Groups }
}

/**
 * PD-391: the primary slip of the person in THIS run, or null when the primary contract's
 * period is not in it. Declared (`person.primary_contract_id`) wins; otherwise the
 * person's earliest contract live in the month — over ALL the person's contracts, not
 * this run's, so two departments agree on which one carries the person-level lines.
 */
async function choosePrimarySlip(tx: Tx, slips: readonly PersistedSlip[]): Promise<PersistedSlip | null> {
  const first = slips[0]!
  const declared = first.input.person.primaryContractId
  if (declared) return slips.find((slip) => slip.contractId === declared) ?? null
  const { rows } = await tx.query<{ id: string }>(
    `SELECT id FROM employment_contract
      WHERE person_id = $1 AND effective_from <= $3::date
        AND (effective_to IS NULL OR effective_to > $2::date)
      ORDER BY effective_from, id LIMIT 1`,
    [first.personId, first.input.periodStart, first.input.periodEnd],
  )
  const earliest = rows[0]?.id
  return earliest ? (slips.find((slip) => slip.contractId === earliest) ?? null) : null
}

/** A person-level service returned lines while the primary slip is not in this run: a defect, never a silent drop. */
function requirePrimary(primary: PersistedSlip | null, step: string): string {
  if (!primary) {
    throw new Error(`payroll run: the ${step} step returned lines but the primary slip is not in this run (PD-391)`)
  }
  return primary.payslipId
}

/**
 * Appends person-level lines to the primary slip. PD-390: the lines' own trace steps are
 * recorded on ONE person-level trace per slip and step (the contract trace is the
 * pricer's; this one answers «why this deduction»). PD-388: a line the INV-20 ledger
 * tracks turns this run's `reserved` row into `posted`, naming the line it minted.
 */
async function appendLines(
  tx: Tx,
  legalEntityId: string,
  input: PayrollInputs,
  payslipId: string,
  lines: readonly EvaluatedLine[],
  runId: string,
): Promise<void> {
  const { rows } = await tx.query<{ max: number | null }>(
    `SELECT MAX(sequence) AS max FROM payslip_line WHERE payslip_id = $1`,
    [payslipId],
  )
  let sequence = (rows[0]?.max ?? 0) + 1
  const steps = lines.flatMap((line) => line.trace ?? [])
  const traceId = await createTraceStore().record({
    subject: {
      entity: 'payslip',
      person_id: input.person.id,
      period_ref: input.periodRef,
      line_types: lines.map((line) => line.lineType),
    },
    producedValue: {
      person_level: true,
      run_id: runId,
      lines: lines.map((line) => ({ line_type: line.lineType, exact_amount: line.exactAmount })),
    },
    steps,
    ruleSetId: input.ruleSnapshotId,
    ruleSetVersion: input.ruleSetVersion,
  })
  for (const line of lines) {
    const built = toPayslipLine({ ...line, sequence })
    const lineId = ulid()
    await tx.query(
      `INSERT INTO payslip_line
         (id, legal_entity_id, payslip_id, line_type, hour_class, quantity_seconds, quantity,
          unit_rate, exact_amount, amount, rule_id, rule_set_id, rule_set_version, trace_id, sequence, payable,
          leave_type_id, unpaid_days, description_ar, leave_request_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7::numeric, $8::numeric, $9::numeric, $10::numeric,
               $11, $12, $13, $14, $15, true, $16, $17::numeric, $18, $19)`,
      [
        lineId,
        legalEntityId,
        payslipId,
        built.lineType,
        built.hourClass,
        built.quantitySeconds,
        built.quantity,
        built.unitRate,
        built.exactAmount,
        built.amount,
        built.ruleId,
        built.ruleSetId ?? input.ruleSnapshotId,
        built.ruleSetVersion ?? input.ruleSetVersion,
        traceId,
        sequence,
        built.leaveTypeId ?? null,
        built.unpaidDays ?? '0',
        built.descriptionAr ?? null,
        built.leaveRequestId ?? null,
      ],
    )
    if (LEDGER_LINE_TYPES.has(built.lineType)) {
      await tx.query(
        `UPDATE person_month_deduction
            SET status = 'posted', posted_at = now(), payslip_line_id = $4
          WHERE person_id = $1 AND year_month = $2 AND line_type = $3 AND payroll_run_id = $5`,
        [input.person.id, input.periodRef, built.lineType, lineId, runId],
      )
    }
    sequence += 1
  }
}

/**
 * PD-389: the taxable base — Σ `payslip_line.amount` of the lines whose type the
 * `taxable_base_definition` governing the period's end includes (spec §1.6's default
 * when no row governs), over the person's slips in THIS run plus, for every OTHER
 * period or cycle the person has a slip in this month, the slip of its latest completed
 * run. A later version of the primary's period therefore re-prices the tax on the whole
 * month once the sibling departments have run; before that, the base is what the month
 * has shown so far, and the trace says which lines it summed.
 */
async function taxableBaseOf(
  tx: Tx,
  scope: RunScope,
  personId: string,
  input: PayrollInputs,
  personSlips: readonly PersistedSlip[],
): Promise<Money> {
  const { rows: definitions } = await tx.query<{ line_types_included: string[] }>(
    `SELECT line_types_included FROM taxable_base_definition
      WHERE legal_entity_id = $1 AND valid_from <= $2::date AND (valid_to IS NULL OR valid_to > $2::date)
      ORDER BY valid_from DESC LIMIT 1`,
    [scope.legalEntityId, input.periodEnd],
  )
  const included = definitions[0]?.line_types_included ?? DEFAULT_TAXABLE_LINE_TYPES
  const { rows: siblings } = await tx.query<{ id: string }>(
    `SELECT DISTINCT ON (r.accounting_period_id, r.pay_cycle_id) p.id
       FROM payslip p
       JOIN payroll_run r ON r.id = p.payroll_run_id
      WHERE p.person_id = $1 AND p.period_ref = $2 AND r.id <> $3
        AND r.status IN ('completed', 'frozen')
        AND (r.accounting_period_id IS DISTINCT FROM $4 OR r.pay_cycle_id IS DISTINCT FROM $5)
      ORDER BY r.accounting_period_id, r.pay_cycle_id, ${payrollVersionOrder('r')}`,
    [personId, input.periodRef, scope.runId, scope.accountingPeriodId, scope.payCycleId],
  )
  const slipIds = [...personSlips.map((slip) => slip.payslipId), ...siblings.map((row) => row.id)]
  const { rows } = await tx.query<{ amount: string }>(
    `SELECT amount::text AS amount FROM payslip_line
      WHERE payslip_id = ANY($1::text[]) AND line_type = ANY($2::text[]) AND payable = true`,
    [slipIds, included],
  )
  return Money.sum(
    rows.map((row) => moneyOf(row.amount)),
    4,
  )
}

async function recomputeSlipTotals(
  tx: Tx,
  payslipId: string,
): Promise<{ gross: string; deductions: string; net: string }> {
  return readSlipTotals(tx, payslipId)
}

/** The writer's `slaFor` over one resolved answer (every payroll raise names ONE kind). */
async function payrollSla(
  tx: Tx,
  legalEntityId: string,
  kind: Parameters<typeof payrollQueueSlaFor>[2],
  blocksCloseWhenUnresolved: boolean,
): Promise<() => QueueItemSla> {
  const sla = await payrollQueueSlaFor(tx, legalEntityId, kind, blocksCloseWhenUnresolved)
  return () => sla
}

async function raiseNegativeNet(
  tx: Tx,
  legalEntityId: string,
  input: PayrollInputs,
  summedNet: string,
  payslipId: string,
  staleDecision?: StaleDecisionEvidence,
): Promise<string | null> {
  const subjectRef = { person_id: input.person.id, period: input.periodRef }
  await raiseQueueItems(
    tx,
    [
      {
        kind: 'negative_net',
        subjectRef: subjectRef as never,
        evidence: {
          summed_net: summedNet,
          payslip_id: payslipId,
          options: ['carry_forward', 'employer_absorbs', 'documented_suspension'],
          ...(staleDecision
            ? {
                stale_decision: {
                  override_id: staleDecision.overrideId,
                  approved_amount: staleDecision.approvedAmount,
                  current_net: staleDecision.currentNet,
                },
              }
            : {}),
        },
        personId: input.person.id,
        period: input.periodRef,
        legalEntityId,
      },
    ],
    await payrollSla(tx, legalEntityId, 'negative_net', true),
  )
  const { rows } = await tx.query<{ id: string }>(
    `SELECT id FROM review_queue_item WHERE kind = 'negative_net' AND subject_key = md5($1::jsonb::text)
      ORDER BY detected_at DESC LIMIT 1`,
    [JSON.stringify(subjectRef)],
  )
  return rows[0]?.id ?? null
}

/**
 * The `tax_brackets_missing` queue item (spec §2.10, DD-5). The subject is
 * `(legal_entity_id, period)` — `contracts/src/attendance/queue.ts:165` — so ONE open
 * item per entity-month is raised however many people the missing set halts.
 */
async function raiseTaxBracketsMissing(
  tx: Tx,
  legalEntityId: string,
  input: PayrollInputs,
  pass: PersonLevelPassInput,
): Promise<string | null> {
  const subjectRef = { legal_entity_id: legalEntityId, period: pass.yearMonth }
  // A `condition_cleared` item (the system closed it when brackets covered the period) does
  // not count: brackets missing again is a new finding (`queues/auto-close.ts`). Locked, as
  // in `raiseHaltQueue`, so the sweep cannot close the item this run just counted.
  const before = await tx.query<{ id: string }>(
    `SELECT id FROM review_queue_item
      WHERE kind = 'tax_brackets_missing' AND subject_key = md5($1::jsonb::text)
        AND resolution_kind IS DISTINCT FROM 'condition_cleared'
      ORDER BY detected_at, id
      FOR UPDATE`,
    [JSON.stringify(subjectRef)],
  )
  if (before.rows[0]) return before.rows[0].id
  await raiseQueueItems(
    tx,
    [
      {
        kind: 'tax_brackets_missing',
        subjectRef: subjectRef as never,
        evidence: {
          person_id: input.person.id,
          period: pass.yearMonth,
          reason: 'no income_tax_bracket rows are valid for the period',
        },
        personId: input.person.id,
        period: pass.yearMonth,
        legalEntityId,
      },
    ],
    await payrollSla(tx, legalEntityId, 'tax_brackets_missing', true),
  )
  const after = await tx.query<{ id: string }>(
    `SELECT id FROM review_queue_item
      WHERE kind = 'tax_brackets_missing' AND subject_key = md5($1::jsonb::text)
      ORDER BY detected_at DESC LIMIT 1`,
    [JSON.stringify(subjectRef)],
  )
  return after.rows[0]?.id ?? null
}

/** `computeRun` — the worker body (PD-376: the route calls the same function). */
export async function computeRun(
  runId: string,
  ctx: WriteContext & { legalEntityId?: string },
  prefetched?: PayrollInputs[],
): Promise<void> {
  await withTransaction((tx) => runComputeInline(tx, runId, ctx, prefetched))
  await notifyRunFinished(runId, ctx)
}

/**
 * E2E-R02-014 — fires `runFinishedHooks` (`run-hooks.ts`) so a newer completed/halted run
 * (PD-406: a halted run is a finished run) can run its finish reaction. Settlement reads
 * wait until the payment version is frozen, when `run/service.ts` fires the same hook again.
 * Runs AFTER
 * `computeRun`'s own transaction commits, in its OWN transaction, and never rethrows:
 * `run/service.ts`'s `catch (error) { markRunFailed(runId); throw error }` around
 * `computeRun` would relabel an already-committed `completed`/`halted` run as `failed` if
 * this propagated — a defect in a registered consumer must degrade to "the month stays the
 * clerk's job to refresh" (caught by `generate()`'s own defence-in-depth check), never to a
 * wrong run status. Skipped entirely for a `runComputeInline` throw (nothing finished), for
 * `preview.ts`'s dry run (`runComputeInline` is called directly, `computeRun` is not), and
 * for a stale-replay call that leaves the run's status unchanged from a prior finish.
 */
export async function notifyRunFinished(
  runId: string,
  ctx: WriteContext & { legalEntityId?: string },
): Promise<void> {
  try {
    const finished = await withTransaction(async (tx) => {
      const { rows } = await tx.query<{
        status: string
        legal_entity_id: string
        accounting_period_id: string | null
        pay_cycle_id: string | null
        year_month: string | null
      }>(
        `SELECT r.status, r.legal_entity_id, r.accounting_period_id, r.pay_cycle_id,
                trim(ap.year_month::text) AS year_month
           FROM payroll_run r
           LEFT JOIN accounting_period ap ON ap.id = r.accounting_period_id
          WHERE r.id = $1`,
        [runId],
      )
      const row = rows[0]
      if (
        !row ||
        (row.status !== 'completed' && row.status !== 'halted' && row.status !== 'frozen')
      ) return null
      await runFinishedHooks.run({
        tx,
        runId,
        legalEntityId: row.legal_entity_id,
        accountingPeriodId: row.accounting_period_id,
        payCycleId: row.pay_cycle_id,
        status: row.status,
        actor: ctx,
      })
      return row
    })
    // A re-run is what clears a stale «صافي سالب» / «شرائح ضريبة مفقودة» / «فجوة راحة سالبة»:
    // re-check those kinds now rather than at the next hourly sweep (`queues/auto-close.ts`).
    // Off the request, never throws. A cycle run spans months, so it re-checks the entity.
    if (finished) {
      scheduleQueueRecheck({
        kinds: ['negative_net', 'tax_brackets_missing', 'negative_rest_gap'],
        legalEntityId: finished.legal_entity_id,
        ...(finished.pay_cycle_id === null && finished.year_month ? { period: finished.year_month } : {}),
      })
    }
  } catch (error) {
    console.error(`payroll_run_finished: a registered hook failed for run ${runId}`, error)
  }
}

/**
 * `computeRun`'s body, taking an AMBIENT transaction instead of opening its own
 * (RE-008, PD-568). `computeRun` above is the only production caller and keeps its own
 * `withTransaction` wrapper unchanged (byte-identical behaviour). The dry-run preview
 * (`kernel/rules/dry-run/dry-runner.ts`) is the second caller: it runs this SAME function —
 * the real payroll input reader and evaluator, unmodified — inside its own transaction,
 * against a throwaway `payroll_run` row it inserts and rolls back itself, so a preview
 * prices exactly what a real run would price, never a re-implementation that can drift.
 */
export async function runComputeInline(
  tx: Tx,
  runId: string,
  ctx: WriteContext & { legalEntityId?: string },
  prefetched?: PayrollInputs[],
): Promise<void> {
  // Start and component adjustments lock the subject before any run/slip. A compute
  // holding its run first would deadlock with start: start waits for that run while
  // compute's FK checks wait for KEY SHARE on the subject held FOR UPDATE by start.
  // Read only the immutable subject IDs, lock the subject, then re-read/lock the run.
  const { rows: subjects } = await tx.query<{
    status: string
    frozen: boolean
    accounting_period_id: string | null
    pay_cycle_id: string | null
  }>(
    'SELECT status, frozen, accounting_period_id, pay_cycle_id FROM payroll_run WHERE id = $1',
    [runId],
  )
  const subject = subjects[0]
  if (!subject) throw new Error(`computeRun: no payroll_run ${runId}`)
  if (subject.frozen || subject.status === 'frozen') return
  await lockPayrollRunSubject(tx, runId)
  const fetchedInputs = prefetched ?? (await readPayrollInputs(runId, ctx))
  await lockPayrollAllowanceContracts(tx, fetchedInputs.map((input) => input.contract.id))
  const run = await tx.query<{
    legal_entity_id: string
    status: string
    frozen: boolean
    allowance_stale_at: Date | string | null
    rule_snapshot_id: string
    rule_set_version: number
    accounting_period_id: string | null
    pay_cycle_id: string | null
  }>(
      `SELECT legal_entity_id, status, frozen, allowance_stale_at, rule_snapshot_id,
              rule_set_version, accounting_period_id, pay_cycle_id
         FROM payroll_run WHERE id = $1 FOR UPDATE`,
      [runId],
    )
    const row = run.rows[0]
    if (!row) throw new Error(`computeRun: no payroll_run ${runId}`)
    if (row.frozen || row.status === 'frozen') return
    await assertPayrollRunAllowanceFresh(tx, runId)
    // P5-T05 computes inline at start (PD-376) AND the queue worker calls the SAME
    // function: a job that arrives for a run already completed/halted/frozen is a
    // stale replay, not a second compute — otherwise every slip hits
    // `payslip_run_contract_unique`. Re-running a failed/halted run INSERTs a NEW row
    // (runbook 1), so the old row is never recomputed in place.
    if (row.status === 'completed' || row.status === 'halted' || row.status === 'frozen') return
    const legalEntityId = row.legal_entity_id
    await releaseProvisionalAdvancePostings(tx, runId, legalEntityId, ctx.actorId, ctx.realm)
    await ensureActor(tx, ctx.actorId, ctx.realm)
    await tx.query(`UPDATE payroll_run SET status = 'running' WHERE id = $1`, [runId])

    const personIds = [...new Set(fetchedInputs.map((input) => input.person.id))].sort()
    const fromDate = fetchedInputs.map((input) => input.periodStart).sort()[0]
    const toDate = fetchedInputs.map((input) => input.periodEnd).sort().at(-1)
    const conflicts: Map<string, SickLeaveAttendanceConflict[]> = fetchedInputs.length > 0
      ? await reconcileSickLeaveAttendanceConflicts(tx, {
          legalEntityId,
          personIds,
          ...(fromDate ? { fromDate } : {}),
          ...(toDate ? { toDate } : {}),
        })
      : new Map<string, SickLeaveAttendanceConflict[]>()
    const inputs = fetchedInputs.map((input) => {
      const personConflicts = conflicts.get(input.person.id)?.filter((conflict) =>
        conflict.entryDate >= input.periodStart && conflict.entryDate <= input.periodEnd)
      if (!personConflicts?.length) return input
      return {
        ...input,
        halt: {
          reason: input.halt?.reason ?? 'sick_leave_attendance_conflict',
          ruleIds: input.halt?.ruleIds ?? [],
          conflictItemIds: [...new Set([
            ...(input.halt?.conflictItemIds ?? []),
            ...personConflicts.flatMap((conflict) => conflict.queueItemIds),
          ])].sort(),
          conflictDates: [...new Set([
            ...(input.halt?.conflictDates ?? []),
            ...personConflicts.map((conflict) => conflict.entryDate),
          ])].sort(),
          conflictLeaveTypeNamesAr: [...new Set([
            ...(input.halt?.conflictLeaveTypeNamesAr ?? []),
            ...personConflicts.flatMap((conflict) => conflict.leaveTypeNamesAr),
          ])].sort(),
        },
      }
    })
    await tx.query(`UPDATE payroll_run SET progress_total = $2, progress_done = 0 WHERE id = $1`, [
      runId,
      inputs.length,
    ])

    const halts: RunHalt[] = []
    const slips: PersistedSlip[] = []

    let done = 0
    for (let index = 0; index < inputs.length; index += BATCH_SIZE) {
      const batch = inputs.slice(index, index + BATCH_SIZE)
      for (const input of batch) {
        const result = await evaluateAndPersist(tx, runId, legalEntityId, input, ctx)
        slips.push(result.slip)
        halts.push(...result.halts)
        done += 1
      }
      await tx.query(`UPDATE payroll_run SET progress_done = $2 WHERE id = $1`, [runId, done])
      publishEvent({
        kind: 'payroll_run_progress',
        run_id: runId,
        done,
        total: inputs.length,
        status: 'running',
      })
    }

    // G-60/G-91/G-92: allocate each monthly basic+paid-leave entitlement across its
    // same-policy contract chain before net-dependent person-level calculations read the
    // slips. P-7 lines also precede tax-base calculation (G-79); taxableBaseOf applies the
    // active definition and payable flag to these rows.
    await carryForwardSplitPayModelLines(tx, runId, slips)
    await carryForwardUnfrozenSettlementComponents(tx, runId, legalEntityId, slips, ctx)
    const personLevel = await runPersonLevelPass(
      tx,
      { runId, legalEntityId, accountingPeriodId: row.accounting_period_id, payCycleId: row.pay_cycle_id },
      slips,
      ctx,
    )
    halts.push(...personLevel.halts)
    const runNotices: NegativeNetDecisionNotice[] = []

    const overrideHalts = await reapplyRunOverrides(tx, legalEntityId, inputs, slips, ctx)
    halts.push(...overrideHalts)
    const unmatchedPeople = new Set(
      overrideHalts.flatMap((halt) =>
        halt.reason === 'override_unmatched' && halt.person_id ? [halt.person_id] : [],
      ),
    )
    const decisionResult = await applyFinalNegativeNetInputs(
      tx,
      legalEntityId,
      personLevel.inv12Groups,
      unmatchedPeople,
      runId,
      ctx,
    )
    halts.push(...decisionResult.halts)
    runNotices.push(...decisionResult.notices)
    for (const halt of decisionResult.halts) {
      if (halt.reason === 'override_unmatched' && halt.person_id) unmatchedPeople.add(halt.person_id)
    }
    halts.push(
      ...(await evaluateFinalPersonNets(
        tx,
        legalEntityId,
        personLevel.inv12Groups,
        unmatchedPeople,
        decisionResult.staleByPerson,
      )),
    )

    const realHalts = halts.filter((halt) => REAL_HALT_REASONS.has(halt.reason))
    const status = realHalts.length > 0 ? 'halted' : 'completed'

    await tx.query(
      `UPDATE payroll_run
          SET status = $2, halt_reasons = $3::jsonb, progress_done = $4, computed_at = now(), finished_at = now()
        WHERE id = $1`,
      [runId, status, JSON.stringify([...halts, ...runNotices]), inputs.length],
    )
    publishEvent({
      kind: 'payroll_run_progress',
      run_id: runId,
      done: inputs.length,
      total: inputs.length,
      status,
    })
}

/** Replays month-scoped applied decisions against this run's freshly priced lines. */
async function reapplyRunOverrides(
  tx: Tx,
  legalEntityId: string,
  inputs: readonly PayrollInputs[],
  slips: PersistedSlip[],
  ctx: WriteContext & { legalEntityId?: string },
): Promise<RunHalt[]> {
  const overrides = inputs
    .flatMap((input) => input.appliedOverrides)
    .toSorted((a, b) => a.appliedAt.localeCompare(b.appliedAt) || a.id.localeCompare(b.id))
  const unmatchedPeople = new Set<string>()

  for (const override of overrides) {
    const slip = slips.find(
      (candidate) =>
        candidate.personId === override.personId &&
        candidate.input.periodRef === override.periodRef &&
        candidate.contractId === override.employmentContractId,
    )
    if (!slip) {
      unmatchedPeople.add(override.personId)
      continue
    }

    const { rows } = await tx.query<{ id: string }>(
      `SELECT id FROM payslip_line
        WHERE payslip_id = $1 AND line_type = $2
          AND hour_class IS NOT DISTINCT FROM $3
          AND leave_type_id IS NOT DISTINCT FROM $4
        ORDER BY sequence, id`,
      [slip.payslipId, override.lineType, override.hourClass, override.leaveTypeId],
    )
    // A stable key should name one line. Missing or ambiguous matches need a human
    // decision; choosing one would silently carry a decision onto another payroll row.
    if (rows.length !== 1) {
      unmatchedPeople.add(override.personId)
      continue
    }

    const updated = await reapplyPayrollLineOverride(tx, {
      lineId: rows[0]!.id,
      overrideId: override.id,
      reasonCodeId: override.reasonCodeId,
      appliedValue: override.appliedValue,
      ctx: { ...ctx, legalEntityId },
    })
    slip.net = updated.net
  }

  const halts: RunHalt[] = []
  for (const personId of unmatchedPeople) {
    halts.push({ person_id: personId, reason: 'override_unmatched' })
    const personSlips = slips.filter((slip) => slip.personId === personId)
    const payslipIds = personSlips.map((slip) => slip.payslipId)
    if (payslipIds.length > 0) {
      await tx.query(
        `UPDATE payslip SET status = 'halted', halt_reason = 'override_unmatched'
          WHERE id = ANY($1::text[])`,
        [payslipIds],
      )
      for (const slip of personSlips) slip.status = 'halted'
    }
  }
  return halts
}

async function readCurrentPersonNet(
  tx: Tx,
  runId: string,
  personId: string,
): Promise<Money> {
  const { rows } = await tx.query<{ net: string }>(
    `SELECT COALESCE(SUM(net), 0)::text AS net
       FROM payslip WHERE payroll_run_id = $1 AND person_id = $2`,
    [runId, personId],
  )
  return moneyOf(rows[0]?.net ?? '0.0000')
}

async function markNegativeNetDecisionStale(
  tx: Tx,
  runId: string,
  decision: PayrollInputs['negativeNetDecisions'][number],
  currentNet: Money,
  ctx: WriteContext,
): Promise<void> {
  await tx.query(
    `UPDATE payroll_negative_net_decision
        SET status = 'stale', stale_run_id = $2, stale_current_net = $3::numeric, stale_at = now()
      WHERE override_id = $1 AND status = 'applied'`,
    [decision.overrideId, runId, currentNet.toString()],
  )

  const { rows: carryRows } = await tx.query<{
    id: string
    to_period: string
    closed_period_id: string | null
  }>(
    `SELECT c.id, trim(c.to_period::text) AS to_period, ap.id AS closed_period_id
       FROM payroll_carried_negative_net c
       LEFT JOIN accounting_period ap
         ON ap.legal_entity_id = c.legal_entity_id
        AND ap.department_id = c.department_id
        AND ap.year_month = c.to_period
        AND ap.status = 'closed'
      WHERE c.override_id = $1 AND c.status = 'active'`,
    [decision.overrideId],
  )
  const carry = carryRows[0]
  let carryCancelled = false
  if (carry && !carry.closed_period_id) {
    const { rows: targetSlips } = await tx.query<{ id: string }>(
      `SELECT DISTINCT p.id
         FROM payslip p
         JOIN payroll_run r ON r.id = p.payroll_run_id
         JOIN payslip_line l ON l.payslip_id = p.id
        WHERE p.person_id = $1 AND p.period_ref = $2
          AND l.override_id = $3 AND l.line_type = 'carried_negative_net'`,
      [decision.personId, carry.to_period, decision.overrideId],
    )
    const { rowCount } = await tx.query(
      `UPDATE payroll_carried_negative_net
          SET status = 'cancelled', cancelled_at = now(), cancelled_by_run_id = $2,
              cancelled_reason = 'decision_stale'
        WHERE id = $1 AND status = 'active'`,
      [carry.id, runId],
    )
    carryCancelled = (rowCount ?? 0) > 0
    if (carryCancelled) {
      for (const slip of targetSlips) await supersedeSettlement(tx, slip.id)
    }
  }

  const { rowCount: suspensionCount } = await tx.query(
    `UPDATE payroll_negative_net_suspension
        SET status = 'cancelled', cancelled_at = now(), cancelled_by_run_id = $2,
            cancelled_reason = 'decision_stale'
      WHERE source_override_id = $1 AND status = 'open'`,
    [decision.overrideId, runId],
  )
  const suspensionCancelled = (suspensionCount ?? 0) > 0

  // The durable status columns are the run-time tombstones; this event records the actor,
  // run, approved amount and which downstream obligation was deactivated.
  const { rows: overrides } = await tx.query<{ legal_entity_id: string }>(
    'SELECT legal_entity_id FROM "override" WHERE id = $1', [decision.overrideId],
  )
  if (!overrides[0]) throw new Error(`override ${decision.overrideId} does not exist`)
  await createAuditWriter().write({
    legalEntityId: overrides[0].legal_entity_id,
    actorId: ctx.actorId,
    actorRole: ctx.actorRole,
    realm: ctx.realm,
    entityType: 'override',
    entityId: decision.overrideId,
    action: 'update',
    before: { negative_net_decision_status: 'applied', approved_amount: decision.amount },
    after: {
      negative_net_decision_status: 'stale',
      stale_run_id: runId,
      current_net: currentNet.toString(),
      carry_cancelled: carryCancelled,
      suspension_cancelled: suspensionCancelled,
    },
    reason: 'القرار السابق لم يعد مطابقاً للصافي الحالي — يلزم قرار جديد',
    reasonCodeId: decision.reasonCodeId,
    ip: ctx.ip ?? null,
    station: ctx.station ?? null,
    requestId: ctx.requestId,
  })
}

/** Applies carried deductions and only applies the latest BR-9e decision at its approved net. */
async function applyFinalNegativeNetInputs(
  tx: Tx,
  legalEntityId: string,
  groups: Array<{ slips: PersistedSlip[]; anchor: PayrollInputs }>,
  unmatchedPeople: ReadonlySet<string>,
  runId: string,
  ctx: WriteContext,
): Promise<{
  halts: RunHalt[]
  notices: NegativeNetDecisionNotice[]
  staleByPerson: Map<string, StaleDecisionEvidence>
}> {
  const halts: RunHalt[] = []
  const notices: NegativeNetDecisionNotice[] = []
  const staleByPerson = new Map<string, StaleDecisionEvidence>()
  for (const { slips, anchor } of groups) {
    const personId = anchor.person.id
    if (unmatchedPeople.has(personId)) continue
    const primary =
      slips.find((slip) => slip.input.contract.isPrimary) ??
      slips.find((slip) => slip.contractId === anchor.person.primaryContractId) ??
      slips[0]
    if (!primary) continue

    const carried = slips
      .flatMap((slip) => slip.input.carriedNegativeNets)
      .toSorted((a, b) => a.fromPeriod.localeCompare(b.fromPeriod) || a.id.localeCompare(b.id))
    for (const debt of carried) {
      const updated = await applyPayrollDecisionLineOverride(tx, {
        payslipId: primary.payslipId,
        overrideId: debt.overrideId,
        reasonCodeId: debt.reasonCodeId,
        lineType: 'carried_negative_net',
        amount: Money.of(debt.amount, 4).neg().toString(),
        ctx: { ...ctx, legalEntityId },
      })
      primary.net = updated.net
      primary.status = 'computed'
    }

    const latestDecision = slips
      .flatMap((slip) => slip.input.negativeNetDecisions)
      .toSorted((a, b) => a.appliedAt.localeCompare(b.appliedAt) || a.overrideId.localeCompare(b.overrideId))
      .at(-1)
    if (!latestDecision) continue

    if (latestDecision.status === 'voided') continue

    const currentNet = await readCurrentPersonNet(tx, anchor.runId, personId)
    const staleEvidence = {
      overrideId: latestDecision.overrideId,
      approvedAmount: Money.of(latestDecision.amount, 4).toString(),
      currentNet: currentNet.toString(),
    }
    if (latestDecision.status === 'stale') {
      staleByPerson.set(personId, staleEvidence)
      notices.push({
        person_id: personId,
        reason: 'negative_net_decision_stale',
        override_id: latestDecision.overrideId,
        approved_amount: staleEvidence.approvedAmount,
        current_net: staleEvidence.currentNet,
      })
      continue
    }

    const expectedNet = Money.of(latestDecision.amount, 4).neg()
    if (currentNet.cmp(expectedNet) !== 0) {
      await markNegativeNetDecisionStale(tx, runId, latestDecision, currentNet, ctx)
      staleByPerson.set(personId, staleEvidence)
      notices.push({
        person_id: personId,
        reason: 'negative_net_decision_stale',
        override_id: latestDecision.overrideId,
        approved_amount: staleEvidence.approvedAmount,
        current_net: staleEvidence.currentNet,
      })
      continue
    }

    if (latestDecision.decision === 'documented_suspension') {
      await tx.query(
        `UPDATE payslip SET status = 'suspended', halt_reason = 'negative_net_suspended', net = 0
          WHERE payroll_run_id = $1 AND person_id = $2`,
        [anchor.runId, personId],
      )
      for (const slip of slips) {
        slip.net = '0.0000'
        slip.status = 'suspended'
      }
      halts.push({
        person_id: personId,
        reason: 'negative_net_suspended',
        queue_item_id: latestDecision.sourceQueueItemId,
        summed_net: Money.of(latestDecision.amount, 4).neg().toString(),
        payslip_id: primary.payslipId,
      })
      continue
    }

    const updated = await applyPayrollDecisionLineOverride(tx, {
      payslipId: primary.payslipId,
      overrideId: latestDecision.overrideId,
      reasonCodeId: latestDecision.reasonCodeId,
      lineType: latestDecision.decision === 'carry_forward' ? 'negative_net_carry' : 'employer_absorbed',
      amount: latestDecision.amount,
      ctx: { ...ctx, legalEntityId },
    })
    primary.net = updated.net
    primary.status = 'computed'
  }
  return { halts, notices, staleByPerson }
}

/** INV-12 runs last so both original lines and every carried override affect the decision. */
async function evaluateFinalPersonNets(
  tx: Tx,
  legalEntityId: string,
  groups: Array<{ slips: PersistedSlip[]; anchor: PayrollInputs }>,
  unmatchedPeople: ReadonlySet<string>,
  staleByPerson: ReadonlyMap<string, StaleDecisionEvidence>,
): Promise<RunHalt[]> {
  const halts: RunHalt[] = []
  for (const { slips, anchor } of groups) {
    const personId = anchor.person.id
    // An unmatched applied override already owns this person's halt and must not be
    // overwritten by the net check.
    if (unmatchedPeople.has(personId)) continue

    let summed = Money.zero(4)
    for (const slip of slips) {
      const { rows } = await tx.query<{ net: string }>(
        `SELECT net::text AS net FROM payslip WHERE id = $1`,
        [slip.payslipId],
      )
      summed = summed.add(moneyOf(rows[0]?.net ?? '0'))
    }
    if (summed.cmp(Money.zero(4)) >= 0) continue

    const primarySlip = slips.find((slip) => slip.input.contract.isPrimary) ?? slips[0]!
    const queueItemId = await raiseNegativeNet(
      tx,
      legalEntityId,
      anchor,
      summed.toString(),
      primarySlip.payslipId,
      staleByPerson.get(personId),
    )
    halts.push({
      person_id: personId,
      reason: 'negative_net',
      queue_item_id: queueItemId,
      summed_net: summed.toString(),
      payslip_id: primarySlip.payslipId,
    })
    const payslipIds = slips.map((slip) => slip.payslipId)
    await tx.query(
      `UPDATE payslip SET status = 'halted', halt_reason = 'negative_net' WHERE id = ANY($1::text[])`,
      [payslipIds],
    )
    for (const slip of slips) slip.status = 'halted'
  }
  return halts
}

/** Exposed for the job handler: the app pool for a failure mark, outside the run's tx. */
export async function markRunFailed(runId: string): Promise<void> {
  await appPool().query(
    `UPDATE payroll_run SET status = 'failed', finished_at = now() WHERE id = $1 AND status <> 'frozen'`,
    [runId],
  )
}
