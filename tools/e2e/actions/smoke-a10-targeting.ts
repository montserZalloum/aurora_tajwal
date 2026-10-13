import assert from 'node:assert/strict'
import { closeContext, createContext, launchBrowser } from '../browser.js'
import { loadConfig } from '../config.js'
import { HarnessError } from '../errors.js'
import { loginAs } from '../auth.js'
import { readonlyQuery } from '../sql.js'
import { archiveRule, createRule, editRule, readRuleEditor } from './a10.js'

const config = loadConfig()
if (!config.expectedDb?.startsWith('tajwal_qa_')) {
  throw new HarnessError('CONFIGURATION', 'A-10 condition smoke requires a guarded tajwal_qa_* database.')
}
const appHealth = await fetch(`${config.appUrl}/api/health`)
const apiHealth = await fetch(`${config.apiUrl}/api/health`)
if (!appHealth.ok || appHealth.headers.get('x-qa-upstream-port') !== String(config.apiPort) || !apiHealth.ok) {
  throw new HarnessError('CONFIGURATION', 'A-10 condition smoke needs the configured QA app and API to be healthy.')
}

const ruleSetId = process.env.TAJWAL_E2E_A10_RULE_SET_ID?.trim()
const siteId = process.env.TAJWAL_E2E_A10_SITE_ID?.trim()
if (!ruleSetId || !siteId || !/^[0-9A-HJKMNP-TV-Z]{26}$/.test(ruleSetId) || !/^[0-9A-HJKMNP-TV-Z]{26}$/.test(siteId)) {
  throw new HarnessError('CONFIGURATION', 'A-10 condition smoke needs guarded TAJWAL_E2E_A10_RULE_SET_ID and TAJWAL_E2E_A10_SITE_ID fixture variables.')
}
const fixtureRaw = readonlyQuery(
  `SELECT json_build_object(
     'ruleSetStatus', (SELECT status FROM rule_set WHERE id='${ruleSetId}'),
     'siteName', (SELECT name_ar FROM site WHERE id='${siteId}' AND archived_at IS NULL),
     'templateLabel', (SELECT code || ' · v' || template_version::text FROM rule_template
                       WHERE kind='rest_day_multiplier' AND retired_at IS NULL
                       ORDER BY template_version DESC,code LIMIT 1)
   )`,
  { name: 'a10-targeting-smoke-fixtures', config },
).result.trim()
if (!fixtureRaw) throw new HarnessError('CONFIGURATION', 'A-10 condition smoke could not read its fixture metadata.')
const fixture = JSON.parse(fixtureRaw) as { ruleSetStatus: string | null; siteName: string | null; templateLabel: string | null }
if (fixture.ruleSetStatus !== 'draft' || !fixture.siteName || !fixture.templateLabel) {
  throw new HarnessError('CONFIGURATION', `A-10 condition smoke needs its draft set, Phosphate site, and rest-day template: ${fixtureRaw}`)
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
let createdRuleId: string | undefined
try {
  const page = await loginAs(context, 'U-104', config)
  const note = `QB1 A10 target-array smoke ${Date.now()}`
  const created = await createRule(page, {
    ruleSetId,
    kind: 'rest_day_multiplier',
    template: fixture.templateLabel,
    priority: 99,
    targeting: { conditions: [
      { attribute: 'site', operator: 'eq', value: siteId },
      { attribute: 'attendance_type', operator: 'eq', value: 'يوميات' },
    ] },
    parameters: { enabled: true, multiplier: '1.2345' },
    notes: note,
  }, { config, evidence: 'shot', evidenceKey: 'QB1-a10-target-array-create' })
  const createBody = created.json as { id?: unknown }
  if (typeof createBody.id !== 'string' || !createBody.id) throw new Error(`A-10 create response did not include the rule id: ${JSON.stringify(created.json)}`)
  createdRuleId = createBody.id

  const expectedCreate = [
    { attribute: 'site', operator: 'eq', value: siteId },
    { attribute: 'attendance_type', operator: 'eq', value: 'يوميات' },
  ]
  const createdUi = await readRuleEditor(page, { ruleSetId, ruleId: createdRuleId }, { config })
  assert.deepEqual(createdUi.targeting.conditions, expectedCreate, 'A-10 create UI readback should show both targeting rows in order')

  const edited = await editRule(page, {
    ruleSetId,
    ruleId: createdRuleId,
    kind: 'rest_day_multiplier',
    template: fixture.templateLabel,
    priority: 99,
    targeting: { conditions: [
      { attribute: 'site', operator: 'eq', value: siteId },
      { attribute: 'attendance_type', operator: 'eq', value: 'شهري' },
    ] },
    parameters: { enabled: true, multiplier: '1.2345' },
    notes: note,
  }, { config, evidence: 'shot', evidenceKey: 'QB1-a10-target-array-edit' })
  assert.equal(edited.status, 201, 'A-10 saves use the POST create-or-update route')
  const expectedEdit = [
    { attribute: 'site', operator: 'eq', value: siteId },
    { attribute: 'attendance_type', operator: 'eq', value: 'شهري' },
  ]
  const editedUi = await readRuleEditor(page, { ruleSetId, ruleId: createdRuleId }, { config })
  assert.deepEqual(editedUi.targeting.conditions, expectedEdit, 'A-10 edit UI readback should replace the second targeting value')

  const escapedId = createdRuleId.replaceAll("'", "''")
  const sqlRaw = readonlyQuery(
    `SELECT json_build_object('id',id,'targeting',targeting,'parameters',parameters,'notes',notes)
     FROM rule WHERE id='${escapedId}' AND archived_at IS NULL`,
    { name: 'a10-targeting-smoke-rule-readback', config },
  ).result.trim()
  if (!sqlRaw) throw new Error('A-10 SQL readback did not find the created rule before archive.')
  const sqlReadback = JSON.parse(sqlRaw) as { id: string; targeting: { all?: Array<{ attr: string; op: string; value: unknown }> }; parameters: Record<string, unknown>; notes: string }
  assert.equal(sqlReadback.id, createdRuleId)
  assert.equal(sqlReadback.notes, note)
  assert.deepEqual(sqlReadback.targeting.all, [
    { attr: 'site', op: 'eq', value: siteId },
    { attr: 'attendance_type', op: 'eq', value: 'شهري' },
  ])
  assert.equal(sqlReadback.parameters.enabled, true)
  assert.equal(sqlReadback.parameters.multiplier, '1.2345')

  await archiveRule(page, { ruleSetId, ruleId: createdRuleId }, { config, evidence: 'shot', evidenceKey: 'QB1-a10-target-array-archive' })
  const archived = readonlyQuery(
    `SELECT archived_at IS NOT NULL FROM rule WHERE id='${escapedId}'`,
    { name: 'a10-targeting-smoke-archive-readback', config },
  ).result.trim()
  assert.equal(archived, 't', 'A-10 smoke should archive only the returned rule id after readback')
  process.stdout.write(`PASS a10-targeting ${JSON.stringify({ ruleId: createdRuleId, createdUi: createdUi.targeting.conditions, editedUi: editedUi.targeting.conditions, sqlReadback })}\n`)
  createdRuleId = undefined
} finally {
  if (createdRuleId) {
    const page = await loginAs(context, 'U-104', config)
    await archiveRule(page, { ruleSetId, ruleId: createdRuleId }, { config })
  }
  await closeContext(context)
  await browser.close()
}
