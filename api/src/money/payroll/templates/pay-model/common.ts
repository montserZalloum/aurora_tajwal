import { Dec, Money, payModelParametersFor, type DecimalValue, type PayModelCode } from '@tajwal/contracts'
import type { EvaluatedLine, PayModelEvaluationInput } from '../../index.js'

/**
 * T06's shared pay-model helpers (spec §2.3, §3; PD-355/PD-359/PD-363/PD-364).
 *
 * PURE AND VALUE-TYPED. Every helper here works on `Money`/`Dec` from
 * `@tajwal/contracts` — never a JS number on money or hours (INV-5). Durations are
 * integer seconds; they become `Dec` hours by division inside `Dec` only.
 *
 * The parameter parse is the code's own STRICT schema, run over the rule's merged
 * parameters after dropping keys the schema does not declare. That last clause is
 * deliberate: a pay-model rule's parameter set is the template's, but a phase-0
 * cohort rule (PD-359) also carries the rest-entitlement inputs (`weeks`,
 * `roster_hours`, …) that are NOT parameters of the monthly template — the adapter
 * reads those directly. Parsing the schema's own keys strictly keeps a genuine
 * template-parameter typo loud while not rejecting the rule that carried a cohort.
 */

/** The schema's declared keys, so a cohort rule's extra inputs are not mistaken for parameters. */
export function declaredParameterKeys(code: PayModelCode): ReadonlySet<string> {
  const schema = payModelParametersFor(code) as unknown as { shape?: Record<string, unknown> }
  return new Set(Object.keys(schema.shape ?? {}))
}

/** The rule's parameters parsed by the code's strict schema, defaults filled. */
export function parseParameters<T>(code: PayModelCode, parameters: Record<string, unknown>): T {
  const declared = declaredParameterKeys(code)
  const known: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(parameters)) {
    if (declared.has(key)) known[key] = value
  }
  return payModelParametersFor(code).parse(known) as T
}

/** An exact money decimal from a column string. `Money.of` is the exactness gate. */
export function money(input: PayModelEvaluationInput): DecimalValue {
  return Money.of(input.payRate).value
}

/** Seconds → `Dec` hours, exactly: the only place a duration meets a decimal. */
export function hoursOf(seconds: number): DecimalValue {
  return new Dec(seconds).div(3600)
}

/** A decimal at a stated scale, zero-padded — NUMERIC(40,20)'s display form. */
export function padScale(value: DecimalValue, scale: number): string {
  const rendered = value.toDecimalPlaces(scale, Dec.ROUND_DOWN).toString()
  const negative = rendered.startsWith('-')
  const digits = negative ? rendered.slice(1) : rendered
  const dot = digits.indexOf('.')
  const int = dot === -1 ? digits : digits.slice(0, dot)
  const frac = dot === -1 ? '' : digits.slice(dot + 1)
  return `${negative ? '-' : ''}${int}.${frac.padEnd(scale, '0')}`
}

/** Whole seconds → the decimal the DB stores at NUMERIC(40,20), 20 places, zero-padded. */
export function scale20(value: DecimalValue): string {
  return padScale(value, 20)
}

/** A decimal rendered without trailing zeros — the trace's `expr` operands (PRD §4.5). */
export function minimal(value: DecimalValue): string {
  return value.toString()
}

/** A count/pad-4 display of an exact decimal, used by the phase-0-style traces. */
export function stated4(value: DecimalValue): string {
  const rendered = value.toString()
  const dot = rendered.indexOf('.')
  const int = dot === -1 ? rendered : rendered.slice(0, dot)
  const frac = dot === -1 ? '' : rendered.slice(dot + 1)
  return `${int}.${frac.padEnd(4, '0')}`
}

/** One priced line before its INV-6 truncation (the line builder stamps `sequence`). */
export function line(fields: {
  lineType: string
  hourClass: string | null
  quantitySeconds: number | null
  quantity?: string | null
  unitRate: string | null
  exactAmount: string
  ruleId: string | null
  leaveTypeId?: string | null
  unpaidDays?: string | null
  descriptionAr?: string | null
  leaveRequestId?: string | null
  /** PD-562 — a window-priced line's OWN rule set; absent for every other line. */
  ruleSetId?: string | null
  ruleSetVersion?: number | null
}): EvaluatedLine {
  return {
    lineType: fields.lineType,
    hourClass: fields.hourClass,
    quantitySeconds: fields.quantitySeconds,
    quantity: fields.quantity ?? null,
    unitRate: fields.unitRate,
    exactAmount: fields.exactAmount,
    ruleId: fields.ruleId,
    sequence: 0,
    leaveTypeId: fields.leaveTypeId ?? null,
    unpaidDays: fields.unpaidDays ?? null,
    descriptionAr: fields.descriptionAr ?? null,
    leaveRequestId: fields.leaveRequestId ?? null,
    ruleSetId: fields.ruleSetId ?? null,
    ruleSetVersion: fields.ruleSetVersion ?? null,
  }
}

/** The exact entitled seconds: the cohort form's string wins over the stored integer (PD-359). */
/**
 * The rest entitlement's rational form (PD-380): `{numerator: gap × worked, denominator:
 * available}` in SECONDS, or `{numerator: entitledSeconds, denominator: 1}` when no
 * proration applies. A pricer folds the denominator into its own final division so the
 * identity stays exact (BR-7).
 */
export function entitledRational(input: PayModelEvaluationInput): {
  numerator: DecimalValue
  denominator: DecimalValue
} {
  const r = input.restEntitlementRational
  if (r && r.availableSum > 0) {
    return {
      numerator: new Dec(r.gapSeconds).mul(r.workedSum),
      denominator: new Dec(r.availableSum),
    }
  }
  return { numerator: new Dec(input.restEntitlementSeconds), denominator: new Dec(1) }
}

export function holidayAllowanceSeconds(input: PayModelEvaluationInput): DecimalValue {
  return new Dec(input.holidayAllowanceSeconds)
}
