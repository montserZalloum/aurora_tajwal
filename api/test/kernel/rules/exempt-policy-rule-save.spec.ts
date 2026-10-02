import {
  DOMAIN_ERROR_CODES,
  SCOPE_LEVELS,
  scopeLevelOf,
  type Condition,
  type ErrorEnvelope,
  type RuleKind,
  type Targeting,
} from '@tajwal/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createRuleSetService, type RuleRow } from '../../../src/kernel/rules/index.js'
import { condition, fixtureId, seedDraftRuleSet, seedReasonCode, target } from '../../fixtures/p0/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * PD-673 R9 / study §12.0b (OD-6) **Prevent** — the A-9/A-10 rule-save warning.
 *
 * ## The rule under test
 * Saving a `fingerprint_exempt_policy` of `standard` that targets the exempt cohort
 * creates a CONFIGURATION CONFLICT (§12.0) for every flagged monthly contract it covers:
 * the person is flagged, the rate is monthly, and `standard` is not
 * `fixed_salary_no_premiums`, so the predicate's policy clause fails and the contract is
 * attendance-based. §12.0b refuses such a save SILENTLY — the save itself is a
 * legitimate configuration and the operator may mean it, so what is refused is saving it
 * without a reason.
 *
 * The shape is the SS pot warning's (`money/payroll/ss/assessment.service.ts:957-1009`):
 * a missing `reason_code_id` raises a domain error carrying `details.field`, and the
 * reason must be a real referenceable row in a closed vocabulary — `rules-reasons`, the
 * `reason_code.domain = 'rules'` list, checked by the same `assertReferenceable` the SS
 * path uses so a free-text note can never stand in for a reason.
 *
 * ## What is NOT refused, and why each case is here
 * The same rule as `fixed_salary_no_premiums` (the policy that makes the flag mean
 * anything), the same rule on a NON-exempt target, a mention of the flag inside a wider
 * `all` (still the cohort — the operator must say why), and a reason that is not a live
 * `rules-reasons` row. Together they pin the boundary: the warning fires on the
 * configuration §12.0b names and on nothing else.
 *
 * ## The template is seeded HERE, not by the p0 fixture
 * `fixtures/p0`'s `defaultSchemaFor` gives every kind only `{enabled}`, so a
 * `parameters.policy` save would be refused as an unknown parameter before the exempt
 * check ever ran — the spec would then be green for the wrong reason. This file seeds
 * the REAL v2 parameter schema (`policy ∈ {standard, fixed_salary_no_premiums}`), which
 * is what `rule_template.parameter_schema` holds in a live database.
 */

const DRAFT_SET = fixtureId('SETEXEMPTPOLICY', 1)
const TEMPLATE_ID = fixtureId('TPLEXEMPTPOLICY', 1)
const PAY_MODEL_TEMPLATE_ID = fixtureId('TPLPAYMODELOTHER', 1)

/** The cohort, as a rule is written: `{attr: 'fingerprint_exempt', op: 'eq', value: true}`. */
const EXEMPT_COHORT: Targeting = {
  all: [condition('fingerprint_exempt', 'eq', true)],
}

let reasonCodeId: string

function exemptPolicyRule(overrides: Partial<Omit<RuleRow, 'ruleSetId'>> = {}): Omit<RuleRow, 'ruleSetId'> {
  const targeting = overrides.targeting ?? EXEMPT_COHORT
  return {
    id: '',
    kind: 'fingerprint_exempt_policy' as RuleKind,
    targeting,
    priority: 0,
    scopeLevel: scopeLevelOf(targeting),
    templateId: TEMPLATE_ID,
    parameters: { enabled: true, policy: 'standard' },
    ...overrides,
  }
}

beforeEach(async () => {
  await ownerPool().query(
    `INSERT INTO rule_template
       (id, kind, code, name_ar, template_version, parameter_schema, implementation_key)
     VALUES ($1, 'fingerprint_exempt_policy', 'default', 'سياسة الإعفاء من البصمة', 2,
             $2::jsonb, 'NotImplementedTemplate')
     ON CONFLICT (id) DO NOTHING`,
    [
      TEMPLATE_ID,
      JSON.stringify({
        type: 'object',
        additionalProperties: false,
        required: ['enabled', 'policy'],
        properties: {
          enabled: { type: 'boolean', default: true },
          policy: {
            type: 'string',
            enum: ['standard', 'fixed_salary_no_premiums'],
            default: 'standard',
          },
        },
      }),
    ],
  )
  await seedDraftRuleSet({ id: DRAFT_SET, name: 'exempt policy draft' })
  await ownerPool().query(
    `INSERT INTO rule_template
       (id, kind, code, name_ar, template_version, parameter_schema, implementation_key)
     VALUES ($1, 'pay_model', 'monthly', 'نموذج الدفع الشهري', 1,
             $2::jsonb, 'pay_model.monthly')
     ON CONFLICT (id) DO NOTHING`,
    [
      PAY_MODEL_TEMPLATE_ID,
      JSON.stringify({
        type: 'object',
        additionalProperties: false,
        required: ['enabled'],
        properties: { enabled: { type: 'boolean', default: true } },
      }),
    ],
  )
  reasonCodeId = await seedReasonCode({ domain: 'rules', code: 'RC-R1' })
})

describe('A-9/A-10 — a `standard` exempt-cohort policy needs a reason', () => {
  it('refuses the save when no reason_code_id is given', async () => {
    await expect(
      createRuleSetService().saveRule(DRAFT_SET, exemptPolicyRule(), 'a9-a10-spec'),
    ).rejects.toMatchObject({
      code: DOMAIN_ERROR_CODES.ReasonRequired,
      status: 422,
      details: expect.objectContaining({ field: 'reason_code_id' }),
    })
  })

  it('refuses a BLANK reason_code_id — an empty string is not a reason', async () => {
    await expect(
      createRuleSetService().saveRule(DRAFT_SET, exemptPolicyRule(), 'a9-a10-spec', '   '),
    ).rejects.toMatchObject({
      code: DOMAIN_ERROR_CODES.ReasonRequired,
      status: 422,
    })
  })

  it('saves the rule when a live `rules-reasons` code is given, and records it on the audit event', async () => {
    const saved = await createRuleSetService().saveRule(
      DRAFT_SET,
      exemptPolicyRule(),
      'a9-a10-spec',
      reasonCodeId,
    )
    expect(saved.parameters['policy'], '§12.0b A-9 — a reasoned `standard` is allowed').toBe('standard')

    const { rows } = await ownerPool().query<{ reason_code_id: string | null }>(
      `SELECT reason_code_id FROM audit_event
        WHERE entity_type = 'rule' AND entity_id = $1
        ORDER BY at DESC LIMIT 1`,
      [saved.id],
    )
    expect(
      rows[0]?.reason_code_id,
      '§12.0b A-9 — the reason is attributed, not a free-text note',
    ).toBe(reasonCodeId)
  })

  it('refuses a reason from ANOTHER domain — the FK alone accepts any reason_code', async () => {
    const payrollReason = await seedReasonCode({ domain: 'payroll', code: 'RC-P99' })
    await expect(
      createRuleSetService().saveRule(DRAFT_SET, exemptPolicyRule(), 'a9-a10-spec', payrollReason),
    ).rejects.toMatchObject({ status: 422 })
  })
})

describe('what A-9/A-10 does NOT refuse', () => {
  it('accepts `fixed_salary_no_premiums` on the cohort with no reason', async () => {
    const saved = await createRuleSetService().saveRule(
      DRAFT_SET,
      exemptPolicyRule({ parameters: { enabled: true, policy: 'fixed_salary_no_premiums' } }),
      'a9-a10-spec',
    )
    expect(saved.parameters['policy']).toBe('fixed_salary_no_premiums')
  })

  it('accepts `standard` on a target that is NOT the exempt cohort', async () => {
    const siteRule = target('site', 'eq', 'SITE-JPMC')
    const saved = await createRuleSetService().saveRule(
      DRAFT_SET,
      exemptPolicyRule({ targeting: siteRule, scopeLevel: SCOPE_LEVELS.site }),
      'a9-a10-spec',
    )
    expect(saved.parameters['policy']).toBe('standard')
  })

  it('still warns when the cohort is mentioned inside a WIDER `all`', async () => {
    // A rule that names the cohort inside a compound condition still puts `standard` in
    // front of flagged people, which is the configuration §12.0b names.
    const compound: Targeting = {
      all: [condition('legal_entity', 'eq', 'TAJWAL'), ...EXEMPT_COHORT.all],
    }
    await expect(
      createRuleSetService().saveRule(DRAFT_SET, exemptPolicyRule({ targeting: compound }), 'a9-a10-spec'),
    ).rejects.toMatchObject({ code: DOMAIN_ERROR_CODES.ReasonRequired, status: 422 })
  })

  it('does not warn for a rule that covers NON-exempt people', async () => {
    // `not` is INVERTED, not descended: a rule over the non-exempt cohort puts `standard`
    // in front of people the flag never claimed, which is no conflict at all.
    const nonExempt: Targeting = { not: EXEMPT_COHORT }
    const saved = await createRuleSetService().saveRule(
      DRAFT_SET,
      exemptPolicyRule({ targeting: nonExempt }),
      'a9-a10-spec',
    )
    expect(saved.parameters['policy']).toBe('standard')
  })

  it('leaves other rule kinds alone entirely', async () => {
    // `pay_model` on the exempt cohort is not this rule's business.
    const saved = await createRuleSetService().saveRule(
      DRAFT_SET,
      exemptPolicyRule({
        kind: 'pay_model',
        templateId: PAY_MODEL_TEMPLATE_ID,
        parameters: { enabled: true },
      }),
      'a9-a10-spec',
    )
    expect(saved.kind).toBe('pay_model')
  })
})

/**
 * WS-E5 · A-10's OWN SPELLING OF THE EXEMPT COHORT, over real HTTP
 *
 * Every case above drives `targetsExemptCohort` through a body this file wrote by
 * hand. The save that reaches production is A-10's, and A-10 does NOT write
 * `value: true`: `ConditionBuilder.tsx:170` stores whatever its `<select>` handed
 * back and a select's `e.target.value` is always a STRING, so the editor sends
 * `value: 'true'`. `conditionSchema` is a `z.union` of scalars with no coercion, so
 * that body is valid and was stored — with `targetsExemptCohort` reading only the
 * BOOLEAN, the mandatory-reason check passed silently and §12.0b's configuration
 * conflict landed unwarned. A check that silently passes is the one failure mode a
 * warning cannot survive, and the fix cannot be a UI change: the rule rows are
 * already on disk.
 *
 * The compiler is the authority here, not this file's opinion — `rules/targeting.ts:48-51`
 * says the two spellings ARE one condition because both halves stringify before
 * comparing and Postgres renders a boolean as `'true'`/`'false'`, which is exactly
 * what `String(true)` gives in memory. So the contract is settled and the save check
 * has to read both spellings; `fingerprint_exempt` is the only boolean in the vector
 * (`rules/targeting.ts:37-46`), so it is the only attribute where they can diverge.
 *
 * Over HTTP, in the shape A-10 sends (`scope_level` / `template_id` snake_case,
 * per `docs/phases/phase-0-foundation/spec.md:311` and `test/gates/p0/rule-create-http.spec.ts`),
 * because the spelling lives in the BODY and a service-level object never crosses it.
 */
describe("WS-E5 · A-10 saves `value: 'true'`, and that is ONE condition with the boolean", () => {
  let app!: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  /** The two spellings of the cohort condition A-10's `<select>` can emit. */
  type ExemptValue = Condition['value']

  function a10Body(value: ExemptValue, reasonCodeId: string | null) {
    return {
      kind: 'fingerprint_exempt_policy' as RuleKind,
      targeting: target('fingerprint_exempt', 'eq', value),
      priority: 0,
      scope_level: SCOPE_LEVELS.system,
      template_id: TEMPLATE_ID,
      parameters: { enabled: true, policy: 'standard' },
      reason_code_id: reasonCodeId,
    }
  }

  it("refuses A-10's STRING spelling with 422 ReasonRequired when no reason is given", async () => {
    // The bug, end to end: this body is byte-for-byte what the A-10 editor sends when
    // the operator picks `true`, and before the fix it saved as a rule nobody had to
    // reason for. The refusal must be the one `DOMAIN_ERROR_CODES.ReasonRequired` names,
    // at 422, with `details.field` on the reason code so A-10 can put the cursor there.
    const { agent } = await app.asStaff()
    const response = await agent
      .post(`/api/rule-sets/${DRAFT_SET}/rules`)
      .send(a10Body('true', null))

    expect(response.status).toBe(422)
    const envelope = response.body as unknown as ErrorEnvelope
    expect(envelope.code).toBe(DOMAIN_ERROR_CODES.ReasonRequired)
    expect(envelope.details?.field, 'the refusal must point at the reason field').toBe('reason_code_id')
    // The warning names the conflict, so the operator is told WHICH configuration is
    // unsafe instead of only being told that a reason is missing.
    expect(envelope.details?.warning).toBe('fingerprint_exempt_standard_on_exempt_cohort')
  })

  it("saves A-10's STRING spelling when the reason IS given, and stores the string back", async () => {
    // The other half of the pair, and the reason the refusal above is acceptable: the
    // save is not blocked, it is reasoned. Storing the string UNCHANGED matters — the
    // editor's value round-trips as the editor wrote it, so A-10 re-renders it as the
    // operator left it and the row on disk is the row the compiler compares.
    const { agent } = await app.asStaff()
    const response = await agent
      .post(`/api/rule-sets/${DRAFT_SET}/rules`)
      .send(a10Body('true', reasonCodeId))

    expect(response.status).toBe(201)
    const saved = response.body as unknown as RuleRow
    expect(saved.kind).toBe('fingerprint_exempt_policy')
    expect(saved.parameters['policy']).toBe('standard')

    // Stored UNCHANGED: `saveRule` returns the parsed tree, and parsing `'true'` is not
    // a cast. If the server normalised the string to a boolean on the way in, A-10
    // would re-render the row as a different value than the operator picked — and the
    // row on disk would no longer be the row the compiler stringifies.
    const { rows } = await ownerPool().query<{ targeting: Targeting }>(
      `SELECT targeting FROM rule
        WHERE rule_set_id = $1 AND kind = 'fingerprint_exempt_policy'
          AND targeting->'all'->0->>'value' = 'true'`,
      [DRAFT_SET],
    )
    expect(rows).toHaveLength(1)
  })

  it('still refuses the BOOLEAN spelling with the same 422 — both spellings are one condition', async () => {
    // The pre-existing service-level case above proves the boolean reaches
    // `assertRuleSaveable`; this proves the fix did not narrow the check into "the
    // string only". One cohort, one question, one answer, whichever spelling asked.
    const { agent } = await app.asStaff()
    const response = await agent
      .post(`/api/rule-sets/${DRAFT_SET}/rules`)
      .send(a10Body(true, null))

    expect(response.status).toBe(422)
    const envelope = response.body as unknown as ErrorEnvelope
    expect(envelope.code).toBe(DOMAIN_ERROR_CODES.ReasonRequired)
  })

  it("leaves a NON-exempt rule reason-free — the check reads the cohort, not the spelling", async () => {
    // The guard on the guard: reading `'true'` here must not turn every rule editor
    // into a reasoned save. A rule that does not target the exempt cohort has no
    // conflict to explain, whatever its value looks like.
    const { agent } = await app.asStaff()
    const response = await agent
      .post(`/api/rule-sets/${DRAFT_SET}/rules`)
      .send({
        kind: 'pay_model' as RuleKind,
        targeting: target('site', 'eq', 'SITE-CEM'),
        priority: 0,
        scope_level: SCOPE_LEVELS.site,
        template_id: PAY_MODEL_TEMPLATE_ID,
        parameters: { enabled: true },
        reason_code_id: null,
      })

    expect(response.status).toBe(201)
  })

  it('refuses the string spelling nested inside a wider `all`, so the conflict cannot hide in a group', async () => {
    // `targetsExemptCohort` recurses, so a cohort condition written as one member of a
    // group is still the cohort condition A-10 can produce from the builder. Checking
    // only the bare leaf would let the very same conflict through by adding one more
    // condition to the set.
    const { agent } = await app.asStaff()
    const response = await agent
      .post(`/api/rule-sets/${DRAFT_SET}/rules`)
      .send({
        kind: 'fingerprint_exempt_policy' as RuleKind,
        targeting: {
          all: [
            condition('legal_entity', 'eq', 'TAJWAL'),
            condition('fingerprint_exempt', 'eq', 'true'),
          ],
        },
        priority: 0,
        scope_level: SCOPE_LEVELS.system,
        template_id: TEMPLATE_ID,
        parameters: { enabled: true, policy: 'standard' },
        reason_code_id: null,
      })

    expect(response.status).toBe(422)
    const envelope = response.body as unknown as ErrorEnvelope
    expect(envelope.code).toBe(DOMAIN_ERROR_CODES.ReasonRequired)
  })

  it('still exempts a `not` over the cohort: `not (not exempt)` IS exempt, string or boolean', async () => {
    // A double negative lands back ON the cohort, so it is reasoned; a single `not`
    // lands off it and is not. The string spelling has to survive the inversion too —
    // this is the shape that would read as "exempt" if the leaf test answered before
    // the recursion, and the operator would be asked to reason for a non-conflict.
    const { agent } = await app.asStaff()
    const single = await agent
      .post(`/api/rule-sets/${DRAFT_SET}/rules`)
      .send({
        kind: 'fingerprint_exempt_policy' as RuleKind,
        targeting: { not: condition('fingerprint_exempt', 'eq', 'true') },
        priority: 0,
        scope_level: SCOPE_LEVELS.system,
        template_id: TEMPLATE_ID,
        parameters: { enabled: true, policy: 'standard' },
        reason_code_id: null,
      })
    expect(single.status).toBe(201)

    const double = await agent
      .post(`/api/rule-sets/${DRAFT_SET}/rules`)
      .send({
        kind: 'fingerprint_exempt_policy' as RuleKind,
        targeting: { not: { not: condition('fingerprint_exempt', 'eq', 'true') } },
        priority: 0,
        scope_level: SCOPE_LEVELS.system,
        template_id: TEMPLATE_ID,
        parameters: { enabled: true, policy: 'standard' },
        reason_code_id: null,
      })
    expect(double.status).toBe(422)
  })
})
