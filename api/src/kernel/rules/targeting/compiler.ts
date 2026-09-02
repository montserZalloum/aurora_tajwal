import type {
  Condition,
  Node,
  Targeting,
  TargetingAttr,
  TargetingSubject,
} from '@tajwal/contracts'
import type { TargetingCompiler } from '../index.js'

/**
 * The targeting compiler (spec §2.1): ONE abstract syntax tree, TWO predicates that
 * must agree exactly —
 *
 *   matches(targeting, subject)   in memory, used by the resolver (PRD §4.2);
 *   toSql(targeting, alias)       over the cohort relation, used by the completeness
 *                                 check (spec §2.4).
 *
 * `targeting-property.spec.ts` runs 1,000 generated subjects through both and
 * requires agreement, because a completeness check that disagrees with the resolver
 * reports gaps that are not gaps and misses ones that are (third meeting §5.3 — the
 * previous vendor's exact failure).
 *
 * Two semantics decide every hard case, and both are pinned by decisions:
 *
 *   PD-22  an ABSENT attribute SATISFIES a negative condition. A subject with no
 *          department matches `department not_in ['X']`. JavaScript gives that for
 *          free; SQL does not — `col <> ALL(...)` is NULL for a NULL column and the
 *          row silently drops out. So every leaf below is compiled to an expression
 *          that is NEVER NULL: `IS TRUE` on positive tests, an explicit `IS NULL OR`
 *          on negative ones. With NULL-free leaves, `not` groups compose through
 *          AND/OR/NOT without three-valued logic ever getting a vote.
 *
 *   PD-23  `between` on `date_range` is half-open `[from, to)`; `to: null` is
 *          open-ended — the same convention as every dated table in the schema.
 *
 * The cohort relation the SQL half targets (fixed by the property spec): one column
 * per TargetingSubject field under the same names, `tags TEXT[]`, `"date" DATE`,
 * absent attributes as NULL.
 */

/** The cohort column a targeting attribute compiles against. */
const COLUMN: Record<TargetingAttr, string> = {
  legal_entity: 'legal_entity',
  client: 'client',
  commercial_contract: 'commercial_contract',
  site: 'site',
  department: 'department',
  contract_type: 'contract_type',
  attendance_type: 'attendance_type',
  job_title: 'job_title',
  grade: 'grade',
  nationality: 'nationality',
  tag: 'tags',
  date_range: '"date"', // a keyword; quoted in the cohort contract
  person: 'person_id',
}

type Scalar = string | number | boolean

/** Attributes that read a plain scalar off the subject (`tag`/`date_range` are special-cased). */
type ScalarAttr = Exclude<TargetingAttr, 'tag' | 'date_range'>

/** The subject attribute a condition reads; `person` lives on the subject as `person_id`. */
function attributeOf(subject: TargetingSubject, attr: ScalarAttr): string | undefined {
  return attr === 'person' ? subject.person_id : subject[attr]
}

function asScalars(value: Condition['value']): Scalar[] {
  return Array.isArray(value) ? value : [value as Scalar]
}

function matchesCondition(condition: Condition, subject: TargetingSubject): boolean {
  if (condition.attr === 'tag') {
    const has = subject.tags.includes(String(condition.value))
    return condition.op === 'has' ? has : !has
  }

  if (condition.attr === 'date_range') {
    // Half-open [from, to), `to: null` open-ended (PD-23). ISO dates compare
    // lexicographically, which is the same order SQL's date comparison gives.
    const range = condition.value as { from: string; to: string | null }
    return subject.date >= range.from && (range.to === null || subject.date < range.to)
  }

  const actual = attributeOf(subject, condition.attr)
  const values = asScalars(condition.value).map(String)

  switch (condition.op) {
    case 'eq':
      return actual !== undefined && String(actual) === String(condition.value)
    case 'in':
      return actual !== undefined && values.includes(actual)
    case 'not_in':
      // PD-22: no attribute at all SATISFIES the exclusion.
      return actual === undefined || !values.includes(actual)
    default:
      return false
  }
}

function matchesNode(node: Node, subject: TargetingSubject): boolean {
  if ('all' in node) return node.all.every((child) => matchesNode(child, subject))
  if ('any' in node) return node.any.some((child) => matchesNode(child, subject))
  if ('not' in node) return !matchesNode(node.not, subject)
  return matchesCondition(node, subject)
}

/**
 * Compiles one node to a SQL fragment that is never NULL, appending parameters to
 * `values` in document order. Deterministic by construction: same tree in, same
 * `{text, values}` out — an unrepeatable fragment cannot be what activation binds.
 */
function compileNode(node: Node, alias: string, values: unknown[]): string {
  if ('all' in node) {
    return `(${node.all.map((child) => compileNode(child, alias, values)).join(' AND ')})`
  }
  if ('any' in node) {
    return `(${node.any.map((child) => compileNode(child, alias, values)).join(' OR ')})`
  }
  if ('not' in node) {
    return `(NOT ${compileNode(node.not, alias, values)})`
  }
  return compileCondition(node, alias, values)
}

function compileCondition(condition: Condition, alias: string, values: unknown[]): string {
  const column = `${alias}.${COLUMN[condition.attr]}`

  if (condition.attr === 'tag') {
    values.push([String(condition.value)])
    const contains = `(COALESCE(${column}, '{}'::text[]) @> $${values.length}::text[])`
    // COALESCE keeps `lacks` true for a NULL tag set, exactly as `[]` is in memory.
    return condition.op === 'has' ? contains : `(NOT ${contains})`
  }

  if (condition.attr === 'date_range') {
    const range = condition.value as { from: string; to: string | null }
    values.push(range.from, range.to)
    const from = values.length - 1
    const to = values.length
    // Half-open [from, to); a NULL upper bound is open-ended (PD-23).
    return `(${column} >= $${from}::date AND ($${to}::date IS NULL OR ${column} < $${to}::date)) IS TRUE`
  }

  switch (condition.op) {
    case 'eq':
      values.push(String(condition.value))
      // IS TRUE: a NULL column is "does not equal", never "unknown" — so a `not`
      // group around this leaf sees FALSE where JavaScript sees false (PD-22).
      return `(${column} = $${values.length}) IS TRUE`
    case 'in': {
      values.push(asScalars(condition.value).map(String))
      return `(${column} = ANY($${values.length}::text[])) IS TRUE`
    }
    case 'not_in': {
      values.push(asScalars(condition.value).map(String))
      // PD-22 verbatim: the row must survive a NULL column.
      return `(${column} IS NULL OR ${column} <> ALL($${values.length}::text[]))`
    }
    default:
      throw new Error(`cannot compile ${condition.attr} ${condition.op} to SQL`)
  }
}

export function createCompiler(): TargetingCompiler {
  return {
    matches(targeting: Targeting, subject: TargetingSubject): boolean {
      return matchesNode(targeting, subject)
    },

    toSql(targeting: Targeting, alias: string): { text: string; values: unknown[] } {
      const values: unknown[] = []
      const text = compileNode(targeting, alias, values)
      return { text, values }
    },
  }
}
