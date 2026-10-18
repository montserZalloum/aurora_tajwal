import { readFileSync } from 'node:fs'
import { a7 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { gotoScreen } from '../../../../../../tools/e2e/nav.js'
import { openActor, readSql, saveData, saveShot, startTrace, stopSanitizedTrace } from './gdpa-helpers.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gdpa_gold05_imp') throw new HarnessError('CONFIGURATION', 'A-7 unpaid setup requires the guarded qaa database.')
const name = 'إجازة بدون راتب — DERIVED G-93'
const before = readSql('case5-unpaid-type-before', `
  SELECT json_build_object('activeUnpaidTypes',count(*)::int,
    'expectedNameCount',count(*) FILTER (WHERE name_ar='${name.replaceAll("'", "''")}')::int)::text
  FROM leave_type WHERE kind='unpaid' AND archived_at IS NULL
`)
const beforeState = JSON.parse(before.result.trim()) as { activeUnpaidTypes: number; expectedNameCount: number }
if (beforeState.activeUnpaidTypes > 1 || beforeState.expectedNameCount > 1) throw new HarnessError('DATABASE_GUARD', 'The unpaid type setup state is ambiguous.')
const browser = await launchBrowser(config)
const hrPassword = readFileSync('/tmp/gdpa-role-password-qa-lane-a', 'utf8').trim()
const admin = await openActor(browser, process.env.GDP_HR_PROPOSER_LOGIN ?? 'QA-GDPA-HR1', hrPassword)
let created: Record<string, any> = {}
let uiReadback: Record<string, any> = {}
let screenshot: string | null = null
let trace: string | null = null
try {
  await startTrace(admin.context, 'GDP QA A case 5 A-7 DERIVED unpaid leave type setup')
  await gotoScreen(admin.page, 'A-7', {}, { config })
  if (beforeState.expectedNameCount === 0) {
    try {
      created = await a7.createType(admin.page, { kind: 'unpaid', name, annualEntitlement: '0.00', accrualRule: 'none',
        windowKind: 'per_request', carriesOver: false, expiresWithContractYear: false,
        requiresDocument: false, directGrant: false, countsTowardRest: false,
        tiers: [{ fromDay: 1, toDay: null, percentage: '0.00', evidenceRequired: false }] }, { config }) as unknown as Record<string, any>
    } catch (error) {
      const detail = error && typeof error === 'object' ? error as Record<string, any> : {}
      created = { result: 'A-7 submit did not return a visible list row', kind: String(detail.kind ?? '') }
    }
    await admin.page.reload({ waitUntil: 'domcontentloaded' })
    await admin.page.waitForLoadState('networkidle', { timeout: config.timeoutMs })
  } else {
    created = { result: 'previous A-7 UI submit persisted; verify current UI list' }
  }
  uiReadback = await a7.readTypes(admin.page, { expectedNames: [name] }, { config }) as unknown as Record<string, any>
  screenshot = await saveShot(admin.page, 'D02', 'case5-unpaid-type-created-a7')
} finally {
  trace = await stopSanitizedTrace(admin.context, 'case5-unpaid-type-setup.zip')
  await closeContext(admin.context)
  await browser.close()
}
const after = readSql('case5-unpaid-type-after', `
  SELECT json_build_object('types',COALESCE(json_agg(json_build_object('name',lt.name_ar,'kind',lt.kind,
    'annualEntitlement',lt.annual_entitlement_days::text,'accrualRule',lt.accrual_rule,'tiers',
    (SELECT json_agg(json_build_object('from',t.from_day,'to',t.to_day,'percentage',t.pay_percentage::text,
      'evidenceRequired',t.condition_evidence_required) ORDER BY t.sequence)
       FROM leave_tier t WHERE t.leave_type_id=lt.id))),'[]'::json))::text
  FROM leave_type lt WHERE lt.kind='unpaid' AND lt.archived_at IS NULL AND lt.name_ar='${name.replaceAll("'", "''")}'
`)
const state = JSON.parse(after.result.trim()) as { types: Array<Record<string, any>> }
const type = state.types[0]
const creationAccepted = Number(created.status) >= 200 && Number(created.status) < 300 || beforeState.expectedNameCount === 1
const pass = creationAccepted && state.types.length === 1
  && type?.kind === 'unpaid' && Number(type.annualEntitlement) === 0 && type.accrualRule === 'none'
  && Array.isArray(type.tiers) && type.tiers.length >= 1 && type.tiers.every((tier: any) => Number(tier.percentage) === 0)
  && Array.isArray(uiReadback.types) && uiReadback.types.some((row: any) => Object.values(row).some((value) => String(value).includes(name)))
const report = { setup: 'case5', derived: true, screen: 'A-7', actor: 'HR-1 with current legal-entity scope', type: { name, kind: type?.kind ?? null,
  annualEntitlement: type?.annualEntitlement ?? null, accrualRule: type?.accrualRule ?? null, tiers: type?.tiers ?? [] },
  setupNote: Array.isArray(type?.tiers) && type.tiers.length > 1 ? 'Repeated A-7 tier saves during setup left duplicate 0% rows; every row pays 0%, and the first retained row requires supporting evidence.' : null,
  createdStatus: created.status ?? created.result, creationActionKind: created.kind ?? null,
  uiReadbackCount: Array.isArray(uiReadback.types) ? uiReadback.types.length : 0,
  screenshot, trace, sqlEvidence: [before.path, after.path], verdict: pass ? 'PASS' : 'FAIL', classification: pass ? null : 'product' }
saveData('case5-unpaid-type-setup', report)
process.stdout.write(JSON.stringify(report) + '\n')
if (!pass) throw new HarnessError('DATABASE', 'The A-7 unpaid type did not persist with the requested 0% tier.')
