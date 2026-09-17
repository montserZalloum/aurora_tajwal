import { Decimal } from 'decimal.js'
import {
  ATTR_SCOPE_LEVEL,
  AmbiguousRuleResolution,
  Dec,
  Money,
  NoRuleResolves,
  SCOPE_LEVELS,
  SCOPE_NAME_BY_LEVEL,
  conditionsOf,
  type Condition,
  type DecimalValue,
  type PayModelCode,
  type ResolutionTraceStep,
  type ScopeName,
  type TargetingSubject,
} from '@tajwal/contracts'
import type pg from 'pg'
import { DryRunNotPriceable, createTargetingCompiler, type DryRunEvaluator, type RuleRow } from '../../kernel/rules/index.js'
import { appPool } from '../../platform/db/pool.js'
import { currentTx } from '../../platform/db/tx.js'
import type { WriteContext } from '../../platform/db/repository.js'
import { createPayrollEvaluator } from './evaluator.js'
import type { PayModelEvaluationInput } from './index.js'

/**
 * T06's `DryRunEvaluator` (PD-359, PD-362, PD-363): the phase-0 cohort form re-hosted on
 * the SAME pay-model pricer the contract run uses.
 *
 * It resolves the set's `pay_model` candidates EXACTLY as the retired
 * `kernel/rules/dry-run/monthly-evaluator.ts` did — the scope comparison in the trace's
 * `from`, the ambiguity halt, the parameter merge over template defaults, and the
 * weighted weekly completion ratio. That resolution semantics is phase 0's and the golden
 * spec asserts it, so it is copied, not invented.
 *
 * What changes (PD-373): the trace carries NO `net_payable` step. The line's 4-dp
 * truncation is `line_amount`, INV-6's first site; the second is the settlement's (T13).
 *
 * The money reproduces the phase-0 numbers exactly (576.9230 / 600.0000) because the
 * cohort's weighted rest entitlement is passed to the pricer EXACTLY (as a decimal string
 * of seconds) — computing the displayed 38.4615 and multiplying it back would give the
 * third number 576.9229, which is the defect PRD §4.5 v1.1 (c) names.
 */

/** The request's transaction when there is one (tx.ts), the app pool otherwise. */
function queryable(): Pick<pg.Pool, 'query'> {
  return currentTx() ?? appPool()
}

type Candidate = RuleRow & {
  ruleSetVersion: number
  templateCode: string
  templateVersion: number
  parameterSchema: Record<string, unknown>
}

type CandidateRow = {
  id: string
  rule_set_id: string
  kind: Candidate['kind']
  targeting: RuleRow['targeting']
  priority: number
  scope_level: RuleRow['scopeLevel']
  template_id: string
  parameters: Record<string, unknown>
  notes: string | null
  rule_set_version: number
  template_code: string
  template_version: number
  parameter_schema: Record<string, unknown>
}

async function loadCandidates(ruleSetId: string): Promise<Candidate[]> {
  const { rows } = await queryable().query<CandidateRow>(
    `SELECT r.id, r.rule_set_id, r.kind, r.targeting, r.priority, r.scope_level,
            r.template_id, r.parameters, r.notes,
            s.version          AS rule_set_version,
            t.code             AS template_code,
            t.template_version AS template_version,
            t.parameter_schema AS parameter_schema
       FROM rule r
       JOIN rule_set s      ON s.id = r.rule_set_id
       JOIN rule_template t ON t.id = r.template_id
      WHERE r.rule_set_id = $1
        AND r.kind = 'pay_model'
        AND r.archived_at IS NULL
      ORDER BY r.scope_level DESC, r.priority DESC, r.id ASC`,
    [ruleSetId],
  )
  return rows.map((row) => ({
    id: row.id,
    ruleSetId: row.rule_set_id,
    kind: row.kind,
    targeting: row.targeting,
    priority: row.priority,
    scopeLevel: row.scope_level,
    templateId: row.template_id,
    parameters: row.parameters ?? {},
    notes: row.notes ?? undefined,
    ruleSetVersion: row.rule_set_version,
    templateCode: row.template_code,
    templateVersion: row.template_version,
    parameterSchema: row.parameter_schema ?? {},
  }))
}

/** Guardrail 1: the rule's parameters over its OWN template version's defaults. */
function mergedParameters(winner: Candidate): Record<string, unknown> {
  const schema = winner.parameterSchema as { properties?: Record<string, { default?: unknown }> }
  const defaults = Object.fromEntries(
    Object.entries(schema.properties ?? {})
      .filter(
        ([, definition]) =>
          definition !== null && typeof definition === 'object' && 'default' in definition,
      )
      .map(([name, definition]) => [name, definition.default]),
  )
  return { ...defaults, ...winner.parameters }
}

function subjectValueAt(scope: ScopeName, subject: TargetingSubject): string | undefined {
  switch (scope) {
    case 'client':
      return subject.client
    case 'commercial_contract':
      return subject.commercial_contract
    case 'site':
      return subject.site
    case 'department':
      return subject.department
    case 'period':
      return subject.date
    case 'person':
      return subject.person_id
    default:
      return undefined
  }
}

function renderValue(value: Condition['value']): string {
  if (Array.isArray(value)) return value.map(String).join(',')
  if (value !== null && typeof value === 'object') {
    const range = value as { from: string; to: string | null }
    return `${range.from}..${range.to ?? 'open'}`
  }
  return String(value)
}

function ruleValueAt(rule: Candidate): string | undefined {
  const condition = conditionsOf(rule.targeting).find(
    (c) => ATTR_SCOPE_LEVEL[c.attr] === rule.scopeLevel,
  )
  return condition ? renderValue(condition.value) : undefined
}

function scopeRef(rule: Candidate, subject: TargetingSubject): string {
  if (rule.scopeLevel === SCOPE_LEVELS.system) return 'scope=system'
  const scope = SCOPE_NAME_BY_LEVEL[rule.scopeLevel]
  const value = subjectValueAt(scope, subject) ?? ruleValueAt(rule)
  return value === undefined ? `scope=${scope}` : `scope=${scope}(${value})`
}

const PERIOD_FORMAT = /^(\d{4})-(\d{2})$/

function calendarDaysOf(period: string): number {
  const match = PERIOD_FORMAT.exec(period)
  const month = match ? Number(match[2]) : Number.NaN
  if (!match || month < 1 || month > 12) {
    throw new RangeError(`pay_model.monthly: ${JSON.stringify(period)} is not a period (yyyy-MM)`)
  }
  return new Date(Date.UTC(Number(match[1]), month, 0)).getUTCDate()
}

function decimalParam(value: unknown, name: string): DecimalValue {
  if (typeof value === 'string') return Money.of(value).value
  if (typeof value === 'number' && Number.isInteger(value)) return new Dec(value)
  throw new TypeError(
    `pay_model.monthly: parameter ${name} must be an exact decimal string, not ${JSON.stringify(value)}`,
  )
}

function countParam(value: unknown, name: string): number {
  if (typeof value === 'number' && Number.isInteger(value)) return value
  if (typeof value === 'string' && /^-?\d+$/.test(value)) return Number(value)
  throw new TypeError(
    `pay_model.monthly: parameter ${name} must be an integer count, not ${JSON.stringify(value)}`,
  )
}

type Week = { worked: number; available: number }

function weeksParam(value: unknown): Week[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) {
    throw new TypeError('pay_model.monthly: parameter weeks must be a list of {worked, available}')
  }
  return value.map((week) => {
    const w = week as Partial<Week>
    if (!Number.isInteger(w.worked) || !Number.isInteger(w.available)) {
      throw new TypeError(
        `pay_model.monthly: weeks entries must be integer {worked, available}, not ${JSON.stringify(week)}`,
      )
    }
    return { worked: w.worked as number, available: w.available as number }
  })
}

function stated4(dec: DecimalValue): string {
  const rendered = dec.toString()
  const dot = rendered.indexOf('.')
  const int = dot === -1 ? rendered : rendered.slice(0, dot)
  const frac = dot === -1 ? '' : rendered.slice(dot + 1)
  if (frac.length > 4) {
    throw new RangeError(`pay_model.monthly: ${rendered} carries more than four decimals`)
  }
  return `${int}.${frac.padEnd(4, '0')}`
}

/** Display formatting of a duration (not a declared money truncation). */
function hoursForScreen(dec: DecimalValue): string {
  const rendered = dec.toDecimalPlaces(4, Decimal.ROUND_DOWN).toString()
  const dot = rendered.indexOf('.')
  const int = dot === -1 ? rendered : rendered.slice(0, dot)
  const frac = dot === -1 ? '' : rendered.slice(dot + 1)
  return `${int}.${frac.padEnd(4, '0')}`
}

function minimal(dec: DecimalValue): string {
  return dec.toString()
}

/** An exact decimal count of seconds as a JS number; counts are far below 2^53. */
function secondsCount(seconds: DecimalValue): number {
  return Number(seconds.toString())
}

const DRY_RUN_CTX: WriteContext = {
  actorId: 'dry-run',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'dry-run-evaluator',
}

export function createPayrollDryRunEvaluator(): DryRunEvaluator {
  const compiler = createTargetingCompiler()
  const evaluator = createPayrollEvaluator()
  const candidatesBySet = new Map<string, Promise<Candidate[]>>()
  const candidatesOf = (ruleSetId: string): Promise<Candidate[]> => {
    let candidates = candidatesBySet.get(ruleSetId)
    if (!candidates) {
      candidates = loadCandidates(ruleSetId)
      candidatesBySet.set(ruleSetId, candidates)
    }
    return candidates
  }

  return {
    async evaluate(
      ruleSetId: string,
      subject: TargetingSubject,
      period: string,
    ): Promise<{ amount: Money; steps: ResolutionTraceStep[] }> {
      const candidates = (await candidatesOf(ruleSetId)).filter((rule) =>
        compiler.matches(rule.targeting, subject),
      )
      const winner = candidates[0]
      if (!winner) throw new NoRuleResolves({ kind: 'pay_model', subject })
      const runnerUp = candidates[1]
      if (
        runnerUp &&
        runnerUp.scopeLevel === winner.scopeLevel &&
        runnerUp.priority === winner.priority
      ) {
        throw new AmbiguousRuleResolution({
          kind: 'pay_model',
          subject,
          rules: [winner.id, runnerUp.id],
        })
      }

      const from = runnerUp
        ? `${scopeRef(winner, subject)} > ${scopeRef(runnerUp, subject)}`
        : scopeRef(winner, subject)

      // PD-385: the cohort form carries a `salary` parameter and nothing else a pay model
      // reads; every other code prices from the CONTRACT (rate, المطلوب, the participation
      // rate) and cannot be dry-run per cohort. Skipped by name, never a zero delta.
      if (winner.templateCode !== 'monthly') {
        throw new DryRunNotPriceable(
          `pay_model.${winner.templateCode} (rule ${winner.id}) reads the contract rate — the ` +
            'cohort form cannot price it; compare payroll runs (GET /payroll/runs/{a}/diff/{b})',
        )
      }

      const payModelStep: ResolutionTraceStep = {
        kind: 'pay_model',
        label: 'pay_model',
        from,
        ruleId: winner.id,
        ruleSetVersion: winner.ruleSetVersion,
        templateCode: winner.templateCode,
        templateVersion: winner.templateVersion,
      }
      const overrideStep: ResolutionTraceStep = {
        kind: 'override',
        label: 'override',
        value: 'false',
        from: 'no override applied — none proposed for this subject and period',
      }

      const parameters = mergedParameters(winner)
      const calendarDays = calendarDaysOf(period)

      if (parameters.enabled === false) {
        const zero = Money.zero()
        return {
          amount: zero,
          steps: [
            payModelStep,
            {
              kind: 'formula',
              label: 'formula',
              expr: 'disabled (enabled = false)',
              value: zero.toString(),
              from: 'the winning rule is switched off (enabled = false)',
              unit: 'money',
            },
            {
              kind: 'rounding',
              label: 'line_amount',
              value: zero.toString(),
              from: 'nothing to truncate — the template is disabled',
              unit: 'money',
            },
            overrideStep,
          ],
        }
      }

      const salary = decimalParam(parameters.salary, 'salary')
      const hoursPerDay = countParam(parameters.denominator_hours_per_day, 'denominator_hours_per_day')
      const denominator = new Dec(hoursPerDay).mul(calendarDays)
      if (denominator.isZero()) {
        throw new RangeError('pay_model.monthly: denominator_hours_per_day × calendar_days is zero')
      }

      const employedDays =
        parameters.employed_days === undefined
          ? calendarDays
          : countParam(parameters.employed_days, 'employed_days')
      const rosterHours =
        parameters.roster_hours === undefined
          ? denominator
          : decimalParam(parameters.roster_hours, 'roster_hours')
      const basicHours =
        parameters.basic_hours === undefined
          ? denominator
          : decimalParam(parameters.basic_hours, 'basic_hours')
      const holidayAllowance =
        parameters.holiday_allowance === undefined
          ? new Dec(0)
          : decimalParam(parameters.holiday_allowance, 'holiday_allowance')
      const authorisedOvertime =
        parameters.authorised_overtime_hours === undefined
          ? new Dec(0)
          : decimalParam(parameters.authorised_overtime_hours, 'authorised_overtime_hours')
      const minQualifyingDays =
        parameters.min_qualifying_days === undefined
          ? 0
          : countParam(parameters.min_qualifying_days, 'min_qualifying_days')
      const weeks = weeksParam(parameters.weeks)

      const gap = Dec.max(new Dec(0), denominator.sub(rosterHours))
      let workedSum = 0
      let availableSum = 0
      for (const week of weeks) {
        if (week.worked < minQualifyingDays) continue
        workedSum += week.worked
        availableSum += week.available
      }
      const prorated = availableSum > 0
      const restEntitlement = prorated
        ? gap.mul(workedSum).div(availableSum)
        : new Dec(0)
      const ratioForScreen = prorated
        ? new Dec(workedSum).div(availableSum).toDecimalPlaces(6, Decimal.ROUND_DOWN).toString()
        : '0'

      const basicSeconds = secondsCount(basicHours.mul(3600))
      const input: PayModelEvaluationInput = {
        employmentContractId: `rule:${winner.id}`,
        personId: subject.person_id ?? 'cohort',
        periodRef: period,
        calendarDays,
        employedDays,
        attendanceType: 'شهري',
        payRateKind: 'monthly',
        payRate: String(parameters.salary),
        personalDailyRate: null,
        basicSeconds,
        authorisedOvertimeSeconds: 0,
        unauthorisedOvertimeSeconds: 0,
        restDaySeconds: 0,
        holidaySeconds: 0,
        phAllowanceSeconds: 0,
        requiredSeconds: 0,
        rosterSeconds: secondsCount(rosterHours.mul(3600)),
        restEntitlementSeconds: secondsCount(restEntitlement.mul(3600)),
        holidayAllowanceSeconds: secondsCount(holidayAllowance.mul(3600)),
        // PD-380: the rational form the monthly pricer folds into its one division.
        restEntitlementRational: prorated
          ? { gapSeconds: secondsCount(gap.mul(3600)), workedSum, availableSum }
          : null,
        templateCode: winner.templateCode as PayModelCode,
        parameters,
        ruleId: winner.id,
        ruleSetId,
        ruleSetVersion: winner.ruleSetVersion,
        otRuleParameters: null,
        restDayMultiplier: null,
        phMultiplier: null,
        authorisationGateOff: false,
        overtimeSeconds: 0,
        actualSeconds: basicSeconds,
        fingerprintExempt: false,
        resolutionFrom: from,
        restEntitlementDetail: null,
      }

      const { lines } = await evaluator.evaluate(input, DRY_RUN_CTX)
      const basicLine = lines.find((entry) => entry.lineType === 'basic')
      const lineAmount = basicLine?.amount ?? '0.0000'
      const amount = Money.of(lineAmount, 4)

      // P0 provenance: the winning rule carries the inputs (phase 1: the contract).
      const source = `rule ${winner.id} parameters`
      const restTerm = prorated ? `${minimal(gap)} × ${workedSum}/${availableSum}` : '0'
      const expr =
        `${minimal(salary)} ÷ (${hoursPerDay} × ${calendarDays}) × ` +
        `(${minimal(basicHours)} + ${restTerm} + ${minimal(holidayAllowance)})`

      const steps: ResolutionTraceStep[] = [
        payModelStep,
        {
          kind: 'parameter',
          label: 'calendar_days',
          value: String(calendarDays),
          from: 'computed(period)',
        },
        {
          kind: 'parameter',
          label: 'employed_days',
          value: String(employedDays),
          from: source,
        },
        {
          kind: 'parameter',
          label: 'salary',
          value: stated4(salary),
          from: source,
          unit: 'money',
        },
        {
          kind: 'input',
          label: 'basic_hours',
          value: stated4(basicHours),
          from: source,
        },
        {
          kind: 'input',
          label: 'rest_entitlement',
          value: hoursForScreen(restEntitlement),
          from: `BR-6a weekly proration: gap ${minimal(gap)}h × ratio ${ratioForScreen}`,
        },
        {
          kind: 'input',
          label: 'holiday_allowance',
          value: stated4(holidayAllowance),
          from:
            "BR-8 + FR-FRI-11: this contract's holiday calendar recognises no PH inside " +
            'the period. NOT an assertion that the month has none.',
        },
        {
          kind: 'input',
          label: 'authorised_overtime_hours',
          value: stated4(authorisedOvertime),
          from: 'FR-ATT-6: no out-of-roster hours this period',
        },
        {
          kind: 'formula',
          label: 'formula',
          expr,
          value: lineAmount,
          from:
            'pay_model.monthly (spec §2.6): computed at full precision from the ratio, ' +
            'not from the displayed 38.4615 — the line is cut once, at the end',
          unit: 'money',
        },
        {
          kind: 'rounding',
          label: 'line_amount',
          value: lineAmount,
          from: 'INV-6: the line truncates to its NUMERIC(18,4) scale — toward zero, never rounding',
          unit: 'money',
        },
        overrideStep,
      ]

      return { amount, steps }
    },
  }
}
