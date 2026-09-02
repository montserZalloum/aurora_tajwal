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
  truncate,
  type Condition,
  type DecimalValue,
  type ResolutionTraceStep,
  type ScopeName,
  type TargetingSubject,
} from '@tajwal/contracts'
import type pg from 'pg'
import { appPool } from '../../../platform/db/pool.js'
import { currentTx } from '../../../platform/db/tx.js'
import type { DryRunEvaluator, RuleRow } from '../index.js'
import { createCompiler } from '../targeting/compiler.js'

/**
 * The `pay_model.monthly` evaluator (spec §2.6, PRD §4.5) — the only template with
 * an implementation in phase 0.
 *
 *   salary ÷ (8 × calendar_days) × (basic + rest_entitlement + holiday_allowance)
 *
 * THE FOURTH DECIMAL IS THE POINT. `600 ÷ 248 × (200 + 40 × 25/26)` is
 * 576.923076…, and the corpus TRUNCATES: 576.9230, never the rounded 576.9231 and
 * never the 576.9229 a screen-shaped entitlement (38.4615) would give. So the
 * whole amount is computed at full precision as ONE final division —
 *
 *   salary × ((basic + holiday) × Σavailable + gap × Σworked) ÷ (8 × days × Σavailable)
 *
 * — and cut exactly twice through the single truncation function: the line at its
 * NUMERIC(18,4) scale, `net_payable` at 2 dp (INV-6, both call sites declared in
 * this file; the gate counts them). The single-division form is also what makes
 * perfect attendance exact: 600 × 6448 ÷ 6448 terminates at 600.0000, where a
 * truncated `salary ÷ 248` intermediate would return 599.9999 on every full month
 * of every employee forever (BR-7).
 *
 * Where the inputs come from in P0 (spec §2.6): `rest_proration` does not exist
 * until phase 5 and there is no `employment_contract` until phase 1, so the inputs
 * arrive as parameters on the winning `pay_model` rule. `calendar_days` is the one
 * exception: it is COMPUTED from the period, never accepted as an input — a month
 * that does not exist is how the PRD's own v1.0 worked example was wrong (v1.1
 * correction (a)).
 *
 * Resolution mirrors resolver.ts (PRD §4.2) but is scoped to ONE rule set rather
 * than to the set active on a date: the dry run evaluates a draft, and a draft is
 * never active. Ordering, the ambiguity halt, the scope comparison in `from`, and
 * the merge of rule parameters over template defaults are deliberately identical.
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

/**
 * The set's live `pay_model` rules in resolution order (scope, priority; id only to
 * keep the listing deterministic — ties HALT before it selects anything).
 */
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

// ------------------------------------------------------- resolution, as resolver.ts
//
// These four helpers are verbatim the semantics of resolver.ts, duplicated because
// that file resolves over the active set by date and this one resolves over a named
// set by id. If the two ever disagree, the dry run lies about what activation does.

/** Guardrail 1: the rule's parameters over its OWN template version's defaults. */
function mergedParameters(winner: Candidate): Record<string, unknown> {
  const schema = winner.parameterSchema as {
    properties?: Record<string, { default?: unknown }>
  }
  const defaults = Object.fromEntries(
    Object.entries(schema.properties ?? {})
      .filter(([, definition]) => definition !== null && typeof definition === 'object' && 'default' in definition)
      .map(([name, definition]) => [name, definition.default]),
  )
  return { ...defaults, ...winner.parameters }
}

/** The subject's attribute at a scope level — what actually matched, per subject. */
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

/** The value the rule itself declares at its scope level (fallback when the subject has none). */
function ruleValueAt(rule: Candidate): string | undefined {
  const condition = conditionsOf(rule.targeting).find(
    (c) => ATTR_SCOPE_LEVEL[c.attr] === rule.scopeLevel,
  )
  return condition ? renderValue(condition.value) : undefined
}

/** One side of the comparison: `scope=site(Maint)`; the system scope is bare (PRD §4.5). */
function scopeRef(rule: Candidate, subject: TargetingSubject): string {
  if (rule.scopeLevel === SCOPE_LEVELS.system) return 'scope=system'
  const scope = SCOPE_NAME_BY_LEVEL[rule.scopeLevel]
  const value = subjectValueAt(scope, subject) ?? ruleValueAt(rule)
  return value === undefined ? `scope=${scope}` : `scope=${scope}(${value})`
}

// ------------------------------------------------------------- parameter reading

const PERIOD_FORMAT = /^(\d{4})-(\d{2})$/

/**
 * Days in the period's month. COMPUTED, never an input (PRD §4.5 v1.1 (a)); a plain
 * count of days — no amount or duration touches a float here.
 */
function calendarDaysOf(period: string): number {
  const match = PERIOD_FORMAT.exec(period)
  const month = match ? Number(match[2]) : Number.NaN
  if (!match || month < 1 || month > 12) {
    throw new RangeError(`pay_model.monthly: ${JSON.stringify(period)} is not a period (yyyy-MM)`)
  }
  return new Date(Date.UTC(Number(match[1]), month, 0)).getUTCDate()
}

/**
 * An exact decimal parameter: strings pass the Money.of exactness gate (more than
 * four decimals is a caller bug, not a rounding event); integers are exact counts.
 */
function decimalParam(value: unknown, name: string): DecimalValue {
  if (typeof value === 'string') return Money.of(value).value
  if (typeof value === 'number' && Number.isInteger(value)) return new Dec(value)
  throw new TypeError(
    `pay_model.monthly: parameter ${name} must be an exact decimal string, not ${JSON.stringify(value)}`,
  )
}

/** A count parameter: days, hours-per-day, qualifying days. */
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

// --------------------------------------------------------------- display forms

/**
 * A parameter value at its stated 4-dp scale. EXACT, not a truncation: everything
 * here entered through the Money.of gate at ≤ 4 decimals, so padding is all that is
 * ever needed and a fifth decimal throws instead of being quietly cut.
 */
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

/**
 * The rest entitlement AS THE SCREEN SHOWS IT: hours, truncated toward zero at four
 * decimals. This is display formatting of a duration, not a declared money
 * truncation — the line is computed from the full-precision ratio regardless, which
 * is exactly why 576.9230 and not 576.9229 (PRD §4.5 formula note).
 */
function hoursForScreen(dec: DecimalValue): string {
  const rendered = dec.toDecimalPlaces(4, Decimal.ROUND_DOWN).toString()
  const dot = rendered.indexOf('.')
  const int = dot === -1 ? rendered : rendered.slice(0, dot)
  const frac = dot === -1 ? '' : rendered.slice(dot + 1)
  return `${int}.${frac.padEnd(4, '0')}`
}

/** The formula expression renders operands minimally: `600`, not `600.0000` (PRD §4.5). */
function minimal(dec: DecimalValue): string {
  return dec.toString()
}

// ------------------------------------------------------------------ the evaluator

export function createMonthlyPayEvaluator(): DryRunEvaluator {
  const compiler = createCompiler()
  // A dry run evaluates ONE set against the whole population; the set's rules do
  // not change between subjects, so candidates load once per evaluator instance.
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

      // spec §2.3: `from` names WHICH SCOPE won and why — the comparison.
      const from = runnerUp
        ? `${scopeRef(winner, subject)} > ${scopeRef(runnerUp, subject)}`
        : scopeRef(winner, subject)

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

      // A switched-off template resolves but pays nothing; the trace says why
      // rather than computing a number the author turned off.
      if (parameters.enabled === false) {
        const zero = Money.zero()
        const steps: ResolutionTraceStep[] = [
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
          {
            kind: 'rounding',
            label: 'net_payable',
            value: Money.zero(2).toString(),
            from: 'nothing to truncate — the template is disabled',
            unit: 'money',
          },
          overrideStep,
        ]
        return { amount: zero, steps }
      }

      const salary = decimalParam(parameters.salary, 'salary')
      const hoursPerDay = countParam(parameters.denominator_hours_per_day, 'denominator_hours_per_day')
      const denominator = new Dec(hoursPerDay).mul(calendarDays)
      if (denominator.isZero()) {
        throw new RangeError('pay_model.monthly: denominator_hours_per_day × calendar_days is zero')
      }

      // The §2.6 inputs are parameters in P0 (phase 5's rest_proration computes
      // them). Absent inputs mean a month fully worked: basic = the full
      // denominator, no gap, no proration — the salary, exactly.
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

      // BR-6a: the gap between the month's full hours and the PH-INCLUSIVE roster
      // (NOT المطلوب — INV-22), prorated by the weeks the employee actually worked,
      // weighted by available days so an absence costs the same wherever it falls
      // (PRD §4.5 v1.1 correction (b)).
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

      // One division, at full precision, so the line is the exact value cut once —
      // and perfect attendance (basic + rest + holiday = 8 × days) terminates at
      // the salary exactly (BR-7).
      const basicPlusHoliday = basicHours.add(holidayAllowance)
      const amount = prorated
        ? salary
            .mul(basicPlusHoliday.mul(availableSum).add(gap.mul(workedSum)))
            .div(denominator.mul(availableSum))
        : salary.mul(basicPlusHoliday).div(denominator)

      // INV-6: the two declared truncations, both stated as trace steps. The gate
      // in monthly-golden-576-9230.spec.ts counts these two call sites as the only
      // ones in api/src — do not add a third; declare it in the gate first.
      const line = truncate(amount, 4)
      const net = truncate(line, 2)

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
          value: line.toString(),
          from:
            'pay_model.monthly (spec §2.6): computed at full precision from the ratio, ' +
            'not from the displayed 38.4615 — the line is cut once, at the end',
          unit: 'money',
        },
        {
          kind: 'rounding',
          label: 'line_amount',
          value: line.toString(),
          from: 'INV-6: the line truncates to its NUMERIC(18,4) scale — toward zero, never rounding',
          unit: 'money',
        },
        {
          kind: 'rounding',
          label: 'net_payable',
          value: net.toString(),
          from: 'INV-6: net_payable truncates to 2 dp — toward zero, never rounding',
          unit: 'money',
        },
        overrideStep,
      ]
      return { amount: line, steps }
    },
  }
}
