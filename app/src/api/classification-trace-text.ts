import {
  MIDNIGHT_SPLIT_SOURCE_LABEL_AR,
  OT_COVERAGE_REASON_LABEL_AR,
  OT_POLICY_MODE_LABEL_AR,
  ROSTER_DAY_KIND_LABEL_AR,
  RULE_KIND_LABEL_AR,
} from '@tajwal/contracts'
import { SCOPE_LABEL_AR } from '../pages/admin/rule-editor/vocab'

/**
 * The Arabic reading of a classification trace step (T-1's «لماذا هذا الرقم؟»).
 *
 * The API writes the trace in its own vocabulary — English labels, seconds, `scope=…`
 * chains, and expressions built by `api/src/operations/classification/trace-builder.ts`.
 * Every function here is STRICT: it rewrites a string only when it matches the exact
 * shape the builder writes, and returns `null` otherwise so the caller shows the raw
 * text. Nothing is ever guessed:
 *
 *   - a quantity becomes hours ONLY when it is declared seconds — the step's `unit` is
 *     `'s'`, or it sits in a builder expression whose operands are seconds by
 *     construction (the builder asserts each is a non-negative safe integer of seconds);
 *   - the seconds must be a non-negative whole number, or it is not converted;
 *   - a coded value (roster kind, policy, reason, scope) is translated only through the
 *     closed-set label tables in `@tajwal/contracts`; an unknown code fails the match.
 *
 * A trace persisted before a builder change keeps its old strings; those simply fall
 * back to the raw text rather than being misread.
 */

// ── quantities ─────────────────────────────────────────────────────────────

/** A wire string of whole, non-negative seconds → the number, or null. */
export function wholeSeconds(value: string | undefined): number | null {
  if (value === undefined || !/^\d+$/.test(value)) return null
  const seconds = Number(value)
  return Number.isSafeInteger(seconds) ? seconds : null
}

/**
 * Seconds → «12.5 ساعة». Two decimals at most; a value that 2 decimals cannot state
 * exactly (e.g. 20 minutes = 0.333… h) is marked «≈» rather than silently rounded.
 */
export function hoursText(seconds: number): string {
  const hours = seconds / 3600
  const rounded = Math.round(hours * 100) / 100
  const exact = Math.round(rounded * 3600) === seconds
  const digits = rounded.toLocaleString('en-US', { maximumFractionDigits: 2 })
  return `${exact ? '' : '≈'}${digits} ساعة`
}

// ── labels ─────────────────────────────────────────────────────────────────

const STEP_LABEL_AR: Record<string, string> = {
  input: 'الساعات الفعلية والروستر',
  formula: 'طريقة الحساب',
  split: 'عبور منتصف الليل إلى عطلة',
  authorisation: 'اعتماد الإضافي (الساعات المعتمدة)',
  output: 'النتيجة المحفوظة',
}

/** The builder's English label → Arabic; a rule step's label is its rule kind. Unknown → as is. */
export function stepLabelAr(label: string): string {
  if (Object.hasOwn(RULE_KIND_LABEL_AR, label)) {
    return RULE_KIND_LABEL_AR[label as keyof typeof RULE_KIND_LABEL_AR]
  }
  return STEP_LABEL_AR[label] ?? label
}

function labelOf<T extends Record<string, string>>(table: T, code: string): string | null {
  return Object.hasOwn(table, code) ? table[code as keyof T]! : null
}

// ── rule steps: the scope chain ────────────────────────────────────────────

/** `scope=site(X)` → «موقع (X)», or null. */
function scopeRefAr(ref: string): string | null {
  const match = /^scope=([a-z_]+)(?:\((.+)\))?$/.exec(ref)
  if (!match) return null
  const name = labelOf(SCOPE_LABEL_AR, match[1]!)
  if (name === null) return null
  return match[2] === undefined ? name : `${name} (${match[2]})`
}

/**
 * A rule step's `because` — `scope=person(P) > scope=site(S)` (winner first, then the
 * runner-up it beat) → «المستوى: شخص (P) — تقدّمت على: موقع (S)».
 */
export function scopeChainAr(because: string): string | null {
  const refs = because.split(' > ').map(scopeRefAr)
  if (refs.length === 0 || refs.some((ref) => ref === null)) return null
  const [winner, ...beaten] = refs as string[]
  return beaten.length === 0
    ? `المستوى: ${winner}`
    : `المستوى: ${winner} — تقدّمت على: ${beaten.join('، ')}`
}

// ── input ──────────────────────────────────────────────────────────────────

/** The input step's `roster_day_kind=work roster_seconds=43200 [standard_day_applied]`. */
export function inputExprAr(expr: string): string | null {
  const match = /^roster_day_kind=([a-z_]+)(?: roster_seconds=(\d+))?( standard_day_applied)?$/.exec(expr)
  if (!match) return null
  const kind = labelOf(ROSTER_DAY_KIND_LABEL_AR, match[1]!)
  if (kind === null) return null
  const parts = [`يوم الروستر: ${kind}`]
  if (match[2] !== undefined) {
    const seconds = wholeSeconds(match[2])
    if (seconds === null) return null
    parts.push(`مدة الروستر ${hoursText(seconds)}`)
  }
  if (match[3] !== undefined) parts.push('طُبّق اليوم القياسي')
  return parts.join(' · ')
}

// ── formula ────────────────────────────────────────────────────────────────

/** Every captured operand of a builder expression, as whole seconds — or null if any is not. */
function secondsAll(captures: readonly (string | undefined)[]): number[] | null {
  const out: number[] = []
  for (const capture of captures) {
    const seconds = wholeSeconds(capture)
    if (seconds === null) return null
    out.push(seconds)
  }
  return out
}

/**
 * The formula step's expression (`formulaStep` in the builder, one template per
 * `roster_day_kind`) → Arabic with hours. An expression matching none → null.
 */
export function formulaExprAr(expr: string): string | null {
  let m: RegExpExecArray | null

  if ((m = /^basic = MIN\(A=(\d+), R=(\d+)\) = (\d+); overtime = MAX\(A − R, 0\) = (\d+)$/.exec(expr))) {
    const s = secondsAll(m.slice(1))
    if (!s) return null
    const [actual, roster, basic, overtime] = s as [number, number, number, number]
    return (
      `أساسي = الأقل من (الفعلي ${hoursText(actual)}، الروستر ${hoursText(roster)}) = ${hoursText(basic)}` +
      ` · إضافي = ما زاد على الروستر = ${hoursText(overtime)}`
    )
  }

  if ((m = /^basic = MIN\(A=(\d+), standard_day\) = (\d+); overtime = MAX\(A − standard_day, 0\) = (\d+)$/.exec(expr))) {
    const s = secondsAll(m.slice(1))
    if (!s) return null
    const [actual, basic, overtime] = s as [number, number, number]
    return (
      `لا روستر لهذا اليوم، فطُبّق اليوم القياسي: أساسي = الأقل من (الفعلي ${hoursText(actual)}، اليوم القياسي) = ${hoursText(basic)}` +
      ` · إضافي = ما زاد على اليوم القياسي = ${hoursText(overtime)}`
    )
  }

  if ((m = /^rest_day = A = (\d+) \(no roster cover and no standard day — BR-20 not applied\)$/.exec(expr))) {
    const s = secondsAll(m.slice(1))
    if (!s) return null
    return `لا روستر ولا يوم قياسي، فتُحتسب كل الساعات الفعلية راحة = ${hoursText(s[0]!)}`
  }

  if ((m = /^rest_day = A = (\d+)$/.exec(expr))) {
    const s = secondsAll(m.slice(1))
    if (!s) return null
    return `يوم راحة: كل الساعات الفعلية ساعات راحة = ${hoursText(s[0]!)}`
  }

  if ((m = /^holiday = A = (\d+)(?:; ph_allowance = R = (\d+))?$/.exec(expr))) {
    const s = secondsAll(m[2] === undefined ? [m[1]] : [m[1], m[2]])
    if (!s) return null
    const text = `عطلة رسمية: كل الساعات الفعلية ساعات عطلة = ${hoursText(s[0]!)}`
    return s[1] === undefined ? text : `${text} · بدل العطلة = ساعات الروستر = ${hoursText(s[1])}`
  }

  return null
}

// ── authorisation ──────────────────────────────────────────────────────────

/** `policy=required; note=no_authorisation; authorised=0s; unauthorised=1800s` → Arabic. */
export function authorisationExprAr(expr: string): string | null {
  const match = /^policy=([a-z_]+); note=([a-z_]+); authorised=(\d+)s; unauthorised=(\d+)s$/.exec(expr)
  if (!match) return null
  const policy = labelOf(OT_POLICY_MODE_LABEL_AR, match[1]!)
  if (policy === null) return null
  const note = match[2]!
  const noteAr =
    note === 'none' ? null
    : note === 'gate_off_before_effective_date' ? 'قبل تاريخ تطبيق الاعتماد'
    : labelOf(OT_COVERAGE_REASON_LABEL_AR, note)
  if (noteAr === null && note !== 'none') return null
  const s = secondsAll([match[3], match[4]])
  if (!s) return null
  const parts = [`الاعتماد: ${policy}`]
  if (noteAr !== null) parts.push(noteAr)
  parts.push(`معتمد ${hoursText(s[0]!)}`, `غير معتمد ${hoursText(s[1]!)}`)
  return parts.join(' · ')
}

// ── split ──────────────────────────────────────────────────────────────────

const DISTRIBUTION = String.raw`\{basic:(\d+), overtime:(\d+), restDay:(\d+), holiday:(\d+), phAllowance:(\d+)\}`

function distributionAr(captures: readonly (string | undefined)[]): string | null {
  const s = secondsAll(captures)
  if (!s) return null
  const [basic, overtime, restDay, holiday, phAllowance] = s as [number, number, number, number, number]
  return (
    `أساسي ${hoursText(basic)}، إضافي ${hoursText(overtime)}، راحة ${hoursText(restDay)}، ` +
    `عطلة ${hoursText(holiday)}، بدل عطلة ${hoursText(phAllowance)}`
  )
}

/** `first_pass {…} → overtime_first {…}` → «قبل: … ← بعد (الإضافي أولاً): …». */
export function splitExprAr(expr: string): string | null {
  const match = new RegExp(`^first_pass ${DISTRIBUTION} → ([a-z_]+) ${DISTRIBUTION}$`).exec(expr)
  if (!match) return null
  const source = labelOf(MIDNIGHT_SPLIT_SOURCE_LABEL_AR, match[6]!)
  const before = distributionAr(match.slice(1, 6))
  const after = distributionAr(match.slice(7, 12))
  if (source === null || before === null || after === null) return null
  return `قبل التقسيم: ${before} ← بعد التقسيم (${source}): ${after}`
}

/** The split's default-vs-chosen source, in Arabic, or null for an unknown code. */
export function splitSourcesAr(defaultSource: string, chosenSource: string): string | null {
  const byDefault = labelOf(MIDNIGHT_SPLIT_SOURCE_LABEL_AR, defaultSource)
  const chosen = labelOf(MIDNIGHT_SPLIT_SOURCE_LABEL_AR, chosenSource)
  if (byDefault === null || chosen === null) return null
  return defaultSource === chosenSource
    ? `المصدر: ${chosen} (الافتراضي)`
    : `المصدر: ${chosen} بدل الافتراضي (${byDefault})`
}

// ── output ─────────────────────────────────────────────────────────────────

const OUTPUT_BUCKETS = [
  ['actual', 'فعلي'],
  ['basic', 'أساسي'],
  ['overtime', 'إضافي'],
  ['rest_day', 'راحة'],
  ['holiday', 'عطلة'],
] as const

/**
 * The output step's `value` — the builder's JSON payload, each bucket `{seconds, hours}`
 * — → «فعلي 12.5 ساعة · أساسي 12 ساعة · …». Hours are derived from `seconds`, never
 * read from the payload's `hours` string. Anything not that exact shape → null.
 */
export function outputValueAr(value: string | undefined): string | null {
  if (value === undefined) return null
  let payload: unknown
  try {
    payload = JSON.parse(value)
  } catch {
    return null
  }
  if (typeof payload !== 'object' || payload === null) return null
  const record = payload as Record<string, unknown>

  const seconds = (key: string): number | null => {
    const bucket = record[key]
    if (typeof bucket !== 'object' || bucket === null) return null
    const raw = (bucket as Record<string, unknown>).seconds
    return typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0 ? raw : null
  }

  const parts: string[] = []
  for (const [key, label] of OUTPUT_BUCKETS) {
    const s = seconds(key)
    if (s === null) return null
    parts.push(`${label} ${hoursText(s)}`)
  }
  const phAllowance = seconds('ph_allowance')
  if (phAllowance === null) return null
  if (phAllowance > 0) parts.push(`بدل عطلة ${hoursText(phAllowance)}`)
  return parts.join(' · ')
}
