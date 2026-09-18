import {
  Dec,
  NoRuleResolves,
  PAY_MODEL_CODES,
  type DecimalValue,
  type PayModelCode,
  type TargetingSubject,
} from '@tajwal/contracts'
import { createResolver } from '../../../kernel/rules/index.js'
import { appPool } from '../../../platform/db/pool.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import { loadContract } from '../allowances/support.js'
import { line, parseParameters, scale20 } from '../templates/pay-model/common.js'
import type { EvaluatedLine, LeavePayCalculator, LeavePayPassContext } from '../index.js'

/**
 * Leave pay = the day's roster hours × the basic hourly × the tier percentage
 * (BR-10b, spec §2.7, PRD §5.5.4).
 *
 * ONE line per request-period: `quantity_seconds` is the Σ roster seconds of the PAID
 * days, `unit_rate` the hourly, `exact_amount` the Σ at full precision. There is NO
 * truncation here — `line-builder.ts` owns INV-6's only site, and the run persists what
 * this returns (PD-363).
 *
 * THE HOURLY. The denominator is the pricer's basic denominator: `monthly` divides by
 * `nominal_day_hours × calendar_days` (8 × 31 = 248 ⇒ a day is `salary/31`), `shifts`
 * divides by المطلوب (12 h at 168 ⇒ `salary/14`), daily-wage prices the model's own hour per
 * its `rate_source` (PD-393, FIX-07). When a
 * pattern demands MORE than the nominal (a 16 h day on a 30-day month: 256 > 240) the
 * nominal is the wrong model (PRD §5.5.4's `roster_exceeds_nominal`), so المطلوب is the
 * denominator — exactly the `max(nominal, المطلوب)` the pricer's helper reaches.
 *
 * `basic_hourly_on` is PRIVATE to `templates/premiums.ts` (not exported), so the
 * denominator is reconstructed here from the pricer's own parameter schemas and its
 * public `parseParameters`; the formula itself is the one the basic line uses.
 *
 * TWO FORMS (PD-363/PD-377). The run hands `pass` — the pay model, the policy, the
 * roster per date and المطلوب it already read from its snapshot — and the line is priced
 * over the days inside the priced window. The unit form (the F-cases, the P-7 preview)
 * resolves `pay_model` and `leave_policy` through the kernel resolver over the
 * CONTRACT's own targeting subject: the pay model is the resolved rule's code (PD-384),
 * never a mapping from the attendance type.
 */

type RequestRow = {
  id: string
  person_id: string
  employment_contract_id: string
  leave_type_id: string
  from_date: string
  to_date: string
  days: string
  status: string
  tier_applied: Array<Record<string, unknown>> | null
}

type TypeRow = {
  id: string
  code: string
  annual_entitlement_days: string
  direct_grant: boolean
}

type DayRoster = { rosterSeconds: number; requiredSeconds: number }

function monthOf(date: string): { start: string; end: string; calendarDays: number } {
  const [year, month] = date.split('-').map(Number)
  if (!year || !month) throw new Error(`leave pay: ${date} is not a yyyy-MM-dd date`)
  const calendarDays = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return {
    start: `${date.slice(0, 7)}-01`,
    end: `${date.slice(0, 7)}-${String(calendarDays).padStart(2, '0')}`,
    calendarDays,
  }
}

async function loadRoster(contractId: string, from: string, to: string): Promise<Map<string, DayRoster>> {
  const { rows } = await appPool().query<{
    date: string
    roster_seconds: number | null
    required_seconds: number | null
  }>(
    `SELECT date::text AS date, roster_seconds, required_seconds
       FROM rostering_day(ARRAY[$1]::text[], $2::date, $3::date)`,
    [contractId, from, to],
  )
  const map = new Map<string, DayRoster>()
  for (const row of rows) {
    map.set(row.date, {
      rosterSeconds: row.roster_seconds ?? 0,
      requiredSeconds: row.required_seconds ?? 0,
    })
  }
  return map
}

/** The month's المطلوب in integer seconds (PH-exclusive; `rostering_day` owns the walk). */
async function monthRequiredSeconds(contractId: string, date: string): Promise<number> {
  const month = monthOf(date)
  const roster = await loadRoster(contractId, month.start, month.end)
  let required = 0
  for (const day of roster.values()) required += day.requiredSeconds
  return required
}

/** The contract's targeting subject on `date` — the same projection the run's inputs use. */
function subjectOf(
  contract: NonNullable<Awaited<ReturnType<typeof loadContract>>>,
  date: string,
): TargetingSubject {
  return {
    legal_entity: contract.legalEntityCode,
    site: contract.siteId,
    department: contract.departmentId ?? undefined,
    contract_type: contract.contractTypeId ?? undefined,
    attendance_type: contract.attendanceType,
    job_title: contract.jobTitleId,
    grade: contract.gradeId ?? undefined,
    person_id: contract.personId,
    tags: [],
    date,
  }
}

/** The unit form's pay model: the resolved rule's template code and parameters (PD-384). */
async function resolvePayModel(
  subject: TargetingSubject,
  date: string,
): Promise<{ code: PayModelCode; parameters: Record<string, unknown> }> {
  const resolution = await createResolver().resolve('pay_model', subject, date)
  const code = resolution.step.templateCode
  if (!code || !(PAY_MODEL_CODES as readonly string[]).includes(code)) {
    throw new NoRuleResolves({ kind: 'pay_model', subject })
  }
  return { code: code as PayModelCode, parameters: resolution.parameters }
}

async function resolveLeavePolicy(
  subject: TargetingSubject,
  date: string,
): Promise<{ ruleId: string | null; parameters: Record<string, unknown> }> {
  try {
    const resolution = await createResolver().resolve('leave_policy', subject, date)
    return { ruleId: resolution.rule.id, parameters: resolution.parameters }
  } catch (error) {
    if (error instanceof NoRuleResolves) return { ruleId: null, parameters: {} }
    throw error
  }
}

/** The type's own unconditional ladder — the fallback when no rule declares a pct. */
async function typeTierPct(leaveTypeId: string, dayIndex: number): Promise<string | null> {
  const { rows } = await appPool().query<{ pay_percentage: string }>(
    `SELECT pay_percentage::text AS pay_percentage
       FROM leave_tier
      WHERE leave_type_id = $1 AND condition_kind = 'none' AND archived_at IS NULL
        AND from_day <= $2 AND (to_day IS NULL OR to_day >= $2)
      ORDER BY sequence
      LIMIT 1`,
    [leaveTypeId, dayIndex],
  )
  return rows[0]?.pay_percentage ?? null
}

type SickTier = { from_day: number; to_day: number | null; pay_percentage: string }

function sickTierPct(parameters: Record<string, unknown>, dayIndex: number): string | null {
  const tiers = parameters['sick_tiers']
  if (!Array.isArray(tiers)) return null
  const declared = tiers as SickTier[]
  const tier = declared.find(
    (candidate) => dayIndex >= candidate.from_day && (candidate.to_day === null || dayIndex <= candidate.to_day),
  )
  return tier?.pay_percentage ?? null
}

/**
 * The percentage for day `index` (1-based). A decided request carries `tier_applied`
 * (written by `decide()`); a directly-seeded approved request does not, so the schedule
 * is resolved from the `leave_policy` rule (Tadamon's 50 % profile) or the type's own
 * ladder.
 */
async function tierPctFor(
  request: RequestRow,
  type: TypeRow,
  policy: { parameters: Record<string, unknown> },
  index: number,
): Promise<string> {
  const applied = request.tier_applied
  if (Array.isArray(applied) && applied.length >= index) {
    const entry = applied[index - 1]
    if (entry && typeof entry['pct'] === 'string') return entry['pct']
    if (entry && typeof entry['pay_percentage'] === 'string') return entry['pay_percentage']
  }
  if (type.code.toLowerCase() === 'sick') {
    const fromRule = sickTierPct(policy.parameters, index)
    if (fromRule !== null) return fromRule
  }
  return (await typeTierPct(type.id, index)) ?? '100.00'
}

export function createLeavePayCalculator(): LeavePayCalculator {
  return {
    async compute(
      input: { leaveRequestId: string; employmentContractId: string; pass?: LeavePayPassContext },
      _ctx: WriteContext,
    ): Promise<EvaluatedLine[]> {
      const { rows: requestRows } = await appPool().query<RequestRow>(
        `SELECT id, person_id, employment_contract_id, leave_type_id, from_date::text AS from_date,
                to_date::text AS to_date, days::text AS days, status, tier_applied
           FROM leave_request WHERE id = $1`,
        [input.leaveRequestId],
      )
      const request = requestRows[0]
      if (!request) throw new Error(`leave request ${input.leaveRequestId} does not exist`)
      if (request.status !== 'approved') {
        throw new Error(`leave request ${input.leaveRequestId} is ${request.status}, not approved`)
      }
      if (request.employment_contract_id !== input.employmentContractId) {
        throw new Error(
          `leave request ${input.leaveRequestId} belongs to contract ${request.employment_contract_id}, not ${input.employmentContractId}`,
        )
      }

      const { rows: typeRows } = await appPool().query<TypeRow>(
        `SELECT id, code, annual_entitlement_days::text AS annual_entitlement_days, direct_grant
           FROM leave_type WHERE id = $1`,
        [request.leave_type_id],
      )
      const type = typeRows[0]
      if (!type) throw new Error(`leave type ${request.leave_type_id} does not exist`)

      const contract = await loadContract(appPool(), input.employmentContractId)
      if (!contract) throw new Error(`employment contract ${input.employmentContractId} does not exist`)

      // The values: the run's (PD-363) or the unit form's own reads.
      const month = monthOf(request.from_date)
      const windowStart = input.pass?.periodStart ?? month.start
      const windowEnd = input.pass?.periodEnd ?? month.end
      const calendarDays = input.pass?.calendarDays ?? month.calendarDays
      const payRate = input.pass?.payRate ?? contract.payRate
      const payModel = input.pass
        ? { code: input.pass.templateCode, parameters: input.pass.payModelParameters }
        : await resolvePayModel(subjectOf(contract, windowEnd), windowEnd)
      const policy = input.pass?.leavePolicy ?? (await resolveLeavePolicy(subjectOf(contract, windowEnd), windowEnd))
      const requiredSeconds = input.pass?.requiredSeconds ?? (await monthRequiredSeconds(contract.id, request.from_date))
      const roster = input.pass
        ? new Map(Object.entries(input.pass.rosterSecondsByDate).map(([date, seconds]) => [date, { rosterSeconds: seconds, requiredSeconds: 0 }]))
        : await loadRoster(contract.id, request.from_date, request.to_date)

      const requiredHours = new Dec(requiredSeconds).div(3600)
      const salary = new Dec(payRate)

      // The hourly is `numerator ÷ hourlyDenominator`, kept as a pair so the amount folds
      // ONE division (BR-7/PD-380). For every model but daily-wage the numerator is the salary.
      let numerator: DecimalValue = salary
      let hourlyDenominator: DecimalValue
      if (payModel.code === 'shifts') {
        hourlyDenominator = requiredHours
      } else if (payModel.code === 'daily_wage') {
        // PD-393 «daily-wage ⇒ hours × rate» — the RATE is the pay model's own hour per its
        // `rate_source` (the same arithmetic as `dailyWageBasicHourly`, spec §2.3), never
        // `pay_rate ÷ day_divisor` regardless of source (P5-FIX-07 b: a fixed-site-rate
        // contract is 14 ÷ 8 an hour whatever its pay_rate column holds).
        const parameters = parseParameters<{
          day_divisor: number
          rate_source: 'fixed_site_rate' | 'ratio' | 'personal_hourly' | 'salary_div_days' | 'rate_div_12' | 'personal_flat_day'
          fixed_site_rate: string
          ratio_numerator: string
          ratio_denominator: string
          days_param: number
        }>('daily_wage', payModel.parameters)
        const divisor = new Dec(parameters.day_divisor)
        switch (parameters.rate_source) {
          case 'fixed_site_rate':
            numerator = new Dec(parameters.fixed_site_rate)
            hourlyDenominator = divisor
            break
          case 'ratio':
            numerator = new Dec(parameters.ratio_numerator)
            hourlyDenominator = new Dec(parameters.ratio_denominator)
            break
          case 'personal_hourly':
            hourlyDenominator = new Dec(1)
            break
          case 'salary_div_days':
            hourlyDenominator = new Dec(parameters.days_param).mul(divisor)
            break
          case 'rate_div_12':
            hourlyDenominator = new Dec(12)
            break
          case 'personal_flat_day':
            hourlyDenominator = divisor
            break
        }
      } else if (payModel.code === 'monthly') {
        const parameters = parseParameters<{ denominator_hours_per_day: number }>('monthly', payModel.parameters)
        const nominal = new Dec(parameters.denominator_hours_per_day).mul(calendarDays)
        // PRD §5.5.4: a pattern demanding more than the nominal is the wrong model for
        // the `monthly` denominator — المطلوب is the employee's own hours basis.
        hourlyDenominator = nominal.greaterThan(requiredHours) ? nominal : requiredHours
      } else {
        // all_or_prorate / flat_cycle / lump_sum: the basic hourly is salary over المطلوب
        // (spec §2.3's table) — a lump sum has no hourly and prices no leave line.
        if (payModel.code === 'lump_sum') return []
        hourlyDenominator = requiredHours
      }
      // `unit_rate` is the displayed hourly; the amount folds ONE division over the
      // integer day sum (`Σ seconds × pct`, pct at 2 dp) so an exact day like
      // 12 × 560/168 = 40.0000 never truncates to 39.9999 (BR-7/PD-380).
      const hourly = hourlyDenominator.isZero() ? new Dec(0) : numerator.div(hourlyDenominator)

      const from = new Date(`${request.from_date}T00:00:00Z`).getTime()
      const to = new Date(`${request.to_date}T00:00:00Z`).getTime()

      let weightedSeconds = new Dec(0) // Σ seconds × pct
      let paidSeconds = 0
      let index = 0
      for (let cursor = from; cursor <= to; cursor += 86_400_000) {
        index += 1
        const date = new Date(cursor).toISOString().slice(0, 10)
        // A day outside the priced window belongs to another period's slip (the request
        // may straddle a month); its tier index still advances.
        if (date < windowStart || date > windowEnd) continue
        const seconds = roster.get(date)?.rosterSeconds ?? 0
        const pct = new Dec(await tierPctFor(request, type, policy, index))
        if (!pct.isZero() && seconds > 0 && !hourlyDenominator.isZero()) {
          weightedSeconds = weightedSeconds.add(pct.mul(seconds))
          paidSeconds += seconds
        }
      }
      const exact = hourlyDenominator.isZero()
        ? new Dec(0)
        : weightedSeconds.mul(numerator).div(hourlyDenominator.mul(100).mul(3600))

      return [
        line({
          lineType: 'leave_pay',
          hourClass: 'leave',
          quantitySeconds: paidSeconds,
          unitRate: scale20(hourly),
          exactAmount: exact.toString(),
          ruleId: policy.ruleId,
          leaveTypeId: request.leave_type_id,
        }),
      ]
    },
  }
}
