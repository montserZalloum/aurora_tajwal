import type { AttendanceType } from '@tajwal/contracts'
import type { WriteContext } from '../../src/platform/db/repository.js'
import { createClassificationRunner } from '../../src/operations/classification/index.js'
import { seedAttendanceMonthFixture } from '../fixtures/p3/index.js'
import { seedLookupsFixture, seedOrgFixture, type OrgFixture } from '../fixtures/p1/index.js'
import {
  daysInMonth,
  seedPatternFixture,
  seedShiftTypesFixture,
  weekdayMonth,
  type DaySpec,
} from '../fixtures/p2/index.js'
import { seedPayCycleFixture, seedPayrollRuleLayer } from '../fixtures/p5/index.js'
import { ownerPool } from '../setup.js'

/**
 * P5-T28 — the shared bulk seeder behind `payroll-run-456.perf.ts`,
 * `payroll-run-all.perf.ts` and `settlement-assembly-456.perf.ts`.
 *
 * THE SHAPE IS SET-ORIENTED, ON PURPOSE. `seedPayrollMonthFixture` (`p5/month.ts:142`)
 * builds one person per call and runs the classification runner per person; 456 calls of
 * it would measure the fixture, not the payroll run. This file follows the landed perf
 * precedent (`p2/perf-shutdown-456.ts:39`, `seed-attendance.ts:71`): every table is
 * written in ONE statement over `unnest`, and the department is classified ONCE through
 * the real phase-4 runner (`scope: 'department'`).
 *
 * WHAT IT OWNS. The rule layer (`seedPayrollRuleLayer`) is seeded first, so every rule of
 * `RULE_KINDS` resolves and tax brackets / SS bounds exist; `ss_enrolled` stays at its
 * schema default (false) so the run's person-level pass exercises tax and EOS without
 * inventing SS pots a perf budget has no subject for. Persons, contracts, pattern
 * assignments and attendance records are the SUBJECTS; `day_classification` is phase 4's
 * outcome, never hand-written.
 *
 * THE ATTENDANCE MIX. Contracts cycle through the three attendance types the payroll run
 * prices with a real evaluator — `شهري` (monthly), `شفتات` (shifts) and `يوميات`
 * (daily_wage); `مقطوع` is left out because its system rule ships `amount = 0`. A
 * شهري/شفتات contract carries `pay_rate_kind = 'monthly'`, a يوميات one `'daily'` (the
 * `daily_wage` default `rate_source = personal_flat_day` reads `pay_rate` as a day rate).
 */

/** The budget month (PRD §7.1 / gate.md §4: May 2026, the Eid month the PRD names). */
export const PERF_PAYROLL_PERIOD = '2026-05'

/** Friday is the weekend in the customer's calendar (p2's `weekdayMonth` default). */
const REST_WEEKDAYS = [5] as const

/** The three priced attendance types, in the order contracts cycle through them. */
const PRICED_TYPES: readonly AttendanceType[] = ['شهري', 'شفتات', 'يوميات']

const MONTH_CTX: WriteContext = {
  actorId: 'p5-perf-seed',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-perf-seed',
}

export type PayrollPerfCohort = {
  legalEntityId: string
  siteId: string
  departmentIds: string[]
  personIds: string[]
  contractIds: string[]
  /** `contractId → personId`, for the settlement harness. */
  contractPerson: Map<string, string>
  period: string
  classificationRunIds: string[]
}

export type SeedPayrollPerfMonthOptions = {
  headcount: number
  /** Default 1. Each extra department gets its own contracts and its own run. */
  departmentCount?: number
  period?: string
  /** An id prefix unique to the calling spec file. */
  prefix: string
}

export type SeedPayrollPerfCycleOptions = {
  headcount: number
  periodStart?: string
  periodEnd?: string
  prefix: string
}

export type PayrollPerfCycleCohort = PayrollPerfCohort & { cycleId: string }

function pad(value: number, width: number): string {
  return String(value).padStart(width, '0')
}

/** A fixed ID the seeder owns; a second call with the same prefix reuses the row. */
function id(prefix: string, kind: string, index: number): string {
  return `${prefix}${kind}${pad(index, 8)}`
}

/** `yyyy-MM` arithmetic on the month prefix only (no Date, no timezone traps). */
function monthIndex(period: string): number {
  const [year, month] = period.split('-').map(Number)
  return year! * 12 + (month! - 1)
}

function addMonths(period: string, delta: number): string {
  const total = monthIndex(period) + delta
  const year = Math.floor(total / 12)
  const month = (total % 12) + 1
  return `${year}-${pad(month, 2)}`
}

/** Every work/rest/public-holiday day of a month, Friday rest, 8 h work days. */
function monthSpec(period: string, shiftTypeId: string): DaySpec[] {
  return weekdayMonth(period, { hours: 8, restWeekdays: REST_WEEKDAYS, shiftTypeId })
}

/**
 * One authored pattern per priced attendance type, covering the months named by
 * `[fromMonth, toMonth]`. All types share the same Sat–Thu shape, so one
 * `seedAttendanceMonthFixture` call per month covers the whole cohort.
 */
async function seedPatterns(
  prefix: string,
  org: OrgFixture,
  fromMonth: string,
  toMonth: string,
): Promise<Map<AttendanceType, string>> {
  const shifts = await seedShiftTypesFixture()
  const patterns = new Map<AttendanceType, string>()
  for (const [index, type] of PRICED_TYPES.entries()) {
    const days: DaySpec[] = []
    let cursor = fromMonth
    while (cursor <= toMonth) {
      days.push(...monthSpec(cursor, shifts.officeId))
      cursor = addMonths(cursor, 1)
    }
    const pattern = await seedPatternFixture({
      id: id(`${prefix}PTRN`, `M${index}`, monthIndex(fromMonth) + index),
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      code: `${prefix}-P${index}`,
      nameAr: `نمط الأداء ${index}`,
      periodStart: `${fromMonth}-01`,
      periodEnd: `${toMonth}-${pad(daysInMonth(toMonth), 2)}`,
      days,
    })
    patterns.set(type, pattern.id)
  }
  return patterns
}

/** The non-Friday days of `period` inside `[from, to]`, as day numbers. */
function attendanceDays(period: string, shiftTypeId: string, from?: string, to?: string): number[] {
  return monthSpec(period, shiftTypeId)
    .filter((day) => day.day_kind === 'work')
    .filter((day) => from === undefined || day.date >= from)
    .filter((day) => to === undefined || day.date <= to)
    .map((day) => Number(day.date.slice(8, 10)))
}

/** The department rows beyond `seedOrgFixture`'s own `openDepartmentId`, added in one pass. */
async function ensureDepartments(org: OrgFixture, count: number, prefix: string): Promise<string[]> {
  const ids = [org.openDepartmentId]
  if (count <= 1) return ids
  const extraIds: string[] = []
  const codes: string[] = []
  const names: string[] = []
  for (let d = 1; d < count; d += 1) {
    extraIds.push(id(prefix, 'DEPT', d))
    codes.push(`${prefix}-D${d}`)
    names.push(`قسم قياس الأداء ${d}`)
  }
  await ownerPool().query(
    `INSERT INTO department (id, legal_entity_id, site_id, series_id, name_ar, opened_on, created_by)
     SELECT d.id, $4, $3, d.series_id, d.name_ar, '2025-01-01'::date, 'p5-perf'
       FROM unnest($1::text[], $2::text[], $5::text[]) AS d(id, series_id, name_ar)
     ON CONFLICT (id) DO NOTHING`,
    [extraIds, codes, org.siteId, org.legalEntityId, names],
  )
  ids.push(...extraIds)
  return ids
}

type ContractPlan = {
  personIds: string[]
  contractIds: string[]
  assignmentIds: string[]
  jobNumbers: string[]
  types: AttendanceType[]
  rateKinds: string[]
  rates: string[]
  departments: string[]
  patterns: string[]
}

/**
 * The ids and per-contract columns for `headcount` contracts, cycling the three priced
 * attendance types and round-robining the departments.
 */
function planContracts(
  prefix: string,
  headcount: number,
  departmentIds: string[],
  patterns: Map<AttendanceType, string>,
  jobNumberBase: number,
  types: readonly AttendanceType[] = PRICED_TYPES,
): ContractPlan {
  const plan: ContractPlan = {
    personIds: [],
    contractIds: [],
    assignmentIds: [],
    jobNumbers: [],
    types: [],
    rateKinds: [],
    rates: [],
    departments: [],
    patterns: [],
  }
  for (let i = 0; i < headcount; i += 1) {
    const type = types[i % types.length]!
    plan.personIds.push(id(prefix, 'PRSN', i))
    plan.contractIds.push(id(prefix, 'EMPC', i))
    plan.assignmentIds.push(id(prefix, 'ASGN', i))
    plan.jobNumbers.push(String(jobNumberBase + i))
    plan.types.push(type)
    plan.rateKinds.push(type === 'يوميات' ? 'daily' : 'monthly')
    plan.rates.push(type === 'يوميات' ? '14.0000' : '600.0000')
    plan.departments.push(departmentIds[i % departmentIds.length]!)
    plan.patterns.push(patterns.get(type)!)
  }
  return plan
}

/** Persons, contracts and pattern assignments, each in ONE statement over `unnest`. */
async function insertPlan(plan: ContractPlan, org: OrgFixture, jobTitleId: string): Promise<void> {
  await ownerPool().query(
    `INSERT INTO person (id, master_job_number, name_ar, status, hire_date, created_by)
     SELECT p.id, p.job_no, 'عامل قياس الأداء ' || p.job_no, 'active', '2025-01-01'::date, 'p5-perf'
       FROM unnest($1::text[], $2::text[]) AS p(id, job_no)
     ON CONFLICT (id) DO NOTHING`,
    [plan.personIds, plan.jobNumbers],
  )

  await ownerPool().query(
    `INSERT INTO employment_contract
       (id, person_id, site_id, department_id, job_title_id, attendance_type, effective_from,
        pay_rate_kind, pay_rate, created_by)
     SELECT c.id, c.person_id, $3, c.department_id, $4, c.attendance_type, '2025-01-01'::date,
            c.pay_rate_kind, c.pay_rate::numeric, 'p5-perf'
       FROM unnest($1::text[], $2::text[], $5::text[], $6::text[], $7::text[], $8::text[], $9::text[])
              AS c(id, person_id, department_id, attendance_type, pay_rate_kind, pay_rate, pattern_id)`,
    [
      plan.contractIds,
      plan.personIds,
      org.siteId,
      jobTitleId,
      plan.departments,
      plan.types,
      plan.rateKinds,
      plan.rates,
      plan.patterns,
    ],
  )

  await ownerPool().query(
    `INSERT INTO pattern_assignment
       (id, person_id, employment_contract_id, department_id, roster_pattern_id, valid_from,
        valid_to, reason, created_by)
     SELECT a.id, a.person_id, a.contract_id, a.department_id, a.pattern_id, '2025-01-01'::date,
            NULL, 'قياس الأداء', 'p5-perf'
       FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[])
              AS a(id, person_id, contract_id, department_id, pattern_id)
     ON CONFLICT (id) DO NOTHING`,
    [plan.assignmentIds, plan.personIds, plan.contractIds, plan.departments, plan.patterns],
  )
}

/**
 * `headcount` contracts in `departmentCount` departments, each with a live contract, a
 * pattern assignment and a month of attendance, then ONE classification run per department.
 */
export async function seedPayrollPerfMonth(
  options: SeedPayrollPerfMonthOptions,
): Promise<PayrollPerfCohort> {
  const period = options.period ?? PERF_PAYROLL_PERIOD
  const departmentCount = options.departmentCount ?? 1
  await seedPayrollRuleLayer()
  const org = await seedOrgFixture()
  const shifts = await seedShiftTypesFixture()
  const lookups = await seedLookupsFixture()
  const patterns = await seedPatterns(options.prefix, org, period, period)
  const departmentIds = await ensureDepartments(org, departmentCount, options.prefix)
  const plan = planContracts(options.prefix, options.headcount, departmentIds, patterns, 910_000)

  await insertPlan(plan, org, lookups.jobTitleIds[0]!)

  const days = attendanceDays(period, shifts.officeId)
  const { recordCount } = await seedAttendanceMonthFixture({
    contractIds: plan.contractIds,
    period,
    secondsPerDay: 8 * 3600,
    days,
  })
  if (recordCount !== plan.contractIds.length * days.length) {
    throw new Error(
      `seedPayrollPerfMonth: seeded ${recordCount} attendance records, expected ` +
        `${plan.contractIds.length * days.length}`,
    )
  }

  const runner = createClassificationRunner()
  const classificationRunIds: string[] = []
  for (const departmentId of departmentIds) {
    const { run_id } = await runner.run({ scope: 'department', ref: departmentId, period }, MONTH_CTX)
    classificationRunIds.push(run_id)
  }

  const contractPerson = new Map(plan.contractIds.map((contractId, index) => [contractId, plan.personIds[index]!]))
  return {
    legalEntityId: org.legalEntityId,
    siteId: org.siteId,
    departmentIds,
    personIds: plan.personIds,
    contractIds: plan.contractIds,
    contractPerson,
    period,
    classificationRunIds,
  }
}

/**
 * A free-date cycle of `headcount` participants spanning TWO calendar-month halves
 * (PD-399), with attendance in both halves and the department classified for each month.
 * The run prices the cycle; the settlement harness assembles and settles every participant.
 */
export async function seedPayrollPerfCycle(
  options: SeedPayrollPerfCycleOptions,
): Promise<PayrollPerfCycleCohort> {
  const periodStart = options.periodStart ?? '2026-04-15'
  const periodEnd = options.periodEnd ?? '2026-05-16'
  const startMonth = periodStart.slice(0, 7)
  const endMonth = periodEnd.slice(0, 7)
  await seedPayrollRuleLayer()
  const org = await seedOrgFixture()
  const shifts = await seedShiftTypesFixture()
  const lookups = await seedLookupsFixture()
  const patterns = await seedPatterns(options.prefix, org, startMonth, endMonth)
  // PD-399 / spec §5: a free-date cycle's cohort is يوميات (the shutdown's own shape).
  // A شهري contract would carry a HALF-month `calendar_days` into `rest_entitlement`,
  // whose CHECK requires a whole month — the half window is not the monthly rest subject.
  const plan = planContracts(options.prefix, options.headcount, [org.openDepartmentId], patterns, 920_000, ['يوميات'])

  await insertPlan(plan, org, lookups.jobTitleIds[0]!)

  const firstDays = attendanceDays(startMonth, shifts.officeId, periodStart)
  const secondDays =
    endMonth === startMonth ? [] : attendanceDays(endMonth, shifts.officeId, undefined, periodEnd)
  await seedAttendanceMonthFixture({ contractIds: plan.contractIds, period: startMonth, secondsPerDay: 8 * 3600, days: firstDays })
  if (secondDays.length > 0) {
    await seedAttendanceMonthFixture({ contractIds: plan.contractIds, period: endMonth, secondsPerDay: 8 * 3600, days: secondDays })
  }

  const runner = createClassificationRunner()
  const classificationRunIds: string[] = []
  for (const month of new Set([startMonth, endMonth])) {
    const { run_id } = await runner.run(
      { scope: 'department', ref: org.openDepartmentId, period: month },
      MONTH_CTX,
    )
    classificationRunIds.push(run_id)
  }

  const seeded = await seedPayCycleFixture({
    kind: 'free_date',
    periodStart,
    periodEnd,
    endMode: 'planned_editable',
    status: 'open',
    participants: plan.contractIds.map((contractId, index) => ({
      contractId,
      personId: plan.personIds[index]!,
      routing: 'direct' as const,
      personalDailyRate: null,
    })),
  })

  const contractPerson = new Map(plan.contractIds.map((contractId, index) => [contractId, plan.personIds[index]!]))
  return {
    legalEntityId: org.legalEntityId,
    siteId: org.siteId,
    departmentIds: [org.openDepartmentId],
    personIds: plan.personIds,
    contractIds: plan.contractIds,
    contractPerson,
    period: startMonth,
    classificationRunIds,
    cycleId: seeded.id,
  }
}
