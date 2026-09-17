import { createHash } from 'node:crypto'
import {
  AmbiguousRuleResolution,
  NoRuleResolves,
  type AttendanceType,
  type PayRateKind,
  type RuleKind,
  type TargetingSubject,
} from '@tajwal/contracts'
import type pg from 'pg'
import { appPool } from '../../../platform/db/pool.js'
import { currentTx } from '../../../platform/db/tx.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import { createSnapshotResolver } from '../../../operations/classification/index.js'
import { rosterDays } from '../../../operations/rostering/index.js'

/**
 * P5-T05 — `readPayrollInputs` (PD-363: the run reads every input of spec §2.2 into one
 * value per contract-period, as a VALUE, and hands it to the pricer; the run never prices).
 *
 * ONE READER. The classification rollups, the phase-2 projections, the pattern days,
 * leave, advances, SS bounds, the settings and the resolved rules are all read here; the
 * evaluator (T06) and the rest/holiday calculators (T07) see only fields of these values.
 *
 * Every rule the run needs is resolved through `createSnapshotResolver(rule_snapshot_id)`
 * (PD-377) against the contract's targeting subject — the same construction phase 4's
 * runner uses (`runner.ts:buildSubject`: legal_entity, client, site, department,
 * contract_type, attendance_type, job_title, grade, person_id, tags, date). A
 * `NoRuleResolves` / `AmbiguousRuleResolution` is a PER-SUBJECT HALT, never a thrown run.
 *
 * The subject construction is duplicated rather than imported because
 * `buildSubject` is a module-private function in `runner.ts` and CONVENTIONS §1 forbids
 * reaching into another module's internals for it; it is byte-for-byte the same vector.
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
}

export type PayrollLeaveRequest = {
  id: string
  fromDate: string
  toDate: string
  days: string
  leaveTypeCode: string
  countsTowardRestWeek: boolean | null
  tierApplied: unknown
}

export type PayrollAdvanceInstalment = {
  advanceId: string
  sequence: number
  duePeriod: string
  amount: string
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
  classifiedDays: PayrollClassifiedDay[]
  /** The roster projection walk, per calendar day: the day's own roster seconds. */
  rosterByDate: Map<string, { rosterSeconds: number; dayKind: string | null }>
  requiredSeconds: number
  /** PH-inclusive pattern seconds over the employed work/PH days (INV-22 — never المطلوب). */
  rosterSeconds: number
  leaveRequests: PayrollLeaveRequest[]
  advanceInstalments: PayrollAdvanceInstalment[]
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
  /** A per-subject halt; when set the contract is not priced. */
  halt: { reason: 'no_rule' | 'ambiguous_rule'; ruleIds: string[] } | null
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
  const { rows } = await queryable().query<{
    period_start: string
    period_end: string | null
    legal_entity_id: string
  }>(`SELECT period_start, period_end, legal_entity_id FROM pay_cycle WHERE id = $1`, [run.pay_cycle_id])
  const cycle = rows[0]
  if (!cycle) throw new Error(`readPayrollInputs: no pay_cycle ${run.pay_cycle_id}`)
  // A cycle's half is paid per calendar month; the declared window's end month is the half
  // the run prices (BR-19). The window itself scopes the contracts (spec §2.14).
  const periodEnd = cycle.period_end ?? cycle.period_start
  return {
    periodRef: periodEnd.slice(0, 7),
    periodStart: cycle.period_start,
    periodEnd,
    decisionDate: periodEnd,
    legalEntityId: cycle.legal_entity_id,
    departmentId: null,
  }
}

type ContractRow = {
  id: string
  person_id: string
  site_id: string | null
  department_id: string | null
  job_title_id: string | null
  grade_id: string | null
  contract_type_id: string | null
  attendance_type: AttendanceType
  pay_rate_kind: PayRateKind
  pay_rate: string
  effective_from: string
  effective_to: string | null
  overtime_eligible: boolean
  is_primary: boolean
  legal_entity_code: string
  client_id: string | null
}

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
       AND ec.status = 'active'
       AND ec.effective_from <= $2::date
       AND (ec.effective_to IS NULL OR ec.effective_to >= $3::date)`
  if (run.pay_cycle_id) {
    const { rows } = await queryable().query<ContractRow>(
      `${base}
         AND ec.id IN (SELECT employment_contract_id FROM pay_cycle_participation WHERE pay_cycle_id = $4)
        ORDER BY ec.id`,
      [legalEntityId, window.periodEnd, window.periodStart, run.pay_cycle_id],
    )
    return rows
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

function subjectFor(
  contract: ContractRow,
  person: PersonRow,
  window: PeriodWindow,
): TargetingSubject {
  return {
    legal_entity: contract.legal_entity_code,
    client: contract.client_id ?? undefined,
    site: contract.site_id ?? undefined,
    department: contract.department_id ?? undefined,
    contract_type: contract.contract_type_id ?? undefined,
    attendance_type: contract.attendance_type,
    job_title: contract.job_title_id ?? undefined,
    grade: contract.grade_id ?? undefined,
    person_id: person.id,
    tags: [],
    date: window.decisionDate,
  }
}

async function resolveRules(
  ruleSnapshotId: string,
  ruleSetVersion: number,
  subject: TargetingSubject,
): Promise<{ resolved: Partial<Record<RuleKind, ResolvedRule>>; halt: PayrollInputs['halt'] }> {
  const resolver = createSnapshotResolver(ruleSnapshotId)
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

/** The employment day window, in calendar days the contract was live in the period. */
function employedDays(contract: ContractRow, window: PeriodWindow): number {
  const start = contract.effective_from > window.periodStart ? contract.effective_from : window.periodStart
  const end =
    contract.effective_to !== null && contract.effective_to < window.periodEnd
      ? contract.effective_to
      : window.periodEnd
  if (end < start) return 0
  return daysBetween(start, end)
}

function isEmployedOn(contract: ContractRow, date: string): boolean {
  return (
    contract.effective_from <= date &&
    (contract.effective_to === null || contract.effective_to >= date)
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

async function readRollup(
  contractId: string,
  window: PeriodWindow,
): Promise<{ rollup: PayrollRollup; days: PayrollClassifiedDay[] }> {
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
  }>(
    `SELECT to_char(entry_date, 'YYYY-MM-DD') AS entry_date, basic_seconds, overtime_seconds,
            authorised_overtime_seconds, unauthorised_overtime_seconds, rest_day_seconds,
            holiday_seconds, ph_allowance_seconds, actual_seconds, qualifies_as_worked_day,
            roster_day_kind
       FROM day_classification
      WHERE employment_contract_id = $1 AND entry_date BETWEEN $2::date AND $3::date
      ORDER BY entry_date`,
    [contractId, window.periodStart, window.periodEnd],
  )

  const rollup: PayrollRollup = {
    basicSeconds: 0,
    overtimeSeconds: 0,
    authorisedOvertimeSeconds: 0,
    unauthorisedOvertimeSeconds: 0,
    restDaySeconds: 0,
    holidaySeconds: 0,
    phAllowanceSeconds: 0,
    actualSeconds: 0,
  }
  const days: PayrollClassifiedDay[] = []
  for (const row of rows) {
    rollup.basicSeconds += row.basic_seconds ?? 0
    rollup.overtimeSeconds += row.overtime_seconds ?? 0
    rollup.authorisedOvertimeSeconds += row.authorised_overtime_seconds ?? 0
    rollup.unauthorisedOvertimeSeconds += row.unauthorised_overtime_seconds ?? 0
    rollup.restDaySeconds += row.rest_day_seconds ?? 0
    rollup.holidaySeconds += row.holiday_seconds ?? 0
    rollup.phAllowanceSeconds += row.ph_allowance_seconds ?? 0
    rollup.actualSeconds += row.actual_seconds ?? 0
    days.push({
      date: row.entry_date,
      hasRecord: true,
      basicSeconds: row.basic_seconds ?? 0,
      actualSeconds: row.actual_seconds ?? 0,
      qualifiesAsWorkedDay: row.qualifies_as_worked_day === true,
      rosterDayKind: normaliseDayKind(row.roster_day_kind),
    })
  }
  return { rollup, days }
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
    code: string
    counts_toward_rest_week: boolean | null
    tier_applied: unknown
  }>(
    `SELECT lr.id, to_char(lr.from_date, 'YYYY-MM-DD') AS from_date,
            to_char(lr.to_date, 'YYYY-MM-DD') AS to_date, lr.days::text AS days,
            lt.code, lr.counts_toward_rest_week, lr.tier_applied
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
    leaveTypeCode: row.code,
    countsTowardRestWeek: row.counts_toward_rest_week,
    tierApplied: row.tier_applied,
  }))
}

async function readAdvanceInstalments(
  personId: string,
  periodRef: string,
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
      WHERE a.person_id = $1
        AND a.status = 'disbursed'
        AND ai.due_period = $2
        AND ai.posted_payslip_line_id IS NULL
      ORDER BY ai.advance_id, ai.sequence`,
    [personId, periodRef],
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

/** One contract-period, fully read. */
async function readContractInputs(
  run: RunRow,
  window: PeriodWindow,
  contract: ContractRow,
): Promise<PayrollInputs> {
  const person = await loadPerson(contract.person_id)
  const subject = subjectFor(contract, person, window)
  const { resolved, halt } = await resolveRules(run.rule_snapshot_id, run.rule_set_version, subject)
  const { rollup, days } = await readRollup(contract.id, window)
  const { byDate, requiredSeconds } = await readPattern(contract.id, window)
  const calendarDays = daysBetween(window.periodStart, window.periodEnd)
  const employed = employedDays(contract, window)
  const leaveRequests = await readLeave(contract.id, window)
  const dates = periodDates(window)

  const classifiedByDate = new Map(days.map((day) => [day.date, day]))
  let rosterSeconds = 0

  const participation = run.pay_cycle_id
    ? (
        await queryable().query<{ personal_daily_rate: string | null; routing: string }>(
          `SELECT personal_daily_rate::text AS personal_daily_rate, routing
             FROM pay_cycle_participation
            WHERE pay_cycle_id = $1 AND employment_contract_id = $2`,
          [run.pay_cycle_id, contract.id],
        )
      ).rows[0] ?? null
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
    participation: participation
      ? { personalDailyRate: participation.personal_daily_rate, routing: participation.routing }
      : null,
    rollup,
    classifiedDays,
    rosterByDate: byDate,
    requiredSeconds,
    rosterSeconds,
    leaveRequests,
    advanceInstalments: await readAdvanceInstalments(contract.person_id, window.periodRef),
    ssWageBound: await readSsWageBound(window.legalEntityId, window.periodEnd),
    payrollSetting: await readPayrollSetting(window.legalEntityId),
    authorisationGateOff,
    resolved,
    halt,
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

export async function readPayrollInputs(
  runId: string,
  _ctx?: WriteContext,
): Promise<PayrollInputs[]> {
  const run = await loadRun(runId)
  const window = await loadPeriodWindow(run)
  const contracts = await loadContracts(window.legalEntityId, window, run)
  const inputs: PayrollInputs[] = []
  for (const contract of contracts) {
    inputs.push(await readContractInputs(run, window, contract))
  }
  return inputs
}

/**
 * A stable content hash over the serialised inputs (AD-2's «equal hash ⇒ same inputs»).
 * Deterministic key order and money/hours as their stored strings/ints, so a re-read of
 * unchanged inputs reproduces the hash. The snapshot writer stores this value.
 */
export function computeInputsHash(inputs: readonly PayrollInputs[]): string {
  return createHash('sha256').update(serializePayrollInputs(inputs)).digest('hex')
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
      advance_instalments: [...input.advanceInstalments].toSorted((a, b) =>
        `${a.advanceId}:${a.sequence}`.localeCompare(`${b.advanceId}:${b.sequence}`),
      ),
      ss_wage_bound: input.ssWageBound,
      payroll_setting: input.payrollSetting,
      authorisation_gate_off: input.authorisationGateOff,
    })),
  )
}
