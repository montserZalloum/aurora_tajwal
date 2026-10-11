import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a10 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607_r2') throw new Error('A-10 profile setup requires guarded r2 DB.')
const runDir = config.runDir
const cloneSmoke = JSON.parse(readFileSync(path.join(runDir, 'data/a11-clone-smoke.json'), 'utf8')) as { profileReadback: { id: string; code: string; rule_set_id: string } }
const ruleSetId = cloneSmoke.profileReadback.rule_set_id
const rulesRaw = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('id',id,'kind',kind,'priority',priority,
    'targeting',targeting,'scope_level',scope_level,'template_id',template_id,
    'parameters',parameters,'notes',notes)),'[]'::json)::text
  FROM rule WHERE rule_set_id='${ruleSetId}' AND archived_at IS NULL
    AND kind IN ('billing_ot','classification_source')
`, { name: 'amco-r2-profile-rule-ids-read', config }).result.trim()
const rules = JSON.parse(rulesRaw) as Array<{ id: string; kind: string; priority: number; parameters: Record<string, unknown>; notes: string | null }>
const billing = rules.find(rule => rule.kind === 'billing_ot')
const classification = rules.find(rule => rule.kind === 'classification_source')
if (!billing || !classification) throw new Error(`AMCO profile is missing billing rules: ${rulesRaw}`)

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
let billingResponse: { status: number; json: unknown; url: string; method: string }
let uiAttemptRequest: Record<string, unknown> | undefined
let uiAttemptResponse: Record<string, unknown> | undefined
let uiAttemptResponsePromise: Promise<Record<string, unknown>> | undefined
let workaroundRequest: Record<string, unknown> | undefined
let workaroundResponse: Record<string, unknown> | undefined
try {
  const page = await loginAs(context, 'U-104', config)
  billingResponse = await a10.editRule(page, {
    ruleId: billing.id, kind: 'billing_ot', template: 'default · v2',
    ruleSetId, priority: billing.priority,
    targeting: {}, parameters: { enabled: true, source: 'by_checkout_time' },
    notes: 'AMCO billing profile CONVENTION: by_checkout_time per phase-7 spec §2.4',
  }, { config, evidence: 'shot', evidenceKey: 'r2-a10-amco-profile-billing-ot' })

  const parameters = {
    enabled: true,
    source: 'checkout_threshold',
    standard_day_hours: '10.0000',
    regular_hours: '8.0000',
    checkout_bands: [
      { at: '19:00', ot_hours: '2.0000' },
      { at: '20:00', ot_hours: '3.0000' },
    ],
    night_bands: [
      { from: '20:00', to: '07:00', ot_hours: '2.0000' },
      { from: '20:00', to: '08:00', ot_hours: '3.0000' },
    ],
    weekday_as_holiday: [5],
    partial_hour_unit: '0.1',
    time_parsing: 'hh:mm',
    calendar_base: 'roster_comparison',
    date_overrides: [],
  }
  let savedUiAttempt = false
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith(`/api/rule-sets/${ruleSetId}/rules`)) {
      try { uiAttemptRequest = request.postDataJSON() as Record<string, unknown> } catch { /* response body below remains the source of failure */ }
    }
  })
  page.on('response', response => {
    if (response.request().method() === 'POST' && response.url().endsWith(`/api/rule-sets/${ruleSetId}/rules`)) {
      uiAttemptResponsePromise = (async () => {
        try { return { status: response.status(), body: await response.json() } }
        catch { return { status: response.status(), body: await response.text().catch(() => '') } }
      })()
    }
  })
  try {
    await a10.editRule(page, {
      ruleId: classification.id, kind: 'classification_source', template: 'default · v3',
      ruleSetId, priority: classification.priority,
      targeting: {}, parameters,
      notes: 'AMCO billing profile CONVENTION: checkout_threshold per phase-7 spec §2.4',
    }, { config, evidence: 'shot', evidenceKey: 'r2-a10-weekday-as-holiday-ui-refusal' })
    savedUiAttempt = true
  } catch (error) {
    if (uiAttemptResponsePromise) uiAttemptResponse = await uiAttemptResponsePromise
    if (!uiAttemptResponse || Number(uiAttemptResponse.status) < 400) throw error
  }
  if (savedUiAttempt) throw new Error('A-10 UI accepted the scalar weekday_as_holiday unexpectedly; check if the known defect changed.')
  if (!uiAttemptRequest || !uiAttemptResponse) throw new Error('Could not capture the exact A-10 weekday scalar-array request/response.')
  const requestParameters = uiAttemptRequest.parameters as Record<string, unknown> | undefined
  if (!requestParameters) throw new Error('Captured A-10 request has no parameters object.')
  if (typeof requestParameters.weekday_as_holiday !== 'string') throw new Error(`Expected UI scalar-array serialization, got ${JSON.stringify(requestParameters.weekday_as_holiday)}.`)
  const patchedBody = structuredClone(uiAttemptRequest)
  ;(patchedBody.parameters as Record<string, unknown>).weekday_as_holiday = [5]
  workaroundRequest = {
    method: 'POST',
    url: `/api/rule-sets/${ruleSetId}/rules`,
    headers: { 'content-type': 'application/json' },
    json: patchedBody,
    actor: 'U-104/payroll_accountant (same authenticated UI session)',
  }
  const apiResult = await page.evaluate(async ({ url, body }) => {
    const response = await fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const text = await response.text()
    let parsed: unknown
    try { parsed = JSON.parse(text) } catch { parsed = text }
    return { status: response.status, headers: { contentType: response.headers.get('content-type') }, body: parsed }
  }, { url: `/api/rule-sets/${ruleSetId}/rules`, body: patchedBody })
  workaroundResponse = apiResult
  if (apiResult.status < 200 || apiResult.status >= 300) throw new Error(`Authorized A-10 scalar-array API workaround returned HTTP ${apiResult.status}: ${JSON.stringify(apiResult)}`)
} finally {
  await closeContext(context)
  await browser.close()
}

const readbackRaw = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('id',r.id,'kind',r.kind,'priority',r.priority,
    'targeting',r.targeting,'scope_level',r.scope_level,'template_id',r.template_id,
    'parameters',r.parameters,'notes',r.notes,'template_code',rt.code,'template_version',rt.template_version)
    ORDER BY r.kind),'[]'::json)::text
  FROM rule r JOIN rule_template rt ON rt.id=r.template_id
  WHERE r.rule_set_id='${ruleSetId}' AND r.archived_at IS NULL
    AND r.kind IN ('billing_ot','classification_source')
`, { name: 'amco-r2-profile-rules-post-save-readback', config }).result.trim()
const readback = JSON.parse(readbackRaw) as Array<Record<string, unknown>>
const classRule = readback.find(rule => rule.kind === 'classification_source') as { parameters?: Record<string, unknown> } | undefined
const billingRule = readback.find(rule => rule.kind === 'billing_ot') as { parameters?: Record<string, unknown> } | undefined
if (readback.length !== 2 || classRule?.parameters?.source !== 'checkout_threshold'
  || JSON.stringify(classRule.parameters.weekday_as_holiday) !== '[5]'
  || billingRule?.parameters?.source !== 'by_checkout_time') {
  throw new Error(`A-10 profile SQL readback mismatch: ${JSON.stringify(readback)}`)
}
const out = {
  database: config.expectedDb,
  actor: 'U-104/payroll_accountant',
  scope: 'site_profile AMCO — July 2026 billing profile (applied later to AMCO site)',
  ruleSetId,
  billingOtUiResponse: billingResponse,
  uiAttempt: { request: uiAttemptRequest, response: uiAttemptResponse },
  workaround: { request: workaroundRequest, response: workaroundResponse, label: 'WORKAROUND — only weekday_as_holiday changed from scalar string to required JSON array [5]' },
  readback,
}
const outPath = path.join(runDir, 'data/amco-profile-rules-r2.json')
mkdirSync(path.dirname(outPath), { recursive: true, mode: 0o700 })
writeFileSync(outPath, `${JSON.stringify(out, null, 2)}\n`, { mode: 0o600 })
const workaroundPath = path.join(runDir, 'data/workaround-a10-weekday-as-holiday.json')
writeFileSync(workaroundPath, `${JSON.stringify({ request: workaroundRequest, response: workaroundResponse, ui_refusal: { request: uiAttemptRequest, response: uiAttemptResponse } }, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS A-10 AMCO profile rules ${JSON.stringify({ ruleSetId, rules: readback.map(r => ({ kind: r.kind, targeting: r.targeting, parameters: r.parameters })), uiRefusal: uiAttemptResponse?.status, workaround: workaroundResponse?.status })}\n`)
