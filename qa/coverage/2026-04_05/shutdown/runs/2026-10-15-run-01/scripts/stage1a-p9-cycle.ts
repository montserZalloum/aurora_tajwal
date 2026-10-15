import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p9 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_shut0405_202605'
const cycleStart = '2026-04-13'
const cycleEnd = '2026-05-17'
const payrollLogin = 'QA-SHUT0405-PAYROLL'
const runDir = config.runDir
if (config.expectedDb !== database || config.apiPort !== 3650 || config.appPort !== 4823) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 P-9 requires the guarded 3650/4823 stack.')
}
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const query = (sql: string, name: string) => readonlyQuery(sql, { name: `shut0405-p9-${name}`, config }).result.trim()
const rules = JSON.parse(readFileSync(path.join(runDir, 'data/stage1a-rules-readback.json'), 'utf8')) as {
  database: string; cyclePayModelRule: { id: string; template: string; parameters: Record<string, unknown> }
}
if (rules.database !== database || rules.cyclePayModelRule.template !== 'flat_cycle') {
  throw new HarnessError('CONFIGURATION', 'P-9 needs the activated SHUT0405 flat_cycle rule read-back.')
}
const p0CycleCount = Number(query('SELECT count(*)::text FROM pay_cycle', 'cycle-count-before'))
if (p0CycleCount !== 0) throw new HarnessError('CONFIGURATION', `SHUT0405 P-9 expected no existing cycles before delta 1a, got ${p0CycleCount}.`)
const beforeScopeColumns = JSON.parse(query(`SELECT coalesce(json_agg(column_name ORDER BY column_name),'[]'::json)::text
  FROM information_schema.columns WHERE table_schema='public' AND table_name='pay_cycle'
    AND column_name IN ('legal_entity_id','client_id','site_id','department_id','work_package_ids')`, 'scope-columns')) as string[]

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: payrollLogin })
let beforeOptions: Array<{ value: string; label: string }> = []
let afterOptions: Array<{ value: string; label: string }> = []
let getPayCycles: { status: number; body: unknown } | null = null
let screenReadback = ''
let createResponse: { status: number; json?: unknown } | null = null
try {
  const page = await loginAs(context, payrollLogin, config)
  beforeOptions = await p9.readFreeDateCycles(page, { config })
  if (beforeOptions.length) throw new HarnessError('CONFIGURATION', `SHUT0405 P-9 unexpectedly lists preexisting cycles: ${JSON.stringify(beforeOptions)}.`)
  createResponse = await p9.createFreeDateCycle(page, {
    periodStart: cycleStart,
    periodEnd: cycleEnd,
    endMode: 'planned_editable',
    declaredStandardDayHours: 12,
    payModelRuleId: rules.cyclePayModelRule.id,
    advanceBatchId: null,
  }, { config, evidence: 'shot', evidenceKey: 'stage1a-p9-shut0405-free-date-cycle' })
  if (createResponse.status < 200 || createResponse.status >= 300) {
    throw new ProductError('API_NON_2XX', `SHUT0405 P-9 cycle create returned HTTP ${createResponse.status}.`, { status: createResponse.status, payload: createResponse.json })
  }
  const created = (createResponse.json as { cycle?: { id?: string } } | undefined)?.cycle
  if (!created?.id) throw new HarnessError('DATABASE', `P-9 create response omitted cycle.id: ${JSON.stringify(createResponse.json)}.`)
  await page.getByRole('button', { name: 'تحديث الدورة', exact: true }).waitFor({ state: 'visible', timeout: config.timeoutMs })
  await page.getByRole('button', { name: 'المشاركون', exact: true }).waitFor({ state: 'visible', timeout: config.timeoutMs })
  screenReadback = await page.locator('main').innerText()
  if (!screenReadback.includes('دورة 13/04/2026–17/05/2026')) {
    throw new ProductError('UI_FEEDBACK_MISMATCH', `P-9 did not show the saved SHUT0405 cycle summary: ${screenReadback}`)
  }
  afterOptions = await p9.readFreeDateCycles(page, { config })
  getPayCycles = await page.evaluate(async () => {
    const response = await fetch('/api/pay-cycles')
    return { status: response.status, body: await response.json() as unknown }
  })
} finally {
  await closeContext(context)
  await browser.close()
}

const createdId = ((createResponse?.json as { cycle?: { id?: string } } | undefined)?.cycle?.id) ?? ''
if (!createdId) throw new HarnessError('DATABASE', 'P-9 cycle id was not retained after the UI action.')
const raw = query(`
  SELECT json_build_object('id',pc.id,'kind',pc.kind,'status',pc.status,'legalEntityId',pc.legal_entity_id,
    'periodStart',to_char(pc.period_start,'YYYY-MM-DD'),'periodEnd',to_char(pc.period_end,'YYYY-MM-DD'),
    'endMode',pc.end_mode,'payModelRuleId',pc.pay_model_rule_id,'payModelRuleTemplate',rt.code,
    'advanceBatchId',pc.advance_batch_id,'declaredStandardDayHours',pc.declared_standard_day_hours,
    'workPackageIds',pc.work_package_ids,'openedBy',ua.login,'openedAt',pc.created_at::text,
    'clientScopeColumnPresent',EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='pay_cycle' AND column_name='client_id'),
    'siteScopeColumnPresent',EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='pay_cycle' AND column_name='site_id'),
    'departmentScopeColumnPresent',EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='pay_cycle' AND column_name='department_id'))::text
  FROM pay_cycle pc JOIN user_account ua ON ua.id=pc.opened_by
  LEFT JOIN rule r ON r.id=pc.pay_model_rule_id LEFT JOIN rule_template rt ON rt.id=r.template_id
  WHERE pc.id=${quote(createdId)}
`, 'cycle-readback')
if (!raw) throw new HarnessError('DATABASE', `P-9 cycle ${createdId} was not found in the guarded database.`)
const cycle = JSON.parse(raw) as Record<string, unknown>
if (cycle.kind !== 'free_date' || cycle.status !== 'open' || cycle.periodStart !== cycleStart || cycle.periodEnd !== cycleEnd
  || cycle.endMode !== 'planned_editable' || cycle.payModelRuleId !== rules.cyclePayModelRule.id
  || cycle.payModelRuleTemplate !== 'flat_cycle' || Number(cycle.declaredStandardDayHours) !== 12
  || cycle.advanceBatchId !== null || JSON.stringify(cycle.workPackageIds) !== '[]') {
  throw new HarnessError('DATABASE', `P-9 cycle database readback differs from the request: ${raw}`)
}
const apiRows = (getPayCycles?.body as { rows?: Array<{ id?: string }>; total_row_count?: number } | null)?.rows ?? []
const output = {
  database,
  actor: `${payrollLogin} / legal-entity-scoped payroll accountant`,
  cycle,
  p9Fields: {
    accepted: ['kind=free_date', 'period_start', 'end_mode=planned_editable', 'period_end', 'pay_model_rule_id=flat_cycle', 'declared_standard_day_hours=12', 'advance_batch_id=null', 'work_package_ids=[]'],
    advanceBatchCount: 0,
    advanceBatch: 'left blank; no advance batch was created or available in the p0 setup',
  },
  scopeFinding: {
    requested: { client: 'شركة العطارات للتشغيل والصيانة (OMCO)', site: 'العطارات — شت داون 2026', department: 'Shutdown' },
    representedByP9: { legalEntityId: cycle.legalEntityId, workPackageIds: cycle.workPackageIds },
    payCycleColumnsObserved: beforeScopeColumns,
    refusedOrAbsent: { clientScopeColumnPresent: cycle.clientScopeColumnPresent, siteScopeColumnPresent: cycle.siteScopeColumnPresent, departmentScopeColumnPresent: cycle.departmentScopeColumnPresent },
    result: 'P-9 has entity scope and optional work-package IDs only; it cannot express the requested client/site/department scope. No package or other scope workaround was created.',
  },
  p9ListReadback: { beforeOptions, afterOptions, getPayCycles, persistedCycleVisibleInOptions: afterOptions.some((row) => row.value === createdId), persistedCycleVisibleInApi: apiRows.some((row) => row.id === createdId) },
  p9PeoplePrerequisites: {
    populationAndParticipationPending: true,
    path: 'After selecting the cycle, click “المشاركون”; the “إضافة مشارك إلى الدورة” dialog is one participant at a time.',
    requiredForEachParticipant: ['existing person', 'active employment contract available for the cycle start', 'personal daily rate'],
    optionalFields: ['work package (none under the payroll-only ruling)', 'routing (direct or على راتبه)', 'source-document key/memo'],
    currentSituation: 'No people, contracts, participants, or work packages exist yet; these P-9 steps are deferred to delta 1b.',
    impact: 'The required scoped payroll account listed the saved cycle in the UI and GET /api/pay-cycles. Delta 1b should use the QA-SHUT0405 payroll account with the same legal-entity scope; the earlier p0 U-104 smoke had no scoped QA account and its list was empty.',
  },
  screenReadback: screenReadback.slice(0, 3500),
  createResponse: createResponse?.json,
  productFindings: getPayCycles?.status === 200 && !apiRows.some((row) => row.id === createdId) ? [{
    classification: 'product',
    finding: 'P-9 create returns and displays the cycle, and SQL persists it, but both the cycle options and GET /api/pay-cycles omit it.',
    p9OptionVisible: afterOptions.some((row) => row.value === createdId),
    getPayCyclesVisible: apiRows.some((row) => row.id === createdId),
  }] : [],
}
const outputPath = path.join(runDir, 'data/stage1a-p9-cycle.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS SHUT0405 P-9 cycle ${JSON.stringify({ id: createdId, period: `${cycleStart}–${cycleEnd}`, flatCycleRuleId: cycle.payModelRuleId, entityOnly: true, optionsVisible: output.p9ListReadback.persistedCycleVisibleInOptions, apiVisible: output.p9ListReadback.persistedCycleVisibleInApi, output: 'data/stage1a-p9-cycle.json' })}\n`)
