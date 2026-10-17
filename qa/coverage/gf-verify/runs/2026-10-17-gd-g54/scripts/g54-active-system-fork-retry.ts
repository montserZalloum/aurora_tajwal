import { chmodSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a9, a10, p2, p4 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../tools/e2e/errors.js'
import { sanitizeTraceArchive } from '../../../../../../tools/e2e/evidence.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
const expectedDb = 'tajwal_qa_gd_g54_jpmc07_browser3'
if (config.expectedDb !== expectedDb || config.apiPort !== 3745 || config.appPort !== 4945) {
  throw new HarnessError('CONFIGURATION', 'G-54 active-system retry requires the guarded migrated clone on ports 3745/4945.')
}

const runDir = config.runDir
const siteName = 'الأبيض'
const departmentName = 'Belt JPMC'
const date = '2026-07-31'
const period = '2026-07'
const sourcePeoplePath = path.join(config.worktree, 'qa/coverage/2026-07/jpmc-shadeeh/runs/2026-10-12-run-01/data/registered-people.json')
const sourcePeople = JSON.parse(readFileSync(sourcePeoplePath, 'utf8')) as any
const peopleRows: any[] = Array.isArray(sourcePeople) ? sourcePeople : sourcePeople.people ?? sourcePeople.rows ?? []
const jobNumber = (alias: string) => {
  const row = peopleRows.find(item => item.alias === alias)
  const value = String(row?.jobNumber ?? row?.masterJobNumber ?? row?.master_job_number ?? '')
  if (!/^\d{5}$/.test(value)) throw new HarnessError('CONFIGURATION', `Registered synthetic alias ${alias} did not resolve to its fixture key.`)
  return value
}
const targetJob = jobNumber('J01')
const controlJob = jobNumber('J03')
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const ensureDir = (directory: string) => mkdirSync(directory, { recursive: true, mode: 0o700 })
const writeJson = (relativePath: string, value: unknown) => {
  const target = path.join(runDir, relativePath)
  ensureDir(path.dirname(target))
  writeFileSync(target, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  chmodSync(target, 0o600)
}
const privateTokens = new Set<string>()
const redact = (value: string) => {
  let safe = value
  for (const token of [...privateTokens].sort((a, b) => b.length - a.length)) safe = safe.replaceAll(token, '[REDACTED]')
  return safe.replace(/(?<![A-Za-z0-9-])\d{5,20}(?![A-Za-z0-9-])/g, '[ID]')
    .replace(/\b[0-9A-HJKMNP-TV-Z]{24,32}\b/gi, '[ID]')
}
function readEphemeralJson<T>(sql: string, name: string): T {
  const result = readonlyQuery(sql, { name, config })
  try {
    return JSON.parse(result.result.trim()) as T
  } finally {
    if (existsSync(result.path)) unlinkSync(result.path)
  }
}
function returnedId(value: unknown, excludedId: string): string | undefined {
  if (!value || typeof value !== 'object') return undefined
  if (Array.isArray(value)) {
    for (const child of value) {
      const found = returnedId(child, excludedId)
      if (found) return found
    }
    return undefined
  }
  const object = value as Record<string, unknown>
  if (typeof object.id === 'string' && /^[0-9A-HJKMNP-TV-Z]{26}$/.test(object.id) && object.id !== excludedId) return object.id
  for (const child of Object.values(object)) {
    const found = returnedId(child, excludedId)
    if (found) return found
  }
  return undefined
}
async function captureSafe(page: import('playwright-core').Page, filename: string, mode: 'rule' | 'p4' = 'rule') {
  const css = mode === 'p4'
    ? 'aside>div:last-child{visibility:hidden!important} [data-testid="p4-person-search"],[data-testid="p4-person-search-input"],[data-testid="person-picker-input"]{color:transparent!important;text-shadow:none!important} [data-testid="p4-person-search-option"]{visibility:hidden!important}'
    : 'aside>div:last-child{visibility:hidden!important} footer>div:first-child>span:first-child{visibility:hidden!important}'
  await page.addStyleTag({ content: css })
  await page.evaluate(`(tokens) => {
    const scrub = value => {
      let safe = value
      for (const token of tokens) safe = safe.replaceAll(token, '[REDACTED]')
      return safe.replace(/(?<![A-Za-z0-9-])\\d{5,20}(?![A-Za-z0-9-])/g, '[ID]')
        .replace(/\\b[0-9A-HJKMNP-TV-Z]{24,32}\\b/gi, '[ID]')
    }
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    let node = null
    while ((node = walker.nextNode())) node.nodeValue = scrub(node.nodeValue || '')
    for (const field of document.querySelectorAll('input,textarea')) field.value = scrub(field.value)
  }`, [...privateTokens].sort((a, b) => b.length - a.length))
  const target = path.join(runDir, 'screenshots', filename)
  ensureDir(path.dirname(target))
  await page.screenshot({ path: target, animations: 'disabled', fullPage: true, timeout: 20_000 })
  chmodSync(target, 0o600)
}

type Preflight = {
  database: string
  source: { id: string; name: string; kind: string; status: string; version: number; ruleCount: number }
  target: { jobNo: string; personId: string; personName: string; contractId: string; attendanceType: string; payRateKind: string; payRate: string; siteId: string; siteName: string; departmentId: string; departmentName: string }
  control: { jobNo: string; personId: string; personName: string; contractId: string; attendanceType: string; payRateKind: string; siteId: string; departmentId: string }
  restRule: { id: string; kind: string; priority: number; targeting: Record<string, unknown>; parameters: Record<string, unknown>; template: string; templateVersion: number }
  periods: Array<{ yearMonth: string; status: string }>
}
const preflightSql = `
WITH source AS (
  SELECT rs.*,(SELECT count(*)::int FROM rule r WHERE r.rule_set_id=rs.id AND r.archived_at IS NULL) AS rule_count
    FROM rule_set rs WHERE rs.kind='system' AND rs.status='active' ORDER BY rs.version DESC,rs.created_at DESC LIMIT 1
), target AS (
  SELECT p.master_job_number AS job_no,p.id AS person_id,p.name_ar AS person_name,ec.id AS contract_id,
         ec.attendance_type,ec.pay_rate_kind,ec.pay_rate::text AS pay_rate,s.id AS site_id,s.name_ar AS site_name,
         d.id AS department_id,d.name_ar AS department_name
    FROM person p JOIN employment_contract ec ON ec.id=p.primary_contract_id
    JOIN site s ON s.id=ec.site_id JOIN department d ON d.id=ec.department_id
   WHERE p.master_job_number=${quote(targetJob)} AND ec.effective_from<=DATE ${quote(date)}
     AND (ec.effective_to IS NULL OR ec.effective_to>DATE ${quote(date)})
), control AS (
  SELECT p.master_job_number AS job_no,p.id AS person_id,p.name_ar AS person_name,ec.id AS contract_id,
         ec.attendance_type,ec.pay_rate_kind,s.id AS site_id,d.id AS department_id
    FROM person p JOIN employment_contract ec ON ec.id=p.primary_contract_id
    JOIN site s ON s.id=ec.site_id JOIN department d ON d.id=ec.department_id
   WHERE p.master_job_number=${quote(controlJob)} AND ec.effective_from<=DATE ${quote(date)}
     AND (ec.effective_to IS NULL OR ec.effective_to>DATE ${quote(date)})
), rest_rule AS (
  SELECT r.id,r.kind,r.priority,r.targeting,r.parameters,t.code AS template,t.template_version
    FROM source s JOIN rule r ON r.rule_set_id=s.id JOIN rule_template t ON t.id=r.template_id
   WHERE r.kind='rest_day_multiplier' AND r.archived_at IS NULL
     AND r.targeting @> jsonb_build_object('all',jsonb_build_array(
       jsonb_build_object('op','eq','attr','site','value',(SELECT site_id FROM target)),
       jsonb_build_object('op','eq','attr','attendance_type','value','يوميات')))
   ORDER BY r.priority DESC,r.id LIMIT 1
)
SELECT json_build_object(
  'database',current_database(),
  'source',(SELECT json_build_object('id',id,'name',name,'kind',kind,'status',status,'version',version,'ruleCount',rule_count) FROM source),
  'target',(SELECT json_build_object('jobNo',job_no,'personId',person_id,'personName',person_name,'contractId',contract_id,
    'attendanceType',attendance_type,'payRateKind',pay_rate_kind,'payRate',pay_rate,'siteId',site_id,'siteName',site_name,
    'departmentId',department_id,'departmentName',department_name) FROM target),
  'control',(SELECT json_build_object('jobNo',job_no,'personId',person_id,'personName',person_name,'contractId',contract_id,
    'attendanceType',attendance_type,'payRateKind',pay_rate_kind,'siteId',site_id,'departmentId',department_id) FROM control),
  'restRule',(SELECT json_build_object('id',id,'kind',kind,'priority',priority,'targeting',targeting,'parameters',parameters,
    'template',template,'templateVersion',template_version) FROM rest_rule),
  'periods',(SELECT COALESCE(json_agg(json_build_object('yearMonth',year_month,'status',status) ORDER BY year_month),'[]'::json)
    FROM accounting_period WHERE legal_entity_id=(SELECT legal_entity_id FROM source))
)::text`
const preflight = readEphemeralJson<Preflight>(preflightSql, 'g54-active-system-fork-preflight')
if (preflight.database !== expectedDb || preflight.source.kind !== 'system' || preflight.source.status !== 'active'
  || preflight.target.attendanceType !== 'يوميات' || preflight.target.payRateKind !== 'daily'
  || preflight.control.attendanceType !== 'يوميات' || preflight.restRule.kind !== 'rest_day_multiplier'
  || preflight.restRule.templateVersion !== 1 || preflight.target.siteName !== siteName
  || preflight.target.departmentName !== departmentName || preflight.control.siteId !== preflight.target.siteId
  || preflight.control.departmentId !== preflight.target.departmentId) {
  throw new HarnessError('DATABASE', 'G-54 active-fork preflight did not find the JPMC daily-wage target, same-site control, and active system rule.')
}

for (const value of [
  targetJob, controlJob, preflight.source.id, preflight.source.name,
  preflight.target.personId, preflight.target.personName, preflight.target.contractId,
  preflight.target.siteId, preflight.target.departmentId, preflight.control.personId,
  preflight.control.personName, preflight.control.contractId, preflight.restRule.id,
  'U-104', 'U-140', 'qa-jpmc-clientrep',
]) if (value && value.length >= 4) privateTokens.add(value)

const browser = await launchBrowser(config)
const payrollContext = await createContext(browser, { config, userId: 'U-104' })
const managerContext = await createContext(browser, { config, userId: 'U-140' })
let traceStarted = false
const tracePath = path.join(runDir, 'traces/g54-p2-to-p4-active-fork.zip')
let result: Record<string, unknown> = { database: expectedDb, sourceKind: preflight.source.kind, sourceStatus: preflight.source.status, sourceVersion: preflight.source.version }
try {
  const payroll = await loginAs(payrollContext, 'U-104', config)
  const manager = await loginAs(managerContext, 'U-140', config)

type DraftMeta = { id: string; name: string; kind: string; status: string; version: number; forkedFromId: string; ruleCount: number; copiedRuleDifferences: number; changedKinds: string[] }
const existingDraftSql = `SELECT COALESCE((SELECT json_build_object('id',draft.id,'name',draft.name,'kind',draft.kind,'status',draft.status,
  'version',draft.version,'forkedFromId',draft.forked_from_id,
  'ruleCount',(SELECT count(*)::int FROM rule r WHERE r.rule_set_id=draft.id AND r.archived_at IS NULL),
  'copiedRuleDifferences',0)::text FROM rule_set draft
  WHERE draft.kind='system' AND draft.status='draft' AND draft.forked_from_id=${quote(preflight.source.id)}
    AND draft.created_by=(SELECT id FROM user_account WHERE login='U-104') ORDER BY draft.created_at DESC LIMIT 1),'null')`
let forkId = ''
let forkPerformed = false
const existingDraft = readEphemeralJson<DraftMeta | null>(existingDraftSql, 'g54-active-system-existing-fork')
if (existingDraft?.id) forkId = existingDraft.id
else {
  const forked = await a9.forkRuleSet(payroll, { ruleSet: preflight.source.name, ruleSetId: preflight.source.id }, { config, evidence: 'none' })
  if (forked.status < 200 || forked.status >= 300) throw new ProductError('API_NON_2XX', `A-9 active-system fork returned HTTP ${forked.status}.`)
  forkId = returnedId(forked.json, preflight.source.id) ?? ''
  forkPerformed = true
}
if (!forkId) throw new HarnessError('DATABASE', 'A-9 returned no distinct draft id for the active-system fork.')
privateTokens.add(forkId)
await a9.readRuleSets(payroll, {}, { config })
await captureSafe(payroll, 'g54-a9-active-system-fork-created.png')

const draftSql = `
  SELECT json_build_object('id',draft.id,'name',draft.name,'kind',draft.kind,'status',draft.status,'version',draft.version,
    'forkedFromId',draft.forked_from_id,'ruleCount',(SELECT count(*)::int FROM rule r WHERE r.rule_set_id=draft.id AND r.archived_at IS NULL),
    'copiedRuleDifferences',(SELECT count(*)::int FROM (
      (SELECT kind,targeting,priority,scope_level,template_id,parameters,notes,sort_order FROM rule WHERE rule_set_id=${quote(preflight.source.id)} AND archived_at IS NULL
       EXCEPT SELECT kind,targeting,priority,scope_level,template_id,parameters,notes,sort_order FROM rule WHERE rule_set_id=draft.id AND archived_at IS NULL)
      UNION ALL
      (SELECT kind,targeting,priority,scope_level,template_id,parameters,notes,sort_order FROM rule WHERE rule_set_id=draft.id AND archived_at IS NULL
       EXCEPT SELECT kind,targeting,priority,scope_level,template_id,parameters,notes,sort_order FROM rule WHERE rule_set_id=${quote(preflight.source.id)} AND archived_at IS NULL)
    ) differences),
    'changedKinds',(SELECT COALESCE(array_agg(DISTINCT kind),'{}'::text[]) FROM (
      (SELECT kind,targeting,priority,scope_level,template_id,parameters,notes,sort_order FROM rule WHERE rule_set_id=${quote(preflight.source.id)} AND archived_at IS NULL
       EXCEPT SELECT kind,targeting,priority,scope_level,template_id,parameters,notes,sort_order FROM rule WHERE rule_set_id=draft.id AND archived_at IS NULL)
      UNION ALL
      (SELECT kind,targeting,priority,scope_level,template_id,parameters,notes,sort_order FROM rule WHERE rule_set_id=draft.id AND archived_at IS NULL
       EXCEPT SELECT kind,targeting,priority,scope_level,template_id,parameters,notes,sort_order FROM rule WHERE rule_set_id=${quote(preflight.source.id)} AND archived_at IS NULL)
    ) differences))::text
  FROM rule_set draft WHERE draft.id=${quote(forkId)}`
const draft = readEphemeralJson<DraftMeta>(draftSql, 'g54-active-system-fork-lineage')
if (draft.kind !== 'system' || draft.status !== 'draft' || draft.forkedFromId !== preflight.source.id
    || draft.ruleCount !== preflight.source.ruleCount
    || (draft.copiedRuleDifferences !== 0 && !(draft.copiedRuleDifferences === 2 && draft.changedKinds.length === 1 && draft.changedKinds[0] === 'rest_day_multiplier'))) {
    throw new HarnessError('DATABASE', 'The A-9 draft was not a complete system fork of the current active set.')
  }

  type RuleMeta = { id: string; kind: string; priority: number; parameters: Record<string, unknown>; targeting: Record<string, unknown>; template: string; templateVersion: number }
  const ruleSql = `SELECT json_build_object('id',r.id,'kind',r.kind,'priority',r.priority,'parameters',r.parameters,
    'targeting',r.targeting,'template',t.code,'templateVersion',t.template_version)::text
    FROM rule r JOIN rule_template t ON t.id=r.template_id WHERE r.rule_set_id=${quote(forkId)}
      AND r.kind='rest_day_multiplier' AND r.archived_at IS NULL
      AND r.targeting @> jsonb_build_object('all',jsonb_build_array(
        jsonb_build_object('op','eq','attr','site','value',${quote(preflight.target.siteId)}),
        jsonb_build_object('op','eq','attr','attendance_type','value','يوميات')))
    ORDER BY r.priority DESC,r.id LIMIT 1`
  const draftRule = readEphemeralJson<RuleMeta>(ruleSql, 'g54-active-system-fork-rest-rule')
  if (draftRule.kind !== 'rest_day_multiplier' || (draftRule.templateVersion !== 1 && draftRule.templateVersion !== 2)) {
    throw new HarnessError('DATABASE', 'The active-system fork has no matching site-scoped daily-wage rest rule.')
  }
  privateTokens.add(draftRule.id)

  const beforeEditor = await a10.readRuleEditor(payroll, { ruleSetId: forkId, ruleId: draftRule.id }, { config })
  if (beforeEditor.kind !== 'rest_day_multiplier') throw new HarnessError('UI_FEEDBACK_MISMATCH', 'A-10 did not open the copied site daily-wage rest rule.')
  const saved = await a10.editRule(payroll, {
    ruleId: draftRule.id,
    ruleSetId: forkId,
    kind: 'rest_day_multiplier',
    template: 'default · v2',
    priority: draftRule.priority,
    targeting: { conditions: [
      { attribute: 'site', operator: 'eq', value: preflight.target.siteId },
      { attribute: 'attendance_type', operator: 'eq', value: 'يوميات' },
    ] },
    parameters: { enabled: true, variant: 'flat_per_hour', multiplier: '0.5714', flat_hourly: '1.0000' },
    notes: 'G-54 retry: JPMC daily-wage rest work is priced at the written flat 1.00 JOD/hour rate.',
  }, { config, evidence: 'none' })
  if (saved.status < 200 || saved.status >= 300) throw new ProductError('API_NON_2XX', `A-10 active-fork edit returned HTTP ${saved.status}.`)
  const afterEditor = await a10.readRuleEditor(payroll, { ruleSetId: forkId, ruleId: draftRule.id }, { config })
  const afterRule = readEphemeralJson<RuleMeta>(`SELECT json_build_object('id',r.id,'kind',r.kind,'priority',r.priority,
    'parameters',r.parameters,'targeting',r.targeting,'template',t.code,'templateVersion',t.template_version)::text
    FROM rule r JOIN rule_template t ON t.id=r.template_id WHERE r.id=${quote(draftRule.id)} AND r.archived_at IS NULL`,
    'g54-active-system-fork-a10-readback')
  if (afterEditor.kind !== 'rest_day_multiplier' || afterRule.templateVersion !== 2
    || afterRule.parameters.variant !== 'flat_per_hour' || afterRule.parameters.flat_hourly !== '1.0000') {
    throw new HarnessError('UI_FEEDBACK_MISMATCH', 'A-10 plus SQL did not read back the flat 1.0000 JOD/hour active-fork rule.')
  }
  await captureSafe(payroll, 'g54-a10-active-system-fork-flat-rest-rule.png')

  const completeness = await a9.runCompleteness(manager, { ruleSetId: forkId }, { config, evidence: 'none' })
  if (completeness.status < 200 || completeness.status >= 300) throw new ProductError('API_NON_2XX', `A-12 active-fork completeness returned HTTP ${completeness.status}.`)
  const completenessBody = completeness.json as { errorCount?: number; warningCount?: number; cohortCount?: number }
  if (completenessBody.errorCount !== 0) {
    result = { ...result, draftVersion: draft.version, a10HttpStatus: saved.status, completeness: completenessBody, verdict: 'BLOCKED', classification: 'environment' }
    writeJson('data/g54-active-fork-retry.json', result)
    throw new HarnessError('DATABASE', `A-12 reported ${completenessBody.errorCount ?? 'unknown'} errors for the correctly forked draft.`)
  }

  const dryRun = await a9.dryRun(manager, { ruleSet: draft.name, ruleSetId: forkId, period, effectiveFrom: '2026-07-01' }, { config, evidence: 'none' })
  if (dryRun.status < 200 || dryRun.status >= 300) throw new ProductError('API_NON_2XX', `A-9 active-fork dry-run returned HTTP ${dryRun.status}.`)
  const jobId = String((dryRun.json as Record<string, unknown>).job_id ?? '')
  if (!jobId) throw new HarnessError('UI_FEEDBACK_MISMATCH', 'A-9 did not return a dry-run job id.')
  privateTokens.add(jobId)
  const job = await manager.evaluate(async ({ ruleSetId, jobId }) => {
    for (let attempt = 0; attempt < 120; attempt += 1) {
      const response = await fetch(`/api/rule-sets/${ruleSetId}/dry-run-jobs/${jobId}`, { credentials: 'include' })
      const body = await response.json().catch(() => ({})) as Record<string, unknown>
      if (body.status === 'complete' || body.status === 'failed') return { httpStatus: response.status, ...body }
      await new Promise(resolve => setTimeout(resolve, 1000))
    }
    return { httpStatus: 0, status: 'timeout' }
  }, { ruleSetId: forkId, jobId })
  result = { ...result, draftVersion: draft.version, forkKind: draft.kind, forkStatus: draft.status, forkPerformedInThisInvocation: forkPerformed,
    forkRuleCount: draft.ruleCount, copiedRuleDifferences: draft.copiedRuleDifferences,
    a10HttpStatus: saved.status, a10Kind: afterEditor.kind, a10TemplateVersion: afterRule.templateVersion,
    a10Variant: afterRule.parameters.variant, a10FlatHourly: afterRule.parameters.flat_hourly,
    completeness: completenessBody, dryRunHttpStatus: dryRun.status,
    dryRun: { status: job.status, reportId: job.report_id ? '[REDACTED]' : null,
      errorCode: (job.error as Record<string, unknown> | undefined)?.code ?? null,
      errorMessage: redact(String((job.error as Record<string, unknown> | undefined)?.message_en ?? '')) } }
  if (job.status !== 'complete') {
    result = { ...result, verdict: 'BLOCKED', classification: job.status === 'failed' ? 'uncertain' : 'harness' }
    writeJson('data/g54-active-fork-retry.json', result)
    await captureSafe(manager, 'g54-a9-active-system-fork-dry-run-refusal.png')
    throw new HarnessError('DATABASE', 'A-9 did not complete on the system draft forked from the active set; inspect the saved job error before classification.')
  }
  await captureSafe(manager, 'g54-a9-active-system-fork-dry-run.png')

  const reason = 'G-54: activate the verified flat 1.0000 JOD/hour daily-wage rest-day rate on the JPMC July active-system fork.'
  const preview = await a9.previewActivation(manager, { ruleSet: draft.name, ruleSetId: forkId, effectiveFrom: '2026-07-01', reason }, { config, evidence: 'none' })
  result = { ...result, activationPreview: { allowed: preview.allowed, confirmDisabled: preview.confirmDisabled, message: redact(preview.message) } }
  if (!preview.allowed || preview.confirmDisabled) {
    result = { ...result, verdict: 'BLOCKED', classification: 'environment' }
    writeJson('data/g54-active-fork-retry.json', result)
    throw new HarnessError('DATABASE', `A-9 activation preview refused the complete active-system fork: ${redact(preview.message)}`)
  }

  const activated = await a9.activateRuleSet(manager, { ruleSet: draft.name, ruleSetId: forkId, effectiveFrom: '2026-07-01', reason }, { config, evidence: 'none' })
  if (activated.status < 200 || activated.status >= 300) {
    result = { ...result, activationHttpStatus: activated.status, activationResponse: activated.json, verdict: 'FAILED', classification: 'product' }
    writeJson('data/g54-active-fork-retry.json', result)
    throw new ProductError('API_NON_2XX', `A-9 activation returned HTTP ${activated.status} after the active-system fork passed completeness and dry-run.`)
  }
  await captureSafe(manager, 'g54-a9-active-system-fork-activated.png')

  await payrollContext.tracing.startChunk({ title: 'G-54 P-2 to P-4 money path after active-system fork activation' })
  traceStarted = true
  const p2Run = await p2.runPayroll(payroll, { month: period, scope: preflight.target.departmentId, stage: 'audit' }, { config, evidence: 'none' })
  await captureSafe(payroll, 'g54-p2-active-system-fork-recompute.png')
  const targetSlip = await p4.readPayslip(payroll, { person: targetJob, month: period }, { config })
  await captureSafe(payroll, 'g54-p4-target-payslip-active-system-fork.png', 'p4')
  const restLine = targetSlip.lines.find((line: any) => /rest_day_work|راحة|rest.?day/i.test(`${line.type} ${line.text}`))
  const controlSlip = await p4.readPayslip(payroll, { person: controlJob, month: period }, { config })
  const controlRestLines = controlSlip.lines.filter((line: any) => /rest_day_work|راحة|rest.?day/i.test(`${line.type} ${line.text}`))
  const targetBasic = targetSlip.lines.find((line: any) => /^basic$|أساسي|الأجر الأساسي/i.test(`${line.type} ${line.text}`))
  const controlBasic = controlSlip.lines.find((line: any) => /^basic$|أساسي|الأجر الأساسي/i.test(`${line.type} ${line.text}`))
  if (!restLine?.id) throw new HarnessError('SELECTOR_NOT_FOUND', 'P-4 did not expose the target rest_day_work row after the active-fork recompute.')
  const lineTrace = await p4.readLineTrace(payroll, { person: targetJob, month: period, line: String(restLine.id) }, {
    config, evidence: 'shot', evidenceKey: 'g54-p4-rest-day-active-system-fork-trace',
  })
  const traceScreenshot = path.join(runDir, 'screenshots/g54-p4-rest-day-active-system-fork-trace.png')
  const traceRow = payroll.locator(`[data-testid="p4-row"][data-row-key="${String(restLine.id).replaceAll('"', '\\"')}"]`)
  const tracePopover = traceRow.locator('button[title="لماذا هذا الرقم؟"]').first().locator('xpath=following-sibling::div').first()
  await tracePopover.evaluate(`(element, tokens) => {
    const scrub = value => {
      let safe = value
      for (const token of tokens) safe = safe.replaceAll(token, '[REDACTED]')
      return safe.replace(/(?<![A-Za-z0-9-])\\d{5,20}(?![A-Za-z0-9-])/g, '[ID]')
        .replace(/\\b[0-9A-HJKMNP-TV-Z]{24,32}\\b/gi, '[ID]')
    }
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) walker.currentNode.textContent = scrub(walker.currentNode.textContent || '')
  }`, [...privateTokens].sort((a, b) => b.length - a.length))
  await tracePopover.screenshot({ path: traceScreenshot, animations: 'disabled' })
  chmodSync(traceScreenshot, 0o600)
  await captureSafe(payroll, 'g54-p4-rest-day-active-system-fork-line.png', 'p4')

  const amount = String(restLine.amount ?? '')
  const rawRate = String(restLine.rate ?? '')
  const unitRate = amount && rawRate.endsWith(amount) ? rawRate.slice(0, -amount.length) : rawRate
  const quantitySeconds = Number(String(restLine.quantity ?? '').replace(/[٬,]/g, ''))
  const hours = quantitySeconds / 3600
  const p2Halts = Array.isArray(p2Run.halts) ? p2Run.halts.length : Number.NaN
  const p2Computed = Number.isInteger(Number(p2Run.sequence)) && Number(p2Run.sequence) > 0
  const oraclePassed = hours === 4 && Number(unitRate) === 1 && amount === '4.0000'
  const targetBasicAmount = String(targetBasic?.amount ?? '')
  const controlBasicAmount = String(controlBasic?.amount ?? '')
  const controlPassed = controlRestLines.length === 0 && controlBasicAmount === '14.0000'
  const basicUnaffected = targetBasicAmount === '0.0000' && controlBasicAmount === '14.0000'
  const passed = p2Computed && oraclePassed && controlPassed && basicUnaffected

  const privateIds = [...privateTokens]
  const traceText = redact(JSON.stringify(lineTrace))
  writeJson('data/g54-p4-rest-day-active-system-fork-trace.json', JSON.parse(traceText))
  result = { ...result, activationHttpStatus: activated.status, p2: { id: '[REDACTED]', sequence: p2Run.sequence, status: p2Run.status,
      statusCode: p2Halts > 0 ? 'halted' : 'completed', computed: p2Computed, haltCount: p2Halts },
    p4Target: { hours, unitRate, amount, basicAmount: targetBasicAmount },
    p4Control: { basicAmount: controlBasicAmount, restDayLineCount: controlRestLines.length },
    oracle: { expression: '4 hours × 1.0000 JOD/hour', expectedAmount: '4.0000', actualAmount: amount, passed: oraclePassed },
    basicUnaffected, controlPassed, verdict: passed ? 'VERIFIED' : 'FAILED', classification: passed ? null : 'product',
    screenshots: ['g54-a10-active-system-fork-flat-rest-rule.png','g54-a9-active-system-fork-dry-run.png','g54-a9-active-system-fork-activated.png',
      'g54-p2-active-system-fork-recompute.png','g54-p4-target-payslip-active-system-fork.png','g54-p4-rest-day-active-system-fork-line.png',
      'g54-p4-rest-day-active-system-fork-trace.png'], trace: 'traces/g54-p2-to-p4-active-fork.zip' }
  writeJson('data/g54-active-fork-retry.json', result)

  const finalSql = `
  WITH target AS (
    SELECT p.id AS person_id,p.master_job_number,ec.id AS contract_id,ec.site_id,ec.department_id
      FROM person p JOIN employment_contract ec ON ec.id=p.primary_contract_id
     WHERE p.master_job_number=${quote(targetJob)} AND ec.effective_from<=DATE ${quote(date)}
       AND (ec.effective_to IS NULL OR ec.effective_to>DATE ${quote(date)})
  ), control AS (
    SELECT p.id AS person_id,p.master_job_number,ec.id AS contract_id,ec.site_id,ec.department_id
      FROM person p JOIN employment_contract ec ON ec.id=p.primary_contract_id
     WHERE p.master_job_number=${quote(controlJob)} AND ec.effective_from<=DATE ${quote(date)}
       AND (ec.effective_to IS NULL OR ec.effective_to>DATE ${quote(date)})
  ), target_site AS (SELECT site_id FROM target),
  latest_runs AS (
    SELECT pr.id,pr.sequence,pr.status,pr.halt_reasons,
           CASE WHEN jsonb_typeof(pr.halt_reasons)='array' THEN jsonb_array_length(pr.halt_reasons) ELSE NULL END AS halt_count,
           ap.year_month,ap.department_id
      FROM payroll_run pr JOIN accounting_period ap ON ap.id=pr.accounting_period_id
      WHERE ap.year_month=${quote(period)} AND ap.department_id=(SELECT department_id FROM target)
        AND pr.version_kind='audit'
  ), current_run AS (SELECT * FROM latest_runs ORDER BY sequence DESC LIMIT 1),
  previous_run AS (SELECT * FROM latest_runs WHERE sequence<(SELECT sequence FROM current_run) ORDER BY sequence DESC LIMIT 1),
  line_values AS (
    SELECT CASE WHEN p.id=(SELECT person_id FROM target) THEN 'J01' ELSE 'J03' END AS alias,
           CASE WHEN lr.sequence=(SELECT sequence FROM current_run) THEN 'after' ELSE 'before' END AS moment,
           l.line_type,l.quantity_seconds,(l.quantity_seconds::numeric/3600)::text AS quantity_hours,
           l.unit_rate::text AS unit_rate,l.amount::text AS amount,l.exact_amount::text AS exact_amount
      FROM latest_runs lr JOIN payslip ps ON ps.payroll_run_id=lr.id
      JOIN person p ON p.id=ps.person_id JOIN payslip_line l ON l.payslip_id=ps.id
     WHERE p.id IN ((SELECT person_id FROM target),(SELECT person_id FROM control))
       AND l.line_type IN ('basic','rest_day_work')
       AND lr.sequence IN ((SELECT sequence FROM current_run),(SELECT sequence FROM previous_run))
  ),
  classification AS (
    SELECT CASE WHEN p.id=(SELECT person_id FROM target) THEN 'J01' ELSE 'J03' END AS alias,
           ar.payable_seconds,dc.basic_seconds,dc.rest_day_seconds
      FROM attendance_record ar JOIN person p ON p.id=ar.person_id
      LEFT JOIN day_classification dc ON dc.attendance_record_id=ar.id
     WHERE ar.entry_date=DATE ${quote(date)} AND p.id IN ((SELECT person_id FROM target),(SELECT person_id FROM control))
  ),
  current_system AS (
    SELECT rs.* FROM rule_set rs JOIN legal_entity le ON le.id=rs.legal_entity_id
     WHERE rs.kind='system' AND rs.status='active' AND le.code='TAJWAL'
     ORDER BY rs.version DESC LIMIT 1
  ),
  profile_set AS (
    SELECT rs.id,rs.kind,rs.status,rs.version,rs.forked_from_id,rs.name
      FROM rule_set rs WHERE rs.kind='site_profile' AND rs.id=(
        SELECT sp.rule_set_id FROM site s JOIN site_profile sp ON sp.id=s.profile_id WHERE s.id=(SELECT site_id FROM target))
  ),
  failed_job AS (
    SELECT j.status,j.error,rs.kind AS set_kind,rs.status AS set_status,rs.forked_from_id,
           j.period,j.effective_from::text AS effective_from,
           j.error->'details'->'subject'->>'date' AS subject_date,
           j.error->'details'->'subject'->>'attendance_type' AS attendance_type,
           j.error->'details'->'subject'->>'site' AS subject_site_id,
           j.rule_set_id
      FROM dry_run_job j JOIN rule_set rs ON rs.id=j.rule_set_id
     WHERE j.error->>'code'='NoRuleResolves' ORDER BY j.created_at DESC LIMIT 1
  )
  SELECT json_build_object(
    'database',current_database(),
    'ruleSets',(SELECT json_build_object('sourceStatus',(SELECT status FROM rule_set WHERE id=(SELECT forked_from_id FROM current_system)),
      'active',json_build_object('kind',(SELECT kind FROM current_system),'status',(SELECT status FROM current_system),'version',(SELECT version FROM current_system),
        'effectiveFrom',(SELECT effective_from::text FROM current_system),'forkedFromId',(SELECT forked_from_id FROM current_system)),
      'profileDraft',(SELECT json_build_object('kind',kind,'status',status,'version',version,'forkedFromId',forked_from_id) FROM profile_set))),
    'diagnostic',(SELECT json_build_object('oldJobStatus',status,'code',error->>'code','kind',error->'details'->>'kind',
      'subjectDate',subject_date,'attendanceType',attendance_type,'subjectSite',(SELECT name_ar FROM site WHERE id=subject_site_id),
      'editedProfileSite',(SELECT name_ar FROM site WHERE id=(SELECT site_id FROM target)),
      'activeSystemRuleForFailingSubject',(SELECT count(*)::int FROM current_system cs JOIN rule r ON r.rule_set_id=cs.id
        WHERE r.kind='pay_model' AND r.archived_at IS NULL AND r.targeting @> jsonb_build_object('all',jsonb_build_array(
          jsonb_build_object('op','eq','attr','site','value',failed_job.subject_site_id),
          jsonb_build_object('op','eq','attr','attendance_type','value',failed_job.attendance_type)))),
      'editedProfileRuleForFailingSubject',(SELECT count(*)::int FROM rule r WHERE r.rule_set_id=failed_job.rule_set_id
        AND r.kind='pay_model' AND r.archived_at IS NULL AND r.targeting @> jsonb_build_object('all',jsonb_build_array(
          jsonb_build_object('op','eq','attr','site','value',failed_job.subject_site_id),
          jsonb_build_object('op','eq','attr','attendance_type','value',failed_job.attendance_type))))) FROM failed_job),
    'ruleCountsByKindAndScope',(SELECT COALESCE(json_agg(json_build_object('setKind',set_kind,'setStatus',set_status,'kind',kind,'scopeLevel',scope_level,'count',rule_count)
      ORDER BY set_kind,set_status,kind,scope_level),'[]'::json) FROM (
       SELECT rs.kind AS set_kind,rs.status AS set_status,r.kind,r.scope_level,count(*)::int AS rule_count
         FROM rule_set rs JOIN rule r ON r.rule_set_id=rs.id AND r.archived_at IS NULL
        WHERE rs.id=(SELECT id FROM current_system) OR rs.id=(SELECT id FROM profile_set)
        GROUP BY rs.kind,rs.status,r.kind,r.scope_level) grouped),
    'roster',(SELECT COALESCE(json_agg(json_build_object('alias',CASE WHEN p.id=(SELECT person_id FROM target) THEN 'J01' ELSE 'J03' END,
      'dayKind',pd.day_kind,'rosterHours',pd.seconds::numeric/3600,'patternCode',rp.code,'validFrom',pa.valid_from::text,'validTo',pa.valid_to::text)
      ORDER BY p.master_job_number),'[]'::json) FROM person p JOIN employment_contract ec ON ec.id=p.primary_contract_id
      JOIN pattern_assignment pa ON pa.employment_contract_id=ec.id JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id
      JOIN pattern_day pd ON pd.roster_pattern_id=rp.id AND pd.date=DATE ${quote(date)}
     WHERE p.id IN ((SELECT person_id FROM target),(SELECT person_id FROM control))
       AND pa.valid_from<=DATE ${quote(date)} AND (pa.valid_to IS NULL OR pa.valid_to>=DATE ${quote(date)})),
    'attendanceAndClassification',(SELECT COALESCE(json_agg(json_build_object('alias',alias,'actualSeconds',payable_seconds,
      'basicSeconds',basic_seconds,'restSeconds',rest_day_seconds) ORDER BY alias),'[]'::json) FROM classification),
    'approval',(SELECT json_build_object('sheetStatus',ds.status,'approvalState',ai.state,'approvalActionCount',
      (SELECT count(*)::int FROM approval_action aa WHERE aa.subject_kind='daily_sheet' AND aa.subject_ref=ds.id))
      FROM daily_sheet ds LEFT JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
      WHERE ds.sheet_date=DATE ${quote(date)} AND ds.department_id=(SELECT department_id FROM target) ORDER BY ds.id LIMIT 1),
    'activeRules',(SELECT COALESCE(json_agg(json_build_object('kind',r.kind,'scopeLevel',r.scope_level,'targeting',r.targeting,
      'templateVersion',rt.template_version,'parameters',r.parameters) ORDER BY r.kind,r.scope_level),'[]'::json)
      FROM current_system cs JOIN rule r ON r.rule_set_id=cs.id JOIN rule_template rt ON rt.id=r.template_id
     WHERE r.kind IN ('pay_model','rest_day_multiplier') AND r.archived_at IS NULL
       AND r.targeting @> jsonb_build_object('all',jsonb_build_array(
         jsonb_build_object('op','eq','attr','site','value',(SELECT site_id FROM target)),
         jsonb_build_object('op','eq','attr','attendance_type','value','يوميات')))),
    'payrollRun',(SELECT json_build_object('sequence',cr.sequence,'status',cr.status,'haltCount',cr.halt_count,'yearMonth',cr.year_month,
      'haltReasonsByCode',(SELECT COALESCE(json_object_agg(reason_code,reason_count),'{}'::json) FROM (
        SELECT elem.value->>'reason' AS reason_code,count(*)::int AS reason_count
          FROM current_run cr2 CROSS JOIN LATERAL jsonb_array_elements(cr2.halt_reasons) AS elem(value)
         GROUP BY elem.value->>'reason') halt_codes)) FROM current_run cr),
    'payslipLines',(SELECT COALESCE(json_agg(json_build_object('alias',alias,'moment',moment,'lineType',line_type,'quantitySeconds',quantity_seconds,
      'quantityHours',quantity_hours,'unitRate',unit_rate,'amount',amount,'exactAmount',exact_amount) ORDER BY alias,moment,line_type),'[]'::json) FROM line_values),
    'oracle',json_build_object('hours',4,'flatHourly','1.0000','expectedAmount','4.0000',
      'actualUnitRate',(SELECT unit_rate FROM line_values WHERE alias='J01' AND moment='after' AND line_type='rest_day_work' LIMIT 1),
      'actualAmount',(SELECT amount FROM line_values WHERE alias='J01' AND moment='after' AND line_type='rest_day_work' LIMIT 1),
      'passed',COALESCE((SELECT quantity_seconds=14400 AND unit_rate::numeric=1.0000 AND amount::numeric=4.0000
        FROM line_values WHERE alias='J01' AND moment='after' AND line_type='rest_day_work' LIMIT 1),false)),
    'previousAndCurrentBasic',(SELECT COALESCE(json_agg(json_build_object('alias',alias,'moment',moment,'amount',amount)
      ORDER BY alias,moment),'[]'::json) FROM line_values WHERE line_type='basic'),
    'basicsUnchanged',COALESCE((SELECT count(*)=2 AND bool_and(after_line.amount=before_line.amount)
      FROM line_values after_line JOIN line_values before_line ON before_line.alias=after_line.alias AND before_line.line_type=after_line.line_type
     WHERE after_line.moment='after' AND before_line.moment='before' AND after_line.line_type='basic'),false),
    'controlRestLines',(SELECT count(*)::int FROM line_values WHERE alias='J03' AND moment='after' AND line_type='rest_day_work')
  )::text`
  const finalRead = readonlyQuery(finalSql, { name: 'g54-final-active-system-fork-readback', config })
  const finalPayload = JSON.parse(redact(finalRead.result.trim())) as Record<string, any>
  writeJson('data/g54-final-readback.json', finalPayload)
  const finalTextPath = finalRead.path
  const finalText = readFileSync(finalTextPath, 'utf8')
  writeFileSync(finalTextPath, `${redact(finalText)}\n`, { encoding: 'utf8', mode: 0o600 })
  chmodSync(finalTextPath, 0o600)

  const sqlLines = finalPayload.payslipLines as Array<{ alias: string; moment: string; lineType: string; quantityHours: string; unitRate: string; amount: string }>
  const sqlBasics = finalPayload.previousAndCurrentBasic as Array<{ alias: string; moment: string; amount: string }>
  const flatRestRule = (finalPayload.activeRules as Array<{ kind: string; templateVersion: number; parameters: Record<string, unknown> }>)
    .find(rule => rule.kind === 'rest_day_multiplier')
  const sqlRestLine = sqlLines.find(line => line.alias === 'J01' && line.moment === 'after' && line.lineType === 'rest_day_work')
  const sqlControlRestCount = Number(finalPayload.controlRestLines)
  const sqlBasicAmounts = Object.fromEntries(['J01','J03'].map(alias => [alias, {
    before: sqlBasics.find(line => line.alias === alias && line.moment === 'before')?.amount,
    after: sqlBasics.find(line => line.alias === alias && line.moment === 'after')?.amount,
  }])) as Record<string, { before?: string; after?: string }>
  const sqlPassed = Number(finalPayload.payrollRun?.sequence) > 0
    && finalPayload.oracle?.passed === true && finalPayload.basicsUnchanged === true && sqlControlRestCount === 0
    && Number(sqlRestLine?.quantityHours) === 4 && Number(sqlRestLine?.unitRate) === 1 && sqlRestLine?.amount === '4.0000'
    && flatRestRule?.templateVersion === 2 && flatRestRule.parameters.variant === 'flat_per_hour' && flatRestRule.parameters.flat_hourly === '1.0000'
    && sqlBasicAmounts.J01.before === sqlBasicAmounts.J01.after && sqlBasicAmounts.J03.before === sqlBasicAmounts.J03.after
  const finalPassed = passed && sqlPassed
  result = { ...result, sqlReadback: { payrollRun: finalPayload.payrollRun, oracle: finalPayload.oracle,
    basicsUnchanged: finalPayload.basicsUnchanged, targetBasic: sqlBasicAmounts.J01, controlBasic: sqlBasicAmounts.J03,
    controlRestLineCount: sqlControlRestCount, flatRuleReadback: flatRestRule ? {
      templateVersion: flatRestRule.templateVersion, variant: flatRestRule.parameters.variant, flatHourly: flatRestRule.parameters.flat_hourly,
    } : null }, verdict: finalPassed ? 'VERIFIED' : 'FAILED', classification: finalPassed ? null : 'product' }
  writeJson('data/g54-active-fork-retry.json', result)

  if (traceStarted) {
    await payrollContext.tracing.stopChunk({ path: tracePath })
    traceStarted = false
    sanitizeTraceArchive(tracePath, { identifiers: privateIds })
  }

  writeJson('data/g54-verdict.json', { gap: 'G-54', verdict: result.verdict, class: result.classification,
    database: expectedDb, activeSystemFork: true, oracle: result.oracle, evidence: result.screenshots, trace: result.trace,
    sqlEvidence: path.relative(runDir, finalTextPath).split(path.sep).join('/') })
  process.stdout.write(JSON.stringify({ gap: 'G-54', verdict: result.verdict, classification: result.classification,
    p2Status: p2Run.status, p2Halts, targetRestAmount: amount, targetHours: hours,
    controlBasicAmount, controlRestLineCount: controlRestLines.length, sqlEvidence: path.relative(runDir, finalTextPath).split(path.sep).join('/') }) + '\n')
} finally {
  if (traceStarted) {
    await payrollContext.tracing.stopChunk({ path: tracePath }).catch(() => undefined)
    sanitizeTraceArchive(tracePath, { identifiers: [...privateTokens] })
  }
  await closeContext(managerContext)
  await closeContext(payrollContext)
  await browser.close()
}
