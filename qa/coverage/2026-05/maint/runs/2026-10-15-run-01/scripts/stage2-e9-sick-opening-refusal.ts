import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { e9 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_maint05_202605'
const hrLogin = 'QA-MAINT05-HR'
const batchName = 'MAINT05-MAY26-SICK-OPENING'
const sourceRef = 'MAINT05-SICK-OPENING-N01'
const startDate = '2026-05-01'
if (config.expectedDb !== database || config.apiPort !== 3640 || config.appPort !== 4813) {
  throw new HarnessError('CONFIGURATION', 'MAINT05 E-9 sick-balance attempt requires the guarded 3640/4813 stack.')
}
const registered = JSON.parse(readFileSync(path.join(config.runDir, 'data/registered-people.json'), 'utf8')) as Array<{ alias: string; personId: string; jobNumber: string }>
const n01 = registered.find((person) => person.alias === 'N01')
if (!n01) throw new HarnessError('CONFIGURATION', 'MAINT05 E-9 sick-balance attempt could not find N01.')
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const query = (sql: string, name: string) => readonlyQuery(sql, { name: `maint05-stage2-e9-${name}`, config }).result.trim()
const entityRaw = query(`SELECT json_build_object('id',id)::text FROM legal_entity WHERE code='TAJWAL' AND is_default IS TRUE AND status='active'`, 'default-entity')
if (!entityRaw) throw new HarnessError('DATABASE', 'MAINT05 E-9 requires p0 default legal entity Tajwal.')
const entityId = (JSON.parse(entityRaw) as { id: string }).id
const typeRaw = query(`SELECT json_build_object('id',id,'carriesOver',carries_over,'kind',kind)::text FROM leave_type
  WHERE legal_entity_id=${quote(entityId)} AND name_ar='إجازة مرضية' AND archived_at IS NULL`, 'sick-type-before')
if (!typeRaw) throw new HarnessError('DATABASE', 'MAINT05 E-9 attempt could not find the scoped A-7 sick type.')
const sickType = JSON.parse(typeRaw) as { id: string; carriesOver: boolean; kind: string }
if (sickType.kind !== 'sick') throw new HarnessError('DATABASE', `MAINT05 A-7 leave type is not sick: ${JSON.stringify(sickType)}.`)
const existingBatch = JSON.parse(query(`SELECT coalesce(json_agg(json_build_object('id',id,'status',status,'asOf',as_of_date::text)
  ORDER BY opened_at),'[]'::json)::text FROM opening_balance_batch WHERE legal_entity_id=${quote(entityId)} AND label_ar=${quote(batchName)}`, 'batch-before')) as Array<{ id: string; status: string; asOf: string }>
if (existingBatch.length > 1) throw new HarnessError('DATABASE', 'MAINT05 E-9 sick opening batch name is duplicated.')
const existingPlan = query(`SELECT coalesce(json_agg(json_build_object('id',id,'status',status,'days',days::text,'kind',kind)
  ORDER BY id),'[]'::json)::text FROM opening_balance_plan WHERE source_ref=${quote(sourceRef)} AND status<>'void'`, 'plan-before')
if (JSON.parse(existingPlan).length) throw new HarnessError('DATABASE', `MAINT05 E-9 refusal probe source reference already exists: ${existingPlan}.`)

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: hrLogin })
let attempt: Record<string, unknown>
let refusalShot: string | null = null
try {
  const hr = await loginAs(context, hrLogin, config)
  if (!existingBatch.length) {
    const opened = await e9.openBatch(hr, { asOf: startDate, label: batchName, source: 'customer' }, { config, evidence: 'shot', evidenceKey: 'stage2-e9-maint05-sick-opening-batch' })
    if (opened.status < 200 || opened.status >= 300) throw new ProductError('API_NON_2XX', `E-9 batch open returned HTTP ${opened.status}.`, { status: opened.status })
  }
  const batchAfterOpen = JSON.parse(query(`SELECT json_build_object('id',id,'status',status,'asOf',as_of_date::text,'source',control_source)::text
    FROM opening_balance_batch WHERE legal_entity_id=${quote(entityId)} AND label_ar=${quote(batchName)}`, 'batch-after-open')) as { id: string; status: string; asOf: string; source: string }
  if (batchAfterOpen.asOf !== startDate || batchAfterOpen.source !== 'customer') {
    throw new HarnessError('DATABASE', `MAINT05 E-9 batch differs from the opening-balance input: ${JSON.stringify(batchAfterOpen)}.`)
  }
  if (sickType.carriesOver) {
    attempt = { result: 'workaround-not-needed', reason: 'A-7 sick type was already carrying over before the E-9 attempt.', carriesOver: true }
  } else {
    try {
      const created = await e9.createPlan(hr, {
        batch: batchName,
        kind: 'leave_balance',
        person: n01.jobNumber,
        sourceRef,
        days: '14.00',
        leaveType: 'إجازة مرضية',
        contractYearAnchor: '2026-01-01',
        note: 'CONVENTION SICK-OPENING: 14 statutory sick days for 2026, used 0; first E-9 refusal probe before the Golden G-81 A-7 carry-over workaround.',
      }, { config, evidence: 'shot', evidenceKey: 'stage2-e9-maint05-sick-opening-refusal' })
      attempt = { result: 'accepted', status: created.status, sourceRef, planId: created.planId ?? null }
    } catch (error) {
      if (!(error instanceof ProductError) || error.status === undefined || error.status < 400) throw error
      refusalShot = path.join(config.runDir, 'screenshots/stage2-e9-maint05-sick-opening-refusal.png')
      mkdirSync(path.dirname(refusalShot), { recursive: true, mode: 0o700 })
      await context.pages()[0]!.screenshot({ path: refusalShot, fullPage: true })
      attempt = { result: 'refused', status: error.status, message: error.message, payload: error.payload ?? null, text: JSON.stringify(error.payload ?? error.message) }
    }
  }

  const plansAfter = query(`SELECT coalesce(json_agg(json_build_object('id',id,'sourceRef',source_ref,'status',status,'kind',kind,'days',days::text)
    ORDER BY id),'[]'::json)::text FROM opening_balance_plan WHERE source_ref=${quote(sourceRef)} AND status<>'void'`, 'plan-after')
  if (JSON.parse(plansAfter).length && attempt.result === 'refused') {
    throw new HarnessError('DATABASE', `E-9 refused response but unexpectedly persisted a plan: ${plansAfter}.`)
  }
  const planHasCarryText = String(attempt.text ?? '').toLowerCase().includes('carry') || String(attempt.text ?? '').includes('ترحيل')
  const balanceCheck = query(`SELECT json_build_object('annual',lt.annual_entitlement_days::text,'carriesOver',lt.carries_over,
    'requests',coalesce((SELECT count(*)::int FROM leave_request lr JOIN person p ON p.id=lr.person_id
      WHERE p.id IN (${registered.filter((person) => ['N01','N07','N16','N23'].includes(person.alias)).map((person) => quote(person.personId)).join(',')})
        AND lr.leave_type_id=lt.id AND lr.status='requested'),0))::text
    FROM leave_type lt WHERE lt.id=${quote(sickType.id)}`, 'sick-state')
  const result = { database, actor: `${hrLogin} / scoped HR owning role`, batch: batchAfterOpen,
    typeBefore: sickType, attemptedPlan: { alias: 'N01', sourceRef, days: '14.00', anchor: '2026-01-01' }, attempt, persistedPlanRows: JSON.parse(plansAfter),
    sickState: JSON.parse(balanceCheck), refusalNamesCarryOverWorkaround: planHasCarryText, screenshot: refusalShot }
  const output = path.join(config.runDir, 'data/stage2-e9-sick-opening-refusal.json')
  mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
  writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`MAINT05 E-9 sick balance attempt ${JSON.stringify({ database, result: attempt.result, status: attempt.status ?? null, batchStatus: batchAfterOpen.status, carriesOver: sickType.carriesOver })}\n`)
  if (attempt.result === 'refused' && !planHasCarryText) {
    throw new HarnessError('CONFIGURATION', `E-9 refusal text does not identify the documented carry-over workaround; stop and review ${output}.`)
  }
} finally {
  await closeContext(context)
  await browser.close()
}
