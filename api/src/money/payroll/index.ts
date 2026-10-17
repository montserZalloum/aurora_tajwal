import type {
  AdvanceInstallmentsResponse,
  AdvanceInstallmentsQuery,
  AdvanceListQuery,
  AdvanceListResponse,
  AdvanceRecoveryResponse,
  AdvanceRecoveryStageInput,
  AdvanceReconciliationResponse,
  AdvanceResponse,
  AdvanceWriteOffInput,
  AcknowledgeSsWarningInput,
  AddPayCycleParticipantInput,
  ApproveAdvanceInput,
  ApproveClosePeriodInput,
  ClosePayCycleByDecisionInput,
  ClosePeriodResponse,
  CreateAdvanceInput,
  CreateAdvanceWindowInput,
  CreateInternalTransferInput,
  CreateLeaveBalanceOpeningInput,
  CreateLeaveRequestInput,
  CreateLeaveTypeInput,
  CreatePayCycleInput,
  CreateSettlementComponentInput,
  DecideLeaveRequestInput,
  DisburseAdvanceInput,
  EosAccrualResponse,
  EosQuery,
  FreezePayrollRunInput,
  FreezePayrollRunResponse,
  IncomeTaxBracketRow,
  InternalTransferPreviewResponse,
  InternalTransferResponse,
  InternalTransfersQuery,
  InternalTransfersResponse,
  LeaveBalancesQuery,
  LeaveBalanceOpeningResponse,
  LeaveBalancesResponse,
  LeaveRequestApproveResponse,
  LeaveRequestResponse,
  LeaveRequestsQuery,
  LeaveRequestsResponse,
  LeaveTypeResponse,
  LeaveTypesQuery,
  LeaveTypesResponse,
  OpenAdvanceRecoveryInput,
  OverrideListQuery,
  OverrideListResponse,
  OverridePreviewQuery,
  OverridePreviewResponse,
  OverrideSsAssessmentInput,
  PayCycleHalvesResponse,
  PayCycleAdvanceWindowsQuery,
  PayCycleAdvanceWindowsResponse,
  PayCycleParticipantsResponse,
  PayCycleResponse,
  PayCyclesQuery,
  PayCyclesResponse,
  PayModelCode,
  PayrollPeriodsQuery,
  PayrollPeriodsResponse,
  PayrollRunDiffResponse,
  PayrollRunPayslipsQuery,
  PayrollRunPayslipsResponse,
  PayrollRunResponse,
  PayrollRunsQuery,
  PayrollRunsResponse,
  PayrollSettingRow,
  PayrollSettings,
  ProposeClosePeriodInput,
  ProposeOverrideInput,
  PutSsWageBoundInput,
  PutTaxBracketsInput,
  ReopenPeriodInput,
  WithdrawClosePeriodInput,
  ReviewAdvanceInput,
  RescheduleAdvanceInput,
  SettlementComponentsListQuery,
  SettlementComponentsListResponse,
  SsAssessmentsQuery,
  SsAssessmentsResponse,
  SsWageBoundsResponse,
  SsWageBoundsQuery,
  StartPayrollRunInput,
  StartPayrollRunResponse,
  TaxBracketsQuery,
  TaxBracketsResponse,
  TerminatePreviewInput,
  TerminatePreviewResponse,
  UpdateLeaveTypeInput,
  UpdatePayCycleInput,
  UpdatePayrollSettingsInput,
  UpdateSettlementComponentInput,
  VoucherAdvanceInput,
  VoidInternalTransferInput,
} from '@tajwal/contracts'
import type { AttendanceType, PayRateKind, ResolutionTraceStep } from '@tajwal/contracts'
import type { ScopeContext } from '../../kernel/iam/index.js'
// `PeriodLock` is imported through the classification BARREL, never its internal
// `runner.js`: a cross-module import goes through a module's public `index.ts`
// (CONVENTIONS §1). payroll → classification is the ALLOWED direction — classification
// never imports this module (`api/test/gates/p4/dependency-law.spec.ts`).
import type { PeriodLock } from '../../operations/classification/index.js'
import type { WriteContext } from '../../platform/db/repository.js'

/**
 * money/payroll — the module's PUBLIC API (PRD §2.3, CONVENTIONS §1, phase-5 spec §1–§4).
 *
 * WHAT THE MODULE OWNS. The pay cycle and its participants; the accounting period and its
 * close/reopen; the payroll run, its input snapshot and its version diff; the payslip and
 * its lines; rest entitlement and holiday allowance; leave types, requests, balances and
 * leave pay; allowances, settlement components and mid-cycle rate changes; social
 * security; advances and their recovery; income tax and end of service; internal transfers
 * and the INV-4 duplicate detector; overrides into the payslip; the payroll settings.
 *
 * THE DEPENDENCY LAW (said first because everything downstream inherits a defect made in
 * this module). `money/payroll` imports `kernel/*` and `operations/*` barrels and NEVER
 * the reverse: `operations/classification` never imports payroll — payroll and billing are
 * SIBLINGS reading classification's output (BR-15, AD-6) — and
 * `api/test/gates/p4/dependency-law.spec.ts` scans for it. The classification `pricer`
 * seam is the ONLY way JOD crosses into classification, and payroll implements that
 * interface; classification gains no import.
 *
 * THE TWO TRUNCATION SITES THIS MODULE OWNS (INV-6, PD-355, BR-13). There are exactly two
 * and both are phase 5:
 *   · T06 — `payslip_line.amount = truncate(exact_amount, 4)` (migration 0504's CHECK
 *     `payslip_line_amount_is_truncated_exact`). The full-precision `exact_amount` is
 *     retained so the corpus diff can compare at 1e-9.
 *   · T13 — `settlement.net_payable = truncate(net, 2)`, written ONLY by `settle()`
 *     through the transaction-local GUC guard (migration 0510's
 *     `settlement_net_payable_guard`, SQLSTATE P5002).
 * PHASE 0's DRY-RUN TRUNCATION SITES ARE RETIRED BY T06. Phase 0 priced through
 * `createMonthlyEvaluator()` and truncated inside the dry runner; T06 replaces
 * `MonthlyEvaluator` with `PayrollEvaluator` behind the same `DryRunEvaluator` shape, and
 * INV-6's `lint:money` / `inv-06` call-site allow-list moves with it. No truncation lives
 * in a template or a dry runner after T06.
 *
 * WHY THE SIGNATURES ARE HERE BEFORE THE IMPLEMENTATIONS (the phase-3/4 barrel's
 * rationale, restated): the orchestrator writes the contracts and the failing tests; the
 * lanes make them green. The interfaces and factory signatures land with P5-T03a so every
 * phase-5 spec is red because the behaviour is missing and never because the file does not
 * compile. Until a lane lands, its factory THROWS and names the task that owes it
 * (`not-implemented.ts`). The HTTP surface is each lane's controller inside its own Nest
 * module; the factories below are what those controllers import.
 */

/* ─────────────────────────── the domain errors the run raises as HALTS (T02) */
//
// RE-EXPORTED, NEVER REDEFINED. Every one already exists in
// `packages/contracts/src/errors.ts` and is asserted by CODE in a phase-5 gate row.
// `PeriodClosed`, `BlockingItems` and `SameActor` are the three refusals a ROUTE returns;
// the rest are the run's per-subject HALTS. A lane that needs one imports it from here and
// never spells it again.

export {
  AmbiguousRuleResolution,
  BlockingItems,
  ContinuityViolation,
  NegativeNet,
  NoRuleResolves,
  PeriodClosed,
  RosterExceedsNominal,
  SameActor,
  TaxBracketsMissing,
} from '@tajwal/contracts'

/** PD-629: the settlement-booking-month lock shared by run start and settlement settle. */
export {
  assertBookingMonthOpen,
  isBookingMonthLocked,
  BOOKING_MONTH_LOCKED_STATUSES,
} from './close/booking-month-lock.js'

/* ────────────────────────────────────────── the accounting_period lock hook (T15) */

/**
 * Phase 5's `accounting_period` lock (spec §2.9, migration 0502). Phase 4 declares the
 * shape (`PeriodLockShape`, `runner.ts:87`) and ships the honest `NeverLocked` default;
 * `run.job.ts` records that «a later phase registers the accounting_period lock». THAT
 * PHASE IS T15, not this task: P5-T03a only EXPOSES the hook so classification's installed
 * lock has somewhere to come from. T15 implements `accountingPeriodLock` over
 * `accounting_period` and calls `install()` at boot; until then `installed()` returns
 * `null` and classification keeps `NeverLocked`.
 */
export interface AccountingPeriodLockHook {
  /** The installed lock, or `null` before T15 installs one. */
  installed(): PeriodLock | null
  /** Installs the lock and returns the previous one (T15's boot call). */
  install(lock: PeriodLock): PeriodLock | null
}

/**
 * The process-level registry T15 fills. DECLARED here and EXPOSED here; NOT implemented by
 * this task — the registry itself is inert until T15's `install()` call, which is the only
 * way classification's `setPeriodLock` learns about `accounting_period`.
 */
export const accountingPeriodLock: AccountingPeriodLockHook = (() => {
  let current: PeriodLock | null = null
  return {
    installed: (): PeriodLock | null => current,
    install: (lock: PeriodLock): PeriodLock | null => {
      const previous = current
      current = lock
      return previous
    },
  }
})()

/* ───────────────────────────────────────────────── T05 · runs, snapshots, diff */

/** T05 — the run lifecycle: start, read, list, freeze (spec §1.1, §2.1, §2.17). */
export interface PayrollRunService {
  start(input: StartPayrollRunInput, ctx: WriteContext): Promise<StartPayrollRunResponse>
  get(ctx: ScopeContext, runId: string): Promise<PayrollRunResponse>
  list(ctx: ScopeContext, query: PayrollRunsQuery): Promise<PayrollRunsResponse>
  payslips(
    ctx: ScopeContext,
    runId: string,
    query: PayrollRunPayslipsQuery,
  ): Promise<PayrollRunPayslipsResponse>
  freeze(runId: string, input: FreezePayrollRunInput, ctx: WriteContext): Promise<FreezePayrollRunResponse>
}

/** T05 — the pg-boss payload of an asynchronous payroll run (spec §2.1). */
export type PayrollRunJobData = {
  run_id: string
  actor_id: string
  actor_role: string
  realm: 'staff' | 'external'
  request_id: string
  legal_entity_id?: string
}

/** T05 — the queued compute job: the worker `registerPayrollRunJob` drives. */
export interface PayrollComputeJobHandler {
  handle(data: PayrollRunJobData): Promise<void>
}

/** T05 — serialises the inputs a run read to the object store (AD-2, spec §1.1). */
export interface PayrollInputSnapshotWriter {
  write(
    runId: string,
    ctx: WriteContext,
  ): Promise<{
    snapshotId: string
    contentHash: string
    storageKey: string
    rowCounts: Record<string, number>
  }>
}

/** T05 — `GET /payroll/runs/{a}/diff/{b}` (spec §2.17). */
export interface PayrollDiffService {
  diff(ctx: ScopeContext, runA: string, runB: string): Promise<PayrollRunDiffResponse>
}

/* ─────────────────────────────────────────────────────── T06 · pay models */

/**
 * What a PAY-MODEL PRICER is handed for one contract-period (PD-363 — the run reads, the
 * pricer prices, the run writes). Everything a formula of spec §2.3 / §2.4 can read is HERE,
 * as a value: the pricer never queries. Durations are integer seconds (INV-5); money and
 * rates are decimal STRINGS; `parameters` are the winning `pay_model` rule's parameters
 * MERGED over its template defaults (the resolver's work), which the pricer parses with the
 * code's own strict schema (`payModelParametersFor(code)`) before it reads a field.
 *
 * The phase-5 derived inputs (`restEntitlementSeconds`, `holidayAllowanceSeconds`) are
 * T07's outputs handed in by the run — the pricer never derives them, so the same pricer
 * prices the dry-run cohort form (PD-359/PD-362: the adapter fills them from the rule's
 * parameters) and the real contract form identically.
 *
 * The orchestrator widened this type after lane L2's `pay-model-witnesses.spec.ts` showed
 * the first draft could not carry a salary, a rate or المطلوب — a witness that cannot state
 * its inputs cannot pin a number.
 */
export type PayModelEvaluationInput = {
  employmentContractId: string
  personId: string
  /** `yyyy-MM`; for a free-date cycle, the HALF's month (BR-19). */
  periodRef: string
  /** Computed from `periodRef`, never accepted from a caller as a claim (PRD §4.5 v1.1 (a)). */
  calendarDays: number
  /** Calendar days the CONTRACT was live in the period (v1.1 correction 1). */
  employedDays: number
  attendanceType: AttendanceType
  payRateKind: PayRateKind
  /** `employment_contract.pay_rate` as the column stores it. */
  payRate: string
  /** `pay_cycle_participation.personal_daily_rate`, or null outside a free-date cycle. */
  personalDailyRate: string | null
  /** Phase 4's rollup over the period (integer seconds). */
  basicSeconds: number
  authorisedOvertimeSeconds: number
  unauthorisedOvertimeSeconds: number
  restDaySeconds: number
  holidaySeconds: number
  /** Σ `ph_allowance_seconds` over the period's UNWORKED public holidays. */
  phAllowanceSeconds: number
  /** Phase 2's المطلوب (PH-exclusive) for the contract-period. */
  requiredSeconds: number
  /** Phase 2's PH-inclusive roster hours over `employedDays` (INV-22 — never المطلوب). */
  rosterSeconds: number
  /** T07's outputs, handed in by the run. */
  restEntitlementSeconds: number
  holidayAllowanceSeconds: number
  /**
   * THE ENTITLEMENT AS A RATIONAL (PD-380). `entitled = gapSeconds × workedSum ÷ availableSum`
   * is what BR-6a says, and the monthly pricer must fold that division into its ONE final
   * division — `salary × ((basic + holiday) × available + gap × worked) ÷ (nominal × days ×
   * 3600 × available)` — because a decimal entitlement truncated at 40 significant digits
   * is LOW by 1e-38, and a product that is exactly a 4-dp figure (520 × (200 + 40 × 25/26)
   * ÷ 248 = 500.0000) then truncates to 499.9999. The phase-0 evaluator had the single
   * division for exactly this reason (BR-7); the integer `restEntitlementSeconds` above is
   * the STORED figure (0505), never the pricer's input. `null` = no proration (ratio 1 or no
   * entitlement): the pricer reads `restEntitlementSeconds` as an exact integer.
   */
  restEntitlementRational: { gapSeconds: number; workedSum: number; availableSum: number } | null
  /** The resolved `pay_model`: code, merged parameters, and the winning rule. */
  templateCode: PayModelCode
  parameters: Record<string, unknown>
  ruleId: string | null
  ruleSetId: string
  ruleSetVersion: number
  /** The resolved `ot_rule` parameters (merged), for the premium lines of §2.4. */
  otRuleParameters: Record<string, unknown> | null
  /** The resolved multipliers, as decimal strings; null when the kind resolved nothing. */
  restDayMultiplier: string | null
  /** The winning `rest_day_multiplier` rule; null when the kind resolved nothing. */
  restDayRuleId?: string | null
  /** Optional flat JOD/hour mode for rest-day work; null keeps the multiplier path. */
  restDayFlatHourly?: string | null
  phMultiplier: string | null
  /** PD-13 / third meeting §5.1: true when the period ends before the gate date — all OT authorised. */
  authorisationGateOff: boolean
  /** Phase 4's overtime bucket BEFORE the authorisation split — INV-1's identity is re-checked here. */
  overtimeSeconds: number
  /** Phase 4's actual seconds for the period (Σ payable), the other side of INV-1's identity. */
  actualSeconds: number
  /** `fingerprint_exempt_policy.fixed_salary_no_premiums` resolved for this cohort (spec §2.3). */
  fingerprintExempt: boolean
  /**
   * PD-673 §12.2 item 4 — the UNPAID leave days inside the priced window, or `null` on
   * every contract that is not a fixed-pay exempt one.
   *
   * `null` and `0` are different on purpose. `0` means «the fixed salary was measured and
   * nothing is deducted»; `null` means «this contract is not priced as a fixed salary, so
   * the figure is meaningless» — and the fixed branch that reads it is unreachable for
   * those contracts anyway. Keeping them apart means a later caller cannot read a stale
   * deduction off a contract that was never exempt.
   */
  fixedPayUnpaidLeaveDays?: number | null
  /** The resolver's `because` for the winning pay_model rule (`scope=site(…) > scope=system`), for the trace. */
  resolutionFrom: string | null
  /** T07's rest detail for the trace's `rest_entitlement` input step (weeks, gap, ratio); null until T07. */
  restEntitlementDetail: Record<string, unknown> | null
  /**
   * PD-562 (26 Sep 2026, RE-010) — the SAME three date-attributable premium kinds
   * (`ot_rule`, `rest_day_multiplier`, `ph_multiplier`) resolved separately per rule-set
   * WINDOW that intersects the period, each window carrying only ITS OWN day-level
   * seconds subtotal (from `day_classification.rule_set_id`, itself now correctly
   * per-date — see `classification/runner.ts`'s `runInTransaction`). `evaluator.ts` prices
   * each window with `buildPremiumLines()` and concatenates the resulting lines, instead
   * of pricing the WHOLE period once at the run's decision-date snapshot — a rule change
   * effective mid-period now prices only the days on/after its own `effective_from` at
   * the new rate, and the days before it keep the old one.
   *
   * ABSENT OR EMPTY IS THE COMMON CASE (no activation happened mid-period, so the whole
   * period resolves ONE window) — `evaluate()` then falls back to the flat
   * `otRuleParameters`/`restDayMultiplier`/`phMultiplier`/seconds fields above UNCHANGED,
   * so every existing single-window run, halt and continuity check is byte-identical to
   * before this field existed. `readContractInputs()` (`run/inputs.ts`) populates it ONLY
   * when the period's days actually resolve more than one rule set.
   */
  premiumWindows?: readonly PremiumWindowInput[]
  /**
   * PD-562 follow-up (26 Sep 2026) — `holiday_allowance` is date-attributable per PH day
   * (T07's `createHolidayAllowanceCalculator`, `templates/holiday-allowance.ts`): closes
   * the limitation PD-562 originally flagged as unfixed. The DENIAL verdict
   * (`discontinuity`/`denial_cutoff`) stays a period-wide gate, computed once by the
   * unchanged `compute()` call at the run's decision-date parameters (continuity is a
   * property of the WHOLE period's attendance, not of one date) — but when the verdict is
   * NOT denied, each PH day's OWN allowance seconds are priced under the rule set that
   * governed ITS OWN date (`holidayDayContribution`, same file), grouped into this array.
   * `holidayAllowanceSeconds` above is then the SUM of every window's `seconds` — the
   * SAME scalar `pay_model.monthly`'s single-division formula (PD-364/BR-7) already reads,
   * now computed correctly per window instead of at one flat rate. Absent/one entry is the
   * common case: `createMonthlyPricer` emits ONE `holiday_allowance` line as it always did;
   * two or more windows means it emits one line PER window, each tagged with that window's
   * `ruleSetId`/`ruleSetVersion` (`EvaluatedLine.ruleSetId`, reusing PD-562's own field).
   */
  holidayAllowanceWindows?: readonly HolidayAllowanceWindowInput[]
}

/** PD-562 — one rule-set window's own premium inputs; see `PayModelEvaluationInput.premiumWindows`. */
export type PremiumWindowInput = {
  ruleSetId: string
  ruleSetVersion: number
  authorisedOvertimeSeconds: number
  unauthorisedOvertimeSeconds: number
  overtimeSeconds: number
  restDaySeconds: number
  holidaySeconds: number
  otRuleParameters: Record<string, unknown> | null
  restDayMultiplier: string | null
  restDayRuleId?: string | null
  /** Optional flat JOD/hour mode for this rule-set window. */
  restDayFlatHourly?: string | null
  phMultiplier: string | null
}

/** PD-562 follow-up — one rule-set window's own PH-day allowance seconds; see
 *  `PayModelEvaluationInput.holidayAllowanceWindows`. */
export type HolidayAllowanceWindowInput = {
  ruleSetId: string
  ruleSetVersion: number
  seconds: number
}

/** T06 — what `PayrollEvaluator.evaluate` returns: the built lines and the §4.5 trace. */
export type EvaluatedContract = {
  lines: PayslipLine[]
  trace: ResolutionTraceStep[]
}

/** T06 — one priced payslip line before its INV-6 truncation (T06 owns that site). */
export type EvaluatedLine = {
  lineType: string
  hourClass: string | null
  quantitySeconds: number | null
  quantity: string | null
  unitRate: string | null
  exactAmount: string
  ruleId: string | null
  sequence: number
  /**
   * PD-562 — set ONLY by a premium line priced from a `premiumWindows` entry (a
   * multi-window run): that window's OWN rule set, for legibility and audit, rather than
   * the run's decision-date snapshot every other line carries. `undefined`/null for every
   * other line (basic, SS, tax, …) and for a single-window run — the writer
   * (`run/compute.ts`) falls back to `input.ruleSnapshotId`/`ruleSetVersion` in both cases.
   */
  ruleSetId?: string | null
  ruleSetVersion?: number | null
  /** PD-433: the `leave_pay` line's leave type (0519); null for every other line_type. */
  leaveTypeId?: string | null
  /** G-84: non-balance-consuming sick absence days priced at 0% on this line. */
  unpaidDays?: string | null
  descriptionAr?: string | null
  leaveRequestId?: string | null
  /**
   * PD-390: a person-level line's own «why this number» steps (PRD §4.5). The contract
   * pricer's steps travel on `EvaluatedContract.trace`; a person-level service (SS, tax,
   * advances) has no contract trace to ride on, so it hands its steps here and the run
   * records them on the person-level trace it mints for the primary slip. Optional: a
   * line without steps is recorded with none, never invented.
   */
  trace?: ResolutionTraceStep[]
}

/**
 * T06 — the same line through the line builder: `amount` is `exactAmount` cut to 4 dp
 * by INV-6's first and only site in this module (migration 0504's CHECK).
 */
export type PayslipLine = EvaluatedLine & { amount: string }

/** T06 — the pay-model evaluator that replaces phase 0's `MonthlyEvaluator`. */
export interface PayrollEvaluator {
  evaluate(input: PayModelEvaluationInput, ctx: WriteContext): Promise<EvaluatedContract>
}

/** T06 — one pay model's pricer, resolved by `createPayModelPricer(code)`. */
export interface PayModelPricer {
  readonly code: PayModelCode
  price(input: PayModelEvaluationInput): EvaluatedLine[]
}

/* ───────────────────────────────────────── T07 · rest and holiday allowance */

/**
 * One contract-day as the rest / holiday calculators see it (PD-363: the run READS, the
 * calculator computes over VALUES). `patternSeconds` is the day's own pattern hours
 * (`pattern_day.hours`, `transition_day_override` read first — never a projection sum,
 * INV-2/INV-22); `rosterDayKind` is phase 4's cover kind; `basicSeconds` is the day's
 * classified basic bucket (0 with `hasRecord = false` is «no record»; INV-7 — a typed zero is
 * a record and `hasRecord = true`); `qualifiesAsWorkedDay` is phase 4's `qualifying_day`
 * verdict (DD-3); `approvedLeave` carries the stored rest-week decision for that day.
 */
export type ContractDayInput = {
  /** `yyyy-MM-dd`, Asia/Amman. */
  date: string
  /** ISO weekday 1 = Monday … 7 = Sunday (Sat–Thu weeks: 6, 7, 1, 2, 3, 4). */
  isoWeekday: number
  rosterDayKind: 'work' | 'rest' | 'public_holiday' | 'unassigned'
  patternSeconds: number | null
  hasRecord: boolean
  basicSeconds: number
  actualSeconds: number
  qualifiesAsWorkedDay: boolean
  approvedLeave: { countsTowardRestWeek: boolean } | null
  /** Whether the contract was live on this date (employment scoping — v1.1 correction 1). */
  employed: boolean
  /**
   * PD-562 follow-up (26 Sep 2026) — the `rule_set_id` that actually governed THIS date's
   * `day_classification` row (`run/inputs.ts`'s `readRollup`), null for a date with no row.
   * `holiday_allowance` is date-attributable per PH day (a PH day's own rate); T07's
   * calculator groups PH days by this field to price each rule-set window's own days at
   * ITS OWN resolved parameters instead of the run's decision-date snapshot for every day.
   */
  ruleSetId: string | null
}

/** T07 — what the rest-entitlement calculator is handed for one contract-period. */
export type RestEntitlementInput = {
  employmentContractId: string
  personId: string
  periodRef: string
  attendanceType: AttendanceType
  calendarDays: number
  /** Calendar days the contract was live in the period (v1.1 correction 1). */
  employedDays: number
  /** PH-INCLUSIVE pattern seconds over the employed days (INV-22 — never المطلوب). */
  rosterSeconds: number
  days: ContractDayInput[]
  /** The resolved `rest_proration` rule's merged parameters (weighting, min_qualifying_days, partial_week_handling, nominal_day_hours, enabled). */
  parameters: Record<string, unknown>
  ruleId: string | null
  /**
   * How the completion ratio is reached. Absent means `by_attendance` — the ordinary
   * `Σworked ÷ Σavailable` proration every attendance-based run has always used, and the
   * default here so no existing caller can change behaviour by omission.
   *
   * `unprorated` bills the FULL gap, as if the month were fully worked, while every other
   * parameter still comes from the resolved rule. It exists for ONE caller: PD-673 R13/OD-7's
   * billing of a fixed-pay EXEMPT contract, which by R9 has no attendance at all — so the
   * worked ÷ available proration answers 0 for a contract whose roster may be fully rested,
   * and 0 is not a price (owner ruling, 3 Oct 2026, study last appendix item 4). It is a MODE
   * on the one calculator, not a second rule and not a second quantity: gap, nominal day,
   * `min_qualifying_days` and the roster are all computed exactly as before.
   */
  proration?: 'by_attendance' | 'unprorated'
}

/** T07 — the `rest_entitlement` row's values (0505), all durations integer seconds. */
export type RestEntitlementResult = {
  employedDays: number
  calendarDays: number
  rosterSeconds: number
  nominalDaySeconds: number
  /** Signed — what `negative_rest_gap` reports (v1.1 correction 2). */
  unclampedGapSeconds: number
  gapSeconds: number
  prorationKind: 'weekly' | 'monthly' | 'none'
  /** A decimal string, ≤ 12 dp, in [0, 1]. */
  completionRatio: string
  /** The STORED integer figure (0505) — never the pricer's input (PD-380). */
  entitledSeconds: number
  /** The entitlement as `gapSeconds × workedSum ÷ availableSum` for the pricer's one division (PD-380); null when nothing prorates. */
  entitledRational: { gapSeconds: number; workedSum: number; availableSum: number } | null
  minQualifyingDays: number
  weeks: Array<{ worked: number; available: number }>
  /** `roster_exceeds_nominal` (halt) or `negative_rest_gap` (queue, does not halt) — the run raises them. */
  flags: Array<'roster_exceeds_nominal' | 'negative_rest_gap'>
  /** The §4.5 `rest_entitlement` input step's `detail` object, for the trace. */
  traceDetail: Record<string, unknown>
}

/** T07 — rest entitlement (BR-6a, BR-7, BR-23; spec §2.5). Pure over its input. */
export interface RestEntitlementCalculator {
  compute(input: RestEntitlementInput): RestEntitlementResult
}

/** T07 — what the holiday-allowance calculator is handed. */
export type HolidayAllowanceInput = {
  employmentContractId: string
  periodRef: string
  attendanceType: AttendanceType
  days: ContractDayInput[]
  /** The resolved `holiday_allowance` rule's merged parameters (source, fixed_hours_per_day, denial_cutoff, requires_continuity, enabled). */
  parameters: Record<string, unknown>
  ruleId: string | null
}

/** T07 — the allowance hours and how they were decided (spec §2.6). */
export type HolidayAllowanceResult = {
  /** Σ over the period's UNWORKED public holidays of the day's own pattern hours (or the fixed figure), 0 when denied. */
  allowanceSeconds: number
  /** The PH block(s) the decision looked at. */
  publicHolidayDates: string[]
  attendedBefore: boolean
  attendedAfter: boolean
  attendedDaysInWindow: number
  denied: 'discontinuity' | 'denial_cutoff' | null
  traceDetail: Record<string, unknown>
}

/** T07 — the holiday allowance (BR-8, BR-22, FR-FRI-7/8; spec §2.6). Pure over its input. */
export interface HolidayAllowanceCalculator {
  compute(input: HolidayAllowanceInput): HolidayAllowanceResult
}

/* ──────────────────────────────────────────────────────────── T08 · leave */

/** T08 — leave types and their tiers/windows (A-7, FR-PAY-15). */
export interface LeaveTypeService {
  list(ctx: ScopeContext, query: LeaveTypesQuery): Promise<LeaveTypesResponse>
  /** P5-FIX-01: `GET /leave-types/{id}` — the type with its tiers and window (PD-94). */
  get(ctx: ScopeContext, id: string): Promise<LeaveTypeResponse>
  create(input: CreateLeaveTypeInput, ctx: WriteContext): Promise<LeaveTypeResponse>
  update(id: string, input: UpdateLeaveTypeInput, ctx: WriteContext): Promise<LeaveTypeResponse>
}

/** T08 — leave balances in DAYS (BR-10a, §2.7). */
export interface LeaveBalanceService {
  list(ctx: ScopeContext, query: LeaveBalancesQuery): Promise<LeaveBalancesResponse>
  /** F6: the row lands; `mass_grant` flags the batch, never refuses it (PD-371 companion). */
  opening(input: CreateLeaveBalanceOpeningInput, ctx: WriteContext): Promise<LeaveBalanceOpeningResponse>
}

/** T08 — leave requests and their approval, tiers resolved at approval (§2.7). */
export interface LeaveRequestService {
  /** P5-FIX-01: `GET /leave-requests?person=&as_of=` — the scoped request list (PD-94). */
  list(ctx: ScopeContext, query: LeaveRequestsQuery): Promise<LeaveRequestsResponse>
  create(input: CreateLeaveRequestInput, ctx: WriteContext): Promise<LeaveRequestResponse>
  /**
   * `POST /leave-requests/{id}/approve | reject | cancel`. `decision` defaults to 'approve'
   * (the shape every red spec calls); the route passes its own. Approve applies the tier
   * ladder of `input.condition_kind` per day (PD-372), caps at balance, and resolves
   * `counts_toward_rest_week` from the (scope × type) parameter.
   */
  decide(
    id: string,
    input: DecideLeaveRequestInput,
    ctx: WriteContext,
    decision?: 'approve' | 'reject' | 'cancel',
  ): Promise<LeaveRequestApproveResponse>
}

/** T08 — leave pay = roster hours × basic hourly × tier pct (BR-10b). */
export interface LeavePayCalculator {
  /**
   * The unit form (`{leaveRequestId, employmentContractId}`) resolves the pay model and
   * the leave policy through the kernel resolver over the contract's own targeting
   * subject; the run's form adds `pass` — the values the run already read from its
   * snapshot (PD-363/PD-377): the priced window, the pay model, the roster per date.
   */
  compute(
    input: { leaveRequestId: string; employmentContractId: string; pass?: LeavePayPassContext },
    ctx: WriteContext,
  ): Promise<EvaluatedLine[]>
}

/** T08/T05 — what the run hands the leave-pay calculator per contract-period (PD-363). */
export type LeavePayPassContext = {
  /** The priced window: leave days outside it belong to another period's slip. */
  periodStart: string
  periodEnd: string
  calendarDays: number
  payRate: string
  payRateKind: PayRateKind
  templateCode: PayModelCode
  payModelParameters: Record<string, unknown>
  /** المطلوب over the period, seconds (PH-exclusive). */
  requiredSeconds: number
  /** The day's own roster seconds per `yyyy-MM-dd`. */
  rosterSecondsByDate: Record<string, number>
  leavePolicy: { ruleId: string | null; parameters: Record<string, unknown> }
  /** Run-local exact paid seconds × tier percent, retained for one person-month cut. */
  onMonthlyWeightedSeconds?: (leaveRequestId: string, weightedSeconds: string) => void
}

/* ─────────────────────────────── T09 · allowances, components, rate changes */

/** T09 — general/personal/purpose allowance proration (§2.8, DD-14). */
export interface AllowanceCalculator {
  /**
   * `resolved` is the run's form (PD-363/PD-377): the `allowance_proration` rule the run
   * resolved through its snapshot. Without it the unit form resolves against the active
   * set over the contract's own targeting subject.
   */
  compute(
    input: {
      employmentContractId: string
      personId: string
      periodRef: string
      resolved?: { ruleId: string; parameters: Record<string, unknown> }
      /** The payroll run's snapshotted pay model; daily-wage patterns retain PH dates as work. */
      dailyWage?: boolean
      /**
       * PD-673 §12.2 item 4 — the run's verdict for this contract on the run's decision
       * date. When true the general allowance's numerator is the contract's ENTITLED days
       * from day state, not classified/recorded worked days, which a fixed-pay exempt
       * contract legitimately has none of (§12.2 item 4 reads 0 there today).
       */
      fixedPayExempt?: boolean
      /** The unpaid leave days of the same window, excluded from the entitled count. */
      unpaidLeaveDates?: readonly string[]
    },
    ctx: WriteContext,
  ): Promise<EvaluatedLine[]>
}

/** T09 — فروقات components: typed categories, signed amounts (§2.13, A-6). */
export interface SettlementComponentService {
  approve(id: string, input: { reason: string }, ctx: WriteContext): Promise<{ id: string }>
  cancel(id: string, input: { reason: string }, ctx: WriteContext): Promise<{ id: string }>
  /** P5-FIX-01: `GET /settlement-components?person=&period=` — فروقات lines (PD-94). */
  list(
    ctx: ScopeContext,
    query: SettlementComponentsListQuery,
  ): Promise<SettlementComponentsListResponse>
  create(input: CreateSettlementComponentInput, ctx: WriteContext): Promise<{ id: string }>
  update(
    id: string,
    input: UpdateSettlementComponentInput,
    ctx: WriteContext,
  ): Promise<{ id: string }>
}

/** T09 — the mid-cycle rate change split, effective day at the OLD rate (DD-9, §2.13). */
export interface RateChangeSplitter {
  split(
    input: { employmentContractId: string; personId: string; periodRef: string },
    ctx: WriteContext,
  ): Promise<EvaluatedLine[]>
}

/* ──────────────────────────────────────────────── T10 · social security */

/** T10 — the SS assessment (BR-9a…BR-9e, §2.9). */
/**
 * THE PERSON-LEVEL PASS CONTRACT (spec §2.1 «person-level pass», §2.9, §2.10, §2.12; INV-20).
 * After every contract slip of a run is priced, the run calls, per person, in this order:
 * `SsAssessmentService.assess` → `IncomeTaxCalculator.compute` → `AdvanceService.repaymentLines`;
 * each returns the lines to append to the person's PRIMARY slip (or none, with a
 * reservation when the primary slip is not in this run — `person_month_deduction` is the
 * mechanism, written by the service that owns the line type). The run appends the lines,
 * re-derives the slip totals, evaluates INV-12 on the person's summed net, and — after the
 * slips are persisted — calls `AdvanceService.markPosted` so an instalment names the line
 * that withheld it (BR-12).
 */
export type PersonLevelPassInput = {
  personId: string
  yearMonth: string
  payrollRunId: string
  /** Every slip of this person in THIS run, with the contract and period it belongs to. */
  slips: Array<{
    payslipId: string
    employmentContractId: string
    accountingPeriodId: string | null
    payCycleId: string | null
    /** Σ earning lines − Σ deduction lines so far (a decimal string, 4 dp). */
    netSoFar: string
    isPersonPrimary: boolean
  }>
  /** The slip the person-level lines post to (ss_allocation's choice), or null when that contract's period is not in this run ⇒ reserve. */
  primaryPayslipId: string | null
  /** The resolved rule parameters for this person's primary cohort (merged), by kind. */
  resolved: Record<string, Record<string, unknown> | null>
  /**
   * PD-389: Σ `payslip_line.amount` over the person's slips for the month whose
   * `line_type` is in `taxable_base_definition` as of the period's end — this run's slips
   * plus the sibling periods' latest completed slips (decimal string, 4 dp).
   */
  taxableBase: string
  /** PD-389: the resolved rule ids by kind (the parameters above are `resolved[kind]`). */
  resolvedRuleIds: Record<string, string | null>
}

/** T10 — what `assess` returns: the row it wrote and the lines to append (empty when reserved). */
export type SsAssessmentOutcome = {
  covered: boolean
  coverageBasis: string
  aggregatedDays: number
  pot: string | null
  employeeShare: string | null
  employerShare: string | null
  potWarning: 'none' | 'pot_below_actual' | 'pot_above_actual' | 'pot_above_ceiling'
  ceilingApplied: string | null
  reserved: boolean
  postingPayslipId: string | null
  lines: EvaluatedLine[]
  traceDetail: Record<string, unknown>
}

export interface SsAssessmentService {
  /** The person-level pass step (BR-9a…9e): COUNT(DISTINCT entry_date) across EVERY statement first, then coverage, pot vs bounds, one subscription, allocation, reservation. */
  assess(input: PersonLevelPassInput, ctx: WriteContext): Promise<SsAssessmentOutcome>
  list(ctx: ScopeContext, query: SsAssessmentsQuery): Promise<SsAssessmentsResponse>
  /**
   * `POST /ss-assessments/{person}/{month}/override` — PROPOSES a person-month enrolment /
   * pot override through the phase-0 override service (PD-396); the run honours it once
   * APPROVED by a different actor (BR-16). Never person-less: the subject is the path.
   */
  override(
    personId: string,
    yearMonth: string,
    input: OverrideSsAssessmentInput,
    ctx: WriteContext,
  ): Promise<{ override_id: string; status: string }>
  /**
   * `POST /ss-assessments/{person}/{month}/acknowledge-warning` — reason is mandatory. An
   * unknown or foreign person «does not exist» (404); an assessment without a warning is
   * a 409 (nothing to acknowledge).
   */
  acknowledgeWarning(
    personId: string,
    yearMonth: string,
    input: AcknowledgeSsWarningInput,
    ctx: WriteContext,
  ): Promise<{ acknowledged: true }>
}

/** T10 — resolves WHICH slip carries the deduction (§2.9). */
export interface SsAllocationResolver {
  resolve(
    input: { personId: string; yearMonth: string; employmentContractIds: readonly string[] },
    ctx: WriteContext,
  ): Promise<string>
}

/** T10 — the effective-dated statutory bounds (BR-9d, `ss_wage_bound`). */
export interface SsWageBoundService {
  list(ctx: ScopeContext, query: SsWageBoundsQuery): Promise<SsWageBoundsResponse>
  put(input: PutSsWageBoundInput, ctx: WriteContext): Promise<SsWageBoundsResponse>
}

/* ────────────────────────────────────────────────────── T11 · advances */

/** T11 — the advance lifecycle: window → request → review → approve → voucher → disburse. */
export interface AdvanceService {
  /** The person-level pass step (BR-12, BR-9e): the instalments due this period, capped by the person's net so far; a negative net is the run's halt, never a partial silent deduction. Returns the advance_repayment lines to append (with the instalment ids they will post). */
  repaymentLines(
    input: PersonLevelPassInput,
    ctx: WriteContext,
  ): Promise<Array<EvaluatedLine & { advanceInstallmentIds: string[] }>>
  /** After the slips are persisted: names the payslip_line that withheld each instalment (posted_payslip_line_id). */
  markPosted(input: Array<{ advanceInstallmentIds: string[]; payslipLineId: string }>, ctx: WriteContext): Promise<void>
  openWindow(input: CreateAdvanceWindowInput, ctx: WriteContext): Promise<{ id: string }>
  request(input: CreateAdvanceInput, ctx: WriteContext): Promise<AdvanceResponse>
  review(id: string, input: ReviewAdvanceInput, ctx: WriteContext): Promise<AdvanceResponse>
  approve(id: string, input: ApproveAdvanceInput, ctx: WriteContext): Promise<AdvanceResponse>
  voucher(id: string, input: VoucherAdvanceInput, ctx: WriteContext): Promise<AdvanceResponse>
  disburse(id: string, input: DisburseAdvanceInput, ctx: WriteContext): Promise<AdvanceResponse>
  /** Gap E2E-R02-007: move the unpaid instalments to future open months (reason, audited). */
  reschedule(id: string, input: RescheduleAdvanceInput, ctx: WriteContext): Promise<AdvanceResponse>
  installments(
    ctx: ScopeContext,
    advanceId: string,
    query: AdvanceInstallmentsQuery,
  ): Promise<AdvanceInstallmentsResponse>
  /** P5-FIX-01: `GET /advances?cycle=&person=` — the scoped advance list (PD-94). */
  list(ctx: ScopeContext, query: AdvanceListQuery): Promise<AdvanceListResponse>
}

/** T11 — Σ vouchers per cycle vs Σ withheld on slips (§2.12, H3). */
export interface AdvanceReconciliationService {
  reconcile(
    ctx: ScopeContext,
    cycle: string,
    options?: { raiseQueueItems?: boolean; personIds?: readonly string[] },
  ): Promise<AdvanceReconciliationResponse>
}

/** T11 — the H2 recovery state machine and its second-approver write-off. */
export interface AdvanceRecoveryService {
  /** A human opens a recovery on ONE named advance (H2; `POST /advances/{id}/recovery`). */
  open(advanceId: string, input: OpenAdvanceRecoveryInput, ctx: WriteContext): Promise<AdvanceRecoveryResponse>
  /**
   * The sweep (spec §2.12): every disbursed advance with a balance whose person had NO
   * payslip in the latest `payroll_setting.advance_recovery_detect_after_periods` closed
   * months (distinct months, all after the disbursement) opens a recovery at `detected`
   * with its queue item. Called by the run after the person-level pass, or standalone.
   */
  detect(ctx: WriteContext): Promise<{ recoveryIds: string[] }>
  /** `recoveryId` is the recovery's id or the ADVANCE's id (the route shape); anything else is 404. */
  stage(
    recoveryId: string,
    input: AdvanceRecoveryStageInput,
    ctx: WriteContext,
  ): Promise<AdvanceRecoveryResponse>
  /** 409 SameActor when `second_approver_id` is the writer; an unknown approver is a 422. */
  writeOff(
    recoveryId: string,
    input: AdvanceWriteOffInput,
    ctx: WriteContext,
  ): Promise<AdvanceRecoveryResponse>
}

/* ─────────────────────────────────────────── T12 · income tax and EOS */

/** T12 — the income-tax calculator (DD-5, §2.10); an empty bracket set is a HALT. */
export interface IncomeTaxCalculator {
  /**
   * The person-level pass step (spec §2.10, INV-20): the brackets as of the period from
   * `income_tax_bracket`; an EMPTY set ⇒ throws `TaxBracketsMissing` (the run halts the slip
   * into `tax_brackets_missing`); `income_tax.applies = false` ⇒ no line; otherwise ONE
   * `income_tax` line on the primary slip through `person_month_deduction` (reserved when the
   * primary period is not in this run). The three-field form is the calculator's own unit
   * shape; the pass form carries the reservation context.
   */
  compute(
    input: { personId: string; periodRef: string; taxableBase: string } | PersonLevelPassInput,
    ctx: WriteContext,
  ): Promise<EvaluatedLine[]>
}

/** T12 — the effective-dated bracket table (`income_tax_bracket`). */
export interface IncomeTaxBracketService {
  list(ctx: ScopeContext, query: TaxBracketsQuery): Promise<TaxBracketsResponse>
  put(input: PutTaxBracketsInput, ctx: WriteContext): Promise<TaxBracketsResponse>
  /** The brackets as of a date, in sequence order — `[]` is the halt's subject. */
  asOf(ctx: ScopeContext, asOf: string): Promise<IncomeTaxBracketRow[]>
}

/** T12 — end of service accrued from `person.hire_date` (DD-6, §2.11). */
export interface EosService {
  accrual(ctx: ScopeContext, personId: string, query: EosQuery): Promise<EosAccrualResponse>
  terminate(
    personId: string,
    input: TerminatePreviewInput,
    ctx: WriteContext,
  ): Promise<TerminatePreviewResponse>
}

/* ────────────────────────────────────────── T14 · transfers, duplicates */

/** T14 — internal transfers that MOVE rather than copy (IR-8, BR-18, §2.15). */
export interface InternalTransferService {
  /** P5-FIX-01: `GET /internal-transfers?person=&period=` — the scoped transfer list (PD-94). */
  list(ctx: ScopeContext, query: InternalTransfersQuery): Promise<InternalTransfersResponse>
  preview(
    input: CreateInternalTransferInput,
    ctx: ScopeContext,
  ): Promise<InternalTransferPreviewResponse>
  create(input: CreateInternalTransferInput, ctx: WriteContext): Promise<InternalTransferResponse>
  /** Phase 8 creates a scoped draft from typed refs before either payroll slip exists (R-7, A-13). */
  createOpeningBalanceDraft(
    input: CreateInternalTransferInput,
    personId: string,
    ctx: WriteContext & { legalEntityId: string; reasonCodeId?: string | null },
  ): Promise<InternalTransferResponse>
  apply(id: string, ctx: WriteContext): Promise<InternalTransferResponse>
  /** `void_reason` is NOT NULL on a voided transfer (0511) — the input carries it (lane L4). */
  void(id: string, input: VoidInternalTransferInput, ctx: WriteContext): Promise<InternalTransferResponse>
}

/** T14 — the detective half of INV-4 (§2.20). */
export interface DuplicateDetector {
  detect(input: { periodRef: string }, ctx: WriteContext): Promise<{ queueItemIds: string[] }>
}

/* ─────────────────────────────────── T15 · close, settings, period matrix */

/**
 * P6-T09 ADDITIVE: `workflow.closeBlockers()` IS `collectBlockers()` (PD-450) — the
 * escalation job DELEGATES to it rather than re-deriving the blocking-item query, and
 * CONVENTIONS §1 ("cross-module imports go through [the module's] index.ts") means that
 * delegation has to reach `close/support.ts` through THIS barrel, not by a direct import
 * into `close/**` (T11's own territory this wave). `PeriodRow`/`BlockingItem` are the two
 * shapes `closeBlockers(periodId, tx)` needs to load the period and hand back `{items}`;
 * `QueueSlaResolver` is the same "one resolved rule answers all twenty kinds" machinery
 * `collectBlockers` itself uses, reused (not re-implemented) for the queue-kind escalation
 * notification's own role-code lookup (spec §2.6, PD-450).
 */
export { collectBlockers, QueueSlaResolver, type PeriodRow, type BlockingItem } from './close/support.js'

/**
 * P6-T11b — payroll's OWN hook registry for the close (CONVENTIONS §1: the arrow is
 * `WFL → PAY`, never the reverse; `close/close-hooks.ts`'s own header). `surfaces/
 * workflow/subscriptions/close.ts` registers on this through the SAME barrel
 * discipline `collectBlockers` above already keeps.
 */
export {
  closeHooks,
  type CloseHookEvent,
  type CloseHookPhase,
} from './close/close-hooks.js'

/**
 * E2E-R02-014 — the SAME barrel discipline, for a run reaching a finished status
 * (`run/run-hooks.ts`'s own header).
 */
export { runFinishedHooks, type RunFinishedEvent } from './run/run-hooks.js'

/** T15 — the accounting period close/reopen (BR-19, §2.17). */
export interface AccountingPeriodService {
  matrix(ctx: ScopeContext, query: PayrollPeriodsQuery): Promise<PayrollPeriodsResponse>
  proposeClose(
    periodId: string,
    input: ProposeClosePeriodInput,
    ctx: WriteContext,
  ): Promise<ClosePeriodResponse>
  approveClose(
    periodId: string,
    input: ApproveClosePeriodInput,
    ctx: WriteContext,
  ): Promise<ClosePeriodResponse>
  /** E2E-009: `proposed` → `open`/`reopened`, with a reason, so payroll can be re-run. */
  withdrawClose(
    periodId: string,
    input: WithdrawClosePeriodInput,
    ctx: WriteContext,
  ): Promise<ClosePeriodResponse>
  reopen(periodId: string, input: ReopenPeriodInput, ctx: WriteContext): Promise<ClosePeriodResponse>
}

/** T15 — `GET/PUT /payroll/settings` (PD-353: the gate date lives on `legal_entity`). */
export interface PayrollSettingsService {
  get(ctx: ScopeContext): Promise<PayrollSettings>
  update(input: UpdatePayrollSettingsInput, ctx: WriteContext): Promise<PayrollSettings>
  /** The `payroll_setting` row (0500) — the three columns that are not on `legal_entity`. */
  row(ctx: ScopeContext): Promise<PayrollSettingRow>
}

/** T15 — P-1's department × month matrix with blocking counts by kind and owner. */
export interface PeriodMatrixQuery {
  matrix(ctx: ScopeContext, query: PayrollPeriodsQuery): Promise<PayrollPeriodsResponse>
}

/* ───────────────────────────────────────────────────── T16 · overrides */

/** T16 — the override → payroll write path (§2.18, third meeting §5.2). */
export interface PayrollOverrideService {
  /** PD-425: `GET /overrides?subject=&status=` — the scoped line-override list (PD-94). */
  list(ctx: ScopeContext, query: OverrideListQuery): Promise<OverrideListResponse>
  preview(ctx: ScopeContext, query: OverridePreviewQuery): Promise<OverridePreviewResponse>
  propose(input: ProposeOverrideInput, ctx: WriteContext): Promise<{ id: string }>
  approve(id: string, ctx: WriteContext): Promise<{ id: string }>
  apply(id: string, ctx: WriteContext): Promise<{ id: string }>
  void(id: string, ctx: WriteContext): Promise<{ id: string }>
}

/* ────────────────────────────────────────────── T17 · free-date cycles */

/** T17 — the free-date cycle: entity, participation, halves, close by decision. */
export interface PayCycleService {
  create(input: CreatePayCycleInput, ctx: WriteContext): Promise<PayCycleResponse>
  /** PD-421: `GET /pay-cycles?status=&from=&to=` — the scoped cycle list (PD-94). */
  list(ctx: ScopeContext, query: PayCyclesQuery): Promise<PayCyclesResponse>
  advanceWindows(ctx: ScopeContext, query: PayCycleAdvanceWindowsQuery): Promise<PayCycleAdvanceWindowsResponse>
  update(id: string, input: UpdatePayCycleInput, ctx: WriteContext): Promise<PayCycleResponse>
  addParticipant(
    id: string,
    input: AddPayCycleParticipantInput,
    ctx: WriteContext,
  ): Promise<PayCycleParticipantsResponse>
  closeByDecision(
    id: string,
    input: ClosePayCycleByDecisionInput,
    ctx: WriteContext,
  ): Promise<PayCycleResponse>
  halves(ctx: ScopeContext, id: string): Promise<PayCycleHalvesResponse>
}

/** T17 — attendance outside the declared cycle window raises `cycle_window_breach`. */
export interface CycleWindowBreachDetector {
  detect(input: { payCycleId: string }, ctx: WriteContext): Promise<{ queueItemIds: string[] }>
}

/* ────────────────────────────────────────────────────────────── the factories */
//
// One factories file per wave-1/2 lane, re-exported here once by the orchestrator before
// the wave starts (`operations/classification/index.ts` is phase 4's precedent). A
// controller imports its service factory from THIS file; the lane replaces only the body
// of its own `*.factories.ts`. Nothing in a wave has a reason to edit this barrel.

export * from './run.factories.js'
export * from './pay-model.factories.js'
export * from './rest.factories.js'
export * from './leave.factories.js'
export * from './allowances.factories.js'
export * from './ss.factories.js'
export * from './advances.factories.js'
export * from './tax-eos.factories.js'
export * from './transfers.factories.js'
export * from './close.factories.js'
export * from './overrides.factories.js'
export * from './cycles.factories.js'
export {
  createCurrentPayrollPeriodRead,
  type CurrentPayrollHolidayAllowance,
  type CurrentPayrollPeriodRead,
  type CurrentPayrollPrice,
} from './payslip-line.reads.js'
export { readPaidSecondsByPerson } from './paid-hours.reads.js'
export { payrollQueueSlaFor } from './queue-sla.js'
export {
  readProfitabilityPayrollCosts,
  readProfitabilityPayrollRates,
} from './profitability.reads.js'
export type {
  ProfitabilityPayrollRate,
  ProfitabilityPayrollRateInput,
  ProfitabilityPayrollCost,
  ProfitabilityPayrollCostInput,
} from './profitability.reads.js'

// The types the factory files return, re-exported so a controller imports them from the
// barrel in the same statement as the factory. `owedBy` is re-exported so a lane's own
// internal seams can throw the same message without reaching around the barrel.
export { owedBy } from './not-implemented.js'

// The advance-recovery input types are re-exported from the barrel so the advances lane's
// controller needs no second import path.
export type {
  OpenAdvanceRecoveryInput,
  AdvanceRecoveryStageInput,
  AdvanceWriteOffInput,
} from '@tajwal/contracts'
