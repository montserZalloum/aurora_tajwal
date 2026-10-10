import { SCOPE_LEVELS, type ClassificationSourceParameters } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { templateId } from '../../../db/seed/templates.js'
import {
  seedAttendanceRuleLayer,
  supersedeActiveSystemRuleSetFixture,
} from '../../fixtures/p3/index.js'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import { seedAttendanceDays, seedEngineSubject, seedRoster } from '../../fixtures/p7/engine-world.js'
import {
  target,
  type RuleSpec,
} from '../../fixtures/p0/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

const PERIOD = '2026-07'
const RULE_SET_ID = 'RS-P7-T16A-SOURCE-R40'
const SITE_RULE_ID = 'RULE-P7-T16A-SOURCE-SITE'
const FOREIGN_ENTITY_ID = 'LE-P7-T16A-SOURCE-FOREIGN'
const FOREIGN_CLIENT_ID = 'CST-P7-T16A-SOURCE-FOREIGN'
const FOREIGN_CONTRACT_ID = 'CMC-P7-T16A-SOURCE-FOREIGN'

const CHECKOUT_PARAMETERS: ClassificationSourceParameters = {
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

type ActiveRuleRow = {
  id: string
  kind: RuleSpec['kind']
  targeting: RuleSpec['targeting']
  priority: number
  scope_level: RuleSpec['scopeLevel']
  template_id: string
  parameters: Record<string, unknown>
}

async function activateSiteSourceRule(siteId: string): Promise<{ defaultRuleId: string }> {
  await seedAttendanceRuleLayer()
  await ownerPool().query(
    `UPDATE rule_set SET effective_from = '2026-01-01' WHERE kind = 'system' AND status = 'active'`,
  )

  const { rows } = await ownerPool().query<ActiveRuleRow>(
    `SELECT r.id, r.kind, r.targeting, r.priority, r.scope_level, r.template_id, r.parameters
       FROM rule r
       JOIN rule_set rs ON rs.id = r.rule_set_id
      WHERE rs.kind = 'system' AND rs.status = 'active'
      ORDER BY r.id`,
  )
  const copiedRules: RuleSpec[] = rows.map((row) => ({
    id: `${row.id}-R40`,
    kind: row.kind,
    targeting: row.targeting,
    priority: row.priority,
    scopeLevel: row.scope_level,
    templateId: row.template_id,
    parameters: row.parameters,
  }))
  const defaultSource = copiedRules.find(
    (rule) => rule.kind === 'classification_source' && rule.scopeLevel === SCOPE_LEVELS.system,
  )
  if (!defaultSource?.id) throw new Error('no system classification_source rule in the seeded runner set')

  const siteSource: RuleSpec = {
    id: SITE_RULE_ID,
    kind: 'classification_source',
    targeting: target('site', 'eq', siteId),
    priority: 100,
    scopeLevel: SCOPE_LEVELS.site,
    templateId: templateId('classification_source'),
    parameters: CHECKOUT_PARAMETERS,
  }
  await supersedeActiveSystemRuleSetFixture([...copiedRules, siteSource], {
    effectiveFrom: '2026-01-01',
    version: 2,
    ruleSetId: RULE_SET_ID,
  })
  return { defaultRuleId: defaultSource.id }
}

async function runDepartment(
  app: TestApp,
  departmentId: string,
  idempotencyKey: string,
): Promise<void> {
  const { agent } = await app.asStaff()
  const response = await agent
    .post(`/api/classification/run?scope=department&ref=${departmentId}&period=${PERIOD}`)
    .set('Idempotency-Key', idempotencyKey)
    .send({})
  expect(response.status, response.text).toBe(200)
}

async function seedForeignContract(): Promise<string> {
  await ownerPool().query(
    `INSERT INTO legal_entity (id, code, name_ar, name_en)
     VALUES ($1, 'P7-T16A-FOREIGN', 'جهة أجنبية', 'Foreign entity')
     ON CONFLICT DO NOTHING`,
    [FOREIGN_ENTITY_ID],
  )
  await ownerPool().query(
    `INSERT INTO client (id, legal_entity_id, code, name_ar, name_en, status, created_by)
     VALUES ($1, $2, 'P7-T16A-FOREIGN', 'عميل أجنبي', 'Foreign client', 'active', 'p7-t16a')
     ON CONFLICT DO NOTHING`,
    [FOREIGN_CLIENT_ID, FOREIGN_ENTITY_ID],
  )
  await ownerPool().query(
    `INSERT INTO commercial_contract
       (id, legal_entity_id, client_id, series_id, contract_number, valid_from, status, created_by)
     VALUES ($1, $2, $3, $1, 'P7-T16A-FOREIGN', '2026-01-01', 'active', 'p7-t16a')
     ON CONFLICT DO NOTHING`,
    [FOREIGN_CONTRACT_ID, FOREIGN_ENTITY_ID, FOREIGN_CLIENT_ID],
  )
  return FOREIGN_CONTRACT_ID
}

describe('GET /api/billing/sheet/source (R-40)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  it('reports site rules recorded by the runner and the default source for classified days', async () => {
    const checkout = await seedEngineSubject({ n: 31 })
    const fallback = await seedEngineSubject({ n: 32 })
    const { defaultRuleId } = await activateSiteSourceRule(checkout.org.siteId)
    await seedRoster(checkout.contract.id, PERIOD, 8)
    await seedRoster(fallback.contract.id, PERIOD, 8)
    await seedAttendanceDays({
      contract: checkout.contract,
      days: [{
        date: `${PERIOD}-06`,
        payableSeconds: 10 * 3600,
        inAt: `${PERIOD}-06T08:00:00+03:00`,
        outAt: `${PERIOD}-06T18:00:00+03:00`,
      }],
    })
    await seedAttendanceDays({
      contract: fallback.contract,
      days: [{
        date: `${PERIOD}-06`,
        payableSeconds: 8 * 3600,
        inAt: `${PERIOD}-06T08:00:00+03:00`,
        outAt: `${PERIOD}-06T16:00:00+03:00`,
      }],
    })
    await runDepartment(app, checkout.org.openDepartmentId, 'p7-t16a-source-site')
    await runDepartment(app, fallback.org.openDepartmentId, 'p7-t16a-source-default')
    const { agent } = await app.asStaffWith(['billing.billing_sheet.read'])

    const checkoutResponse = await agent.get(
      `/api/billing/sheet/source?contract=${checkout.org.commercialContractId}&period=${PERIOD}`,
    )
    expect(checkoutResponse.status, checkoutResponse.text).toBe(200)
    expect(checkoutResponse.body).toMatchObject({
      rows: [{
        kind_source: 'checkout_threshold',
        day_count: 1,
        rule_id: SITE_RULE_ID,
        rule_set_id: RULE_SET_ID,
        parameters: {
          checkout_bands: [{ at: '19:00', ot_hours: '2.0000' }],
          night_bands: [{ from: '23:00', to: '05:00', ot_hours: '1.0000' }],
        },
      }],
    })

    const defaultResponse = await agent.get(
      `/api/billing/sheet/source?contract=${fallback.org.commercialContractId}&period=${PERIOD}`,
    )
    expect(defaultResponse.status, defaultResponse.text).toBe(200)
    expect(defaultResponse.body).toMatchObject({
      rows: [{
        kind_source: 'roster_comparison',
        day_count: 1,
        rule_id: defaultRuleId,
        rule_set_id: RULE_SET_ID,
      }],
    })
  })

  it('returns an empty source list when the period has no classified days', async () => {
    const org = await seedOrgFixture({ n: 33 })
    const { agent } = await app.asStaffWith(['billing.billing_sheet.read'])

    const response = await agent.get(
      `/api/billing/sheet/source?contract=${org.commercialContractId}&period=${PERIOD}`,
    )
    expect(response.status, response.text).toBe(200)
    expect(response.body).toEqual({ rows: [] })
  })

  it('returns 404 for a contract belonging to another legal entity', async () => {
    const foreignContractId = await seedForeignContract()
    const { agent } = await app.asStaffWith(['billing.billing_sheet.read'])

    const response = await agent.get(
      `/api/billing/sheet/source?contract=${foreignContractId}&period=${PERIOD}`,
    )
    expect(response.status, response.text).toBe(404)
  })

  it('requires billing.billing_sheet.read', async () => {
    const org = await seedOrgFixture({ n: 34 })
    const { agent } = await app.asStaffWith(['billing.quotation.view'])

    const response = await agent.get(
      `/api/billing/sheet/source?contract=${org.commercialContractId}&period=${PERIOD}`,
    )
    expect(response.status, response.text).toBe(403)
  })
})
