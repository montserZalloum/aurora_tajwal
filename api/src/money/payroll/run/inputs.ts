import { createHash } from 'node:crypto'
import {
  AmbiguousRuleResolution,
  Hours,
  isLegacyUnconfirmedSystemRoundingDefault,
  NoRuleResolves,
  ROUNDING_STEP_SECONDS,
  roundingParameters,
  type AttendanceType,
  type PayRateKind,
  type ResolutionTraceStep,
  type RuleKind,
  type TargetingSubject,
} from '@tajwal/contracts'
import type pg from 'pg'
import { createResolver, type ExplainableResolver } from '../../../kernel/rules/index.js'
import { contractSubject } from '../../../kernel/identity/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { currentTx } from '../../../platform/db/tx.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import { createSnapshotResolver } from '../../../operations/classification/index.js'
import { isFixedPayExempt } from '../../../operations/attendance/facts/fixed-pay-exempt.js'
import { rosterDays } from '../../../operations/rostering/index.js'
import {
  cycleParticipantContracts,
  type CycleParticipantContract,
} from '../cycles/participant-contracts.js'
import type { PremiumWindowInput } from '../index.js'

/**
 * P5-T05 — `readPayrollInputs` (PD-363: the run reads every input of spec §2.2 into one
 * value per contract-period, as a VALUE, and hands it to the pricer; the run never prices).
 *
 * ONE READER. The classification rollups, the phase-2 projections, the pattern days,
 * leave, advances, SS bounds, the settings and the resolved rules are all read here; the
 * evaluator (T06) and the rest/holiday calculators (T07) see only fields of these values.
 *
 * Every rule the run needs is resolved through `createSnapshotResolver(rule_snapshot_id)`
 * (PD-377) against the contract's targeting subject — built by the shared runtime builder
 * (`kernel/identity`'s `contractSubject`) that phase 4's runner also uses, so both resolve
 * against one vector. A `NoRuleResolves` / `AmbiguousRuleResolution` is a PER-SUBJECT HALT,
 * never a thrown run.
 */

type Queryable = Pick<pg.Pool, 'query'>

function queryable(): Queryable {
  return currentTx() ?? appPool()
}

/** One resolved rule kind: the winning code/parameters plus the evidence §4.5 needs. */
export type ResolvedRule = {
  kind: RuleKind
  ruleId: string | null
  ruleSetId: string
  ruleSetVersion: number
  /** The template's code (`monthly`, `weekly`, `default`, …). */
  code: string | null
  parameters: Record<string, unknown>
  /** The resolver's `because` (`scope=site(…) > scope=system`). */
  from: string
}

export type PayrollRollup = {
  basicSeconds: number
  overtimeSeconds: number
  authorisedOvertimeSeconds: number
  unauthorisedOvertimeSeconds: number
  restDaySeconds: number
  holidaySeconds: number
  phAllowanceSeconds: number
  actualSeconds: number
}

export type PayrollClassifiedDay = {
  date: string
  /** TRUE when phase 4 classified a record on this date (a typed zero is a record, INV-7). */
  hasRecord: boolean
  basicSeconds: number
  actualSeconds: number
  qualifiesAsWorkedDay: boolean
  rosterDayKind: 'work' | 'rest' | 'public_holiday' | 'unassigned'
  /**
   * PD-562 follow-up (26 Sep 2026) — the `rule_set_id` `day_classification` stamped for
   * THIS date (null for a date with no row, `hasRecord: false`). `holiday_allowance`'s
   * windowing groups PH dates by this field, exactly like `premiumSecondsByRuleSet` groups
   * OT/rest/PH seconds for the premium kinds.
   */
  ruleSetId: string | null
}

export type PayrollLeaveRequest = {
  id: string
  fromDate: string
  toDate: string
  days: string
  leaveTypeKind: string
  /**
   * PD-673 §12.2 item 4 — the fixed-pay exempt path asks whether a leave day is PAID, and
   * `leaveDayIsPaid` reads the type's own ladder by id (kernel/leave/tier-pct.ts), so the
   * run hands the id along rather than re-deriving it.
   */
  leaveTypeId: string
  countsTowardRestWeek: boolean | null
  tierApplied: unknown
}

export type PayrollAdvanceInstalment = {
  advanceId: string
  sequence: number
  duePeriod: string
  amount: string
}

/** An applied decision carried forward from an earlier run of this same month/cycle. */
export type PayrollAppliedOverride = {
  id: string
  personId: string
  periodRef: string
  employmentContractId: string
  lineType: string
  hourClass: string | null
  leaveTypeId: string | null
  appliedValue: string
  reasonCodeId: string
  sourcePayslipLineId: string
  appliedAt: string
}

export type PayrollNegativeNetDecision = {
  overrideId: string
  personId: string
  periodRef: string
  decision: 'carry_forward' | 'employer_absorbs' | 'documented_suspension'
  amount: string
  targetPeriod: string | null
  reasonCodeId: string
  sourceQueueItemId: string | null
  suspensionId: string | null
  appliedAt: string
  status: 'applied' | 'stale' | 'voided'
  staleRunId: string | null
  staleCurrentNet: string | null
}

export type PayrollCarriedNegativeNet = {
  id: string
  overrideId: string
  personId: string
  fromPeriod: string
  toPeriod: string
  amount: string
  reasonCodeId: string
}

export type PayrollInputs = {
  runId: string
  legalEntityId: string
  ruleSnapshotId: string
  ruleSetVersion: number
  periodRef: string
  periodStart: string
  periodEnd: string
  decisionDate: string
  calendarDays: number
  employedDays: number
  contract: {
    id: string
    personId: string
    siteId: string | null
    departmentId: string | null
    jobTitleId: string | null
    gradeId: string | null
    contractTypeId: string | null
    attendanceType: AttendanceType
    payRateKind: PayRateKind
    payRate: string
    effectiveFrom: string
    effectiveTo: string | null
    overtimeEligible: boolean
    isPrimary: boolean
  }
  person: {
    id: string
    hireDate: string
    ssRegisteredWage: string | null
    ssEnrolled: boolean
    fingerprintExempt: boolean
    primaryContractId: string | null
  }
  participation: { personalDailyRate: string | null; routing: string } | null
  rollup: PayrollRollup
  /** PD-619: pricing-only month rounding, absent for byte-identical per_day runs. */
  roundingTrace?: ResolutionTraceStep[]
  classifiedDays: PayrollClassifiedDay[]
  /** The roster projection walk, per calendar day: the day's own roster seconds. */
  rosterByDate: Map<string, { rosterSeconds: number; dayKind: string | null }>
  requiredSeconds: number
  /** PH-inclusive pattern seconds over the employed work/PH days (INV-22 — never المطلوب). */
  rosterSeconds: number
  leaveRequests: PayrollLeaveRequest[]
  advanceInstalments: PayrollAdvanceInstalment[]
  appliedOverrides: PayrollAppliedOverride[]
  negativeNetDecisions: PayrollNegativeNetDecision[]
  carriedNegativeNets: PayrollCarriedNegativeNet[]
  ssWageBound: {
    ceiling: string
    floor: string | null
    employeeRate: string
    employerRate: string
    confirmed: boolean
  } | null
  payrollSetting: {
    advanceRecoveryDetectAfterPeriods: number
    closeTargetDay: number
    negativeNetPolicy: string
  }
  authorisationGateOff: boolean
  resolved: Partial<Record<RuleKind, ResolvedRule>>
  /**
   * A per-subject halt; when set the contract is not priced.
   *
   * PD-673 §15.4 adds `segment_conflict`, which is PERSON-scoped and carries its own
   * `conflict_item_ids`. It halts only the affected person's contract-days. R7 prevents an
   * overlapping segment from becoming payable attendance. Historical `cross_contract_overlap`
   * items remain readable for repair history; current payroll halts use `segment_conflict`.
   */
  halt:
    | {
        reason: 'no_rule' | 'ambiguous_rule' | 'segment_conflict' | 'sick_leave_attendance_conflict'
        ruleIds: string[]
        conflictItemIds?: string[]
        conflictDates?: string[]
        conflictLeaveTypeNamesAr?: string[]
      }
    | null
  /**
   * PD-562 — populated ONLY when this contract's days resolve MORE THAN ONE rule set
   * (`day_classification.rule_set_id`, now correctly per-date). See
   * `PayModelEvaluationInput.premiumWindows` (`money/payroll/index.ts`) for the full
   * rationale; absent/empty is the common, unchanged case.
   */
  premiumWindows?: readonly PremiumWindowInput[]
  /**
   * PD-562 follow-up (26 Sep 2026) — one entry per window `holiday_allowance` resolves for
   * (the SAME rule-set keys as `premiumWindows`); `run/compute.ts` sums each window's own
   * PH days into `PayModelEvaluationInput.holidayAllowanceWindows`. Absent under the same
   * condition `premiumWindows` is.
   */
  holidayAllowanceWindowParams?: readonly {
    ruleSetId: string
    ruleSetVersion: number
    parameters: Record<string, unknown> | null
  }[]
}

const RULE_KINDS_TO_RESOLVE: readonly RuleKind[] = [
  'pay_model',
  'ot_rule',
  'rest_day_multiplier',
  'ph_multiplier',
  'qualifying_day',
  'rest_proration',
  'holiday_allowance',
  'allowance_proration',
  'ss_policy',
  'ss_allocation',
  'leave_policy',
  'fingerprint_exempt_policy',
  'income_tax',
  'eos',
]

export type RunRow = {
  id: string
  legal_entity_id: string
  accounting_period_id: string | null
  pay_cycle_id: string | null
  rule_snapshot_id: string
  rule_set_version: number
}

export type PeriodWindow = {
  periodRef: string
  periodStart: string
  periodEnd: string
  decisionDate: string
  legalEntityId: string
  /** The accounting period's department (BR-19(1): the close is per department); null for a cycle. */
  departmentId: string | null
}

function lastDayOfMonth(yearMonth: string): string {
  const [year, month] = yearMonth.split('-').map(Number)
  const last = new Date(Date.UTC(year!, month!, 0))
  return last.toISOString().slice(0, 10)
}

function addDays(date: string, days: number): string {
  const parsed = new Date(`${date}T00:00:00Z`)
  parsed.setUTCDate(parsed.getUTCDate() + days)
  return parsed.toISOString().slice(0, 10)
}

/** `yyyy-MM` of a business date. */
function monthOf(date: string): string {
  return date.slice(0, 7)
}

function nextMonth(yearMonth: string): string {
  const [year, month] = yearMonth.split('-').map(Number)
  const m = month!
  const y = year!
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
}

/**
 * P5-T17 — the cycle as the run's cycle branch reads it (spec §1.1). `pay_model_rule_id`
 * overrides the cohort's resolved pay model; `declared_standard_day_hours` is BR-20's
 * run-time value for the `flat_cycle` pricer.
 */
export type CycleRow = {
  id: string
  legal_entity_id: string
  period_start: string
  period_end: string | null
  declared_standard_day_hours: number | null
  pay_model_rule_id: string | null
}

async function loadCycleRow(payCycleId: string): Promise<CycleRow> {
  const { rows } = await queryable().query<CycleRow>(
    `SELECT id, legal_entity_id,
            to_char(period_start, 'YYYY-MM-DD') AS period_start,
            to_char(period_end, 'YYYY-MM-DD') AS period_end,
            declared_standard_day_hours, pay_model_rule_id
       FROM pay_cycle WHERE id = $1`,
    [payCycleId],
  )
  const row = rows[0]
  if (!row) throw new Error(`readPayrollInputs: no pay_cycle ${payCycleId}`)
  return row
}

/**
 * BR-19 (spec §2.14): a free-date cycle's window is priced as ONE CALENDAR-MONTH HALF per
 * month it spans, each `PayrollInputs` carrying the half's own `period_ref`, its clipped
 * `[start, end]` and its own `authorisationGateOff`. A 13 Apr–17 May cycle produces
 * `[2026-04-13, 2026-04-30]` (period_ref `2026-04`) and `[2026-05-01, 2026-05-17]`
 * (period_ref `2026-05`). An OPEN cycle has no end yet: its start month, bounded at that
 * month's end, is the one half a run can price.
 *
 * PD-399: ONE cycle run prices EVERY half — `payslip_run_contract_unique` is
 * (run, contract, period_ref) since 0517, so the two halves are two slips of one run, and
 * the run's person-level pass groups by (person, month).
 */
export function cycleEffectiveEnd(periodStart: string, periodEnd: string | null): string {
  return periodEnd ?? lastDayOfMonth(monthOf(periodStart))
}

function cycleWindows(cycle: CycleRow): PeriodWindow[] {
  const effectiveEnd = cycleEffectiveEnd(cycle.period_start, cycle.period_end)
  const windows: PeriodWindow[] = []
  let cursor = monthOf(cycle.period_start)
  const last = monthOf(effectiveEnd)
  while (cursor <= last) {
    const monthStart = `${cursor}-01`
    const monthEnd = lastDayOfMonth(cursor)
    const periodStart = cycle.period_start > monthStart ? cycle.period_start : monthStart
    const periodEnd = effectiveEnd < monthEnd ? effectiveEnd : monthEnd
    if (periodStart <= periodEnd) {
      windows.push({
        periodRef: cursor,
        periodStart,
        periodEnd,
        decisionDate: periodEnd,
        legalEntityId: cycle.legal_entity_id,
        departmentId: null,
      })
    }
    cursor = nextMonth(cursor)
  }
  return windows
}

/** Inclusive calendar-day count between two `yyyy-MM-dd` dates. */
function daysBetween(from: string, to: string): number {
  const start = Date.parse(`${from}T00:00:00Z`)
  const end = Date.parse(`${to}T00:00:00Z`)
  return Math.floor((end - start) / 86_400_000) + 1
}

async function loadRun(runId: string): Promise<RunRow> {
  const { rows } = await queryable().query<RunRow>(
    `SELECT id, legal_entity_id, accounting_period_id, pay_cycle_id, rule_snapshot_id, rule_set_version
       FROM payroll_run WHERE id = $1`,
    [runId],
  )
  const row = rows[0]
  if (!row) throw new Error(`readPayrollInputs: no payroll_run ${runId}`)
  return row
}

async function loadPeriodWindow(run: RunRow): Promise<PeriodWindow> {
  if (run.accounting_period_id) {
    const { rows } = await queryable().query<{
      year_month: string
      legal_entity_id: string
      department_id: string
    }>(`SELECT year_month, legal_entity_id, department_id FROM accounting_period WHERE id = $1`, [
      run.accounting_period_id,
    ])
    const period = rows[0]
    if (!period) throw new Error(`readPayrollInputs: no accounting_period ${run.accounting_period_id}`)
    const periodEnd = lastDayOfMonth(period.year_month)
    return {
      periodRef: period.year_month,
      periodStart: `${period.year_month}-01`,
      periodEnd,
      decisionDate: periodEnd,
      legalEntityId: period.legal_entity_id,
      departmentId: period.department_id,
    }
  }
  // A cycle's window; the HALVES the run prices are `cycleWindows` (BR-19). This base
  // window is the union used to scope the participants' contracts.
  const cycle = await loadCycleRow(run.pay_cycle_id!)
  const periodEnd = cycleEffectiveEnd(cycle.period_start, cycle.period_end)
  return {
    periodRef: monthOf(periodEnd),
    periodStart: cycle.period_start,
    periodEnd,
    decisionDate: periodEnd,
    legalEntityId: cycle.legal_entity_id,
    departmentId: null,
  }
}

type ContractRow = Omit<
  CycleParticipantContract,
  'participation_personal_daily_rate' | 'participation_routing' | 'participation_depth'
> &
  Partial<Pick<
    CycleParticipantContract,
    'participation_personal_daily_rate' | 'participation_routing' | 'participation_depth'
  >>

/**
 * E2E-R02-020: liveness is the half-open RANGE `[effective_from, effective_to)` and NEVER the
 * `status` column (contract.repository.ts's first rule; cohort-source.ts says the same). A
 * contract closed mid-month — by an E-3 amendment or by a plain close — carries
 * `status = 'ended'` and is still the contract that owns, and must pay, the days before its
 * `effective_to`. The old `status = 'active'` filter dropped them: a mid-month amendment left
 * the predecessor's days in no payslip. A person with two contracts in a month gets one slip
 * per contract (PD-391): the pre-boundary contract prices its own days at its own rate, the
 * successor prices the rest, and the person-level lines (SS, tax, advances) post once on the
 * primary slip.
 */
async function loadContracts(
  legalEntityId: string,
  window: PeriodWindow,
  run: RunRow,
): Promise<ContractRow[]> {
  const base = `
    SELECT ec.id, ec.person_id, ec.site_id, ec.department_id, ec.job_title_id, ec.grade_id,
           ec.contract_type_id, ec.attendance_type, ec.pay_rate_kind, ec.pay_rate::text AS pay_rate,
           to_char(ec.effective_from, 'YYYY-MM-DD') AS effective_from,
           CASE WHEN ec.effective_to IS NULL THEN NULL ELSE to_char(ec.effective_to, 'YYYY-MM-DD') END AS effective_to,
           ec.overtime_eligible, ec.is_primary,
           le.code AS legal_entity_code, s.client_id
      FROM employment_contract ec
      JOIN legal_entity le ON le.id = ec.legal_entity_id
      LEFT JOIN site s ON s.id = ec.site_id
     WHERE ec.legal_entity_id = $1
       AND ec.effective_from <= $2::date
       AND (ec.effective_to IS NULL OR ec.effective_to > $3::date)`
  if (run.pay_cycle_id) {
    // Every cycle consumer resolves this same selected-root chain. This loader adds only its
    // pricing overlap predicate; attendance gates and start routing consume the same members.
    const rows = await cycleParticipantContracts(
      queryable(),
      run.pay_cycle_id,
      legalEntityId,
      window.periodEnd,
    )
    return rows.filter(
      (contract) =>
        contract.effective_from <= window.periodEnd &&
        (contract.effective_to === null || contract.effective_to > window.periodStart),
    )
  }
  // An accounting period is (department, month) — spec §1.1, BR-19(1): «the accounting
  // close is ALWAYS per calendar month, per department» — so its run prices the
  // department's contracts and no one else's. A sibling department's run for the same
  // month is a separate run with its own slips (spec §1.2 v1.1: two contracts in two
  // departments produce two independently computed, independently closed runs).
  const { rows } = await queryable().query<ContractRow>(`${base} AND ec.department_id = $4 ORDER BY ec.id`, [
    legalEntityId,
    window.periodEnd,
    window.periodStart,
    window.departmentId,
  ])
  return rows
}

type PersonRow = {
  id: string
  hire_date: string
  ss_registered_wage: string | null
  ss_enrolled: boolean
  fingerprint_exempt: boolean
  primary_contract_id: string | null
}

async function loadPerson(personId: string): Promise<PersonRow> {
  const { rows } = await queryable().query<PersonRow>(
    `SELECT id, to_char(hire_date, 'YYYY-MM-DD') AS hire_date, ss_registered_wage::text AS ss_registered_wage,
            ss_enrolled, fingerprint_exempt, primary_contract_id
       FROM person WHERE id = $1`,
    [personId],
  )
  const row = rows[0]
  if (!row) throw new Error(`readPayrollInputs: no person ${personId}`)
  return row
}

/**
 * The contract's targeting subject on the run's decision date — the shared runtime builder
 * (`kernel/identity`'s `contractSubject`), the same derivation the completeness check's
 * cohort source uses, so a rule targeted at the client's commercial contract or at a tag
 * wins here exactly where the check said it would. The hand-built vector it replaced had no
 * commercial contract and `tags: []`.
 */
async function subjectFor(contract: ContractRow, window: PeriodWindow): Promise<TargetingSubject> {
  const subject = await contractSubject(queryable(), {
    employmentContractId: contract.id,
    date: window.decisionDate,
  })
  if (!subject) throw new Error(`readPayrollInputs: no targeting subject for contract ${contract.id}`)
  return subject
}

async function resolveRules(
  ruleSnapshotId: string,
  ruleSetVersion: number,
  subject: TargetingSubject,
  resolverFor: (ruleSetId: string) => ExplainableResolver,
): Promise<{ resolved: Partial<Record<RuleKind, ResolvedRule>>; halt: PayrollInputs['halt'] }> {
  const resolver = resolverFor(ruleSnapshotId)
  const resolved: Partial<Record<RuleKind, ResolvedRule>> = {}
  for (const kind of RULE_KINDS_TO_RESOLVE) {
    try {
      const resolution = await resolver.resolve(kind, subject, subject.date)
      resolved[kind] = {
        kind,
        ruleId: resolution.rule.id,
        ruleSetId: resolution.rule.ruleSetId,
        ruleSetVersion: resolution.step.ruleSetVersion ?? ruleSetVersion,
        code: resolution.step.templateCode ?? null,
        parameters: resolution.parameters,
        from: resolution.step.from,
      }
    } catch (error) {
      if (error instanceof NoRuleResolves) {
        return { resolved, halt: { reason: 'no_rule', ruleIds: [] } }
      }
      if (error instanceof AmbiguousRuleResolution) {
        const rules = error.details['rules']
        return {
          resolved,
          halt: {
            reason: 'ambiguous_rule',
            ruleIds: Array.isArray(rules) ? rules.map(String) : [],
          },
        }
      }
      throw error
    }
  }
  return { resolved, halt: null }
}

/**
 * The date-attributable kinds a window resolves (PD-562, plus the follow-up's
 * `holiday_allowance`): `ot_rule`/`rest_day_multiplier`/`ph_multiplier` feed
 * `premiumWindows`; `holiday_allowance` feeds `holidayAllowanceWindowParams` — its
 * per-day CONTRIBUTION (needs the real `ContractDayInput[]`) is summed in `run/compute.ts`,
 * not here.
 */
const PREMIUM_WINDOW_KINDS: readonly RuleKind[] = [
  'ot_rule',
  'rest_day_multiplier',
  'ph_multiplier',
  'holiday_allowance',
]

/** PD-673 §12.4b — the premium seconds of a window whose only days are unrecorded holidays:
 *  none, by definition. The window still exists so its PH days have rules to price under. */
const NO_PREMIUM_SECONDS = {
  authorisedOvertimeSeconds: 0,
  unauthorisedOvertimeSeconds: 0,
  overtimeSeconds: 0,
  restDaySeconds: 0,
  holidaySeconds: 0,
} as const

/** A parameter of a resolved rule, or `undefined` when the rule is absent or `enabled: false`
 *  — the SAME rule `run/compute.ts`'s `enabledParameter` applies to the decision-date resolve,
 *  reproduced here (not imported) because `compute.ts` imports FROM this file, not the other way. */
function enabledMultiplier(parameters: Record<string, unknown> | undefined): string | null {
  if (!parameters || parameters['enabled'] === false) return null
  const multiplier = parameters['multiplier']
  return typeof multiplier === 'string' ? multiplier : null
}

function enabledRestDayPricing(parameters: Record<string, unknown> | undefined): {
  multiplier: string | null
  flatHourly: string | null
} {
  if (!parameters || parameters['enabled'] === false) return { multiplier: null, flatHourly: null }
  if (parameters['variant'] === 'flat_per_hour') {
    const flatHourly = parameters['flat_hourly']
    return { multiplier: null, flatHourly: typeof flatHourly === 'string' ? flatHourly : null }
  }
  return { multiplier: enabledMultiplier(parameters), flatHourly: null }
}

/**
 * PD-673 §12.4b — the rule set IN FORCE on `date` for the contract's scope, for a contract-day
 * that has NO classification row.
 *
 * Why the question exists: after the segment cut-over an unworked public holiday carries no
 * attendance record, so classification never runs for it and there is no
 * `day_classification.rule_set_id` to read. `holidayAllowanceWindowsFor` (`run/compute.ts`)
 * groups PH days by `ruleSetId` and skips the null ones, so EVERY unworked holiday dropped out
 * of the per-window holiday lines while the period aggregate — which sums all employed PH days
 * regardless of the set — kept them. The windows stopped summing to the aggregate, and the
 * employee's holiday allowance silently vanished from a multi-rule-set month.
 *
 * This is NOT new resolution logic. It is the SAME resolution the classifier performs for a day
 * it does have a record for: `resolve('classification_source', subject, entry_date)` against the
 * live, date-aware resolver, taking the SAME field it stamps onto the row
 * (`rule_set_id` = `resolution.rule.ruleSetId`, `operations/classification/runner.ts`). The DATE
 * is the whole point — the live resolver narrows candidate rule sets to those whose half-open
 * effective window contains it (`kernel/rules/resolver.ts`), which is what makes this "the set
 * in force on THAT date" rather than the run's single decision-date snapshot set.
 *
 * A date that resolves nothing — before the first activation, or a tie between two sets at the
 * same scope and priority — keeps `null`, i.e. exactly what it had before this call existed.
 * Nothing is invented into a winner: an ambiguous set is the same defect the classifier itself
 * would refuse to stamp, and refusing an entire payroll run over a day that carries no record
 * is a product ruling this lane may not take. Only a genuine infrastructure failure propagates.
 */
async function ruleSetInForceOn(
  resolver: ExplainableResolver,
  subject: TargetingSubject,
  date: string,
): Promise<string | null> {
  try {
    const resolution = await resolver.resolve('classification_source', subject, date)
    return resolution.rule.ruleSetId
  } catch (error) {
    if (error instanceof NoRuleResolves || error instanceof AmbiguousRuleResolution) return null
    throw error
  }
}

/**
 * PD-673 §12.4b — `date → rule set in force` for the period's EMPLOYED public holidays that
 * classification never saw, so `classifiedDays` can carry a set on a day with no record.
 *
 * Bounded to PH days on purpose. A public holiday is the only day kind whose allowance is
 * priced per WINDOW (`holidayAllowanceWindowsFor`); a rest day or an unworked work day
 * contributes to the rest/ordinary paths, which resolve once at the decision date and are not
 * windowed. Resolving every unclassified day would cost a live resolution per day per contract
 * to answer a question nothing asks.
 */
async function unrecordedHolidayRuleSets(
  dates: readonly string[],
  classifiedByDate: ReadonlyMap<string, unknown>,
  byDate: ReadonlyMap<string, { dayKind: string | null } | undefined>,
  isEmployed: (date: string) => boolean,
  subject: TargetingSubject,
): Promise<Map<string, string>> {
  const unresolved = dates.filter(
    (date) =>
      !classifiedByDate.has(date) &&
      isEmployed(date) &&
      normaliseDayKind(byDate.get(date)?.dayKind ?? null) === 'public_holiday',
  )
  const inForce = new Map<string, string>()
  if (unresolved.length === 0) return inForce
  const resolver = createResolver()
  for (const date of unresolved) {
    const ruleSetId = await ruleSetInForceOn(resolver, subject, date)
    if (ruleSetId !== null) inForce.set(date, ruleSetId)
  }
  return inForce
}

/**
 * PD-562 (26 Sep 2026, RE-010) — one rule-set window's own `ot_rule`/`rest_day_multiplier`/
 * `ph_multiplier` resolution, from THAT rule set alone (`createSnapshotResolver`, correct
 * here because the caller already knows the exact set — the same reasoning
 * `snapshot-resolver.ts`'s docblock now gives for payroll's period-level kinds, applied
 * instead to a KNOWN historical window rather than the decision-date set). `NoRuleResolves`/
 * `AmbiguousRuleResolution` propagate as the SAME per-subject halt `resolveRules` raises —
 * every rule set carries a system-wide default for these kinds (INV-15), so this should
 * only ever fire for a set that predates the kind's own introduction.
 */
async function resolvePremiumWindowKinds(
  ruleSetId: string,
  subject: TargetingSubject,
  resolverFor: (ruleSetId: string) => ExplainableResolver,
): Promise<{
  otRuleParameters: Record<string, unknown> | null
  restDayMultiplier: string | null
  restDayRuleId: string | null
  restDayFlatHourly: string | null
  phMultiplier: string | null
  holidayAllowanceParameters: Record<string, unknown> | null
  ruleSetVersion: number
  halt: PayrollInputs['halt']
}> {
  const resolver = resolverFor(ruleSetId)
  let otRuleParameters: Record<string, unknown> | null = null
  let restDayMultiplier: string | null = null
  let restDayRuleId: string | null = null
  let restDayFlatHourly: string | null = null
  let phMultiplier: string | null = null
  let holidayAllowanceParameters: Record<string, unknown> | null = null
  let ruleSetVersion = 0
  for (const kind of PREMIUM_WINDOW_KINDS) {
    try {
      const resolution = await resolver.resolve(kind, subject, subject.date)
      ruleSetVersion = resolution.step.ruleSetVersion ?? ruleSetVersion
      if (kind === 'ot_rule') otRuleParameters = resolution.parameters
      if (kind === 'rest_day_multiplier') {
        const pricing = enabledRestDayPricing(resolution.parameters)
        restDayMultiplier = pricing.multiplier
        restDayFlatHourly = pricing.flatHourly
        restDayRuleId = resolution.rule.id
      }
      if (kind === 'ph_multiplier') phMultiplier = enabledMultiplier(resolution.parameters)
      if (kind === 'holiday_allowance') holidayAllowanceParameters = resolution.parameters
    } catch (error) {
      if (error instanceof NoRuleResolves) {
        return {
          otRuleParameters,
          restDayMultiplier,
          restDayRuleId,
          restDayFlatHourly,
          phMultiplier,
          holidayAllowanceParameters,
          ruleSetVersion,
          halt: { reason: 'no_rule', ruleIds: [] },
        }
      }
      if (error instanceof AmbiguousRuleResolution) {
        const rules = error.details['rules']
        return {
          otRuleParameters,
          restDayMultiplier,
          restDayRuleId,
          restDayFlatHourly,
          phMultiplier,
          holidayAllowanceParameters,
          ruleSetVersion,
          halt: { reason: 'ambiguous_rule', ruleIds: Array.isArray(rules) ? rules.map(String) : [] },
        }
      }
      throw error
    }
  }
  return {
    otRuleParameters,
    restDayMultiplier,
    restDayRuleId,
    restDayFlatHourly,
    phMultiplier,
    holidayAllowanceParameters,
    ruleSetVersion,
    halt: null,
  }
}

/** The employment day window, in calendar days the contract was live in the period. */
function employedDays(contract: ContractRow, window: PeriodWindow): number {
  const start = contract.effective_from > window.periodStart ? contract.effective_from : window.periodStart
  // PD-436/PD-39: `effective_to` is the FIRST DAY NOT COVERED, so the last live day is
  // `effective_to − 1` — the same clip the rostering walk does (0204:111).
  const lastLive = contract.effective_to === null ? null : addDays(contract.effective_to, -1)
  const end =
    lastLive !== null && lastLive < window.periodEnd ? lastLive : window.periodEnd
  if (end < start) return 0
  return daysBetween(start, end)
}

function isEmployedOn(contract: ContractRow, date: string): boolean {
  return (
    contract.effective_from <= date &&
    (contract.effective_to === null || date < contract.effective_to)
  )
}

/** Every calendar day of the period, `yyyy-MM-dd`. */
function periodDates(window: PeriodWindow): string[] {
  const dates: string[] = []
  let cursor = window.periodStart
  while (cursor <= window.periodEnd) {
    dates.push(cursor)
    cursor = addDays(cursor, 1)
  }
  return dates
}

/** One rule set's own subtotal of the day-attributable premium seconds (PD-562). */
type PremiumSecondsSubtotal = {
  authorisedOvertimeSeconds: number
  unauthorisedOvertimeSeconds: number
  overtimeSeconds: number
  restDaySeconds: number
  holidaySeconds: number
}

function emptyPremiumSecondsSubtotal(): PremiumSecondsSubtotal {
  return {
    authorisedOvertimeSeconds: 0,
    unauthorisedOvertimeSeconds: 0,
    overtimeSeconds: 0,
    restDaySeconds: 0,
    holidaySeconds: 0,
  }
}

function emptyPayrollRollup(): PayrollRollup {
  return {
    basicSeconds: 0, overtimeSeconds: 0, authorisedOvertimeSeconds: 0,
    unauthorisedOvertimeSeconds: 0, restDaySeconds: 0, holidaySeconds: 0,
    phAllowanceSeconds: 0, actualSeconds: 0,
  }
}

type WindowRollup = { firstDate: string; rollup: PayrollRollup }

/** PD-619: round a nonnegative Hours value by whole seconds, with no decimal-hour or money arithmetic. */
function roundWindowHours(exact: Hours, stepSeconds: number): Hours {
  if (stepSeconds <= 1) return exact
  const step = BigInt(stepSeconds)
  const rounded = ((BigInt(exact.seconds) + step / 2n) / step) * step
  if (rounded > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError('rounded month hours exceed safe seconds')
  return Hours.fromSeconds(Number(rounded))
}

const ROUNDING_CLASSES = [
  ['basic', 'basicSeconds'],
  ['authorised_overtime', 'authorisedOvertimeSeconds'],
  ['unauthorised_overtime', 'unauthorisedOvertimeSeconds'],
  ['rest_day', 'restDaySeconds'],
  ['holiday', 'holidaySeconds'],
  ['ph_allowance', 'phAllowanceSeconds'],
] as const

/**
 * PD-619 + PD-562: a date's rule_set_id selects its rounding rule. Each class is
 * summed first and rounded once inside THAT window; a new rule set starts a new
 * window. Classified days and attendance_record remain exact. The derived actual/OT
 * totals preserve INV-1 after independent class rounding.
 */
async function priceWindowRollups(
  windows: Map<string | null, WindowRollup>,
  subject: TargetingSubject,
  exactRollup: PayrollRollup,
  exactPremiums: Map<string, PremiumSecondsSubtotal>,
  resolverFor: (ruleSetId: string) => ExplainableResolver,
): Promise<{
  rollup: PayrollRollup
  premiums: Map<string, PremiumSecondsSubtotal>
  trace: ResolutionTraceStep[] | undefined
  halt: PayrollInputs['halt']
}> {
  // Do not turn an invalid classification into a valid priced rollup by deriving
  // actual/overtime from its buckets. Let the evaluator's existing INV-1 halt see it.
  if (
    exactRollup.basicSeconds + exactRollup.overtimeSeconds + exactRollup.restDaySeconds +
      exactRollup.holidaySeconds !== exactRollup.actualSeconds ||
    exactRollup.authorisedOvertimeSeconds + exactRollup.unauthorisedOvertimeSeconds !==
      exactRollup.overtimeSeconds
  ) {
    return { rollup: exactRollup, premiums: exactPremiums, trace: undefined, halt: null }
  }
  const priced = new Map<string | null, PayrollRollup>()
  const trace: ResolutionTraceStep[] = []
  for (const [ruleSetId, window] of windows) {
    let params: ReturnType<typeof roundingParameters.parse> | null = null
    let ruleId: string | null = null
    let ruleSetVersion: number | undefined
    if (ruleSetId !== null) {
      try {
        const resolution = await resolverFor(ruleSetId).resolve(
          'rounding', { ...subject, date: window.firstDate }, window.firstDate,
        )
        const parsed = roundingParameters.parse(resolution.parameters)
        if (!isLegacyUnconfirmedSystemRoundingDefault({
          scopeLevel: resolution.rule.scopeLevel,
          notes: resolution.rule.notes,
          parameters: parsed,
        })) {
          params = parsed
        }
        ruleId = resolution.rule.id
        ruleSetVersion = resolution.step.ruleSetVersion ?? undefined
      } catch (error) {
        // Match the payable layer's PD-195 no-rule identity: no rounding to apply.
        if (error instanceof AmbiguousRuleResolution) {
          const rules = error.details['rules']
          return {
            rollup: exactRollup, premiums: exactPremiums, trace: undefined,
            halt: {
              reason: 'ambiguous_rule',
              ruleIds: Array.isArray(rules) ? rules.map(String) : [],
            },
          }
        }
        if (!(error instanceof NoRuleResolves)) throw error
      }
    }
    if (!params?.enabled || params.applied_at !== 'per_month_total') {
      priced.set(ruleSetId, window.rollup)
      continue
    }
    const step = ROUNDING_STEP_SECONDS[params.granularity]
    const next = { ...window.rollup }
    for (const [name, field] of ROUNDING_CLASSES) {
      const exact = Hours.fromSeconds(window.rollup[field])
      const rounded = roundWindowHours(exact, step)
      next[field] = rounded.seconds
      trace.push({
        kind: 'rounding', label: `per_month_total_${name}`, value: String(rounded.seconds), unit: 'seconds',
        from: `PD-619 per_month_total; rule_set=${ruleSetId}; exact=${exact.seconds}s; rounded=${rounded.seconds}s; granularity=${params.granularity}`,
        ...(ruleId === null ? {} : { ruleId }),
        ...(ruleSetVersion === undefined ? {} : { ruleSetVersion }),
      })
    }
    next.overtimeSeconds = Hours.sum([
      Hours.fromSeconds(next.authorisedOvertimeSeconds),
      Hours.fromSeconds(next.unauthorisedOvertimeSeconds),
    ]).seconds
    next.actualSeconds = Hours.sum([
      Hours.fromSeconds(next.basicSeconds), Hours.fromSeconds(next.overtimeSeconds),
      Hours.fromSeconds(next.restDaySeconds), Hours.fromSeconds(next.holidaySeconds),
    ]).seconds
    priced.set(ruleSetId, next)
  }
  if (trace.length === 0) return { rollup: exactRollup, premiums: exactPremiums, trace: undefined, halt: null }
  const sum = (field: keyof PayrollRollup): number =>
    Hours.sum([...priced.values()].map((window) => Hours.fromSeconds(window[field]))).seconds
  const rollup: PayrollRollup = {
    basicSeconds: sum('basicSeconds'),
    authorisedOvertimeSeconds: sum('authorisedOvertimeSeconds'),
    unauthorisedOvertimeSeconds: sum('unauthorisedOvertimeSeconds'),
    overtimeSeconds: sum('overtimeSeconds'),
    restDaySeconds: sum('restDaySeconds'),
    holidaySeconds: sum('holidaySeconds'),
    phAllowanceSeconds: sum('phAllowanceSeconds'),
    actualSeconds: sum('actualSeconds'),
  }
  const premiums = new Map<string, PremiumSecondsSubtotal>()
  for (const [ruleSetId, window] of priced) {
    if (ruleSetId === null) continue
    premiums.set(ruleSetId, {
      authorisedOvertimeSeconds: window.authorisedOvertimeSeconds,
      unauthorisedOvertimeSeconds: window.unauthorisedOvertimeSeconds,
      overtimeSeconds: window.overtimeSeconds,
      restDaySeconds: window.restDaySeconds,
      holidaySeconds: window.holidaySeconds,
    })
  }
  return { rollup, premiums, trace, halt: null }
}

async function readRollup(
  contract: ContractRow,
  window: PeriodWindow,
): Promise<{
  rollup: PayrollRollup
  days: PayrollClassifiedDay[]
  /**
   * PD-562 — the SAME premium seconds the whole-period `rollup` sums, grouped by the
   * `rule_set_id` that governed EACH day (`day_classification.rule_set_id`, per-date since
   * `runInTransaction`'s fix). Map insertion order is chronological (the query orders by
   * `entry_date`), so the first key is the earliest window. A period with no mid-period
   * activation has exactly one key — the common case.
   */
  premiumSecondsByRuleSet: Map<string, PremiumSecondsSubtotal>
  windowRollups: Map<string | null, WindowRollup>
}> {
  const { rows } = await queryable().query<{
    entry_date: string
    basic_seconds: number
    overtime_seconds: number
    authorised_overtime_seconds: number
    unauthorised_overtime_seconds: number
    rest_day_seconds: number
    holiday_seconds: number
    ph_allowance_seconds: number
    actual_seconds: number
    qualifies_as_worked_day: boolean | null
    roster_day_kind: string | null
    rule_set_id: string | null
  }>(
    `SELECT to_char(dc.entry_date, 'YYYY-MM-DD') AS entry_date, dc.basic_seconds, dc.overtime_seconds,
            dc.authorised_overtime_seconds, dc.unauthorised_overtime_seconds, dc.rest_day_seconds,
            dc.holiday_seconds, dc.ph_allowance_seconds, dc.actual_seconds, dc.qualifies_as_worked_day,
            dc.roster_day_kind, dc.rule_set_id
       FROM day_classification dc
       JOIN attendance_record ar ON ar.id = dc.attendance_record_id
      WHERE dc.employment_contract_id = $1 AND dc.entry_date BETWEEN $2::date AND $3::date
        AND NOT ar.voided_by_reattribution
      ORDER BY dc.entry_date`,
    [contract.id, window.periodStart, window.periodEnd],
  )

  const rollup = emptyPayrollRollup()
  const days: PayrollClassifiedDay[] = []
  const premiumSecondsByRuleSet = new Map<string, PremiumSecondsSubtotal>()
  const windowRollups = new Map<string | null, WindowRollup>()
  for (const row of rows) {
    // PD-436: a classified day the contract is not LIVE on (`effective_to` is the first
    // day NOT covered) is never priced — a stray record past the boundary falls back to
    // the same «no record» treatment as a date with no `day_classification` row at all.
    if (!isEmployedOn(contract, row.entry_date)) continue
    rollup.basicSeconds += row.basic_seconds ?? 0
    rollup.overtimeSeconds += row.overtime_seconds ?? 0
    rollup.authorisedOvertimeSeconds += row.authorised_overtime_seconds ?? 0
    rollup.unauthorisedOvertimeSeconds += row.unauthorised_overtime_seconds ?? 0
    rollup.restDaySeconds += row.rest_day_seconds ?? 0
    rollup.holidaySeconds += row.holiday_seconds ?? 0
    rollup.phAllowanceSeconds += row.ph_allowance_seconds ?? 0
    rollup.actualSeconds += row.actual_seconds ?? 0
    const window = windowRollups.get(row.rule_set_id) ?? {
      firstDate: row.entry_date, rollup: emptyPayrollRollup(),
    }
    window.rollup.basicSeconds += row.basic_seconds ?? 0
    window.rollup.overtimeSeconds += row.overtime_seconds ?? 0
    window.rollup.authorisedOvertimeSeconds += row.authorised_overtime_seconds ?? 0
    window.rollup.unauthorisedOvertimeSeconds += row.unauthorised_overtime_seconds ?? 0
    window.rollup.restDaySeconds += row.rest_day_seconds ?? 0
    window.rollup.holidaySeconds += row.holiday_seconds ?? 0
    window.rollup.phAllowanceSeconds += row.ph_allowance_seconds ?? 0
    window.rollup.actualSeconds += row.actual_seconds ?? 0
    windowRollups.set(row.rule_set_id, window)
    days.push({
      date: row.entry_date,
      hasRecord: true,
      basicSeconds: row.basic_seconds ?? 0,
      actualSeconds: row.actual_seconds ?? 0,
      qualifiesAsWorkedDay: row.qualifies_as_worked_day === true,
      rosterDayKind: normaliseDayKind(row.roster_day_kind),
      ruleSetId: row.rule_set_id,
    })
    if (row.rule_set_id !== null) {
      const subtotal = premiumSecondsByRuleSet.get(row.rule_set_id) ?? emptyPremiumSecondsSubtotal()
      subtotal.authorisedOvertimeSeconds += row.authorised_overtime_seconds ?? 0
      subtotal.unauthorisedOvertimeSeconds += row.unauthorised_overtime_seconds ?? 0
      subtotal.overtimeSeconds += row.overtime_seconds ?? 0
      subtotal.restDaySeconds += row.rest_day_seconds ?? 0
      subtotal.holidaySeconds += row.holiday_seconds ?? 0
      premiumSecondsByRuleSet.set(row.rule_set_id, subtotal)
    }
  }
  return { rollup, days, premiumSecondsByRuleSet, windowRollups }
}

function normaliseDayKind(kind: string | null): PayrollClassifiedDay['rosterDayKind'] {
  if (kind === 'work' || kind === 'rest' || kind === 'public_holiday') return kind
  return 'unassigned'
}

async function readPattern(
  contractId: string,
  window: PeriodWindow,
): Promise<{ byDate: Map<string, { rosterSeconds: number; dayKind: string | null }>; requiredSeconds: number }> {
  const rosterDaysForContract = await rosterDays(
    [contractId],
    window.periodStart,
    window.periodEnd,
    'payroll',
  )
  const byDate = new Map<string, { rosterSeconds: number; dayKind: string | null }>()
  let requiredSeconds = 0
  for (const day of rosterDaysForContract) {
    byDate.set(day.date, { rosterSeconds: day.roster_seconds, dayKind: day.day_kind })
    requiredSeconds += day.required_seconds
  }
  return { byDate, requiredSeconds }
}

async function readLeave(
  contractId: string,
  window: PeriodWindow,
): Promise<PayrollLeaveRequest[]> {
  const { rows } = await queryable().query<{
    id: string
    from_date: string
    to_date: string
    days: string
    kind: string
    leave_type_id: string
    counts_toward_rest_week: boolean | null
    tier_applied: unknown
  }>(
    `SELECT lr.id, to_char(lr.from_date, 'YYYY-MM-DD') AS from_date,
            to_char(lr.to_date, 'YYYY-MM-DD') AS to_date, lr.days::text AS days,
            lt.kind, lr.leave_type_id, lr.counts_toward_rest_week, lr.tier_applied
       FROM leave_request lr
       JOIN leave_type lt ON lt.id = lr.leave_type_id
      WHERE lr.employment_contract_id = $1
        AND lr.status = 'approved'
        AND lr.from_date <= $3::date
        AND lr.to_date >= $2::date
      ORDER BY lr.from_date`,
    [contractId, window.periodStart, window.periodEnd],
  )
  return rows.map((row) => ({
    id: row.id,
    fromDate: row.from_date,
    toDate: row.to_date,
    days: row.days,
    leaveTypeKind: row.kind,
    leaveTypeId: row.leave_type_id,
    countsTowardRestWeek: row.counts_toward_rest_week,
    tierApplied: row.tier_applied,
  }))
}

async function readAdvanceInstalments(
  personId: string,
  periodRef: string,
  legalEntityId: string,
): Promise<PayrollAdvanceInstalment[]> {
  const { rows } = await queryable().query<{
    advance_id: string
    sequence: number
    due_period: string
    amount: string
  }>(
    `SELECT ai.advance_id, ai.sequence, ai.due_period, ai.amount::text AS amount
       FROM advance_installment ai
       JOIN advance a ON a.id = ai.advance_id
       JOIN person p ON p.id = a.person_id
      WHERE a.person_id = $1
        AND a.legal_entity_id = $3 AND ai.legal_entity_id = $3 AND p.legal_entity_id = $3
        AND a.status = 'disbursed'
        AND ai.due_period = $2
        AND ai.posted_payslip_line_id IS NULL
        AND NOT ai.migration_posted
      ORDER BY ai.advance_id, ai.sequence`,
    [personId, periodRef, legalEntityId],
  )
  return rows.map((row) => ({
    advanceId: row.advance_id,
    sequence: row.sequence,
    duePeriod: row.due_period,
    amount: row.amount,
  }))
}

async function readSsWageBound(
  legalEntityId: string,
  asOf: string,
): Promise<PayrollInputs['ssWageBound']> {
  const { rows } = await queryable().query<{
    ceiling: string
    floor: string | null
    employee_rate: string
    employer_rate: string
    confirmed: boolean
  }>(
    `SELECT ceiling::text AS ceiling, floor::text AS floor, employee_rate::text AS employee_rate,
            employer_rate::text AS employer_rate, confirmed
       FROM ss_wage_bound
      WHERE legal_entity_id = $1 AND valid_from <= $2::date
        AND (valid_to IS NULL OR valid_to >= $2::date)
      ORDER BY valid_from DESC LIMIT 1`,
    [legalEntityId, asOf],
  )
  const row = rows[0]
  return row
    ? {
        ceiling: row.ceiling,
        floor: row.floor,
        employeeRate: row.employee_rate,
        employerRate: row.employer_rate,
        confirmed: row.confirmed,
      }
    : null
}

async function readPayrollSetting(legalEntityId: string): Promise<PayrollInputs['payrollSetting']> {
  const { rows } = await queryable().query<{
    advance_recovery_detect_after_periods: number
    close_target_day: number
    negative_net_policy: string
  }>(
    `SELECT advance_recovery_detect_after_periods, close_target_day, negative_net_policy
       FROM payroll_setting WHERE legal_entity_id = $1`,
    [legalEntityId],
  )
  const row = rows[0]
  return {
    advanceRecoveryDetectAfterPeriods: row?.advance_recovery_detect_after_periods ?? 2,
    closeTargetDay: row?.close_target_day ?? 5,
    negativeNetPolicy: row?.negative_net_policy ?? 'halt',
  }
}

/**
 * The cycle's `pay_model_rule_id` resolved AS the pay model (spec §1.1 PLAN, §2.3): the
 * winning template code, its stored parameters, and — for `flat_cycle` — BR-20's declared
 * standard day. `declared_standard_day_hours` is the run-time value; when the cycle left it
 * null the cohort's `classification_source.standard_day_hours` stands in (phase 4 already
 * classified with the profile's). A cycle rule that vanished is a `no_rule` halt, never a
 * silent fall-back to the cohort model.
 */
async function resolveCyclePayModel(
  run: RunRow,
  cycle: CycleRow,
  subject: TargetingSubject,
  resolverFor: (ruleSetId: string) => ExplainableResolver,
): Promise<ResolvedRule> {
  const { rows } = await queryable().query<{
    id: string
    code: string
    parameters: Record<string, unknown>
    rule_set_id: string
    rule_set_version: number
  }>(
    `SELECT r.id, t.code, r.parameters, s.id AS rule_set_id, s.version AS rule_set_version
       FROM rule r
       JOIN rule_template t ON t.id = r.template_id
       JOIN rule_set s ON s.id = r.rule_set_id
      WHERE r.id = $1`,
    [cycle.pay_model_rule_id],
  )
  const rule = rows[0]
  if (!rule) {
    throw new NoRuleResolves({
      kind: 'pay_model',
      subject: { date: subject.date, pay_cycle_id: cycle.id },
    })
  }
  let parameters: Record<string, unknown> = rule.parameters ?? {}
  if (rule.code === 'flat_cycle') {
    const standardDay =
      cycle.declared_standard_day_hours ?? (await classificationSourceStandardDay(run, subject, resolverFor))
    if (standardDay !== null) parameters = { ...parameters, standard_day_hours: standardDay }
  }
  return {
    kind: 'pay_model',
    ruleId: rule.id,
    ruleSetId: rule.rule_set_id,
    ruleSetVersion: rule.rule_set_version,
    code: rule.code,
    parameters,
    from: 'cycle.pay_model_rule_id',
  }
}

/** `classification_source.standard_day_hours` as an integer, or null when it does not resolve. */
async function classificationSourceStandardDay(
  run: RunRow,
  subject: TargetingSubject,
  resolverFor: (ruleSetId: string) => ExplainableResolver,
): Promise<number | null> {
  try {
    const resolution = await resolverFor(run.rule_snapshot_id).resolve(
      'classification_source',
      subject,
      subject.date,
    )
    const value = resolution.parameters['standard_day_hours']
    if (typeof value === 'number') return value
    if (typeof value === 'string' && value.length > 0) return Number(value)
    return null
  } catch {
    return null
  }
}

/**
 * PD-673 §15.4 — the PERSON-SCOPED `segment_conflict` halt.
 *
 * An open conflict on ANY day of this run's period halts THIS contract's slip only; every
 * other subject in the run computes. That asymmetry is the whole point: the conflict means
 * «this person's day is still contested, so paying it would price a day we have not agreed
 * on», and the blast radius of a contested day is one person, not a department. R7 prevents
 * overlapping segments from entering attendance. Historical `cross_contract_overlap` items
 * have no department-month payroll gate; current conflicts halt through `segment_conflict`.
 *
 * THE EXEMPT CARVE-OUT is evaluated PER CONFLICT, not once for the contract. `isFixedPayExempt`
 * is a DATED predicate (WS-X1): a contract can be attendance-based on the 1st and fixed-pay from
 * the 15th, and a conflict on the 3rd is still a real contested day. R7's «a fixed-pay exempt
 * contract NEVER gets a halt, hold or close block from conflicts» is therefore a statement about
 * the date the conflict sits on, and reading it as a statement about the contract would silently
 * let a conflict through after the payroll policy flips — the one case where the carve-out is
 * wrong.
 *
 * `ruleIds` stays on the payload because `compute.ts` writes it into the run's halt row
 * (`RunHalt.rule_ids`); the conflict ids ride alongside rather than replacing it, so the run row
 * keeps both the rule that failed and the tickets that caused it.
 */
async function readSegmentConflictHalt(
  window: PeriodWindow,
  contract: ContractRow,
): Promise<PayrollInputs['halt']> {
  // `subject_ref ->> 'entry_date'` is compared as TEXT in ISO form, which is the order `date`
  // already sorts in; the column itself is `jsonb` so no index is available, and the row count
  // per person per month is small (a person accumulates conflicts by hand, not by volume).
  const { rows } = await queryable().query<{ id: string; entry_date: string }>(
    `SELECT id, subject_ref ->> 'entry_date' AS entry_date
       FROM review_queue_item
      WHERE legal_entity_id = $1
        AND kind = 'segment_conflict'
        AND status <> 'resolved'
        AND person_id = $2
        AND subject_ref ->> 'entry_date' >= $3
        AND subject_ref ->> 'entry_date' <= $4
      ORDER BY subject_ref ->> 'entry_date'`,
    [window.legalEntityId, contract.person_id, window.periodStart, window.periodEnd],
  )
  if (rows.length === 0) return null

  // §12.0's predicate, asked once per conflicted day. Sequential on purpose: the answers are
  // independent and the list is a handful of rows, so a batched query would only trade clarity
  // for a few milliseconds on a path that runs once per contract per run.
  const blocking: string[] = []
  for (const row of rows) {
    if (await isFixedPayExempt(contract.id, row.entry_date)) continue
    blocking.push(row.id)
  }
  if (blocking.length === 0) return null
  return { reason: 'segment_conflict', ruleIds: [], conflictItemIds: blocking }
}

/** One contract-period, fully read. */
async function readContractInputs(
  run: RunRow,
  window: PeriodWindow,
  contract: ContractRow,
  cycle: CycleRow | null,
  resolverFor: (ruleSetId: string) => ExplainableResolver,
): Promise<PayrollInputs> {
  const person = await loadPerson(contract.person_id)
  const subject = await subjectFor(contract, window)
  const { resolved, halt } = await resolveRules(
    run.rule_snapshot_id,
    run.rule_set_version,
    subject,
    resolverFor,
  )
  // P5-T17: a cycle's OWN pay model (spec §1.1 PLAN) is the resolved model, with its
  // parameters; `flat_cycle` reads the cycle's `declared_standard_day_hours` at run time
  // and falls back to the cohort's `classification_source.standard_day_hours` (BR-20).
  if (cycle?.pay_model_rule_id && !halt) {
    resolved.pay_model = await resolveCyclePayModel(run, cycle, subject, resolverFor)
  }
  // The pattern and the period's dates are read FIRST because the per-date rule-set
  // resolution below needs to know which dates are unrecorded public holidays — both are
  // plain reads, and neither depends on the windowing that follows.
  const { byDate, requiredSeconds } = await readPattern(contract.id, window)
  const dates = periodDates(window)
  const { rollup: exactRollup, days, premiumSecondsByRuleSet: exactPremiums, windowRollups } =
    await readRollup(contract, window)
  const monthly = await priceWindowRollups(
    windowRollups,
    subject,
    exactRollup,
    exactPremiums,
    resolverFor,
  )
  const { rollup, premiums: premiumSecondsByRuleSet } = monthly
  const classifiedByDate = new Map(days.map((day) => [day.date, day]))

  // PD-673 §12.4b — the rule set in force on each unrecorded public holiday, so the per-window
  // holiday lines can carry a day that classification never saw (see `ruleSetInForceOn`).
  const inForceRuleSetByDate = await unrecordedHolidayRuleSets(
    dates,
    classifiedByDate,
    byDate,
    (date) => isEmployedOn(contract, date),
    subject,
  )

  // PD-562 (RE-010) — build the multi-window premium split ONLY when the period's own
  // days actually resolve more than one rule set (a mid-period activation). The common
  // case (one set governs the whole period) leaves `premiumWindows` undefined and every
  // downstream reader takes the unchanged, single-window path.
  //
  // PD-673 §12.4b: the window SET is the union of the sets the recorded days resolved and the
  // sets in force over unrecorded public holidays. `premiumSecondsByRuleSet` is record-keyed,
  // so a rule set whose ONLY days in the period are unworked holidays never appears in it —
  // and a window that is not in the set is a window the PH days cannot be priced under, which
  // is how an unworked holiday went missing from its own window.
  const windowRuleSetIds = new Set(premiumSecondsByRuleSet.keys())
  for (const ruleSetId of new Set(inForceRuleSetByDate.values())) windowRuleSetIds.add(ruleSetId)
  let premiumWindows: PremiumWindowInput[] | undefined
  // PD-562 follow-up (26 Sep 2026) — `holiday_allowance`'s own per-window PARAMETERS
  // (not seconds: the per-day contribution needs the real `ContractDayInput[]`, built
  // later in `run/compute.ts`, which sums each window's PH days with these parameters —
  // `holidayDayContribution`, `templates/holiday-allowance.ts`).
  let holidayAllowanceWindowParams:
    | Array<{ ruleSetId: string; ruleSetVersion: number; parameters: Record<string, unknown> | null }>
    | undefined
  let premiumWindowHalt: PayrollInputs['halt'] = null
  if (!halt && !monthly.halt && windowRuleSetIds.size > 1) {
    premiumWindows = []
    holidayAllowanceWindowParams = []
    for (const ruleSetId of windowRuleSetIds) {
      // A set whose only days are unrecorded holidays has no premium seconds of its own; it
      // still needs a window, priced by its own rules, or its PH days price under nothing.
      const seconds = premiumSecondsByRuleSet.get(ruleSetId) ?? NO_PREMIUM_SECONDS
      const resolvedWindow = await resolvePremiumWindowKinds(ruleSetId, subject, resolverFor)
      if (resolvedWindow.halt) {
        premiumWindowHalt = resolvedWindow.halt
        break
      }
      premiumWindows.push({
        ruleSetId,
        ruleSetVersion: resolvedWindow.ruleSetVersion,
        authorisedOvertimeSeconds: seconds.authorisedOvertimeSeconds,
        unauthorisedOvertimeSeconds: seconds.unauthorisedOvertimeSeconds,
        overtimeSeconds: seconds.overtimeSeconds,
        restDaySeconds: seconds.restDaySeconds,
        holidaySeconds: seconds.holidaySeconds,
        otRuleParameters: resolvedWindow.otRuleParameters,
        restDayMultiplier: resolvedWindow.restDayMultiplier,
        restDayRuleId: resolvedWindow.restDayRuleId,
        restDayFlatHourly: resolvedWindow.restDayFlatHourly,
        phMultiplier: resolvedWindow.phMultiplier,
      })
      holidayAllowanceWindowParams.push({
        ruleSetId,
        ruleSetVersion: resolvedWindow.ruleSetVersion,
        parameters: resolvedWindow.holidayAllowanceParameters,
      })
    }
  }
  const calendarDays = daysBetween(window.periodStart, window.periodEnd)
  const employed = employedDays(contract, window)
  const leaveRequests = await readLeave(contract.id, window)
  let rosterSeconds = 0

  const participation =
    run.pay_cycle_id && contract.participation_routing !== undefined
      ? {
          personalDailyRate:
            contract.participation_depth === 0 || contract.pay_rate_kind !== 'daily'
              ? contract.participation_personal_daily_rate ?? null
              : contract.pay_rate,
          routing: contract.participation_routing,
        }
      : null

  const classifiedDays: PayrollClassifiedDay[] = dates.map((date) => {
    const classified = classifiedByDate.get(date)
    if (classified) return classified
    const pattern = byDate.get(date)
    return {
      date,
      hasRecord: false,
      basicSeconds: 0,
      actualSeconds: 0,
      qualifiesAsWorkedDay: false,
      rosterDayKind: normaliseDayKind(pattern?.dayKind ?? null),
      // PD-673 §12.4b — the set in force on THIS date, so an unworked holiday is priced under
      // the rules that governed its own day rather than dropped from every window.
      ruleSetId: inForceRuleSetByDate.get(date) ?? null,
    }
  })

  for (const date of dates) {
    if (!isEmployedOn(contract, date)) continue
    const pattern = byDate.get(date)
    const kind = pattern?.dayKind ?? normaliseDayKind(classifiedByDate.get(date)?.rosterDayKind ?? null)
    if (kind === 'work' || kind === 'public_holiday') {
      rosterSeconds += pattern?.rosterSeconds ?? 0
    }
  }

  const gate = (
    await queryable().query<{ gate: string | null }>(
      `SELECT to_char(ot_authorization_gate_from, 'YYYY-MM-DD') AS gate FROM legal_entity WHERE id = $1`,
      [window.legalEntityId],
    )
  ).rows[0]?.gate
  const authorisationGateOff = gate === null || gate === undefined ? false : window.periodEnd < gate

  // PD-673 §15.4 — read LAST and placed FIRST in the `??` chain, so a contested day outranks
  // every other halt. It is the only halt whose reason names TICKETS rather than a rule, and
  // the supervisor who can clear it (by resolving the conflict) is the one who should see it
  // first on T-7; burying it under a `no_rule` would hand the run a reason nobody on the
  // review queue can act on. The other halts keep their relative order unchanged.
  const conflictHalt = await readSegmentConflictHalt(window, contract)

  return {
    runId: run.id,
    legalEntityId: window.legalEntityId,
    ruleSnapshotId: run.rule_snapshot_id,
    ruleSetVersion: run.rule_set_version,
    periodRef: window.periodRef,
    periodStart: window.periodStart,
    periodEnd: window.periodEnd,
    decisionDate: window.decisionDate,
    calendarDays,
    employedDays: employed,
    contract: {
      id: contract.id,
      personId: contract.person_id,
      siteId: contract.site_id,
      departmentId: contract.department_id,
      jobTitleId: contract.job_title_id,
      gradeId: contract.grade_id,
      contractTypeId: contract.contract_type_id,
      attendanceType: contract.attendance_type,
      payRateKind: contract.pay_rate_kind,
      payRate: contract.pay_rate,
      effectiveFrom: contract.effective_from,
      effectiveTo: contract.effective_to,
      overtimeEligible: contract.overtime_eligible,
      isPrimary: contract.is_primary,
    },
    person: {
      id: person.id,
      hireDate: person.hire_date,
      ssRegisteredWage: person.ss_registered_wage,
      ssEnrolled: person.ss_enrolled,
      fingerprintExempt: person.fingerprint_exempt,
      primaryContractId: person.primary_contract_id,
    },
    participation,
    rollup,
    ...(monthly.trace === undefined ? {} : { roundingTrace: monthly.trace }),
    classifiedDays,
    rosterByDate: byDate,
    requiredSeconds,
    rosterSeconds,
    leaveRequests,
    advanceInstalments: await readAdvanceInstalments(contract.person_id, window.periodRef, window.legalEntityId),
    appliedOverrides: [],
    negativeNetDecisions: [],
    carriedNegativeNets: [],
    ssWageBound: await readSsWageBound(window.legalEntityId, window.periodEnd),
    payrollSetting: await readPayrollSetting(window.legalEntityId),
    authorisationGateOff,
    resolved,
    halt:
      conflictHalt ??
      halt ??
      monthly.halt ??
      premiumWindowHalt,
    premiumWindows,
    holidayAllowanceWindowParams,
  }
}

/**
 * Reads every input of one run (spec §2.2). `runId` names the `payroll_run` whose
 * `rule_snapshot_id` and period/cycle scope the read (PD-377 — the snapshot is the
 * authority, never the live active set).
 */
/** The run's scope window and row, for a caller (the empty-period preflight) that needs it. */
export async function readRunWindow(
  runId: string,
): Promise<{ run: RunRow; window: PeriodWindow }> {
  const run = await loadRun(runId)
  return { run, window: await loadPeriodWindow(run) }
}

/**
 * The exact active contract set `readPayrollInputs()` will price, plus the attendance-side
 * department mismatch the classification runner's department scope cannot see. Keep this
 * preflight on `loadContracts()` itself (PD-436) so the payroll gate and the input reader
 * cannot drift on cycle participation, legal entity, or effective-window selection.
 */
export async function readPayrollClassificationScope(runId: string): Promise<{
  window: PeriodWindow
  contractIds: string[]
  departmentMismatchContractIds: string[]
}> {
  const run = await loadRun(runId)
  const baseWindow = await loadPeriodWindow(run)
  const cycle = run.pay_cycle_id ? await loadCycleRow(run.pay_cycle_id) : null
  const contractWindow = cycle
    ? { ...baseWindow, periodEnd: cycleEffectiveEnd(cycle.period_start, cycle.period_end) }
    : baseWindow
  const contracts = await loadContracts(contractWindow.legalEntityId, contractWindow, run)
  const contractIds = contracts.map((contract) => contract.id)
  let departmentMismatchContractIds: string[] = []

  if (contractIds.length > 0) {
    const { rows } = await queryable().query<{ employment_contract_id: string }>(
      `SELECT DISTINCT ar.employment_contract_id
         FROM attendance_record ar
         JOIN employment_contract ec ON ec.id = ar.employment_contract_id
        WHERE ar.employment_contract_id = ANY($1::text[])
          AND ar.entry_date BETWEEN $2::date AND $3::date
          AND ar.department_id IS DISTINCT FROM ec.department_id
        ORDER BY ar.employment_contract_id`,
      [contractIds, contractWindow.periodStart, contractWindow.periodEnd],
    )
    departmentMismatchContractIds = rows.map((row) => row.employment_contract_id)
  }

  return {
    window: contractWindow,
    contractIds,
    departmentMismatchContractIds,
  }
}

export async function readPayrollInputs(
  runId: string,
  _ctx?: WriteContext,
): Promise<PayrollInputs[]> {
  const run = await loadRun(runId)
  const baseWindow = await loadPeriodWindow(run)
  const cycle = run.pay_cycle_id ? await loadCycleRow(run.pay_cycle_id) : null
  // BR-19 (spec §2.14): a cycle run prices ONE INPUT PER PARTICIPATION PER CALENDAR-MONTH
  // HALF inside the declared window. An accounting-period run prices its department once.
  const contractWindow = cycle
    ? { ...baseWindow, periodEnd: cycleEffectiveEnd(cycle.period_start, cycle.period_end) }
    : baseWindow
  const contracts = await loadContracts(contractWindow.legalEntityId, contractWindow, run)
  const windows = cycle ? cycleWindows(cycle) : [baseWindow]
  const snapshotResolvers = new Map<string, ExplainableResolver>()
  const resolverFor = (ruleSetId: string): ExplainableResolver => {
    let resolver = snapshotResolvers.get(ruleSetId)
    if (resolver === undefined) {
      resolver = createSnapshotResolver(ruleSetId)
      snapshotResolvers.set(ruleSetId, resolver)
    }
    return resolver
  }
  const inputs: PayrollInputs[] = []
  for (const window of windows) {
    for (const contract of contracts) {
      if (contract.effective_from > window.periodEnd) continue
      if (contract.effective_to !== null && contract.effective_to <= window.periodStart) continue
      inputs.push(await readContractInputs(run, window, contract, cycle, resolverFor))
    }
  }
  const appliedOverrides = await readAppliedOverrides(
    run,
    windows.map((window) => window.periodRef),
  )
  for (const override of appliedOverrides) {
    const exactInput = inputs.find(
      (input) =>
        input.person.id === override.personId &&
        input.periodRef === override.periodRef &&
        input.contract.id === override.employmentContractId,
    )
    // Keep a disappeared contract attached to this person's month when another contract
    // remains in scope, so computeRun can turn the missing stable-key target into a halt.
    const input =
      exactInput ??
      inputs.find((candidate) => candidate.person.id === override.personId && candidate.periodRef === override.periodRef)
    if (input) input.appliedOverrides.push(override)
  }
  const periodRefs = [...new Set(windows.map((window) => window.periodRef))]
  const negativeNetDecisions = await readNegativeNetDecisionHistory(run, periodRefs)
  for (const decision of negativeNetDecisions) {
    const input = inputs.find(
      (candidate) =>
        candidate.person.id === decision.personId &&
        candidate.periodRef === decision.periodRef &&
        candidate.contract.isPrimary,
    ) ?? inputs.find((candidate) => candidate.person.id === decision.personId && candidate.periodRef === decision.periodRef)
    if (input) input.negativeNetDecisions.push(decision)
  }
  const carriedNegativeNets = await readCarriedNegativeNets(run, periodRefs)
  for (const carried of carriedNegativeNets) {
    const input = inputs.find(
      (candidate) =>
        candidate.person.id === carried.personId &&
        candidate.periodRef === carried.toPeriod &&
        candidate.contract.isPrimary,
    ) ?? inputs.find((candidate) => candidate.person.id === carried.personId && candidate.periodRef === carried.toPeriod)
    if (input) input.carriedNegativeNets.push(carried)
  }
  return inputs
}

async function readAppliedOverrides(run: RunRow, periodRefs: readonly string[]): Promise<PayrollAppliedOverride[]> {
  if (periodRefs.length === 0) return []
  const { rows } = await queryable().query<{
    id: string
    person_id: string
    period_ref: string
    employment_contract_id: string
    line_type: string
    hour_class: string | null
    leave_type_id: string | null
    applied_value: string
    reason_code_id: string
    source_payslip_line_id: string
    applied_at: string
  }>(
    `SELECT o.id, source.person_id, source.period_ref, source.employment_contract_id,
            source.line_type, source.hour_class, source.leave_type_id,
            o.applied_value #>> '{}' AS applied_value, o.reason_code_id,
            source.payslip_line_id AS source_payslip_line_id, o.applied_at::text AS applied_at
       FROM "override" o
       JOIN LATERAL (
         SELECT p.person_id, trim(p.period_ref::text) AS period_ref, p.employment_contract_id,
                l.line_type, l.hour_class, l.leave_type_id, l.id AS payslip_line_id
           FROM payslip_line l
           JOIN payslip p ON p.id = l.payslip_id
           JOIN payroll_run source_run ON source_run.id = p.payroll_run_id
          WHERE (o.subject_ref ? 'payslip_line' OR o.subject_ref ? 'payslip_line_new')
            AND (l.id = o.subject_ref->>'payslip_line' OR l.override_id = o.id)
            AND source_run.accounting_period_id IS NOT DISTINCT FROM $1
            AND source_run.pay_cycle_id IS NOT DISTINCT FROM $2
            AND trim(p.period_ref::text) = ANY($3::text[])
          ORDER BY source_run.sequence, l.sequence, l.id
          LIMIT 1
       ) source ON true
      WHERE o.legal_entity_id = $4 AND o.status = 'applied'
      ORDER BY source.person_id, source.period_ref, source.employment_contract_id, o.id`,
    [run.accounting_period_id, run.pay_cycle_id, [...new Set(periodRefs)], run.legal_entity_id],
  )
  return rows.map((row) => ({
    id: row.id,
    personId: row.person_id,
    periodRef: row.period_ref,
    employmentContractId: row.employment_contract_id,
    lineType: row.line_type,
    hourClass: row.hour_class,
    leaveTypeId: row.leave_type_id,
    appliedValue: row.applied_value,
    reasonCodeId: row.reason_code_id,
    sourcePayslipLineId: row.source_payslip_line_id,
    appliedAt: row.applied_at,
  }))
}

async function readNegativeNetDecisionHistory(
  run: RunRow,
  periodRefs: readonly string[],
): Promise<PayrollNegativeNetDecision[]> {
  if (!run.accounting_period_id || periodRefs.length === 0) return []
  const { rows } = await queryable().query<{
    override_id: string
    person_id: string
    period_ref: string
    decision: PayrollNegativeNetDecision['decision']
    amount: string
    target_period: string | null
    reason_code_id: string
    source_queue_item_id: string | null
    suspension_id: string | null
    applied_at: string
    status: PayrollNegativeNetDecision['status']
    stale_run_id: string | null
    stale_current_net: string | null
  }>(
    `SELECT d.override_id, d.person_id, trim(d.period_ref::text) AS period_ref, d.decision,
            d.amount::text AS amount, trim(d.target_period::text) AS target_period,
            o.reason_code_id, d.source_queue_item_id, d.suspension_id, d.applied_at::text AS applied_at,
            d.status, d.stale_run_id, d.stale_current_net::text AS stale_current_net
       FROM payroll_negative_net_decision d
       JOIN "override" o ON o.id = d.override_id
      WHERE d.legal_entity_id = $1 AND d.period_ref = ANY($2::char(7)[])
        AND o.accounting_period_ref = $3
      ORDER BY d.person_id, d.period_ref, d.applied_at, d.override_id`,
    [run.legal_entity_id, [...new Set(periodRefs)], run.accounting_period_id],
  )
  return rows.map((row) => ({
    overrideId: row.override_id,
    personId: row.person_id,
    periodRef: row.period_ref,
    decision: row.decision,
    amount: row.amount,
    targetPeriod: row.target_period,
    reasonCodeId: row.reason_code_id,
    sourceQueueItemId: row.source_queue_item_id,
    suspensionId: row.suspension_id,
    appliedAt: row.applied_at,
    status: row.status,
    staleRunId: row.stale_run_id,
    staleCurrentNet: row.stale_current_net,
  }))
}

async function readCarriedNegativeNets(
  run: RunRow,
  periodRefs: readonly string[],
): Promise<PayrollCarriedNegativeNet[]> {
  if (!run.accounting_period_id || periodRefs.length === 0) return []
  const { rows } = await queryable().query<{
    id: string
    override_id: string
    person_id: string
    from_period: string
    to_period: string
    amount: string
    reason_code_id: string
  }>(
    `SELECT c.id, c.override_id, c.person_id, trim(c.from_period::text) AS from_period,
            trim(c.to_period::text) AS to_period, c.amount::text AS amount, o.reason_code_id
       FROM payroll_carried_negative_net c
       JOIN accounting_period ap ON ap.id = $3
       JOIN "override" o ON o.id = c.override_id AND o.status = 'applied'
      WHERE c.legal_entity_id = $1 AND c.department_id = ap.department_id
        AND c.to_period = ANY($2::char(7)[]) AND c.status = 'active'
      ORDER BY c.person_id, c.from_period, c.id`,
    [run.legal_entity_id, [...new Set(periodRefs)], run.accounting_period_id],
  )
  return rows.map((row) => ({
    id: row.id,
    overrideId: row.override_id,
    personId: row.person_id,
    fromPeriod: row.from_period,
    toPeriod: row.to_period,
    amount: row.amount,
    reasonCodeId: row.reason_code_id,
  }))
}

/**
 * A stable content hash over the serialised inputs (AD-2's «equal hash ⇒ same inputs»).
 * Deterministic key order and money/hours as their stored strings/ints, so a re-read of
 * unchanged inputs reproduces the hash. The snapshot writer stores this value.
 */
export type PayrollAllowanceFingerprint = {
  fingerprint: string
  rowCount: number
}

/**
 * Hash every contract_allowance row whose effective window intersects an exact payroll
 * input window. Cycle inputs are per calendar-month half, so a free-date cycle's
 * fingerprint follows the same half windows as its priced slips.
 */
export async function readPayrollAllowanceFingerprint(
  inputs: readonly PayrollInputs[],
): Promise<PayrollAllowanceFingerprint> {
  const windows = [...new Map(
    inputs.map((input) => [
      `${input.contract.id}:${input.periodStart}:${input.periodEnd}`,
      {
        contract_id: input.contract.id,
        period_start: input.periodStart,
        period_end: input.periodEnd,
      },
    ]),
  ).values()]
  const empty = createHash('sha256').update('[]').digest('hex')
  if (windows.length === 0) return { fingerprint: empty, rowCount: 0 }

  const { rows } = await queryable().query<{
    id: string
    legal_entity_id: string
    employment_contract_id: string
    allowance_type_id: string
    scope: string
    amount: string
    valid_from: string
    valid_to: string | null
    reason_code_id: string | null
    voided_at: string | null
    voided_by: string | null
    void_reason: string | null
  }>(
    `WITH input_windows AS (
       SELECT *
         FROM jsonb_to_recordset($2::jsonb) AS w(
           contract_id text,
           period_start date,
           period_end date
         )
     )
     SELECT DISTINCT a.id,
            a.legal_entity_id,
            a.employment_contract_id,
            a.allowance_type_id,
            a.scope,
            a.amount::text AS amount,
            to_char(a.valid_from, 'YYYY-MM-DD') AS valid_from,
            CASE WHEN a.valid_to IS NULL THEN NULL ELSE to_char(a.valid_to, 'YYYY-MM-DD') END AS valid_to,
            a.reason_code_id,
            CASE WHEN a.voided_at IS NULL THEN NULL
                 ELSE to_char(a.voided_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END AS voided_at,
            a.voided_by,
            a.void_reason
       FROM contract_allowance a
       JOIN input_windows w ON w.contract_id = a.employment_contract_id
      WHERE a.legal_entity_id = $1
        AND a.valid_from <= w.period_end
        AND (a.valid_to IS NULL OR a.valid_to > w.period_start)
      ORDER BY employment_contract_id, valid_from, id`,
    [inputs[0]!.legalEntityId, JSON.stringify(windows)],
  )
  return {
    fingerprint: createHash('sha256').update(JSON.stringify(rows)).digest('hex'),
    rowCount: rows.length,
  }
}

export function computeInputsHash(
  inputs: readonly PayrollInputs[],
  allowanceFingerprint = '',
): string {
  const hash = createHash('sha256').update(serializePayrollInputs(inputs))
  if (allowanceFingerprint) hash.update(`\u0000allowance_fingerprint:${allowanceFingerprint}`)
  return hash.digest('hex')
}

/** The deterministic JSON payload the snapshot writer persists. */
export function serializePayrollInputs(inputs: readonly PayrollInputs[]): string {
  return JSON.stringify(
    inputs.map((input) => ({
      contract: input.contract,
      person: input.person,
      participation: input.participation,
      period_ref: input.periodRef,
      period_start: input.periodStart,
      period_end: input.periodEnd,
      calendar_days: input.calendarDays,
      employed_days: input.employedDays,
      rollup: input.rollup,
      classified_days: [...input.classifiedDays].toSorted((a, b) => a.date.localeCompare(b.date)),
      roster_by_date: [...input.rosterByDate.entries()]
        .toSorted(([a], [b]) => a.localeCompare(b))
        .map(([date, value]) => ({ date, rosterSeconds: value.rosterSeconds, dayKind: value.dayKind })),
      required_seconds: input.requiredSeconds,
      roster_seconds: input.rosterSeconds,
      leave_requests: [...input.leaveRequests].toSorted((a, b) => a.id.localeCompare(b.id)),
      applied_overrides: [...input.appliedOverrides]
        .toSorted((a, b) => a.id.localeCompare(b.id))
        .map((override) => ({
          id: override.id,
          person_id: override.personId,
          period_ref: override.periodRef,
          employment_contract_id: override.employmentContractId,
          line_type: override.lineType,
          hour_class: override.hourClass,
          leave_type_id: override.leaveTypeId,
          applied_value: override.appliedValue,
          reason_code_id: override.reasonCodeId,
          source_payslip_line_id: override.sourcePayslipLineId,
          applied_at: override.appliedAt,
        })),
      negative_net_decisions: [...input.negativeNetDecisions]
        .toSorted((a, b) => a.appliedAt.localeCompare(b.appliedAt) || a.overrideId.localeCompare(b.overrideId))
        .map((decision) => ({
          override_id: decision.overrideId,
          person_id: decision.personId,
          period_ref: decision.periodRef,
          decision: decision.decision,
          amount: decision.amount,
          target_period: decision.targetPeriod,
          reason_code_id: decision.reasonCodeId,
          source_queue_item_id: decision.sourceQueueItemId,
          suspension_id: decision.suspensionId,
          applied_at: decision.appliedAt,
          status: decision.status,
          stale_run_id: decision.staleRunId,
          stale_current_net: decision.staleCurrentNet,
        })),
      carried_negative_nets: [...input.carriedNegativeNets]
        .toSorted((a, b) => a.fromPeriod.localeCompare(b.fromPeriod) || a.id.localeCompare(b.id))
        .map((carried) => ({
          id: carried.id,
          override_id: carried.overrideId,
          person_id: carried.personId,
          from_period: carried.fromPeriod,
          to_period: carried.toPeriod,
          amount: carried.amount,
          reason_code_id: carried.reasonCodeId,
        })),
      advance_instalments: [...input.advanceInstalments].toSorted((a, b) =>
        `${a.advanceId}:${a.sequence}`.localeCompare(`${b.advanceId}:${b.sequence}`),
      ),
      ss_wage_bound: input.ssWageBound,
      payroll_setting: input.payrollSetting,
      authorisation_gate_off: input.authorisationGateOff,
    })),
  )
}
