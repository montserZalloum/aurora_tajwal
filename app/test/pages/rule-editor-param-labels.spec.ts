import { describe, expect, it } from 'vitest'
import { PAY_MODEL_TEMPLATE_SCHEMAS, RULE_KINDS, TEMPLATE_PARAMETER_SCHEMAS } from '@tajwal/contracts'
import { fieldLabel } from '../../src/pages/admin/rule-editor/paramSchema'

/**
 * UX-001 (26 Sep QA run) — the actual regression: `ParamsForm`'s generated field
 * (and its inline validation text, `registerRulesFor`) both go through
 * `fieldLabel()`. A contracts-level spec asserting the label MAPS are complete is
 * not enough — this one calls the real function A-10 calls and fails the way a
 * screenshot did: a key with no reachable label renders as itself
 * (`multiplier`, `basic_hourly`, …) instead of Arabic.
 */

type ZodLike = { def?: { type?: string; shape?: Record<string, ZodLike>; element?: ZodLike; innerType?: ZodLike; in?: ZodLike; options?: ZodLike[] } }

function keysDeep(schema: unknown, out: Set<string> = new Set()): Set<string> {
  const def = (schema as ZodLike)?.def
  if (!def) return out
  if (def.type === 'object' && def.shape) {
    for (const [key, value] of Object.entries(def.shape)) {
      out.add(key)
      keysDeep(value, out)
    }
  } else if (def.type === 'array' && def.element) {
    keysDeep(def.element, out)
  } else if (['optional', 'nullable', 'default', 'readonly', 'pipe'].includes(def.type ?? '')) {
    keysDeep(def.innerType ?? def.in, out)
  } else if (def.type === 'union' && def.options) {
    for (const option of def.options) keysDeep(option, out)
  }
  return out
}

describe('UX-001 · fieldLabel() resolves a real Arabic label for every parameter key', () => {
  const allKeys = new Set<string>()
  for (const kind of RULE_KINDS) keysDeep(TEMPLATE_PARAMETER_SCHEMAS[kind], allKeys)
  for (const schema of Object.values(PAY_MODEL_TEMPLATE_SCHEMAS)) keysDeep(schema, allKeys)

  it('found a realistic number of keys (the enumeration itself is not vacuous)', () => {
    expect(allKeys.size).toBeGreaterThan(50)
  })

  it.each([...allKeys].sort())('"%s" does not fall back to its own wire key', (key) => {
    // No `title` on the JSON Schema property — the exact shape a real
    // `rule_template.parameter_schema` row carries for every field it did not
    // explicitly title (paramSchema.ts's own comment: known parameters use the
    // contracts label; only a versioned field with no known name keeps its key).
    expect(fieldLabel(key, {})).not.toBe(key)
  })
})
