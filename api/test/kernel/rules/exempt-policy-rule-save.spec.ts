import {
  DOMAIN_ERROR_CODES,
  SCOPE_LEVELS,
  scopeLevelOf,
  type RuleKind,
  type Targeting,
} from '@tajwal/contracts'
import { beforeEach, describe, expect, it } from 'vitest'
import { createRuleSetService, type RuleRow } from '../../../src/kernel/rules/index.js'
import { condition, fixtureId, seedDraftRuleSet, seedReasonCode, target } from '../../fixtures/p0/index.js'
import { ownerPool } from '../../setup.js'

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
