import {
  COMPLETENESS_PARAMETER_LABEL_AR,
  PAY_MODEL_TEMPLATE_SCHEMAS,
  RULE_FIELD_LABEL_AR,
  RULE_KINDS,
  TEMPLATE_PARAMETER_SCHEMAS,
} from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'

/**
 * UX-001 (26 Sep QA run) — every rule parameter key in every rule kind's CURRENT
 * template schema must have an Arabic label somewhere A-10 can find one
 * (`RULE_FIELD_LABEL_AR` or `COMPLETENESS_PARAMETER_LABEL_AR` — `paramSchema.ts`'s
 * `fieldLabel()` reads both, in that order).
 *
 * This enumerates `TEMPLATE_PARAMETER_SCHEMAS`/`PAY_MODEL_TEMPLATE_SCHEMAS`
 * PROGRAMMATICALLY (Zod's own `.shape`, walked through `optional`/`nullable`/
 * `default`/`union`/`array` wrappers) rather than trusting a hand-maintained list —
 * a hand-maintained list is exactly how 27-of-90+ happened the first time. Run it
 * again after adding a parameter to any template and a missing label fails here,
 * not in a screenshot three QA runs later.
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

function hasLabel(name: string): boolean {
  return (
    name in RULE_FIELD_LABEL_AR
    || name in COMPLETENESS_PARAMETER_LABEL_AR
  )
}

describe('UX-001 · every real rule-parameter key has an Arabic label', () => {
  it('covers every key TEMPLATE_PARAMETER_SCHEMAS declares (deep)', () => {
    const allKeys = new Set<string>()
    for (const kind of RULE_KINDS) keysDeep(TEMPLATE_PARAMETER_SCHEMAS[kind], allKeys)
    for (const schema of Object.values(PAY_MODEL_TEMPLATE_SCHEMAS)) keysDeep(schema, allKeys)

    expect(allKeys.size, 'the enumeration itself must find real keys, or this test is vacuous').toBeGreaterThan(50)

    const unlabelled = [...allKeys].filter((key) => !hasLabel(key)).sort()
    expect(unlabelled, 'every one of these keys needs an entry in RULE_FIELD_LABEL_AR or COMPLETENESS_PARAMETER_LABEL_AR').toEqual([])
  })
})
