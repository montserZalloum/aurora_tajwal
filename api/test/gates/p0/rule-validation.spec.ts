import {
  DOMAIN_ERROR_CODES,
  queueSlaParameters,
  NOT_IMPLEMENTED_TEMPLATE,
  P0_IMPLEMENTED_TEMPLATE,
  RULE_KINDS,
  SCOPE_LEVELS,
  scopeLevelOf,
  targetingSchema,
  type RuleKind,
  type Targeting,
} from '@tajwal/contracts'
import { beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  createRuleSetService,
  createTemplateRegistry,
  type RuleRow,
} from '../../../src/kernel/rules/index.js'
import {
  activateSeededRuleSet,
  condition,
  fixtureId,
  seedDraftRuleSet,
  seedTemplates,
  target,
  type SeededTemplate,
} from '../../fixtures/p0/index.js'
import { ownerPool } from '../../setup.js'

/**
 * Phase-0 gate · what a rule set refuses to accept.
 *
 * tasks.md P0-T08 names this file alongside `template-version-snapshot.spec.ts` and
 * `inv-15.spec.ts`, with the note "every kind registered; every parameter has a
 * default; scope_level validation". It is the save-time half of gate.md §1's demand
 * that the rules engine be exercised for real: the completeness check, the resolver
 * and the dry run all assume a rule that reached the table is well formed. Every
 * check that does not happen here happens instead in a payroll run, six weeks later,
 * against a number somebody has already been paid.
 *
 * Three guarantees, each with a specific failure it prevents:
 *
 *   Registration (spec §1.2, guardrail 1). Every one of the 24 kinds has a template
 *   and every parameter of every template has a default. A kind with no template is
 *   invisible to the completeness check — PRD §3.2.8, "a parameter that is not a kind
 *   is invisible to it" — and a parameter with no default lets a set be activated
 *   half-specified, which surfaces as NoRuleResolves in production.
 *
 *   scope_level (spec §1.2, §2.1). The level is DECLARED by the author and VALIDATED
 *   on save: it must equal the most specific scope attribute in the targeting. This
 *   is the load-bearing one. Resolution orders candidates by (scope_level DESC,
 *   priority DESC), so an author who files a person-specific rule at system level
 *   demotes it below the site rule it was meant to beat — and, worse, hides a tie the
 *   completeness check would otherwise have reported. The resolver would then hand
 *   back a stable, plausible, wrong number, which is the failure mode nobody
 *   investigates.
 *
 *   Grammar and parameters (spec §2.1, §4). A condition on an attribute outside the
 *   closed set is a 422 at save time, not a rule that quietly matches nothing; and
 *   parameters are validated against the template's schema with a per-field error.
 *
 * Red until P0-T08, except the block marked "already green": the targeting grammar
 * and `scopeLevelOf` are implemented in `packages/contracts` today, and those
 * assertions pass now. They are here because P0-T08's validator must REUSE that
 * grammar rather than write a second one — two spellings of the same closed set is
 * how the editor and the API end up disagreeing about what a valid rule is.
 */

const SITE_JPMC = 'SITE-JPMC'
const DEPT_MAINTENANCE = 'DEPT-MAINT-CENTRAL' // الصيانة المركزية
const PERSON_SPECIAL = 'PERSON-0001'
const TAG_NIGHT_ID = '01JTAGNIGHT000000000000000001'

const DRAFT_SET = fixtureId('SETVALIDATION', 1)
const ACTIVE_SET = fixtureId('SETFROZEN', 2)

let templates: Map<RuleKind, SeededTemplate>

beforeEach(async () => {
  templates = await seedTemplates()
  await seedDraftRuleSet({ id: DRAFT_SET, name: 'validation draft' })
})

/** A well-formed rule, so each test can vary the ONE thing it is about. */
function draftRule(overrides: Partial<Omit<RuleRow, 'ruleSetId'>> = {}): Omit<RuleRow, 'ruleSetId'> {
  const template = templates.get(overrides.kind ?? 'pay_model')!
  return {
    id: fixtureId('RULEUNDERTEST', 1),
    kind: 'pay_model',
    targeting: target('legal_entity', 'eq', 'TAJWAL'),
    priority: 0,
    scopeLevel: SCOPE_LEVELS.system,
    templateId: template.id,
    parameters: {},
    ...overrides,
  }
}

type Failure = { code: string | undefined; status: number | undefined; text: string }

/**
 * The failure a call produced, flattened to something assertable.
 *
 * The tests below care about two things: the domain code the API turns into a
 * status, and whether the message NAMES the thing the author has to change. A
 * rejection that says "invalid rule" sends someone back to a form of thirty fields
 * with nothing to act on, so "it rejected" is not on its own the assertion worth
 * making. Own enumerable properties are folded in because a per-field error lives in
 * `details` (our envelope) or `issues` (a Zod error) rather than in the message.
 */
async function failureOf(call: () => Promise<unknown>): Promise<Failure> {
  try {
    await call()
  } catch (error) {
    return { code: codeOf(error), status: statusOf(error), text: textOf(error) }
  }
  throw new Error('expected the call to be rejected; it resolved instead')
}

function codeOf(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' ? code : undefined
}

function statusOf(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null) return undefined
  const status = (error as { status?: unknown }).status
  return typeof status === 'number' ? status : undefined
}

function textOf(error: unknown): string {
  const own = typeof error === 'object' && error !== null ? { ...error } : {}
  let extra = ''
  try {
    extra = JSON.stringify(own) ?? ''
  } catch {
    extra = Object.keys(own).join(' ')
  }
  return `${String(error)} ${extra}`
}

describe('phase-0 gate · the template registry', () => {
  it('refuses a retired template for a newly authored rule', async () => {
    const template = templates.get('pay_model')!
    await createTemplateRegistry().retire(template.id, 'system')
    await expect(createRuleSetService().saveRule(DRAFT_SET, draftRule())).rejects.toThrow(/retired/)
  })
  it('registers a template for every kind', async () => {
    // A kind with no template is not a missing feature, it is a blind spot: the
    // completeness check iterates over registered kinds, so an unregistered kind is
    // never reported as a gap for any cohort. income_tax, eos and
    // classification_source are kinds for exactly this reason (spec §1.2).
    const registry = createTemplateRegistry()
    const registered = (await registry.all()).map((template) => template.kind)
    // 24 in spec §1.2; 26 since the attendance-policy review (24 Sep 2026) added
    // `lateness_policy` and `absence_policy` — the list stays CLOSED, it just grew by migration 0010.
    expect(RULE_KINDS, 'the kind list is closed at 26 (spec §1.2 + 0010)').toHaveLength(26)
    for (const kind of RULE_KINDS) {
      expect(registered, `no template is registered for kind ${kind}`).toContain(kind)
    }
    await expect(registry.assertComplete()).resolves.toBeUndefined()
  })

  it('refuses to call itself complete when a kind has no template', async () => {
    const registry = createTemplateRegistry()
    // income_tax is the one to remove: its brackets are still `unconfirmed`
    // (spec §3), so it is the kind most likely to be dropped as "not ready yet" —
    // which is precisely how it becomes invisible instead of reported.
    await ownerPool().query('DELETE FROM rule_template WHERE kind = $1', ['income_tax'])
    const failure = await failureOf(() => registry.assertComplete())
    expect(failure.text, 'the check must name the kind that is missing').toContain('income_tax')
  })

  it('gives every parameter of every registered template a default', async () => {
    // Guardrail 1, read back through the registry rather than off the seed. A rule
    // may legitimately omit a parameter; the default is what stops that omission
    // becoming a hole at resolve time.
    const registry = createTemplateRegistry()
    for (const template of await registry.all()) {
      const schema = template.parameterSchema as {
        properties?: Record<string, Record<string, unknown>>
      }
      const properties = schema.properties ?? {}
      expect(
        Object.keys(properties).length,
        `${template.kind}.${template.code} declares no parameters at all`,
      ).toBeGreaterThan(0)
      for (const [name, property] of Object.entries(properties)) {
        expect(
          Object.hasOwn(property, 'default'),
          `${template.kind}.${template.code}.${name} carries no default`,
        ).toBe(true)
      }
    }
  })

  it('refuses to call itself complete when one parameter lost its default', async () => {
    // The violation, attempted. A schema is a large JSON blob and a dropped `default`
    // is invisible on review, so the guardrail is only real if something fails on it.
    const registry = createTemplateRegistry()
    const template = templates.get('ot_rule')!
    await ownerPool().query(
      `UPDATE rule_template
          SET parameter_schema = parameter_schema #- '{properties,premium_denominator,default}'
        WHERE id = $1`,
      [template.id],
    )
    const failure = await failureOf(() => registry.assertComplete())
    expect(failure.text).toContain('ot_rule')
    expect(failure.text, 'name the parameter, not just the template').toContain(
      'premium_denominator',
    )
  })

  it('reads the template columns back onto the row the editor renders from', async () => {
    // A-10 generates its parameter form from `parameter_schema` and the dry run
    // decides "skipped" from `implementation_key` (spec §3). A registry that drops or
    // mis-maps either produces a form with no fields, or a dry run that reports a
    // zero difference for a template it never computed — and "no change" and "not
    // computed" are different answers, only one of which is safe to activate on.
    const registry = createTemplateRegistry()
    const payModel = (await registry.byKind('pay_model'))[0]
    expect(payModel?.code).toBe('monthly')
    expect(payModel?.templateVersion).toBe(1)
    expect(payModel?.implementationKey).toBe(P0_IMPLEMENTED_TEMPLATE)

    const others = (await registry.all()).filter((template) => template.kind !== 'pay_model')
    for (const template of others) {
      expect(
        template.implementationKey,
        `${template.kind} has no evaluator in P0 and must say so`,
      ).toBe(NOT_IMPLEMENTED_TEMPLATE)
    }
  })
})

describe('phase-0 gate · scope_level is validated against the targeting', () => {
  it('rejects a person rule filed at system level', async () => {
    // The rule this whole check exists for. Filing a person condition at system level
    // demotes it below every site and department rule, so the person it was written
    // for silently gets the site's number — and the tie it was meant to resolve never
    // appears in the completeness report either. Nobody looks for a rule that saved
    // without complaint.
    const service = createRuleSetService()
    const targeting = target('person', 'in', [PERSON_SPECIAL])
    expect(scopeLevelOf(targeting), 'a person condition implies person scope').toBe(
      SCOPE_LEVELS.person,
    )

    const failure = await failureOf(() =>
      service.saveRule(DRAFT_SET, draftRule({ targeting, scopeLevel: SCOPE_LEVELS.system })),
    )
    expect(failure.text).toMatch(/scope/i)
    // Both levels by name. SCOPE_NAME_BY_LEVEL exists so a message can say "person"
    // instead of "6"; an author reading "expected 6, got 0" has to go and find the
    // table before they can fix anything.
    expect(failure.text, 'name the level the targeting implies').toMatch(/person/i)
    expect(failure.text, 'name the level the author declared').toMatch(/system/i)
  })

  it('rejects a site rule filed at person level', async () => {
    // The mirror image, and not a harmless one: a site-wide rule declared person-level
    // outranks every genuinely person-specific rule on that site, so the per-employee
    // decisions the business actually made (requirements §9.2) stop taking effect
    // without anything being deleted.
    const service = createRuleSetService()
    const targeting = target('site', 'eq', SITE_JPMC)
    expect(scopeLevelOf(targeting)).toBe(SCOPE_LEVELS.site)

    const failure = await failureOf(() =>
      service.saveRule(DRAFT_SET, draftRule({ targeting, scopeLevel: SCOPE_LEVELS.person })),
    )
    expect(failure.text).toMatch(/scope/i)
    expect(failure.text).toMatch(/site/i)
    expect(failure.text).toMatch(/person/i)
  })

  it('treats a person exclusion as person-scoped too', async () => {
    // Third meeting §4.2: "everyone matching the rest, except these" is the same
    // decision as "only these" and must be filed at the same level. Otherwise the
    // exclusion form becomes the loophole the inclusion form is not.
    const service = createRuleSetService()
    const targeting: Targeting = {
      all: [condition('site', 'eq', SITE_JPMC), condition('person', 'not_in', [PERSON_SPECIAL])],
    }
    expect(scopeLevelOf(targeting)).toBe(SCOPE_LEVELS.person)

    const failure = await failureOf(() =>
      service.saveRule(DRAFT_SET, draftRule({ targeting, scopeLevel: SCOPE_LEVELS.site })),
    )
    expect(failure.text).toMatch(/person/i)
  })

  it('rejects a tag rule filed at site level, because a tag does not climb the chain', async () => {
    // ATTR_SCOPE_LEVEL puts tag, grade, nationality, job title and contract type at
    // system level on purpose: they refine WHO a rule covers without making it more
    // specific in the scope sense, so a site rule still beats an "all night-shift
    // workers" rule. If a tag could raise the level, any rule could be promoted above
    // the site it belongs to by adding a tag nobody has.
    const service = createRuleSetService()
    const targeting = target('tag', 'has', TAG_NIGHT_ID)
    expect(scopeLevelOf(targeting)).toBe(SCOPE_LEVELS.system)

    const failure = await failureOf(() =>
      service.saveRule(DRAFT_SET, draftRule({ targeting, scopeLevel: SCOPE_LEVELS.site })),
    )
    expect(failure.text).toMatch(/scope/i)
  })

  it('accepts a correctly declared rule and stores the level the resolver will order by', async () => {
    // The validation has to admit the honest case, and the number the resolver sorts
    // on has to be the number that was validated — not a level recomputed later from
    // a targeting tree the author has since edited.
    const service = createRuleSetService()
    const targeting = target('department', 'eq', DEPT_MAINTENANCE)
    const saved = await service.saveRule(
      DRAFT_SET,
      draftRule({
        kind: 'ph_multiplier',
        targeting,
        scopeLevel: SCOPE_LEVELS.department,
        parameters: { enabled: true },
      }),
    )
    expect(saved.ruleSetId).toBe(DRAFT_SET)
    expect(saved.scopeLevel).toBe(SCOPE_LEVELS.department)

    const { rows } = await ownerPool().query<{ scope_level: number }>(
      'SELECT scope_level FROM rule WHERE id = $1',
      [saved.id],
    )
    expect(rows[0]?.scope_level).toBe(SCOPE_LEVELS.department)
  })
})

describe('phase-0 gate · the targeting grammar at save time', () => {
  it('rejects a condition on an attribute outside the closed set', async () => {
    const service = createRuleSetService()
    // The cast is the point of the test. TypeScript forbids this attribute; the API
    // cannot, because targeting arrives as JSON from a browser. An open attribute set
    // is how the completeness check loses the ability to enumerate cohorts — the exact
    // failure the previous vendor shipped (third meeting §5.3) — and the rule itself
    // would match nothing at all while looking perfectly reasonable in the editor.
    const targeting = { all: [{ attr: 'shoe_size', op: 'eq', value: 42 }] } as unknown as Targeting

    const failure = await failureOf(() => service.saveRule(DRAFT_SET, draftRule({ targeting })))
    expect(failure.text, 'name the attribute that is not in the set').toContain('shoe_size')

    const { rows } = await ownerPool().query<{ n: number }>(
      'SELECT count(*)::int AS n FROM rule WHERE rule_set_id = $1',
      [DRAFT_SET],
    )
    expect(rows[0]?.n, 'a rejected rule must not reach the table').toBe(0)
  })

  it('rejects between on anything but a date range', async () => {
    // `between` on a site would have to mean something about the ordering of site
    // codes. It does not mean anything, so it must not save.
    const service = createRuleSetService()
    const targeting = target('site', 'between', { from: '2026-01-01', to: '2026-12-31' })
    const failure = await failureOf(() => service.saveRule(DRAFT_SET, draftRule({ targeting })))
    expect(failure.text).toMatch(/between/i)
  })

  it('rejects has and lacks on anything but a tag', async () => {
    const service = createRuleSetService()
    const targeting = target('department', 'has', DEPT_MAINTENANCE)
    const failure = await failureOf(() => service.saveRule(DRAFT_SET, draftRule({ targeting })))
    expect(failure.text).toMatch(/has|lacks/i)
  })
})

describe('the targeting grammar itself — already green, and the validator must reuse it', () => {
  // These pass today: `targetingSchema` and `scopeLevelOf` are implemented in
  // packages/contracts. They are asserted here so that P0-T08 has one place to point
  // at, and so a later change to the grammar breaks the rule editor's gate rather
  // than only the contracts' own unit tests. The API and the A-10 form validate with
  // the SAME schema (CONVENTIONS §6); a second implementation would drift.

  it('closes the attribute set', () => {
    expect(targetingSchema.safeParse({ all: [{ attr: 'shoe_size', op: 'eq', value: 42 }] }).success)
      .toBe(false)
    expect(targetingSchema.safeParse(target('site', 'eq', SITE_JPMC)).success).toBe(true)
  })

  it('binds between to date_range and has/lacks to tag', () => {
    expect(
      targetingSchema.safeParse(target('date_range', 'between', { from: '2026-01-01', to: null }))
        .success,
    ).toBe(true)
    expect(
      targetingSchema.safeParse(target('site', 'between', { from: '2026-01-01', to: null })).success,
    ).toBe(false)
    expect(targetingSchema.safeParse(target('tag', 'has', TAG_NIGHT_ID)).success).toBe(true)
    expect(targetingSchema.safeParse(target('tag', 'lacks', TAG_NIGHT_ID)).success).toBe(true)
    expect(targetingSchema.safeParse(target('tag', 'eq', TAG_NIGHT_ID)).success).toBe(false)
    expect(targetingSchema.safeParse(target('department', 'has', DEPT_MAINTENANCE)).success).toBe(
      false,
    )
  })

  it('accepts person include and exclude, and both are person-scoped', () => {
    expect(targetingSchema.safeParse(target('person', 'in', [PERSON_SPECIAL])).success).toBe(true)
    expect(targetingSchema.safeParse(target('person', 'not_in', [PERSON_SPECIAL])).success).toBe(
      true,
    )
    expect(scopeLevelOf(target('person', 'in', [PERSON_SPECIAL]))).toBe(SCOPE_LEVELS.person)
    expect(scopeLevelOf(target('person', 'not_in', [PERSON_SPECIAL]))).toBe(SCOPE_LEVELS.person)
  })

  it('takes the most specific attribute in the tree, however deeply nested', () => {
    // The level is a property of the whole tree, not of its first condition. A
    // person condition buried inside an `any` group is still a person rule.
    expect(
      scopeLevelOf({
        all: [
          condition('legal_entity', 'eq', 'TAJWAL'),
          { any: [condition('site', 'eq', SITE_JPMC), condition('person', 'in', [PERSON_SPECIAL])] },
        ],
      }),
    ).toBe(SCOPE_LEVELS.person)
    expect(scopeLevelOf(target('tag', 'has', TAG_NIGHT_ID))).toBe(SCOPE_LEVELS.system)
    expect(scopeLevelOf(target('date_range', 'between', { from: '2026-01-01', to: null }))).toBe(
      SCOPE_LEVELS.period,
    )
  })
})

describe('phase-0 gate · parameters are validated against the template schema', () => {
  it('reports every bad field at once, not just the first', async () => {
    // Spec §4: "422 with per-field errors from the template's schema". Per-field
    // matters because the alternative is an author fixing one field per round trip
    // through a generated form — which is how a draft gets abandoned half configured
    // and then activated by someone else who assumes it was finished.
    //
    // Both fields here are wrong in ways that matter. `salary` as a JS number is the
    // INV-5 failure: money crosses the wire as a string ("600.0000"), because a float
    // that has already lost precision cannot be recovered by validating it later.
    const service = createRuleSetService()
    const failure = await failureOf(() =>
      service.saveRule(
        DRAFT_SET,
        draftRule({
          parameters: { enabled: true, salary: 600, denominator_hours_per_day: 'eight' },
        }),
      ),
    )
    expect(failure.text).toContain('salary')
    expect(failure.text).toContain('denominator_hours_per_day')
  })

  it('rejects a parameter the template does not declare', async () => {
    // additionalProperties: false. A parameter no template reads is a parameter the
    // author believes is doing something; it will be edited, reviewed and trusted,
    // and it will change nothing.
    const service = createRuleSetService()
    const failure = await failureOf(() =>
      service.saveRule(
        DRAFT_SET,
        draftRule({ parameters: { enabled: true, bonus_multiplier: '1.5000' } }),
      ),
    )
    expect(failure.text).toContain('bonus_multiplier')
  })

  it('accepts a rule that names no parameters at all', async () => {
    // Guardrail 1's actual consequence. Every parameter has a default, so an omitted
    // parameter is not a gap — the completeness check only reports missing_default
    // when there is neither a value nor a default (spec §2.4), and the resolver merges
    // the rule's parameters over the template's. Rejecting `{}` here would force every
    // rule to restate the defaults, and a restated default is a copy that stops
    // tracking the template it came from.
    const service = createRuleSetService()
    const saved = await service.saveRule(
      DRAFT_SET,
      draftRule({ kind: 'rounding', targeting: target('legal_entity', 'eq', 'TAJWAL') }),
    )
    expect(saved.parameters).toEqual({})
  })
})

describe('phase-0 gate · rules may only be saved on a draft set (INV-15)', () => {
  beforeEach(async () => {
    await seedDraftRuleSet({ id: ACTIVE_SET, name: 'activated system set', version: 2 })
    await activateSeededRuleSet(ACTIVE_SET, { effectiveFrom: '2026-01-01' })
  })

  it('refuses to add a rule to an activated set, and leaves nothing behind', async () => {
    // AD-2, guardrail 2: an activated set is the decision-time snapshot a closed month
    // was computed against. Editing it in place rewrites history — the payslip stays
    // the same and the rule that explains it does not, so the trace stops matching the
    // money and there is no way to tell which of the two is lying.
    //
    // The service owes a 409 with a code, not a bubbled-up Postgres restrict_violation
    // from the `rule_freeze` trigger: the trigger is the backstop, and the UI needs a
    // code to turn into the «مقفل» locked state (DS-59) rather than an error toast.
    const service = createRuleSetService()
    const failure = await failureOf(() =>
      service.saveRule(ACTIVE_SET, draftRule({ parameters: { enabled: true } })),
    )
    expect(failure.code).toBe(DOMAIN_ERROR_CODES.RuleSetFrozen)

    const { rows } = await ownerPool().query<{ n: number }>(
      'SELECT count(*)::int AS n FROM rule WHERE rule_set_id = $1',
      [ACTIVE_SET],
    )
    expect(rows[0]?.n, 'the write must not have partially landed').toBe(0)
  })

  it('accepts the identical rule on the draft, so the refusal is about status alone', async () => {
    // Same payload, same template, same targeting. If this one fails too, the previous
    // test proved nothing about INV-15.
    const service = createRuleSetService()
    const saved = await service.saveRule(DRAFT_SET, draftRule({ parameters: { enabled: true } }))
    expect(saved.ruleSetId).toBe(DRAFT_SET)
  })
})

describe('A-10 · queue_sla escalation role is a staff role code', () => {
  it('refuses an unknown role and round-trips a valid staff role code', async () => {
    const service = createRuleSetService()
    const queueTemplateId = fixtureId('TEMPLATESLA', 99)
    await ownerPool().query(
      `INSERT INTO rule_template
         (id, kind, code, name_ar, template_version, parameter_schema, implementation_key)
       VALUES ($1, 'queue_sla', 'default', 'اتفاقية مستوى خدمة اختبارية', 99, $2::jsonb, 'NotImplementedTemplate')`,
      [queueTemplateId, JSON.stringify(z.toJSONSchema(queueSlaParameters))],
    )

    const invalid = await failureOf(() => service.saveRule(DRAFT_SET, draftRule({
      kind: 'queue_sla',
      templateId: queueTemplateId,
      parameters: queueSlaParameters.parse({ enabled: true, escalates_to_role: 'missing_staff_role' }),
    })))
    expect(invalid.code).toBe(DOMAIN_ERROR_CODES.ValidationFailed)
    expect(invalid.status).toBe(400)
    expect(invalid.text).toContain('الدور المحدد غير موجود')

    const roleCode = 'l3_test_staff_role'
    await ownerPool().query(
      `INSERT INTO role (id, code, name_ar, realm, is_system)
       VALUES ($1, $2, 'دور اختبار', 'staff', false)`,
      [fixtureId('ROLEL3', 1), roleCode],
    )
    const valid = await service.saveRule(DRAFT_SET, draftRule({
      id: fixtureId('RULESLAROLE', 1),
      kind: 'queue_sla',
      templateId: queueTemplateId,
      parameters: queueSlaParameters.parse({ enabled: true, escalates_to_role: roleCode }),
    }))
    expect(valid.parameters.escalates_to_role).toBe(roleCode)
  })
})
