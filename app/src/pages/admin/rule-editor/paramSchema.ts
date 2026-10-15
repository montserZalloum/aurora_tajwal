import {
  COMPLETENESS_PARAMETER_LABEL_AR,
  RULE_FIELD_LABEL_AR,
  moneyBoundPhraseAr,
  moneyBoundViolation,
  moneyParameterBound,
  type RuleKind,
} from '@tajwal/contracts'

/**
 * Reads the JSON Schema a `rule_template.parameter_schema` row carries (guardrail 1,
 * spec §1.2) and turns it into form fields — nothing here hard-codes a shape per
 * `RuleKind`. The schema is what the server sends for the template VERSION actually
 * selected, so a version that adds a parameter (fixture `TEMPLATE_V2` in
 * `a10.spec.tsx`, `min_hours`) grows a field the moment it is picked, with no screen
 * redeploy — a form hard-coded per kind is a second copy of this schema and it WILL
 * drift the day a template gains a parameter.
 *
 * This is deliberately not a Zod schema: `packages/contracts`' per-kind Zod objects
 * (`TEMPLATE_PARAMETER_SCHEMAS`) are what the seed seeds `parameter_schema` FROM, but
 * a later template version can move ahead of whatever `@tajwal/contracts` the browser
 * shipped with — exactly `TEMPLATE_V2` above. Validating against the raw JSON Schema
 * the API actually returned, with React Hook Form's own per-field rules, keeps the
 * one guarantee that matters (no value fails its schema reaches the network) without
 * standing up a second schema compiler in the browser for it.
 */
export type JsonSchemaProperty = {
  type?: string
  title?: string
  pattern?: string
  default?: unknown
  enum?: Array<string | number | boolean>
  items?: JsonSchemaObject
  minimum?: number
  maximum?: number
  exclusiveMinimum?: number
  exclusiveMaximum?: number
  /**
   * `anyOf: [{...}, {"type":"null"}]` — the JSON Schema idiom for "optional, and its
   * absence is spelled `null`, not simply missing". `ot_rule.base_override`
   * (`packages/contracts/src/rules/templates/ot_rule.ts`, `templateMoney.nullable()`)
   * compiles to exactly this shape, and it is `required` in the schema at the same
   * time — RE-002: a field can be BOTH, because `null` ("no override, compute from
   * the rest") is itself the schema-valid present value, not an absent one.
   */
  anyOf?: JsonSchemaProperty[]
}

export type JsonSchemaObject = JsonSchemaProperty & {
  properties?: Record<string, JsonSchemaProperty>
  required?: string[]
  additionalProperties?: boolean
}

function asObject(schema: Record<string, unknown> | undefined): JsonSchemaObject {
  return (schema ?? {}) as JsonSchemaObject
}

/** Properties in declaration order — the order the form renders them in. */
export function schemaProperties(schema: Record<string, unknown> | undefined): [string, JsonSchemaProperty][] {
  return Object.entries(asObject(schema).properties ?? {})
}

export function isRequiredParam(schema: Record<string, unknown> | undefined, name: string): boolean {
  return (asObject(schema).required ?? []).includes(name)
}

/** Every property carries a default (guardrail 1) — this is what a brand-new rule starts with. */
export function defaultsFromSchema(schema: Record<string, unknown> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [name, prop] of schemaProperties(schema)) out[name] = prop.default
  return out
}

/**
 * `min_hours` in `a10.spec.tsx`'s `TEMPLATE_V2` carries no `title` on purpose — known
 * parameters use a contracts label, while other versioned fields retain their key.
 *
 * UX-001 (26 Sep QA run): this used to read `RULE_FIELD_LABEL_AR` alone — a ~27-entry
 * map — and fell through to the raw wire key (`multiplier`, `basic_hourly`, `mode`, …)
 * for most of the ~113 real parameter keys across every rule kind's template, including
 * inside inline validation text (`registerRulesFor` calls this too). `COMPLETENESS_PARAMETER_LABEL_AR`
 * is the completeness check's own, far more complete map (it already covers every name
 * in `COMPLETENESS_PARAMETER_NAMES`, asserted by a contracts-level spec) — checked
 * second, never first, so a field-specific override in `RULE_FIELD_LABEL_AR` still wins.
 */
export function fieldLabel(name: string, prop: JsonSchemaProperty): string {
  return (
    prop.title
    ?? RULE_FIELD_LABEL_AR[name as keyof typeof RULE_FIELD_LABEL_AR]
    ?? COMPLETENESS_PARAMETER_LABEL_AR[name as keyof typeof COMPLETENESS_PARAMETER_LABEL_AR]
    ?? name
  )
}

/**
 * R2-007 (rules-engine QA run 02): the leaf label for a parameter OR array-column
 * key, standalone — the same lookup `fieldLabel` and the server's own
 * `parameterLeafLabelAr` (`api/src/kernel/rules/rule.service.ts`) use, so a nested
 * array-row error names its field with the SAME Arabic word the column header and a
 * server 422 already use, never a raw wire key like `rate`/`up_to`.
 */
export function leafLabelAr(key: string): string {
  return (
    RULE_FIELD_LABEL_AR[key as keyof typeof RULE_FIELD_LABEL_AR]
    ?? COMPLETENESS_PARAMETER_LABEL_AR[key as keyof typeof COMPLETENESS_PARAMETER_LABEL_AR]
    ?? key
  )
}

/** «الشرائح — الصف 3 — المعدل» for a nested array-row error path, built from bare
 *  wire keys alone (`leafLabelAr`) — the FALLBACK `flattenParameterErrors` uses when
 *  its caller supplies no schema-aware `labelFor` (or that callback declines a
 *  path). A row is named ONE-BASED («الصف 3»), never the zero-based array index an
 *  author never typed and should never have to translate. */
export function rowAwareLabel(segments: readonly string[]): string {
  const parts: string[] = []
  let index = 0
  while (index < segments.length) {
    const segment = segments[index]!
    const next = segments[index + 1]
    parts.push(leafLabelAr(segment))
    if (next !== undefined && /^\d+$/.test(next)) {
      parts.push(`الصف ${Number(next) + 1}`)
      index += 2
      continue
    }
    index += 1
  }
  return parts.join(' — ')
}

/** One React Hook Form leaf error, loosened to the one field this file reads off it. */
type LeafFieldError = { message?: string }

/**
 * R2-007: flattens React Hook Form's NESTED `errors.parameters` object — a scalar
 * leaf's plain `{message}`, or an `ArrayObjectParam` row's own nested
 * `{[rowIndex]: {[columnName]: {message}}}` — into one line per failing field,
 * GENERICALLY (no `RuleKind`/parameter name hard-coded): whatever shape a template's
 * own schema produces, every leaf that carries a `message` becomes one summary row.
 *
 * `labelFor`, when given, resolves each leaf's Arabic label THROUGH THE SCHEMA
 * (`ParamsForm`'s own `fieldLabel`/`prop.title` — a template can override a column's
 * title, e.g. `a10-bands.spec.tsx`'s own fixtures) — the SAME label already shown
 * beside the field, never a second, possibly-disagreeing lookup. Falls back to
 * `rowAwareLabel`'s bare-key reading when omitted or when it returns `undefined`
 * (a path this file's own schema-walk cannot resolve, e.g. a version the browser's
 * `@tajwal/contracts` has not caught up to yet — RE-002's own reasoning for reading
 * the SERVER's schema rather than assuming one).
 */
export function flattenParameterErrors(
  errors: Record<string, unknown> | undefined,
  labelFor?: (segments: readonly string[]) => string | undefined,
  pathSegments: readonly string[] = [],
): Array<{ path: string; label: string; message: string }> {
  const out: Array<{ path: string; label: string; message: string }> = []
  if (!errors) return out
  for (const [key, value] of Object.entries(errors)) {
    if (value === null || value === undefined || typeof value !== 'object') continue
    const segments = [...pathSegments, key]
    const message = (value as LeafFieldError).message
    if (typeof message === 'string') {
      out.push({ path: segments.join('.'), label: labelFor?.(segments) ?? rowAwareLabel(segments), message })
      continue
    }
    out.push(...flattenParameterErrors(value as Record<string, unknown>, labelFor, segments))
  }
  return out
}

/**
 * True when `null` is one of this property's allowed shapes — `type: 'null'`
 * directly, or (the common case) an `anyOf` branch of `{"type":"null"}`.
 */
export function isNullable(prop: JsonSchemaProperty): boolean {
  return prop.type === 'null' || (prop.anyOf ?? []).some((branch) => branch.type === 'null')
}

/**
 * Where a property's real `type`/`pattern` live: itself, if it declares `type`
 * directly, or its `anyOf` branch that is not `{"type":"null"}` — `fieldKind()`'s
 * plain `prop.type` read left every `anyOf` schema falling through to `'string'`
 * (RE-002), whether or not that was the branch that actually had one.
 */
function typedBranch(prop: JsonSchemaProperty): JsonSchemaProperty {
  if (prop.type !== undefined) return prop
  return (prop.anyOf ?? []).find((branch) => branch.type !== undefined && branch.type !== 'null') ?? prop
}

export function fieldKind(prop: JsonSchemaProperty): 'boolean' | 'integer' | 'number' | 'string' {
  const branch = typedBranch(prop)
  if (branch.type === 'boolean') return 'boolean'
  if (branch.type === 'integer') return 'integer'
  if (branch.type === 'number') return 'number'
  return 'string'
}

/**
 * React Hook Form `register(name, options)` rules for one generated field — the
 * validation guardrail1 promises: nothing that fails the template's own schema
 * leaves the browser. `pattern` is the schema's `pattern` VERBATIM (e.g. the
 * decimal-string check on a money-like parameter, INV-5) — never a rule this file
 * invented. `minimum`/`maximum`/`exclusiveMinimum`/`exclusiveMaximum` are likewise the
 * schema's own (R2-005: `grace_policy`, `queue_sla` and others already declare these —
 * this used to render the field with no ceiling at all, matching the pre-fix server
 * gap exactly).
 *
 * `kind`/`pathKey` (R2-005) let a money-shaped (decimal-string) field also check
 * `MONEY_PARAMETER_BOUNDS` (`@tajwal/contracts`) — the business floor/ceiling JSON
 * Schema's `pattern` cannot express (a decimal string's sign and magnitude), shared
 * with the server's save-time validator so the inline error here and the 422 the
 * server would otherwise raise agree. `pathKey` is the DOTTED SEMANTIC PATH the
 * table is keyed by (array indices excluded — `brackets.rate`, not `brackets.0.rate`);
 * callers that do not have a bound to offer (an unversioned kind, an array-item cell
 * whose caller has not threaded one through) simply omit `kind`, and this file falls
 * back to schema-only checks, same as before this fix.
 */
// React Hook Form's `RegisterOptions` type is keyed to a static field-value shape;
// this form's fields are generated at runtime from the server schema, so the rule
// set is built as a plain object here and handed to `register` untyped.
export function registerRulesFor(
  name: string,
  prop: JsonSchemaProperty,
  required: boolean,
  kind?: RuleKind,
  pathKey: string = name,
): any {
  const label = fieldLabel(name, prop)
  const fkind = fieldKind(prop)
  const nullable = isNullable(prop)

  if (fkind === 'boolean') return {}

  if (fkind === 'integer' || fkind === 'number') {
    const branch = typedBranch(prop)
    return {
      valueAsNumber: true,
      validate: (value: unknown) => {
        // RE-002: `required` alone used to answer "is empty an error", which is
        // wrong for a nullable-but-required parameter — `null` (empty here, since
        // `valueAsNumber` turns a blank box into `NaN`, and `JSON.stringify(NaN)` is
        // `null` on the wire) is that field's own schema-valid "no override".
        if (value === undefined || value === null || Number.isNaN(value as number)) {
          return required && !nullable ? `${label} مطلوب — أدخل رقماً` : true
        }
        if (fkind === 'integer' && !Number.isInteger(value as number)) {
          return `${label} يجب أن يكون عدداً صحيحاً`
        }
        const numeric = value as number
        if (branch.minimum !== undefined && numeric < branch.minimum) {
          return `${label} يجب أن لا يقل عن ${branch.minimum}`
        }
        if (branch.maximum !== undefined && numeric > branch.maximum) {
          return `${label} يجب أن لا يتجاوز ${branch.maximum}`
        }
        if (branch.exclusiveMinimum !== undefined && numeric <= branch.exclusiveMinimum) {
          return `${label} يجب أن يكون أكبر من ${branch.exclusiveMinimum}`
        }
        if (branch.exclusiveMaximum !== undefined && numeric >= branch.exclusiveMaximum) {
          return `${label} يجب أن يكون أصغر من ${branch.exclusiveMaximum}`
        }
        return true
      },
    }
  }

  // A `validate` function rather than RHF's declarative `required`/`pattern` rules:
  // both of those need to agree with `nullable` on what "empty" means, and a single
  // function reading the one value once is simpler to get right than keeping two
  // separate rules in step with a third flag.
  const pattern = typedBranch(prop).pattern
  const bound = kind === undefined ? undefined : moneyParameterBound(kind, pathKey)
  return {
    // The schema-valid empty state of a nullable field is `null`, never `''` — a
    // plain text input cannot tell the two apart, so this is what turns "the box is
    // blank" into the value the server's `anyOf` schema (and RE-002's fix) expects.
    ...(nullable ? { setValueAs: (value: unknown) => (value === '' ? null : value) } : {}),
    validate: (value: unknown) => {
      const empty = value === '' || value === null || value === undefined
      if (empty) return required && !nullable ? `${label} مطلوب` : true
      if (typeof pattern === 'string' && !new RegExp(pattern).test(String(value))) {
        return `${label} — صيغة غير صحيحة`
      }
      if (bound !== undefined && moneyBoundViolation(bound, String(value)) !== undefined) {
        return `${label} يجب أن يكون ${moneyBoundPhraseAr(bound)}`
      }
      return true
    },
  }
}
