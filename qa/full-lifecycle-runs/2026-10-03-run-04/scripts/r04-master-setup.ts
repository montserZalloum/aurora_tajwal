import { writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/sql.js'
import { a1, a2, a4, a5, a10, a11 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04') throw new Error('Master-data setup refuses a non-R04 database.')

const clientCode = 'QA-PHX-R03'
const clientName = 'QA Phosphate R03'
const commercialContractCode = 'QA-PHX-R03-CC1'
const siteCode = 'QA-PHX-R03-S1'
const siteName = 'QA Phosphate R03 Site'
const departmentCode = 'QA-PHX-R03-D1'
const departmentName = 'QA Phosphate R03 Operations'
const jobTitleCode = 'QA-PHX-R03-T1'
const jobTitleName = 'QA Shift Attendant'
const priceListCode = 'QA-PHX-R03-PL-01'
const priceListName = 'QA Phosphate R03 Shift Price'
const profileName = 'QA-R03-PHOSPHATE-SHIFTS'

function count(sql: string, name: string): number {
  return Number(readonlyQuery(sql, { name, config }).result.trim())
}
function status(result: unknown): number {
  return Number((result as { status?: number } | null)?.status ?? 200)
}

const browser = await launchBrowser(config)
const owner = await createContext(browser, { config, userId: 'U-140' })
const hr = await createContext(browser, { config, userId: 'U-133' })
const payroll = await createContext(browser, { config, userId: 'U-104' })
try {
  const ownerPage = await loginAs(owner, 'U-140', config)
  const hrPage = await loginAs(hr, 'U-133', config)
  const payrollPage = await loginAs(payroll, 'U-104', config)
  const results: Array<{ stage: string; actor: string; status: number | string }> = []

  const clients = await a1.readClients(ownerPage, { config })
  if (!clients.some(row => Object.values(row).includes(clientCode))) {
    const created = await a1.createClient(ownerPage, { code: clientCode, nameAr: clientName, nameEn: clientName }, { config, evidence: 'shot', evidenceKey: 'R04-A1-client' })
    if (status(created) < 200 || status(created) >= 300) throw new Error('A-1 client creation failed.')
    results.push({ stage: 'A-1 client', actor: 'U-140/project_manager', status: status(created) })
  } else results.push({ stage: 'A-1 client', actor: 'U-140/project_manager', status: 'already-present' })

  if (count(`SELECT count(*) FROM commercial_contract WHERE code='${commercialContractCode}'`, 'r04-contract-precheck') === 0) {
    const created = await a1.createCommercialContract(ownerPage, {
      clientCode, code: commercialContractCode, validFrom: '2026-01-01', validTo: '2026-12-31',
    }, { config, evidence: 'shot', evidenceKey: 'R04-A1-commercial-contract' })
    if (status(created) < 200 || status(created) >= 300) throw new Error('A-1 commercial contract creation failed.')
    results.push({ stage: 'A-1 commercial contract', actor: 'U-140/project_manager', status: status(created) })
  } else results.push({ stage: 'A-1 commercial contract', actor: 'U-140/project_manager', status: 'already-present' })

  if (count(`SELECT count(*) FROM site WHERE code='${siteCode}'`, 'r04-site-precheck') === 0) {
    const created = await a2.createSite(ownerPage, {
      client: clientName, code: siteCode, nameAr: siteName, nameEn: siteName, location: 'QA-R03',
    }, { config, evidence: 'shot', evidenceKey: 'R04-A2-site' })
    if (status(created) < 200 || status(created) >= 300) throw new Error('A-2 site creation failed.')
    results.push({ stage: 'A-2 site', actor: 'U-140/project_manager', status: status(created) })
  } else results.push({ stage: 'A-2 site', actor: 'U-140/project_manager', status: 'already-present' })

  if (count(`SELECT count(*) FROM department WHERE code='${departmentCode}'`, 'r04-department-precheck') === 0) {
    const created = await a2.createDepartment(ownerPage, {
      site: siteCode, code: departmentCode, nameAr: departmentName, nameEn: departmentName, openedOn: '2026-01-01',
    }, { config, evidence: 'shot', evidenceKey: 'R04-A2-department' })
    if (status(created) < 200 || status(created) >= 300) throw new Error('A-2 department creation failed.')
    results.push({ stage: 'A-2 department', actor: 'U-140/project_manager', status: status(created) })
  } else results.push({ stage: 'A-2 department', actor: 'U-140/project_manager', status: 'already-present' })

  if (count(`SELECT count(*) FROM job_title WHERE code='${jobTitleCode}' AND archived_at IS NULL`, 'r04-title-precheck') === 0) {
    const created = await a5.createJobTitle(hrPage, {
      code: jobTitleCode, nameAr: jobTitleName, nameEn: jobTitleName, billing: true,
    }, { config, evidence: 'shot', evidenceKey: 'R04-A5-title' })
    if (status(created) < 200 || status(created) >= 300) throw new Error('A-5 job-title creation failed.')
    results.push({ stage: 'A-5 job title', actor: 'U-133/hr', status: status(created) })
  } else results.push({ stage: 'A-5 job title', actor: 'U-133/hr', status: 'already-present' })

  if (count(`SELECT count(*) FROM grade g JOIN job_title jt ON jt.id=g.job_title_id WHERE jt.code='${jobTitleCode}' AND g.code='QA-1' AND g.archived_at IS NULL`, 'r04-grade-precheck') === 0) {
    const created = await a5.createGrade(hrPage, { titleCode: jobTitleCode, code: 'QA-1', nameAr: 'QA Grade 1' }, { config, evidence: 'shot', evidenceKey: 'R04-A5-grade' })
    if (status(created) < 200 || status(created) >= 300) throw new Error('A-5 grade creation failed.')
    results.push({ stage: 'A-5 grade', actor: 'U-133/hr', status: status(created) })
  } else results.push({ stage: 'A-5 grade', actor: 'U-133/hr', status: 'already-present' })

  if (count(`SELECT count(*) FROM price_list WHERE code='${priceListCode}'`, 'r04-price-list-precheck') === 0) {
    const created = await a4.createPriceList(ownerPage, {
      client: clientName, contract: commercialContractCode, name: priceListName, code: priceListCode,
      validFrom: '2026-01-01', validTo: '2026-12-31',
    }, { config, evidence: 'shot', evidenceKey: 'R04-A4-price-list' })
    if (status(created) < 200 || status(created) >= 300) throw new Error('A-4 price-list creation failed.')
    results.push({ stage: 'A-4 price list', actor: 'U-140/project_manager', status: status(created) })
  } else results.push({ stage: 'A-4 price list', actor: 'U-140/project_manager', status: 'already-present' })

  if (count(`SELECT count(*) FROM price_list_item i JOIN price_list pl ON pl.id=i.price_list_id WHERE pl.code='${priceListCode}' AND i.archived_at IS NULL`, 'r04-price-item-precheck') === 0) {
    const created = await a4.setPriceListRates(ownerPage, {
      client: clientName, contract: commercialContractCode, priceList: priceListCode,
      rows: [{ billingTitle: jobTitleName, grade: 'QA-1', rates: { 'أساسي': '1.00' } }],
    }, { config, evidence: 'shot', evidenceKey: 'R04-A4-price-rate' })
    if (status(created) < 200 || status(created) >= 300) throw new Error('A-4 price-list rate creation failed.')
    results.push({ stage: 'A-4 QA billing rate', actor: 'U-140/project_manager', status: status(created) })
  } else results.push({ stage: 'A-4 QA billing rate', actor: 'U-140/project_manager', status: 'already-present' })

  const profileRow = JSON.parse(readonlyQuery(
    `SELECT json_build_object('code',sp.code,'id',sp.id,'ruleSetId',sp.rule_set_id)::text FROM site_profile sp WHERE sp.name_ar='${profileName}'`,
    { name: 'r04-profile-row', config },
  ).result.trim() || 'null') as { code: string; id: string; ruleSetId: string } | null
  if (!profileRow?.code || !profileRow.ruleSetId) throw new Error('A-11 cloned profile identity is unavailable.')

  const payModelRaw = readonlyQuery(
    `SELECT json_build_object('id',r.id::text,'template',t.code)::text FROM rule r JOIN rule_template t ON t.id=r.template_id
      WHERE r.rule_set_id='${profileRow.ruleSetId}' AND r.kind='pay_model' AND r.archived_at IS NULL ORDER BY r.priority LIMIT 1`,
    { name: 'r04-clone-pay-model', config },
  ).result.trim()
  if (!payModelRaw) throw new Error('A-10 could not find the cloned pay-model rule.')
  const payModel = JSON.parse(payModelRaw) as { id: string; template: string }
  const shiftsTemplateId = readonlyQuery(
    "SELECT id::text FROM rule_template WHERE kind='pay_model' AND code='shifts' AND template_version=1",
    { name: 'r04-shifts-template-id', config },
  ).result.trim()
  if (!shiftsTemplateId) throw new Error('A-10 shifts template is unavailable.')
  if (payModel.template !== 'shifts') {
    const saved = await a10.editRule(payrollPage, {
      ruleSetId: profileRow.ruleSetId, ruleId: payModel.id, kind: 'pay_model',
      template: shiftsTemplateId, priority: 0, targeting: {}, parameters: {},
      notes: 'Run 04 Shifts profile; E2E-006 treats the Shifts contract rate as monthly salary.',
    }, { config, evidence: 'shot', evidenceKey: 'R04-A10-shifts-profile' })
    if (status(saved) < 200 || status(saved) >= 300) throw new Error('A-10 failed to set the QA profile to Shifts.')
    results.push({ stage: 'A-10 Shifts pay model', actor: 'U-104/payroll_accountant', status: status(saved) })
  } else results.push({ stage: 'A-10 Shifts pay model', actor: 'U-104/payroll_accountant', status: 'already-present' })

  const profiles = await a11.readProfiles(payrollPage, { config })
  const profile = profiles.find(row => row.code === profileRow.code)
  if (!profile) throw new Error('A-11 cloned profile is not visible for application.')
  const siteProfileId = readonlyQuery(`SELECT id::text FROM site_profile WHERE code='${profileRow.code}'`, { name: 'r04-profile-id', config }).result.trim()
  const existingApplication = count(`SELECT count(*) FROM site WHERE code='${siteCode}' AND profile_id='${siteProfileId}'`, 'r04-site-profile-applied')
  let appliedRuleSetId = ''
  if (existingApplication === 0) {
    const applied = await a11.applyProfileToSite(payrollPage, {
      profile: profile.code, site: siteName,
      reason: 'Run 04 isolated Phosphate Shifts July lifecycle under PD-674.',
    }, { config, evidence: 'shot', evidenceKey: 'R04-A11-profile-apply' })
    if (status(applied) < 200 || status(applied) >= 300) throw new Error('A-11 profile application failed.')
    appliedRuleSetId = String((applied.json as { rule_set_id?: unknown }).rule_set_id ?? '')
    results.push({ stage: 'A-11 apply profile to site', actor: 'U-104/payroll_accountant', status: status(applied) })
  } else {
    appliedRuleSetId = readonlyQuery(
      "SELECT id::text FROM rule_set WHERE kind='system' AND status='draft' ORDER BY created_at DESC LIMIT 1",
      { name: 'r04-applied-rule-set', config },
    ).result.trim()
    results.push({ stage: 'A-11 apply profile to site', actor: 'U-104/payroll_accountant', status: 'already-present' })
  }
  if (!/^[A-Z0-9]{20,30}$/.test(appliedRuleSetId)) throw new Error('A-11 application did not return a system rule-set identity.')

  const readbackRaw = readonlyQuery(
    `SELECT json_build_object(
      'database',current_database(),
      'clientCount',(SELECT count(*) FROM client WHERE code='${clientCode}'),
      'commercialContractCount',(SELECT count(*) FROM commercial_contract WHERE code='${commercialContractCode}'),
      'siteCount',(SELECT count(*) FROM site WHERE code='${siteCode}'),
      'departmentCount',(SELECT count(*) FROM department WHERE code='${departmentCode}'),
      'jobTitleCount',(SELECT count(*) FROM job_title WHERE code='${jobTitleCode}' AND archived_at IS NULL),
      'priceListCount',(SELECT count(*) FROM price_list WHERE code='${priceListCode}'),
      'priceItemCount',(SELECT count(*) FROM price_list_item i JOIN price_list pl ON pl.id=i.price_list_id WHERE pl.code='${priceListCode}' AND i.archived_at IS NULL),
      'appliedProfileCode',(SELECT sp.code FROM site s JOIN site_profile sp ON sp.id=s.profile_id WHERE s.code='${siteCode}'),
      'appliedRuleSetStatus',(SELECT status FROM rule_set WHERE id='${appliedRuleSetId}'),
      'julyHolidayRows',(SELECT count(*) FROM holiday WHERE date >= DATE '2026-07-01' AND date < DATE '2026-08-01' AND archived_at IS NULL)
    )::text`,
    { name: 'r04-master-setup-readback', config },
  ).result.trim()
  const readback = JSON.parse(readbackRaw) as Record<string, unknown>
  if (readback.database !== 'tajwal_qa_e2e_r04' || Number(readback.clientCount) !== 1
    || Number(readback.commercialContractCount) !== 1 || Number(readback.siteCount) !== 1
    || Number(readback.departmentCount) !== 1 || Number(readback.jobTitleCount) !== 1
    || Number(readback.priceListCount) !== 1 || Number(readback.priceItemCount) !== 1
    || readback.appliedProfileCode !== profileRow.code || readback.appliedRuleSetStatus !== 'draft') {
    throw new Error(`R04 master-data read-back differs from the setup plan: ${JSON.stringify(readback)}`)
  }
  const result = {
    database: config.expectedDb,
    businessWrites: 'shared @tajwal/e2e/actions',
    actors: { projectManager: 'U-140', hr: 'U-133', payrollAccountant: 'U-104' },
    qaBillingRate: '1.00 JOD/hour; derived test input, excluded from payroll oracle',
    publicHolidayPolicy: 'No new calendar row was created. Existing July calendar rows, if any, are counted in SQL; source oracle has no cohort PH.',
    results,
    appliedRuleSetId,
    readback,
  }
  writeFileSync(`${config.runDir}/data/master-setup.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
} finally {
  await closeContext(owner)
  await closeContext(hr)
  await closeContext(payroll)
  await browser.close()
}
