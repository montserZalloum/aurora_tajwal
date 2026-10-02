import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/sql.js'
import { a1, a2, a4, a5, a8, a9, a10, a11, a12 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03'
const privateDir = '/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03'
const baseConfig = loadConfig()
const authConfig = { ...baseConfig, runDir: privateDir }
const evidenceConfig = { ...baseConfig, runDir }
const outputPath = path.join(runDir, 'data', 'B-ui-gate-setup.json')
let priorAppliedRuleSetId = ''
try {
  const previous = JSON.parse(await readFile(outputPath, 'utf8')) as { appliedRuleSetId?: unknown }
  if (typeof previous.appliedRuleSetId === 'string') priorAppliedRuleSetId = previous.appliedRuleSetId
} catch { /* first run */ }
function countRows(sql: string, name: string): number {
  return Number(readonlyQuery(sql, { name, config: evidenceConfig }).result.trim())
}
const out: Record<string, unknown> = {
  database: baseConfig.expectedDb,
  period: '2026-07',
  businessWrites: 'Playwright actions only',
  stages: [],
  activationSubmitted: false,
}

type Stage = { name: string; status: number | string; key?: string; note?: string }
const stages: Stage[] = []
async function save() {
  await mkdir(path.dirname(outputPath), { recursive: true })
  out.stages = stages
  await writeFile(outputPath, `${JSON.stringify(out, null, 2)}\n`)
}
function responseStatus(result: unknown): number | string {
  const status = (result as { status?: unknown } | null)?.status
  return typeof status === 'number' ? status : 'completed'
}
function errClass(error: unknown): string {
  const e = error as { kind?: unknown; name?: unknown }
  return typeof e?.kind === 'string' ? e.kind : typeof e?.name === 'string' ? e.name : 'unknown'
}

const browser = await launchBrowser(baseConfig)
const setupContext = await createContext(browser, { config: authConfig, userId: 'U-152' })
const rulesContext = await createContext(browser, { config: authConfig, userId: 'U-104' })
const approverContext = await createContext(browser, { config: authConfig, userId: 'U-140' })
try {
  const setupPage = await loginAs(setupContext, 'U-152', authConfig)
  const rulePage = await loginAs(rulesContext, 'U-104', authConfig)
  const approverPage = await loginAs(approverContext, 'U-140', authConfig)

  const clientCode = 'QA-PHX-R03'
  const clientName = 'QA Phosphate R03'
  const contractCode = 'QA-PHX-R03-CC1'
  const siteCode = 'QA-PHX-R03-S1'
  const siteName = 'QA Phosphate R03 Site'
  const deptCode = 'QA-PHX-R03-D1'
  const profileName = 'QA-R03-PHOSPHATE-SHIFTS'

  const clients = await a1.readClients(setupPage, { config: evidenceConfig })
  const clientExists = clients.some(row => Object.values(row).includes(clientCode))
  if (!clientExists) {
    const created = await a1.createClient(setupPage, { code: clientCode, nameAr: clientName, nameEn: clientName }, { config: evidenceConfig, evidence: 'shot', evidenceKey: 'B-a1-client' })
    stages.push({ name: 'A-1 client', status: responseStatus(created), key: clientCode })
  } else stages.push({ name: 'A-1 client', status: 'already-present', key: clientCode })
  await save()

  const contractExists = countRows(`SELECT count(*) FROM commercial_contract WHERE code='${contractCode}'`, 'B-commercial-contract-precheck') > 0
  if (!contractExists) {
    const contractCreated = await a1.createCommercialContract(setupPage, {
      clientCode, code: contractCode, validFrom: '2026-01-01', validTo: '2026-12-31',
    }, { config: evidenceConfig, evidence: 'shot', evidenceKey: 'B-a1-commercial-contract' })
    stages.push({ name: 'A-1 commercial contract', status: responseStatus(contractCreated), key: contractCode, note: 'QA-only commercial terms; no source rate card was supplied.' })
  } else stages.push({ name: 'A-1 commercial contract', status: 'already-present', key: contractCode, note: 'QA-only commercial terms; no source rate card was supplied.' })
  await save()

  if (!countRows(`SELECT count(*) FROM site WHERE code='${siteCode}'`, 'B-site-precheck')) {
    const siteCreated = await a2.createSite(setupPage, {
      client: clientName, code: siteCode, nameAr: siteName, nameEn: siteName, location: 'QA-R03',
    }, { config: evidenceConfig, evidence: 'shot', evidenceKey: 'B-a2-site' })
    stages.push({ name: 'A-2 site', status: responseStatus(siteCreated), key: siteCode })
  } else stages.push({ name: 'A-2 site', status: 'already-present', key: siteCode })
  await save()

  if (!countRows(`SELECT count(*) FROM department WHERE code='${deptCode}'`, 'B-department-precheck')) {
    const departmentCreated = await a2.createDepartment(setupPage, {
      site: siteCode, code: deptCode, nameAr: 'QA Phosphate R03 Operations', nameEn: 'QA Phosphate R03 Operations', openedOn: '2026-01-01',
    }, { config: evidenceConfig, evidence: 'shot', evidenceKey: 'B-a2-department' })
    stages.push({ name: 'A-2 department', status: responseStatus(departmentCreated), key: deptCode })
  } else stages.push({ name: 'A-2 department', status: 'already-present', key: deptCode })
  await save()

  const titleCode = 'QA-PHX-R03-T1'
  const titleName = 'QA Shift Attendant'
  if (!countRows(`SELECT count(*) FROM job_title WHERE code='${titleCode}'`, 'B-job-title-precheck')) {
    const titleCreated = await a5.createJobTitle(setupPage, { code: titleCode, nameAr: titleName, nameEn: titleName, billing: true }, { config: evidenceConfig, evidence: 'shot', evidenceKey: 'B-a5-job-title' })
    stages.push({ name: 'A-5 job title', status: responseStatus(titleCreated), key: titleCode })
  } else stages.push({ name: 'A-5 job title', status: 'already-present', key: titleCode })
  await save()
  if (!countRows(`SELECT count(*) FROM grade g JOIN job_title jt ON jt.id=g.job_title_id WHERE jt.code='${titleCode}' AND g.code='QA-1' AND g.archived_at IS NULL`, 'B-grade-precheck')) {
    const gradeCreated = await a5.createGrade(setupPage, { titleCode, code: 'QA-1', nameAr: 'QA Grade 1' }, { config: evidenceConfig, evidence: 'shot', evidenceKey: 'B-a5-grade' })
    stages.push({ name: 'A-5 grade', status: responseStatus(gradeCreated), key: 'QA-1' })
  } else stages.push({ name: 'A-5 grade', status: 'already-present', key: 'QA-1' })
  await save()

  const priceListCode = 'QA-PHX-R03-PL-01'
  const priceListName = 'QA Phosphate R03 Shift Price'
  if (!countRows(`SELECT count(*) FROM price_list WHERE code='${priceListCode}'`, 'B-price-list-precheck')) {
    const priceListCreated = await a4.createPriceList(setupPage, {
      client: clientName, contract: contractCode, name: priceListName, code: priceListCode, validFrom: '2026-01-01', validTo: '2026-12-31',
    }, { config: evidenceConfig, evidence: 'shot', evidenceKey: 'B-a4-price-list' })
    stages.push({ name: 'A-4 QA price list', status: responseStatus(priceListCreated), key: priceListCode, note: 'QA-only regular billing rate; excluded from payroll oracle.' })
  } else stages.push({ name: 'A-4 QA price list', status: 'already-present', key: priceListCode, note: 'QA-only regular billing rate; excluded from payroll oracle.' })
  await save()
  if (!countRows(`SELECT count(*) FROM price_list_item i JOIN price_list pl ON pl.id=i.price_list_id WHERE pl.code='${priceListCode}' AND i.archived_at IS NULL`, 'B-price-list-items-precheck')) {
    const ratesSaved = await a4.setPriceListRates(setupPage, {
      client: clientName, contract: contractCode, priceList: priceListCode,
      rows: [{ billingTitle: titleName, grade: 'QA-1', rates: { 'أساسي': '1.00' } }],
    }, { config: evidenceConfig, evidence: 'shot', evidenceKey: 'B-a4-price-rates' })
    stages.push({ name: 'A-4 regular billing rate', status: responseStatus(ratesSaved), key: '1.00 JOD/hour' })
  } else stages.push({ name: 'A-4 regular billing rate', status: 'already-present', key: '1.00 JOD/hour' })
  await save()

  const holidayDate = '2026-07-10'
  const holidayName = 'QA-R03 Synthetic PH'
  const existingHolidayCount = Number(readonlyQuery(
    `SELECT count(*)::text FROM holiday WHERE date = '${holidayDate}' AND archived_at IS NULL`,
    { name: 'B-holiday-date-precheck', config: evidenceConfig },
  ).result.trim())
  const holidays = await a8.listHolidays(setupPage, { year: 2026, archived: 'all' }, { config: evidenceConfig })
  const existingHolidayNames = existingHolidayCount > 0
    ? JSON.parse(readonlyQuery(`SELECT COALESCE(json_agg(name_ar)::text,'[]') FROM holiday WHERE date='${holidayDate}' AND archived_at IS NULL`, { name: 'B-holiday-name-precheck', config: evidenceConfig }).result.trim()) as string[]
    : []
  const existingHoliday = existingHolidayCount > 0 || holidays.rows.some(row => Object.values(row).some(value => value.includes(holidayDate)))
  if (!existingHoliday) {
    const added = await a8.addHoliday(setupPage, { calendarYear: 2026, date: holidayDate, name: holidayName, days: 1 }, { config: evidenceConfig })
    stages.push({ name: 'A-8 synthetic holiday', status: responseStatus(added), key: holidayDate, note: 'DERIVED; one-date client-specific test case.' })
    await save()
    const confirmed = await a8.confirmHoliday(setupPage, { holiday: holidayName }, { config: evidenceConfig })
    stages.push({ name: 'A-8 confirm holiday', status: responseStatus(confirmed), key: holidayDate })
    await save()
  } else if (existingHolidayCount > 0) {
    const qaHolidayPresent = existingHolidayNames.includes(holidayName)
    stages.push({ name: 'A-8 synthetic holiday', status: qaHolidayPresent ? 'already-present' : 'existing-date-not-overwritten', key: holidayDate })
    await save()
    if (!qaHolidayPresent) throw new Error('A-8 2026-07-10 already has a different calendar entry; preserved seed data and stopped before recognition.')
  } else stages.push({ name: 'A-8 synthetic holiday', status: 'already-present', key: holidayDate })
  const recognition = await a8.setClientRecognition(setupPage, { holiday: holidayName, client: clientName, recognised: true }, { config: evidenceConfig, evidence: 'shot', evidenceKey: 'B-a8-client-recognition' })
  stages.push({ name: 'A-8 client recognition', status: 'completed', key: clientCode })
  await save()
  void recognition

  const cloneArtifact = JSON.parse(await readFile(path.join(runDir, 'data', 'ui-rule-gate.json'), 'utf8')) as {
    clone?: { json?: { code?: string; rule_set_id?: string } }
  }
  const cloneCode = cloneArtifact.clone?.json?.code
  const profileRuleSetId = cloneArtifact.clone?.json?.rule_set_id
  if (!cloneCode || !profileRuleSetId) throw new Error('A-11 clone identity was absent from the sanitized UI read-back.')

  // Read-only selection of the cloned rule and published Shifts template; all changes below remain UI actions.
  const payModelResult = readonlyQuery(
    `SELECT json_build_object('id',r.id::text,'template',t.code)::text FROM rule r JOIN rule_template t ON t.id=r.template_id WHERE r.rule_set_id='${profileRuleSetId}' AND r.kind='pay_model' AND t.code IN ('monthly','shifts') AND r.archived_at IS NULL ORDER BY CASE t.code WHEN 'shifts' THEN 0 ELSE 1 END LIMIT 1`,
    { name: 'B-shifts-profile-rule', config: evidenceConfig },
  ).result.trim()
  const payModel = payModelResult ? JSON.parse(payModelResult) as { id?: string; template?: string } : {}
  const payModelRuleId = payModel.id ?? ''
  const shiftsTemplateId = readonlyQuery(
    "SELECT id::text FROM rule_template WHERE kind = 'pay_model' AND code = 'shifts' AND template_version = 1",
    { name: 'B-shifts-template-id', config: evidenceConfig },
  ).result.trim()
  if (!/^[A-Z0-9]{20,30}$/.test(payModelRuleId) || !/^[a-f0-9]{20,40}$/i.test(shiftsTemplateId)) {
    throw new Error('A-10 could not resolve the cloned pay-model rule or Shifts template.')
  }
  if (payModel.template !== 'shifts') {
    const shiftRuleSaved = await a10.editRule(rulePage, {
      ruleSetId: profileRuleSetId,
      ruleId: payModelRuleId,
      kind: 'pay_model',
      template: shiftsTemplateId,
      priority: 0,
      targeting: {},
      parameters: {},
      notes: 'Run 03 Shifts profile; E2E-006 contract rate is monthly salary.',
    }, { config: evidenceConfig, evidence: 'shot', evidenceKey: 'B-a10-shifts-rule' })
    stages.push({ name: 'A-10 profile pay model', status: responseStatus(shiftRuleSaved), key: 'pay_model.shifts' })
  } else stages.push({ name: 'A-10 profile pay model', status: 'already-present', key: 'pay_model.shifts' })
  await save()

  const profiles = await a11.readProfiles(rulePage, { config: evidenceConfig })
  const profile = profiles.find(row => row.text.includes(profileName))
  if (!profile) throw new Error('The cloned QA Shifts profile is not visible in A-11.')
  const cloneProfileId = readonlyQuery(`SELECT id::text FROM site_profile WHERE code='${cloneCode}'`, { name: 'B-clone-profile-id', config: evidenceConfig }).result.trim()
  if (!/^[A-Z0-9]{20,30}$/.test(cloneProfileId)) throw new Error('A-11 cloned profile row was not readable by its code.')
  let appliedRuleSetId = ''
  const siteAlreadyAssigned = countRows(`SELECT count(*) FROM site WHERE code='${siteCode}' AND profile_id='${cloneProfileId}'`, 'B-site-profile-precheck') > 0
  if (siteAlreadyAssigned && priorAppliedRuleSetId) {
    appliedRuleSetId = priorAppliedRuleSetId
    stages.push({ name: 'A-11 apply QA Shifts profile', status: 'already-present', key: siteCode })
  } else if (!siteAlreadyAssigned) {
    const applied = await a11.applyProfileToSite(rulePage, {
      profile: profile.code, site: siteName, reason: 'Run 03 isolated Phosphate Shifts July rule-resolution check',
    }, { config: evidenceConfig, evidence: 'shot', evidenceKey: 'B-a11-profile-apply' })
    const appliedJson = (applied as { json?: Record<string, unknown> }).json ?? {}
    appliedRuleSetId = String(appliedJson.rule_set_id ?? '')
    stages.push({ name: 'A-11 apply QA Shifts profile', status: responseStatus(applied), key: siteCode })
  } else throw new Error('A-11 site is assigned to the QA profile but the saved application draft id is unavailable; refusing to apply it a second time.')
  if (!/^[A-Z0-9]{20,30}$/.test(appliedRuleSetId)) throw new Error('A-11 site-profile application did not return a rule-set identity.')
  out.appliedRuleSetId = appliedRuleSetId
  await save()

  const candidateName = readonlyQuery(
    `SELECT name FROM rule_set WHERE id = '${appliedRuleSetId}' AND status = 'draft' AND kind = 'system'`,
    { name: 'B-applied-rule-set-name', config: evidenceConfig },
  ).result.trim()
  if (!candidateName) throw new Error('The A-11 application did not create a system draft for A-9.')

  const dryRun = await a9.dryRun(rulePage, { ruleSet: candidateName, ruleSetId: appliedRuleSetId, period: '2026-07' }, { config: evidenceConfig })
  const dry = dryRun.json as Record<string, unknown>
  const summary = (dry.summary ?? {}) as Record<string, unknown>
  out.a9DryRun = {
    status: dryRun.status,
    rowCount: Number(dry.rowCount ?? 0),
    summary: {
      evaluated_subjects: summary.evaluated_subjects,
      changed_subjects: summary.changed_subjects,
      effective_from: summary.effective_from,
      period_before_effective: summary.period_before_effective,
      evaluated_contracts: summary.evaluated_contracts,
      affected_contracts: summary.affected_contracts,
      not_previewable_count: Array.isArray(summary.not_previewable) ? summary.not_previewable.length : undefined,
    },
    identitiesOmitted: true,
  }
  stages.push({ name: 'A-9 applied-profile July dry run', status: dryRun.status, key: '2026-07' })
  await save()

  const completeness = await a12.runCompleteness(rulePage, { ruleSetId: appliedRuleSetId }, { config: evidenceConfig })
  stages.push({ name: 'A-12 applied-profile completeness', status: responseStatus(completeness), key: appliedRuleSetId })
  await save()

  const preview = await a9.previewActivation(approverPage, { ruleSet: candidateName, ruleSetId: appliedRuleSetId, effectiveFrom: '2026-07-01' }, { config: evidenceConfig, evidence: 'shot', evidenceKey: 'B-a9-july-preview' })
  out.a9ActivationPreview = { ...preview, activationSubmitted: false }
  stages.push({ name: 'A-9 July activation preview', status: preview.allowed ? 'allowed' : 'refused', key: '2026-07-01' })
  await save()

  const readback = readonlyQuery(
    `SELECT json_build_object('clients',(SELECT count(*) FROM client WHERE code='${clientCode}'),'commercial_contracts',(SELECT count(*) FROM commercial_contract WHERE code='${contractCode}'),'sites',(SELECT count(*) FROM site WHERE code='${siteCode}'),'departments',(SELECT count(*) FROM department WHERE code='${deptCode}'),'price_lists',(SELECT count(*) FROM price_list WHERE code='${priceListCode}'),'holiday_date',(SELECT count(*) FROM holiday WHERE date='${holidayDate}'),'profile_applied',(SELECT count(*) FROM site WHERE code='${siteCode}' AND profile_id=(SELECT id FROM site_profile WHERE code='${cloneCode}')),'employees',(SELECT count(*) FROM person WHERE master_job_number LIKE 'QA-E0%'),'attendance',(SELECT count(*) FROM attendance_record ar JOIN site s ON s.id=ar.site_id WHERE s.code='${siteCode}'))::text`,
    { name: 'B-ui-gate-marker-readback', config: evidenceConfig },
  ).result.trim()
  out.sqlReadback = JSON.parse(readback)
  out.finalClass = preview.allowed ? 'uncertain' : 'environment/seed'
  await save()
  process.stdout.write(`${JSON.stringify(out, null, 2)}\n`)
} catch (error) {
  out.failureClass = errClass(error)
  await save()
  process.stderr.write(`B setup gate stopped: ${errClass(error)} ${(error as Error).message}\n`)
  process.exitCode = 1
} finally {
  await closeContext(setupContext)
  await closeContext(rulesContext)
  await closeContext(approverContext)
  await browser.close()
}
