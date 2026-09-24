import { SCOPE_LEVELS, type ClassificationSourceParameters } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedRuleTemplates, templateId } from '../../../db/seed/templates.js'
import { activateSeededRuleSet, seedDraftRuleSet, target } from '../../fixtures/p0/index.js'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import { createTestApp, type TestApp } from '../../support/app.js'

const PERIOD = '2026-07'
const RULE_SET_ID = 'RS-P7-T16A-SOURCE'

async function seedRuleSources(): Promise<{
  checkoutContractId: string
  defaultContractId: string
  checkoutRuleId: string
  defaultRuleId: string
}> {
  const checkoutOrg = await seedOrgFixture({ n: 1 })
  const defaultOrg = await seedOrgFixture({ n: 2 })
  await seedRuleTemplates()

  const parameters: ClassificationSourceParameters = {
    enabled: true,
    source: 'checkout_threshold',
    standard_day_hours: '10',
    checkout_bands: [{ at: '19:00', ot_hours: '2.0000' }],
    night_bands: [{ from: '23:00', to: '05:00', ot_hours: '1.0000' }],
    regular_hours: '8.0000',
    calendar_base: 'roster_comparison',
    date_overrides: [],
    partial_hour_unit: '0.1',
    time_parsing: 'hh:mm',
    weekday_as_holiday: [],
  }
  const defaultRuleId = 'RULE-P7-T16A-SOURCE-DEFAULT'
  const checkoutRuleId = 'RULE-P7-T16A-SOURCE-CHECKOUT'
  const { id } = await seedDraftRuleSet({
    id: RULE_SET_ID,
    name: 'p7 t16a source read',
    rules: [
      {
        id: defaultRuleId,
        kind: 'classification_source',
        targeting: target('legal_entity', 'eq', 'TAJWAL'),
        scopeLevel: SCOPE_LEVELS.system,
        templateId: templateId('classification_source'),
        parameters: { enabled: true, source: 'roster_comparison' },
      },
      {
        id: checkoutRuleId,
        kind: 'classification_source',
        targeting: target('commercial_contract', 'eq', checkoutOrg.commercialContractId),
        scopeLevel: SCOPE_LEVELS.commercial_contract,
        templateId: templateId('classification_source'),
        parameters,
      },
    ],
  })
  await activateSeededRuleSet(id, { effectiveFrom: '2026-01-01' })
  return {
    checkoutContractId: checkoutOrg.commercialContractId,
    defaultContractId: defaultOrg.commercialContractId,
    checkoutRuleId,
    defaultRuleId,
  }
}

describe('GET /api/billing/sheet/source (R-35)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  it('uses the resolved checkout source and returns its bands; a default contract resolves roster comparison', async () => {
    const sources = await seedRuleSources()
    const { agent } = await app.asStaffWith(['billing.billing_sheet.read'])

    const checkout = await agent.get(
      `/api/billing/sheet/source?contract=${sources.checkoutContractId}&period=${PERIOD}`,
    )
    expect(checkout.status, checkout.text).toBe(200)
    expect(checkout.body).toMatchObject({
      kind_source: 'checkout_threshold',
      rule_id: sources.checkoutRuleId,
      rule_set_id: RULE_SET_ID,
      parameters: {
        checkout_bands: [{ at: '19:00', ot_hours: '2.0000' }],
        night_bands: [{ from: '23:00', to: '05:00', ot_hours: '1.0000' }],
      },
    })

    const fallback = await agent.get(
      `/api/billing/sheet/source?contract=${sources.defaultContractId}&period=${PERIOD}`,
    )
    expect(fallback.status, fallback.text).toBe(200)
    expect(fallback.body).toMatchObject({
      kind_source: 'roster_comparison',
      rule_id: sources.defaultRuleId,
      rule_set_id: RULE_SET_ID,
    })
  })

  it('requires billing.billing_sheet.read', async () => {
    const sources = await seedRuleSources()
    const { agent } = await app.asStaffWith(['billing.quotation.view'])

    const response = await agent.get(
      `/api/billing/sheet/source?contract=${sources.checkoutContractId}&period=${PERIOD}`,
    )
    expect(response.status, response.text).toBe(403)
  })
})
