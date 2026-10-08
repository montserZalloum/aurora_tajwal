import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/sql.js'
import { a1, a2, a4, a11, e3 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const config = loadConfig()
const runDir = process.env.TAJWAL_E2E_RUN_DIR
if (config.expectedDb !== 'tajwal_qa_e2e_r04' || !runDir?.endsWith('2026-10-03-run-04')) throw new Error('Scope-compatible setup refuses a non-R04 environment.')
const evidenceConfig = { ...config, runDir }
const siteCode = 'QA-PHX-R04-S1'
const siteName = 'QA Phosphate R04 Site'
const departmentCode = 'QA-PHX-R04-D1'
const departmentName = 'QA Phosphate R04 Operations'
const commercialCode = 'CNT-2025-204'
const priceListCode = 'QA-PHX-R04-PL-01'
const profileCode = 'PHOSPHATE-VCMYFR'
const identityLinks = JSON.parse(readFileSync('/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r04/e7-identity-links.json', 'utf8')) as Array<{ alias: string; personId: string; jobNumber: string }>
const identity = (alias: string) => {
  const found = identityLinks.find(row => row.alias === alias)
  if (!found) throw new Error('Private R04 alias map missing ' + alias)
  return found
}
const query = (sql: string, name: string) => readonlyQuery(sql, { name, config: evidenceConfig }).result.trim()
const count = (sql: string, name: string) => Number(query(sql, name))
const status = (value: unknown) => Number((value as { status?: number } | null)?.status ?? 200)
const out: Record<string, unknown> = {
  database: config.expectedDb,
  setupReason: 'U-140 project_manager scope is limited to CL-01..CL-04; QA cohort contracts moved through HR UI to a new synthetic site under in-scope CL-02. No super-admin acted.',
  actors: { siteAndCommercialOwner: 'U-140/project_manager', contracts: 'U-133/hr', profile: 'U-104/payroll_accountant' },
  site: { code: siteCode, client: 'شركة مناجم الفوسفات الأردنية', name: siteName, department: departmentCode },
  actions: [],
  contracts: [],
}
const browser = await launchBrowser(config)
const owner = await createContext(browser, { config, userId: 'U-140' })
const hr = await createContext(browser, { config, userId: 'U-133' })
const payroll = await createContext(browser, { config, userId: 'U-104' })
try {
  const ownerPage = await loginAs(owner, 'U-140', config)
  const hrPage = await loginAs(hr, 'U-133', config)
  const payrollPage = await loginAs(payroll, 'U-104', config)
  const actions = out.actions as unknown[]

  if (!count("SELECT count(*)::text FROM site WHERE code='" + siteCode + "'", 'r04-scope-site-precheck')) {
    const created = await a2.createSite(ownerPage, { client: 'شركة مناجم الفوسفات الأردنية', code: siteCode, nameAr: siteName, nameEn: siteName, location: 'QA-only scope-compatible lifecycle test' }, { config: evidenceConfig, evidence: 'shot', evidenceKey: 'R04-scope-a2-site' })
    if (status(created) < 200 || status(created) >= 300) throw new Error('A-2 site creation failed.')
    actions.push({ action: 'a2.createSite', actor: 'U-140', status: status(created) })
  } else actions.push({ action: 'a2.siteAlreadyPresent', actor: 'U-140' })

  if (!count("SELECT count(*)::text FROM department WHERE code='" + departmentCode + "'", 'r04-scope-dept-precheck')) {
    const created = await a2.createDepartment(ownerPage, { site: siteCode, code: departmentCode, nameAr: departmentName, nameEn: departmentName, openedOn: '2026-01-01' }, { config: evidenceConfig, evidence: 'shot', evidenceKey: 'R04-scope-a2-department' })
    if (status(created) < 200 || status(created) >= 300) throw new Error('A-2 department creation failed.')
    actions.push({ action: 'a2.createDepartment', actor: 'U-140', status: status(created) })
  } else actions.push({ action: 'a2.departmentAlreadyPresent', actor: 'U-140' })

  const commercialReadback = await a1.readClients(ownerPage, { config: evidenceConfig, evidence: 'shot', evidenceKey: 'R04-scope-a1-existing-client' })
  if (!commercialReadback.some(row => Object.values(row).includes('CL-02'))) throw new Error('A-1 did not show the in-scope CL-02 client.')
  if (!count("SELECT count(*)::text FROM commercial_contract WHERE code='" + commercialCode + "' AND client_id=(SELECT id FROM client WHERE code='CL-02') AND status='active'", 'r04-scope-existing-contract')) throw new Error('Expected existing active CL-02 commercial contract was not found.')
  actions.push({ action: 'a1.existingCommercialContractVerified', actor: 'U-140', code: commercialCode })

  if (!count("SELECT count(*)::text FROM price_list WHERE code='" + priceListCode + "'", 'r04-scope-price-list-precheck')) {
    const created = await a4.createPriceList(ownerPage, { client: 'شركة مناجم الفوسفات الأردنية', contract: commercialCode, name: 'QA Phosphate R04 Shift Price', code: priceListCode, validFrom: '2026-01-01', validTo: '2026-12-31' }, { config: evidenceConfig, evidence: 'shot', evidenceKey: 'R04-scope-a4-price-list' })
    if (status(created) < 200 || status(created) >= 300) throw new Error('A-4 price-list creation failed.')
    actions.push({ action: 'a4.createPriceList', actor: 'U-140', status: status(created) })
  }
  if (!count("SELECT count(*)::text FROM price_list_item i JOIN price_list pl ON pl.id=i.price_list_id WHERE pl.code='" + priceListCode + "'", 'r04-scope-price-rate-precheck')) {
    const created = await a4.setPriceListRates(ownerPage, { client: 'شركة مناجم الفوسفات الأردنية', contract: commercialCode, priceList: priceListCode, rows: [{ billingTitle: 'QA Shift Attendant', grade: 'QA-1', rates: { 'أساسي': '1.00' } }] }, { config: evidenceConfig, evidence: 'shot', evidenceKey: 'R04-scope-a4-price-rate' })
    if (status(created) < 200 || status(created) >= 300) throw new Error('A-4 billing-rate creation failed.')
    actions.push({ action: 'a4.setPriceListRates', actor: 'U-140', status: status(created) })
  }

  const profileRows = await a11.readProfiles(payrollPage, { config: evidenceConfig })
  if (!profileRows.some(row => row.code === profileCode)) throw new Error('A-11 cloned Shifts profile is not available.')
  const applied = count("SELECT count(*)::text FROM site s JOIN site_profile sp ON sp.id=s.profile_id WHERE s.code='" + siteCode + "' AND sp.code='" + profileCode + "'", 'r04-scope-profile-precheck')
  if (!applied) {
    const result = await a11.applyProfileToSite(payrollPage, { profile: profileCode, site: siteName, reason: 'Run 04 scope-compatible QA Shifts lifecycle under PD-673/PD-674.' }, { config: evidenceConfig, evidence: 'shot', evidenceKey: 'R04-scope-a11-profile-apply' })
    if (status(result) < 200 || status(result) >= 300) throw new Error('A-11 profile application failed.')
    actions.push({ action: 'a11.applyProfileToSite', actor: 'U-104', status: status(result) })
  }

  for (const item of [
    { alias: 'QA-E01', rate: '763.00' }, { alias: 'QA-E02', rate: '1010.00' },
    { alias: 'QA-E03', rate: '1391.10' }, { alias: 'QA-E04', rate: '1194.20' },
  ]) {
    const person = identity(item.alias)
    const existing = query(
      "SELECT json_build_object('id',ec.id,'effectiveTo',ec.effective_to::text,'siteCode',s.code) FROM employment_contract ec JOIN site s ON s.id=ec.site_id WHERE ec.person_id='" + person.personId + "' AND ec.effective_from='2026-01-01' AND ec.is_primary ORDER BY ec.created_at DESC LIMIT 1",
      'r04-contract-before-transfer-' + item.alias,
    )
    if (!existing) throw new Error('Expected prior primary contract missing for ' + item.alias)
    const prior = JSON.parse(existing) as { id: string; effectiveTo: string | null; siteCode: string }
    if (!prior.effectiveTo) {
      const closed = await e3.endContract(hrPage, { person: person.jobNumber, personId: person.personId, contract: prior.id, effectiveTo: '2026-07-01', reason: 'نقل إلى موقع آخر — RC-C4', note: 'QA setup: move the synthetic July cohort to the owner-scoped R04 test site; no attendance or payroll existed at close time.' }, { config: evidenceConfig, evidence: 'shot', evidenceKey: 'R04-scope-contract-close-' + item.alias })
      if (status(closed) < 200 || status(closed) >= 300) throw new Error('E-3 could not close the prior QA contract for ' + item.alias)
      actions.push({ action: 'e3.endContract', alias: item.alias, actor: 'U-133', effectiveTo: '2026-07-01', status: status(closed) })
    } else if (prior.effectiveTo !== '2026-07-01' || prior.siteCode !== 'QA-PHX-R03-S1') {
      throw new Error('Unexpected prior QA contract history for ' + item.alias + ': ' + JSON.stringify(prior))
    }
    const target = count("SELECT count(*)::text FROM employment_contract WHERE person_id='" + person.personId + "' AND site_id=(SELECT id FROM site WHERE code='" + siteCode + "') AND effective_from='2026-07-01' AND effective_to IS NULL AND is_primary", 'r04-contract-r04-site-' + item.alias)
    if (!target) {
      const created = await e3.createContract(hrPage, { person: person.jobNumber, personId: person.personId, site: siteName, department: departmentName, jobTitle: 'QA Shift Attendant', attendanceType: 'شفتات', payRate: item.rate, effectiveFrom: '2026-07-01', isPrimary: true }, { config: evidenceConfig, evidence: 'shot', evidenceKey: 'R04-scope-contract-new-' + item.alias })
      if (status(created) < 200 || status(created) >= 300) throw new Error('E-3 could not create the R04 July contract for ' + item.alias)
      actions.push({ action: 'e3.createContract', alias: item.alias, actor: 'U-133', effectiveFrom: '2026-07-01', status: status(created) })
    }
    const readback = query(
      "SELECT json_build_object('site',s.code,'department',d.code,'effectiveFrom',ec.effective_from::text,'effectiveTo',ec.effective_to::text,'primary',ec.is_primary,'attendanceType',ec.attendance_type,'payRate',ec.pay_rate,'payRateKind',ec.pay_rate_kind) FROM employment_contract ec JOIN site s ON s.id=ec.site_id JOIN department d ON d.id=ec.department_id WHERE ec.person_id='" + person.personId + "' AND ec.site_id=(SELECT id FROM site WHERE code='" + siteCode + "') AND ec.effective_from='2026-07-01' AND ec.effective_to IS NULL AND ec.is_primary ORDER BY ec.created_at DESC LIMIT 1",
      'r04-contract-new-readback-' + item.alias,
    )
    const saved = JSON.parse(readback) as { site: string; department: string; effectiveFrom: string; effectiveTo: string | null; primary: boolean; attendanceType: string; payRate: string; payRateKind: string }
    if (saved.site !== siteCode || saved.department !== departmentCode || saved.effectiveFrom !== '2026-07-01' || saved.effectiveTo !== null || !saved.primary || saved.attendanceType !== 'شفتات' || Number(saved.payRate) !== Number(item.rate) || saved.payRateKind !== 'monthly') throw new Error('R04 contract read-back differs for ' + item.alias + ': ' + JSON.stringify(saved))
    ;(out.contracts as unknown[]).push({ alias: item.alias, site: saved.site, department: saved.department, effectiveFrom: saved.effectiveFrom, effectiveTo: saved.effectiveTo, attendanceType: saved.attendanceType, payRate: saved.payRate, payRateKind: saved.payRateKind })
  }

  const scopeReadback = query("SELECT json_build_object('database',current_database(),'client',c.code,'site',s.code,'department',d.code,'julyContractCount',(SELECT count(*) FROM employment_contract ec WHERE ec.site_id=s.id AND ec.effective_from<='2026-07-01' AND (ec.effective_to IS NULL OR ec.effective_to>'2026-07-01')),'inScopeForU140',EXISTS(SELECT 1 FROM data_scope ds WHERE ds.user_account_id=(SELECT id FROM user_account WHERE login='U-140') AND ds.scope_kind='client' AND ds.scope_ref=c.id)) FROM site s JOIN client c ON c.id=s.client_id JOIN department d ON d.site_id=s.id WHERE s.code='" + siteCode + "'", 'r04-scope-compatible-readback')
  const result = { ...out, readback: JSON.parse(scopeReadback), completed: true }
  writeFileSync(path.join(runDir, 'data', 'scope-compatible-setup.json'), JSON.stringify(result, null, 2) + '\n', { mode: 0o600 })
  process.stdout.write('R04 scope-compatible setup PASS ' + JSON.stringify({ readback: result.readback, contracts: result.contracts }) + '\n')
} catch (error) {
  writeFileSync(path.join(runDir, 'data', 'scope-compatible-setup.json'), JSON.stringify({ ...out, completed: false, failure: error instanceof Error ? error.message : String(error) }, null, 2) + '\n', { mode: 0o600 })
  throw error
} finally { await closeContext(owner); await closeContext(hr); await closeContext(payroll); await browser.close() }
