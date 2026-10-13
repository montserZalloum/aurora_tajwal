import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/auth.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/sql.js'
import { visibleError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/act.js'
import { ProductError, type HarnessError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/errors.js'
import { e2 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/actions/index.js'

const config = loadConfig()
assert.equal(config.expectedDb, 'tajwal_qa_gx_b1r2')
const actor = 'QA-GX-QB1-HR'
const alias = 'E25'
const expectedProfile = JSON.parse(readFileSync(path.join(config.runDir, 'sql/gx-b1-r2-payment-profiles.json'), 'utf8')) as Array<Record<string, unknown>>
const before = expectedProfile.find((row) => row.alias === alias)
assert.ok(before, 'pre-attempt E25 disbursement profile readback is missing')
assert.equal(before.channel, 'cash')
assert.equal(before.ibanPresent, false)

function validationPaths(value: unknown, collected = new Set<string>(), prefix = ''): string[] {
  if (Array.isArray(value)) {
    for (const item of value) validationPaths(item, collected, prefix)
  } else if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      if ((key === 'path' || key === 'field' || key === 'fieldPath') && Array.isArray(item)) {
        const field = item.map(String).join('.')
        if (field) collected.add(field)
      } else if ((key === 'path' || key === 'field' || key === 'fieldPath') && typeof item === 'string') {
        collected.add(item)
      }
      validationPaths(item, collected, prefix ? `${prefix}.${key}` : key)
    }
  }
  return [...collected].sort()
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
let refusal: Record<string, unknown> = { class: 'uncertain', note: 'No API response captured yet.' }
let visibleMessage: string | undefined
let visibleRefusalText: string | undefined
let screenshotPath: string | undefined
try {
  const page = await loginAs(context, actor, config)
  try {
    await e2.setDisbursement(page, {
      person: 'موظف اختبار E25',
      channel: 'bank',
      validFrom: '2026-07-01',
      // Deliberately omit bank, IBAN, and account name; never synthesize client payment coordinates.
    }, { config, evidence: 'none' })
    refusal = { class: 'product', status: 200, outcome: 'unexpectedly accepted' }
  } catch (error) {
    if (error instanceof ProductError) {
      const payload = error.payload && typeof error.payload === 'object' ? error.payload as Record<string, unknown> : {}
      const nested = payload.details && typeof payload.details === 'object' ? payload.details as Record<string, unknown> : {}
      refusal = {
        class: error.status === 422 ? 'expected-refusal' : 'unexpected-product-response',
        status: error.status ?? null,
        kind: error.kind,
        code: typeof payload.code === 'string' ? payload.code : typeof nested.code === 'string' ? nested.code : null,
        serverMessageAr: typeof payload.message_ar === 'string' ? payload.message_ar : null,
        payloadKeys: Object.keys(payload).sort(),
        validationFieldPaths: validationPaths(payload),
        validationFieldMessages: Array.isArray(nested.fields) ? nested.fields.map((entry) => {
          const field = entry && typeof entry === 'object' ? entry as Record<string, unknown> : {}
          return { path: typeof field.path === 'string' ? field.path : null, messageAr: typeof field.message_ar === 'string' ? field.message_ar : null }
        }) : [],
      }
    } else {
      const harness = error as HarnessError
      refusal = { class: 'harness-or-environment', kind: harness?.kind ?? 'unclassified', message: error instanceof Error ? error.message : 'unclassified failure' }
    }
  }

  visibleMessage = await visibleError(page)
  const title = page.getByText('رفض الخادم تعديل قناة الصرف', { exact: true })
  if (await title.count()) {
    await title.waitFor({ state: 'visible', timeout: config.timeoutMs })
    const callout = title.locator('xpath=../..')
    visibleRefusalText = (await callout.innerText()).replace(/\s+/g, ' ').trim()
    mkdirSync(path.join(config.runDir, 'screenshots'), { recursive: true, mode: 0o700 })
    screenshotPath = path.join(config.runDir, 'screenshots/gx-b1-r2-g34-bank-missing-iban-refusal.png')
    // Crop to the refusal callout; no person identity or account fields enter evidence.
    await callout.screenshot({ path: screenshotPath, animations: 'disabled', timeout: 15_000 })
  }
} finally {
  await closeContext(context, { config })
  await browser.close()
}

const readbackRaw = readonlyQuery(`
  SELECT json_build_object(
    'personMatches', count(DISTINCT p.id)::int,
    'profileRows', count(dp.id)::int,
    'channels', COALESCE(json_agg(DISTINCT dp.channel) FILTER (WHERE dp.id IS NOT NULL), '[]'::json),
    'cashProfileRows', count(dp.id) FILTER (WHERE dp.channel='cash')::int,
    'bankProfileRows', count(dp.id) FILTER (WHERE dp.channel='bank')::int,
    'bankReferencePresent', COALESCE(bool_or(dp.bank_id IS NOT NULL), false),
    'ibanPresent', COALESCE(bool_or(dp.iban IS NOT NULL AND btrim(dp.iban) <> ''), false),
    'validFrom', min(dp.valid_from)::text,
    'validTo', max(dp.valid_to)::text
  )::text
    FROM person p
    LEFT JOIN person_disbursement_profile dp ON dp.person_id = p.id
   WHERE p.status <> 'archived' AND p.merged_into_person_id IS NULL AND p.name_ar='موظف اختبار E25'
`, { name: 'gx-b1-r2-g34-bank-profile-after-refusal', config }).result.trim()
assert.ok(readbackRaw, 'post-refusal profile SQL readback returned no JSON')
const after = JSON.parse(readbackRaw) as Record<string, unknown>
const outcome = {
  database: config.expectedDb,
  case: 'G34 missing bank IBAN safety refusal',
  actor,
  alias,
  actionUsed: 'e2.setDisbursement',
  submitted: { channel: 'bank', validFrom: '2026-07-01', bankProvided: false, ibanProvided: false, accountNameProvided: false },
  response: refusal,
  visibleError: visibleMessage ?? null,
  visibleRefusalText: visibleRefusalText ?? null,
  visibleRefusalHeading: Boolean(screenshotPath),
  baselineFromPriorSql: before,
  afterSqlReadback: after,
  profileUnchanged: after.personMatches === 1 && after.profileRows === 1 && after.cashProfileRows === 1 && after.bankProfileRows === 0 && after.bankReferencePresent === false && after.ibanPresent === false && after.validFrom === before.validFrom,
  screenshot: screenshotPath ? path.relative(config.runDir, screenshotPath) : null,
  capturedAt: new Date().toISOString(),
}
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
const output = path.join(config.runDir, 'data/gx-b1-r2-g34-bank-missing-iban-refusal.json')
writeFileSync(output, `${JSON.stringify(outcome, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(JSON.stringify({ output, status: outcome.response.status ?? null, fields: outcome.response.validationFieldPaths ?? [], visibleRefusalHeading: outcome.visibleRefusalHeading, profileUnchanged: outcome.profileUnchanged }) + '\n')
assert.equal(outcome.response.status, 422, 'missing bank coordinates should be refused by server validation')
assert.ok(Array.isArray(outcome.response.validationFieldPaths) && outcome.response.validationFieldPaths.includes('bank_id') && outcome.response.validationFieldPaths.includes('iban'), 'server refusal should identify missing bank and IBAN fields')
assert.equal(outcome.profileUnchanged, true, 'a rejected bank profile must not change saved payment coordinates')
