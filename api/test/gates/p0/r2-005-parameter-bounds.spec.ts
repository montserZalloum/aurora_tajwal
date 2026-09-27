import { DOMAIN_ERROR_CODES, SCOPE_LEVELS, type RuleKind } from '@tajwal/contracts'
import { beforeEach, describe, expect, it } from 'vitest'
import { seedRuleTemplates, templateId } from '../../../db/seed/templates.js'
import { createRuleSetService, type RuleRow } from '../../../src/kernel/rules/index.js'
import { fixtureId, seedDraftRuleSet, target } from '../../fixtures/p0/index.js'

/**
 * R2-005 (rules-engine QA run 02, P0/HIGH): `assertParametersValid`
 * (`api/src/kernel/rules/rule.service.ts`) checked `type` only, never `pattern`,
 * `minimum`/`maximum`/`exclusiveMinimum`, `enum` or nested `required` — so a
 * money-shaped parameter accepted literal text (`Money.of()` throws on it the first
 * time anything actually prices the rule), and a numeric parameter accepted any
 * magnitude, negative or otherwise nonsensical.
 *
 * This file seeds the ACTUAL production `rule_template` rows `pnpm db:seed` writes
 * (`seedRuleTemplates()`, the same function `api/db/seed/index.ts` calls) — not the
 * simplified stand-ins `api/test/fixtures/p0/index.ts`'s `defaultSchemaFor` builds
 * for the other gate specs in this directory (which never declared `pattern` at all,
 * and so cannot exercise this fix) — because `rule-validation.spec.ts`'s own
 * `beforeEach` already seeds those stand-ins for every kind, and re-seeding the real
 * templates in the SAME test file collides on `rule_template`'s
 * `(kind, code, template_version)` unique key. A standalone file avoids that and, as
 * a side effect, is a closer match to the QA run's own live repro
 * (`rest_day_multiplier.multiplier`, template `fc19d931…` v1's own
 * `{"multiplier": {"type": "string", "pattern": …}}`), which ran against the real
 * seed, not a test stand-in.
 *
 * See PD-564 for the money-parameter bound table (`MONEY_PARAMETER_BOUNDS`,
 * `rule.service.ts`) and its sourcing.
 */

const DRAFT_SET = fixtureId('SETR2005', 1)

beforeEach(async () => {
  await seedRuleTemplates()
  await seedDraftRuleSet({ id: DRAFT_SET, name: 'R2-005 real-schema draft' })
})

function realRule(
  overrides: Partial<Omit<RuleRow, 'ruleSetId'>> & { kind: RuleKind },
): Omit<RuleRow, 'ruleSetId'> {
  return {
    id: fixtureId('RULER2005', 1),
    targeting: target('legal_entity', 'eq', 'TAJWAL'),
    priority: 0,
    scopeLevel: SCOPE_LEVELS.system,
    templateId: templateId(overrides.kind),
    parameters: {},
    ...overrides,
  }
}

type Failure = { code: string | undefined; text: string }

async function failureOf(call: () => Promise<unknown>): Promise<Failure> {
  try {
    await call()
  } catch (error) {
    const own = typeof error === 'object' && error !== null ? { ...error } : {}
    return {
      code: typeof (error as { code?: unknown }).code === 'string' ? (error as { code: string }).code : undefined,
      text: JSON.stringify(own) + (error instanceof Error ? ` ${error.message}` : ''),
    }
  }
  throw new Error('expected the call to be rejected; it resolved instead')
}

describe('R2-005 · a rule save validates a parameter beyond its JSON type', () => {
  it('refuses a money-shaped parameter that is not a decimal string at all', async () => {
    // The QA run's own live repro: "abc" is a JS string, so the pre-fix validator's
    // type-only check passed it, and it reached `Money.of()` unguarded.
    const service = createRuleSetService()
    const failure = await failureOf(() =>
      service.saveRule(
        DRAFT_SET,
        realRule({ kind: 'rest_day_multiplier', parameters: { enabled: true, multiplier: 'abc' } }),
      ),
    )
    expect(failure.code).toBe(DOMAIN_ERROR_CODES.ValidationFailed)
    expect(failure.text).toContain('multiplier')
    expect(failure.text).toContain('pattern')
  })

  it('refuses a negative rest-day multiplier (it would subtract from basic pay)', async () => {
    const service = createRuleSetService()
    const failure = await failureOf(() =>
      service.saveRule(
        DRAFT_SET,
        realRule({ kind: 'rest_day_multiplier', parameters: { enabled: true, multiplier: '-1.5000' } }),
      ),
    )
    expect(failure.code).toBe(DOMAIN_ERROR_CODES.ValidationFailed)
    expect(failure.text).toContain('multiplier')
    expect(failure.text.toLowerCase()).toContain('range')
  })

  it('refuses a zero rest-day multiplier (it would value every rest-day hour at nothing)', async () => {
    const service = createRuleSetService()
    const failure = await failureOf(() =>
      service.saveRule(
        DRAFT_SET,
        realRule({ kind: 'rest_day_multiplier', parameters: { enabled: true, multiplier: '0.0000' } }),
      ),
    )
    expect(failure.code).toBe(DOMAIN_ERROR_CODES.ValidationFailed)
    expect(failure.text).toContain('multiplier')
  })

  it('refuses an implausibly huge rest-day multiplier', async () => {
    const service = createRuleSetService()
    const failure = await failureOf(() =>
      service.saveRule(
        DRAFT_SET,
        realRule({ kind: 'rest_day_multiplier', parameters: { enabled: true, multiplier: '999999.0000' } }),
      ),
    )
    expect(failure.code).toBe(DOMAIN_ERROR_CODES.ValidationFailed)
    expect(failure.text).toContain('multiplier')
  })

  it('still accepts an ordinary, plausible multiplier', async () => {
    const service = createRuleSetService()
    const saved = await service.saveRule(
      DRAFT_SET,
      realRule({ kind: 'rest_day_multiplier', parameters: { enabled: true, multiplier: '1.5000' } }),
    )
    expect(saved.parameters).toEqual({ enabled: true, multiplier: '1.5000' })
  })

  it('refuses an out-of-range integer parameter the schema already declared but the old validator never checked', async () => {
    // grace_policy's `lateness_grace_minutes` is `z.int().min(0).max(240)` — declared
    // on the template schema since phase 3, but the pre-R2-005 validator only checked
    // `type`, so 241 (and -1) passed silently. Same root-cause gap, one level up: a
    // stored `minimum`/`maximum` that was never read.
    const service = createRuleSetService()
    const failure = await failureOf(() =>
      service.saveRule(
        DRAFT_SET,
        realRule({ kind: 'grace_policy', parameters: { enabled: true, lateness_grace_minutes: 241 } }),
      ),
    )
    expect(failure.code).toBe(DOMAIN_ERROR_CODES.ValidationFailed)
    expect(failure.text).toContain('lateness_grace_minutes')
  })

  it('refuses text where the income_tax bracket table wants a decimal rate', async () => {
    // A nested array-item field (`brackets.*.rate`) — the same pattern gap, one level
    // deeper, where the old validator's flat Object.entries() loop never looked at all.
    const service = createRuleSetService()
    const failure = await failureOf(() =>
      service.saveRule(
        DRAFT_SET,
        realRule({
          kind: 'income_tax',
          parameters: { enabled: true, brackets: [{ up_to: '500.0000', rate: 'abc' }] },
        }),
      ),
    )
    expect(failure.code).toBe(DOMAIN_ERROR_CODES.ValidationFailed)
    expect(failure.text).toContain('rate')
  })

  it('refuses a tax-bracket rate above 100 percent', async () => {
    const service = createRuleSetService()
    const failure = await failureOf(() =>
      service.saveRule(
        DRAFT_SET,
        realRule({
          kind: 'income_tax',
          parameters: { enabled: true, brackets: [{ up_to: '500.0000', rate: '150.0000' }] },
        }),
      ),
    )
    expect(failure.code).toBe(DOMAIN_ERROR_CODES.ValidationFailed)
    expect(failure.text).toContain('rate')
  })

  it('accepts every current site-profile seed value (buildRuleParameters) unchanged', async () => {
    // The bounds this fix adds must not retroactively invalidate the values the seed
    // itself authors (PHOSPHATE/MAINT/GOLDEN's rest_day_multiplier, GOLDEN's
    // base_override, ot_rule's held-equal denominators, statutory SS rates, …) — see
    // PD-564's stored-rules-checked note.
    const service = createRuleSetService()
    const restDay = await service.saveRule(
      DRAFT_SET,
      realRule({ kind: 'rest_day_multiplier', parameters: { enabled: true, multiplier: '1.2500' } }),
    )
    expect(restDay.parameters).toEqual({ enabled: true, multiplier: '1.2500' })

    const otRule = await service.saveRule(
      DRAFT_SET,
      realRule({
        id: fixtureId('RULER2005', 2),
        kind: 'ot_rule',
        parameters: { enabled: true, premium_denominator: '1.0000', base_override: '290.0000' },
      }),
    )
    expect(otRule.parameters).toEqual({
      enabled: true,
      premium_denominator: '1.0000',
      base_override: '290.0000',
    })

    const ss = await service.saveRule(
      DRAFT_SET,
      realRule({
        id: fixtureId('RULER2005', 3),
        kind: 'ss_policy',
        parameters: { enabled: true, employee_rate: '0.0750', employer_rate: '0.1425' },
      }),
    )
    expect(ss.parameters).toEqual({ enabled: true, employee_rate: '0.0750', employer_rate: '0.1425' })
  })
})
