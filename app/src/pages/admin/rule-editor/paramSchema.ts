import { RULE_FIELD_LABEL_AR } from '@tajwal/contracts'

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
  enum?: string[]
  items?: JsonSchemaObject
}

export type JsonSchemaObject = {
  type?: string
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

/** `min_hours` in `a10.spec.tsx`'s `TEMPLATE_V2` carries no `title` on purpose — known
 *  parameters use the contracts label, while other versioned fields retain their key. */
export function fieldLabel(name: string, prop: JsonSchemaProperty): string {
  return prop.title ?? RULE_FIELD_LABEL_AR[name as keyof typeof RULE_FIELD_LABEL_AR] ?? name
}

export function fieldKind(prop: JsonSchemaProperty): 'boolean' | 'integer' | 'number' | 'string' {
  if (prop.type === 'boolean') return 'boolean'
  if (prop.type === 'integer') return 'integer'
  if (prop.type === 'number') return 'number'
  return 'string'
}

/**
 * React Hook Form `register(name, options)` rules for one generated field — the
 * validation guardrail1 promises: nothing that fails the template's own schema
 * leaves the browser. `pattern` is the schema's `pattern` VERBATIM (e.g. the
 * decimal-string check on a money-like parameter, INV-5) — never a rule this file
 * invented.
 */
// React Hook Form's `RegisterOptions` type is keyed to a static field-value shape;
// this form's fields are generated at runtime from the server schema, so the rule
// set is built as a plain object here and handed to `register` untyped.
export function registerRulesFor(name: string, prop: JsonSchemaProperty, required: boolean): any {
  const label = fieldLabel(name, prop)
  const kind = fieldKind(prop)

  if (kind === 'boolean') return {}

  if (kind === 'integer' || kind === 'number') {
    return {
      valueAsNumber: true,
      validate: (value: unknown) => {
        if (value === undefined || value === null || Number.isNaN(value as number)) {
          return required ? `${label} مطلوب — أدخل رقماً` : true
        }
        if (kind === 'integer' && !Number.isInteger(value as number)) {
          return `${label} يجب أن يكون عدداً صحيحاً`
        }
        return true
      },
    }
  }

  const rules: Record<string, unknown> = {}
  if (required) rules.required = `${label} مطلوب`
  if (typeof prop.pattern === 'string') {
    rules.pattern = { value: new RegExp(prop.pattern), message: `${label} — صيغة غير صحيحة` }
  }
  return rules
}
