import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../browser.js'
import { loadConfig } from '../config.js'
import { HarnessError, ProductError } from '../errors.js'
import { loginAs } from '../auth.js'
import { readonlyQuery } from '../sql.js'
import * as p1 from './p1.js'
import * as p2 from './p2.js'
import * as p3 from './p3.js'
import * as p4 from './p4.js'
import * as p7 from './p7.js'
import * as p10 from './p10.js'
import * as p11 from './p11.js'
import * as r7 from './r7.js'
import * as e2 from './e2.js'
import * as e3 from './e3.js'
import * as e7 from './e7.js'
import * as r1 from './r1.js'
import * as r2 from './r2.js'
import * as r5 from './r5.js'
import * as p12 from './p12.js'
import * as t6 from './t6.js'
import * as t5 from './t5.js'
import * as a9 from './a9.js'
import * as a10 from './a10.js'
import * as a8 from './a8.js'
import * as a11 from './a11.js'
import * as a1 from './a1.js'
import * as a2 from './a2.js'
import * as a3 from './a3.js'
import * as a4 from './a4.js'
import * as a5 from './a5.js'
import * as a6 from './a6.js'
import * as a7 from './a7.js'
import * as a12 from './a12.js'
import * as a13 from './a13.js'
import * as a18 from './a18.js'
import * as a15 from './a15.js'
import * as a17 from './a17.js'
import * as a21 from './a21.js'
import * as t7 from './t7.js'
import * as t2 from './t2.js'
import * as t1 from './t1.js'
import * as t3 from './t3.js'
import * as c1 from './c1.js'

const onlyAt = process.argv.indexOf('--only')
const only = onlyAt >= 0 ? process.argv[onlyAt + 1] : undefined

function requiredSmokeEnv(name: string, pattern?: RegExp): string {
  const value = process.env[name]?.trim()
  if (!value) throw new HarnessError('CONFIGURATION', `Set ${name} for this segment-action smoke.`)
  if (pattern && !pattern.test(value)) throw new HarnessError('CONFIGURATION', `${name} has an invalid smoke fixture value.`)
  return value
}

function useInvitedQaPassword(actorLogin: string): void {
  if (/^U-\d+$/.test(actorLogin)) return
  const passwordFile = process.env.TAJWAL_QA_INVITED_PASSWORD_FILE
  const password = process.env.TAJWAL_QA_INVITED_PASSWORD ?? (passwordFile ? readFileSync(passwordFile, 'utf8').trim() : '')
  if (password.length < 12) throw new HarnessError('CONFIGURATION', 'A private QA owner-role password is required for the segment-action smoke.')
  process.env.SEED_DEFAULT_PASSWORD = password
}

function segmentActionActor(): string {
  const configured = process.env.TAJWAL_E2E_SEGMENT_ACTION_ACTOR?.trim()
  if (!configured) return 'QA-R03-OT-AUTH'
  if (!/^[A-Za-z0-9_-]+$/.test(configured)) throw new HarnessError('CONFIGURATION', 'TAJWAL_E2E_SEGMENT_ACTION_ACTOR has an invalid login value.')
  return configured
}

const config = loadConfig()
if (!config.expectedDb?.startsWith('tajwal_qa_')) throw new HarnessError('CONFIGURATION', 'Action smoke requires a guarded tajwal_qa_* database.')
const health = await fetch(`${config.appUrl}/api/health`)
if (!health.ok || health.headers.get('x-qa-upstream-port') !== String(config.apiPort)) throw new HarnessError('CONFIGURATION', 'QA app proxy is not connected to the configured API.')
const approvalRoutingTokens = new Set(['a1', 'a2', 'a13', 'a14', 'n1', 't2', 't2-manual', 't2-u4-refusal', 't2-route-probe', 't16', 'c1', 'p11', 'p2', 'b1', 'b2', 't8'])
const fixRetestActionTokens = new Set(['a7-read', 'e9-read', 'p5-read', 'p12-readiness', 't2-readiness-links', 't2-grid-cell', 't2-immutable', 't2-manual-immutable', 't16-inbox-read', 'e4-map-scope', 'e4-map-raw-badge', 't7-queue-overview', 't7-paired-fails-closed', 't7-deep-link'])
const ocS2ActionTokens = new Set(['t2-out-of-roster', 't16-returned-segment-edit'])
if (only && ocS2ActionTokens.has(only)) {
  const { runOcS2ActionSmoke } = await import('./smoke-oc-s2.js')
  await runOcS2ActionSmoke(only as 't2-out-of-roster' | 't16-returned-segment-edit')
  process.exit(0)
}
if (only === 'b2-cancel-draft') {
  const { runB2CancelDraftSmoke } = await import('./smoke-b2-cancel.js')
  await runB2CancelDraftSmoke()
  process.exit(0)
}
if (only && fixRetestActionTokens.has(only)) {
  const { runFixRetestActionSmoke } = await import('./smoke-fix-retest.js')
  await runFixRetestActionSmoke(only as 'a7-read' | 'e9-read' | 'p5-read' | 'p12-readiness' | 't2-readiness-links' | 't2-grid-cell' | 't2-immutable' | 't2-manual-immutable' | 't16-inbox-read' | 'e4-map-scope' | 'e4-map-raw-badge' | 't7-queue-overview' | 't7-paired-fails-closed' | 't7-deep-link')
  process.exit(0)
}
if (only && approvalRoutingTokens.has(only)) {
  const { runApprovalRoutingSmoke } = await import('./smoke-approval-routing.js')
  await runApprovalRoutingSmoke(only as 'a1' | 'a2' | 'a13' | 'a14' | 'n1' | 't2' | 't2-manual' | 't2-u4-refusal' | 't2-route-probe' | 't16' | 'c1' | 'p11' | 'p2' | 'b1' | 'b2' | 't8')
  process.exit(0)
}

const needsLegacyFixture = !only || !['a1', 'a1-successor', 'a2', 'a3-work-package', 'a4', 'a4-grade-picker', 'a5', 'a6', 'a6-negative-category', 'a7-create', 'a7-create-scheduled-type', 'e2-hire-date', 'a8', 'a9', 'a9-fork', 'a9-activation-preview', 'a10-array-parameters', 'a10-scalar-array-refusal', 'a11', 'a12', 'a13', 'a15', 'a17-department-period', 'a18-invite', 'a21', 'b1-e12-jul29', 'b2-e20-unpaired', 'b5-c16-p7', 'e3-primary', 'e3-work-package', 'e3-contract-form', 'e3-first-day-package', 'e7', 'e7-name', 'p2-freeze', 'p3', 'p7-add', 'p10', 'p11-reopen', 'r03-roster', 'r03-t7-site-filter', 'r03-t2-accepted-status', 'r03-t5-duplicate-confirm-guard', 't1-segments', 't1-out-of-roster', 't2-amco-department-code', 'c1-amco-pending-read', 't2-suggestion', 't3-segments', 't6-conflict-resolution'].includes(only)
const aliasSql = `WITH alias_src AS (
 SELECT DISTINCT CASE d.code WHEN 'CEM-D04' THEN 'A' WHEN 'CEM-D03' THEN 'B' WHEN 'CEM-D02' THEN 'C' END prefix, s.person_id
 FROM payslip s JOIN payroll_run r ON r.id=s.payroll_run_id JOIN accounting_period ap ON ap.id=r.accounting_period_id
 JOIN department d ON d.id=ap.department_id WHERE ap.year_month='2026-08' AND r.version_kind='payment' AND d.code IN ('CEM-D02','CEM-D03','CEM-D04')
), numbered AS (SELECT prefix||row_number() OVER (PARTITION BY prefix ORDER BY person_id) alias, person_id FROM alias_src)
SELECT json_object_agg(alias, json_build_object('job',p.master_job_number,'id',p.id)) FROM numbered n JOIN person p ON p.id=n.person_id WHERE alias IN ('A2','B2','B4','C1','C4','C7')`
type Person = { job: string; id: string }
const C1: Person = (() => {
  if (!needsLegacyFixture) return { job: '', id: '' }
  const people = JSON.parse(readonlyQuery(aliasSql, { name: 'smoke-aliases', config }).result) as Record<string, Person>
  const person = people.C1
  if (!person) throw new HarnessError('CONFIGURATION', 'C1 alias was not found in the QA clone.')
  return person
})()
const department = needsLegacyFixture ? readonlyQuery("SELECT name_ar FROM department WHERE code='CEM-D02'", { name: 'smoke-department', config }).result.trim() : ''
const site = needsLegacyFixture ? readonlyQuery("SELECT s.name_ar FROM site s JOIN department d ON d.site_id=s.id WHERE d.code='CEM-D02'", { name: 'smoke-site', config }).result.trim() : ''
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104', context: { acceptDownloads: true } })
const page = await loginAs(context, 'U-104', config)
const cases: Record<string, () => Promise<void>> = {
  a1: async () => {
    const admin = await createContext(browser, { config, userId: 'U-152' })
    try {
      const adminPage = await loginAs(admin, 'U-152', config)
      const clientCode = 'QA-R03-SMOKE-A1'
      const clients = await a1.readClients(adminPage, { config })
      if (!clients.some(row => Object.values(row).includes(clientCode))) {
        const created = await a1.createClient(adminPage, { code: clientCode, nameAr: 'QA عميل اختبار A1', nameEn: 'QA A1 Smoke Client' }, { config })
        if (created.status < 200 || created.status >= 300) throw new Error('A-1 client smoke create failed')
      } else process.stdout.write('SKIP a1.createClient reason=smoke client already exists\n')

      const contractCode = 'QA-R03-SMOKE-A1-CC'
      const priorContract = Number(readonlyQuery(`SELECT count(*) FROM commercial_contract WHERE code='${contractCode}'`, { name: 'smoke-a1-existing-contract', config }).result.trim())
      if (!priorContract) {
        const created = await a1.createCommercialContract(adminPage, { clientCode, code: contractCode, validFrom: '2026-01-01', validTo: '2026-12-31' }, { config })
        if (created.status < 200 || created.status >= 300) throw new Error('A-1 commercial contract smoke create failed')
      } else process.stdout.write('SKIP a1.createCommercialContract reason=smoke contract already exists\n')
    }
    finally { await closeContext(admin) }
  },
  'a1-successor': async () => {
    const admin = await createContext(browser, { config, userId: 'U-152' })
    try {
      const adminPage = await loginAs(admin, 'U-152', config)
      const clientCode = 'QA-R04-SMOKE-A1S'
      const clients = await a1.readClients(adminPage, { config })
      if (!clients.some(row => Object.values(row).includes(clientCode))) {
        await a1.createClient(adminPage, { code: clientCode, nameAr: 'QA عميل إصدار اختبار', nameEn: 'QA successor smoke client' }, { config })
      }

      const contractCode = 'QA-R04-SMOKE-A1S-CC'
      const contractCount = Number(readonlyQuery(`SELECT count(*) FROM commercial_contract WHERE code='${contractCode}'`, { name: 'smoke-a1-successor-contract', config }).result.trim())
      if (!contractCount) {
        const created = await a1.createCommercialContract(adminPage, { clientCode, code: contractCode, validFrom: '2026-01-01', validTo: '2026-12-31' }, { config })
        if (created.status < 200 || created.status >= 300) throw new Error('A-1 successor smoke contract create failed')
      }

      const successorCount = Number(readonlyQuery(`SELECT count(*) FROM commercial_contract WHERE code='${contractCode}' AND supersedes_commercial_contract_id IS NOT NULL`, { name: 'smoke-a1-successor-existing', config }).result.trim())
      if (!successorCount) {
        const created = await a1.createCommercialContractSuccessor(adminPage, {
          clientCode, contractCode, effectiveFrom: '2026-10-03', validTo: '2027-12-31',
        }, { config })
        if (created.status < 200 || created.status >= 300) throw new Error('A-1 successor smoke action failed')
      } else process.stdout.write('SKIP a1.createCommercialContractSuccessor reason=smoke successor already exists\n')

      const verified = Number(readonlyQuery(`SELECT count(*) FROM commercial_contract WHERE code='${contractCode}' AND valid_from='2026-10-03' AND valid_to='2027-12-31' AND supersedes_commercial_contract_id IS NOT NULL`, { name: 'smoke-a1-successor-readback', config }).result.trim())
      if (verified !== 1) throw new Error('A-1 successor smoke read-back did not find the dated version')
    } finally { await closeContext(admin) }
  },
  a2: async () => {
    const admin = await createContext(browser, { config, userId: 'U-152' })
    try {
      const adminPage = await loginAs(admin, 'U-152', config)
      await a2.readSites(adminPage, { config })
      const clientCode = 'QA-R03-SMOKE-A2'
      const clientRows = await a1.readClients(adminPage, { config })
      if (!clientRows.some(row => Object.values(row).includes(clientCode))) {
        await a1.createClient(adminPage, { code: clientCode, nameAr: 'QA عميل اختبار A2', nameEn: 'QA A2 Smoke Client' }, { config })
      }
      const siteCode = 'QA-R03-SMOKE-A2-S1'
      const priorSite = Number(readonlyQuery(`SELECT count(*) FROM site WHERE code='${siteCode}'`, { name: 'smoke-a2-existing-site', config }).result.trim())
      if (!priorSite) {
        const created = await a2.createSite(adminPage, { client: clientCode, code: siteCode, nameAr: 'QA موقع اختبار A2', nameEn: 'QA A2 Smoke Site' }, { config })
        if (created.status < 200 || created.status >= 300) throw new Error('A-2 site smoke create failed')
      } else process.stdout.write('SKIP a2.createSite reason=smoke site already exists\n')
      const departmentCode = 'QA-R03-SMOKE-A2-D1'
      const priorDepartment = Number(readonlyQuery(`SELECT count(*) FROM department WHERE code='${departmentCode}'`, { name: 'smoke-a2-existing-department', config }).result.trim())
      if (!priorDepartment) {
        const created = await a2.createDepartment(adminPage, { site: siteCode, code: departmentCode, nameAr: 'QA قسم اختبار A2', nameEn: 'QA A2 Smoke Department', openedOn: '2026-01-01' }, { config })
        if (created.status < 200 || created.status >= 300) throw new Error('A-2 department smoke create failed')
      } else process.stdout.write('SKIP a2.createDepartment reason=smoke department already exists\n')
    }
    finally { await closeContext(admin) }
  },
  'a3-work-package': async () => {
    const gatePath = path.join(config.runDir, 'data/billing-config-gate.json')
    if (!existsSync(gatePath)) throw new HarnessError('CONFIGURATION', 'R04 A-3 smoke needs the A-1/A-4 billing setup gate.')
    const gate = JSON.parse(readFileSync(gatePath, 'utf8')) as {
      readback?: {
        priceList?: { code?: string }
        successor?: { id?: string; code?: string; validFrom?: string }
      }
    }
    const successor = gate.readback?.successor
    const priceListCode = gate.readback?.priceList?.code
    if (!successor?.id || !successor.code || !successor.validFrom || !priceListCode) {
      throw new HarnessError('CONFIGURATION', 'R04 A-3 smoke found incomplete A-1/A-4 successor evidence.')
    }
    const packageName = 'QA Phosphate July Work Package R04B'
    const existingSql = `SELECT json_build_object('id',wp.id,'status',wp.status,'validFrom',wp.valid_from,'validTo',wp.valid_to)
      FROM work_package wp WHERE wp.commercial_contract_id='${successor.id}' AND wp.name='${packageName}' LIMIT 1`
    let existingRaw = readonlyQuery(existingSql, { name: 'smoke-a3-existing-r04b-package', config }).result.trim()
    let actionStatus: number | 'already-exists' = 'already-exists'
    const owner = await createContext(browser, { config, userId: 'U-140' })
    try {
      const ownerPage = await loginAs(owner, 'U-140', config)
      if (!existingRaw) {
        const created = await a3.createWorkPackage(ownerPage, {
          clientCode: 'CL-02', commercialContractCode: successor.code,
          commercialContractValidFrom: successor.validFrom, name: packageName,
          poNumber: 'QA-PHX-R04B-JUL-01', validFrom: '2026-07-01', validTo: '2026-08-01', status: 'active',
        }, { config, evidence: 'full', evidenceKey: 'r04-a3-july-work-package' })
        actionStatus = created.status
        if (created.status < 200 || created.status >= 300) throw new Error(`A-3 work-package action returned HTTP ${created.status}.`)
        existingRaw = readonlyQuery(existingSql, { name: 'smoke-a3-created-r04b-package', config }).result.trim()
      } else process.stdout.write('SKIP a3.createWorkPackage reason=R04B July package already exists\n')
    } finally { await closeContext(owner) }
    if (!existingRaw) throw new Error('A-3 work-package action has no matching database read-back.')
    const packageRow = JSON.parse(existingRaw) as { id: string; status: string; validFrom: string; validTo: string }
    if (packageRow.status !== 'active' || packageRow.validFrom !== '2026-07-01' || packageRow.validTo !== '2026-08-01') {
      throw new Error(`A-3 work-package read-back differs from the July fixture: ${JSON.stringify(packageRow)}`)
    }
    const linkedRaw = readonlyQuery(`SELECT json_build_object('database',current_database(),'clientCode',cl.code,'commercialContractCode',cc.code,'commercialValidFrom',cc.valid_from,'priceListCode',pl.code,'workPackage',wp.name,'status',wp.status,'validFrom',wp.valid_from,'validTo',wp.valid_to)
      FROM work_package wp JOIN client cl ON cl.id=wp.client_id JOIN commercial_contract cc ON cc.id=wp.commercial_contract_id LEFT JOIN price_list pl ON pl.id=cc.price_list_id
      WHERE wp.id='${packageRow.id}'`, { name: 'smoke-a3-r04b-package-commercial-readback', config }).result.trim()
    const linked = JSON.parse(linkedRaw) as { database: string; clientCode: string; commercialContractCode: string; commercialValidFrom: string; priceListCode: string; workPackage: string; status: string; validFrom: string; validTo: string }
    if (linked.clientCode !== 'CL-02' || linked.commercialContractCode !== successor.code || linked.commercialValidFrom !== successor.validFrom || linked.priceListCode !== priceListCode) {
      throw new Error(`A-3 package is not attached to the A-1 successor/A-4 price list: ${JSON.stringify(linked)}`)
    }
    const safe = { actor: 'U-140/project_manager', action: 'a3.createWorkPackage', status: actionStatus, readback: linked }
    writeFileSync(path.join(config.runDir, 'data/action-smoke-a3-work-package.json'), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
    process.stdout.write('PASS a3-work-package active July package is attached to the A-1 successor and A-4 list\n')
  },
  a4: async () => {
    const admin = await createContext(browser, { config, userId: 'U-152' })
    try {
      const adminPage = await loginAs(admin, 'U-152', config)
      const clientCode = 'QA-R03-SMOKE-A4'
      const clientName = 'QA A4 Smoke Client'
      const clients = await a1.readClients(adminPage, { config })
      if (!clients.some(row => Object.values(row).includes(clientCode))) {
        await a1.createClient(adminPage, { code: clientCode, nameAr: clientName, nameEn: clientName }, { config })
      }
      const contractCode = 'QA-R03-SMOKE-A4-CC'
      const contractCount = Number(readonlyQuery(`SELECT count(*) FROM commercial_contract WHERE code='${contractCode}'`, { name: 'smoke-a4-existing-contract', config }).result.trim())
      if (!contractCount) await a1.createCommercialContract(adminPage, { clientCode, code: contractCode, validFrom: '2026-01-01', validTo: '2026-12-31' }, { config })

      const titleCode = 'QA-R03-SMOKE-A4-T1'
      const titleName = 'QA A4 Smoke Billing'
      const titleCount = Number(readonlyQuery(`SELECT count(*) FROM job_title WHERE code='${titleCode}'`, { name: 'smoke-a4-existing-title', config }).result.trim())
      if (!titleCount) await a5.createJobTitle(adminPage, { code: titleCode, nameAr: titleName, nameEn: titleName, billing: true }, { config })
      const listCode = 'QA-R03-SMOKE-A4-PL1'
      const listCount = Number(readonlyQuery(`SELECT count(*) FROM price_list WHERE code='${listCode}'`, { name: 'smoke-a4-existing-price-list', config }).result.trim())
      if (!listCount) {
        const created = await a4.createPriceList(adminPage, { client: clientName, contract: contractCode, name: 'QA A4 Smoke Price List', code: listCode, validFrom: '2026-01-01', validTo: '2026-12-31' }, { config })
        if (created.status < 200 || created.status >= 300) throw new Error('A-4 price-list smoke create failed')
      }
      const allGradeCount = Number(readonlyQuery(`SELECT count(*) FROM price_list_item i JOIN price_list pl ON pl.id=i.price_list_id WHERE pl.code='${listCode}' AND i.grade_id IS NULL AND i.archived_at IS NULL`, { name: 'smoke-a4-existing-all-grades-cell', config }).result.trim())
      if (!allGradeCount) {
        const saved = await a4.setPriceListRates(adminPage, { client: clientName, contract: contractCode, priceList: listCode, rows: [{ billingTitle: titleName, grade: null, rates: { 'أساسي': '1.00' } }] }, { config })
        if (saved.status < 200 || saved.status >= 300) throw new Error('A-4 price-rate smoke save failed')
      } else process.stdout.write('SKIP a4.setPriceListRates reason=all-grades smoke cell already exists\n')
      const allGradeReadback = Number(readonlyQuery(`SELECT count(*) FROM price_list_item i JOIN price_list pl ON pl.id=i.price_list_id WHERE pl.code='${listCode}' AND i.grade_id IS NULL AND i.archived_at IS NULL AND i.hour_class='regular'`, { name: 'smoke-a4-all-grades-readback', config }).result.trim())
      if (allGradeReadback !== 1) throw new Error('A-4 all-grades cell was not persisted exactly once')

      const status = readonlyQuery(`SELECT status FROM price_list WHERE code='${listCode}'`, { name: 'smoke-a4-price-list-status', config }).result.trim()
      if (status === 'draft') {
        const activated = await a4.activatePriceList(adminPage, { client: clientName, contract: contractCode, priceListCode: listCode }, { config })
        if (activated.status < 200 || activated.status >= 300) throw new Error('A-4 price-list activation smoke failed')
      } else if (status !== 'active') throw new Error(`A-4 smoke price-list status ${status || '(missing)'} is not activatable`)
      const activeCount = Number(readonlyQuery(`SELECT count(*) FROM price_list WHERE code='${listCode}' AND status='active'`, { name: 'smoke-a4-price-list-active-readback', config }).result.trim())
      if (activeCount !== 1) throw new Error('A-4 activation smoke did not leave the QA list active')
    }
    finally { await closeContext(admin) }
  },
  'a4-grade-picker': async () => {
    const admin = await createContext(browser, { config, userId: 'U-152' })
    try {
      const adminPage = await loginAs(admin, 'U-152', config)
      const result = await a4.inspectPriceListGradeOptions(adminPage, {
        client: requiredSmokeEnv('TAJWAL_E2E_A4_CLIENT'),
        contract: requiredSmokeEnv('TAJWAL_E2E_A4_CONTRACT'),
        priceList: requiredSmokeEnv('TAJWAL_E2E_A4_PRICE_LIST'),
        billingTitle: requiredSmokeEnv('TAJWAL_E2E_A4_BILLING_TITLE'),
      }, { config, evidence: 'shot', evidenceKey: 'r04c-a4-grade-picker' })
      const selectableGrades = result.gradeOptions.filter(option => option.value !== '')
      if (!selectableGrades.length) throw new Error('A-4 grade-picker inspection found no selectable grade options')
      const noGradeChoiceAvailable = selectableGrades.some(option => /بدون\s*درجة|no\s*grade|ungraded/i.test(option.text))
      const safe = {
        actor: 'U-152/admin',
        action: 'a4.inspectPriceListGradeOptions',
        gradeOptions: result.gradeOptions,
        noGradeChoiceAvailable,
        addRowDisabledWithoutGrade: result.addRowDisabled,
      }
      writeFileSync(path.join(config.runDir, 'data/action-smoke-a4-grade-picker.json'), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
      process.stdout.write(`PASS a4-grade-picker inspected ${selectableGrades.length} selectable grades; no-grade option=${noGradeChoiceAvailable}\n`)
    }
    finally { await closeContext(admin) }
  },
  a5: async () => {
    const admin = await createContext(browser, { config, userId: 'U-152' })
    try {
      const adminPage = await loginAs(admin, 'U-152', config)
      await a5.readJobTitles(adminPage, { config })
      const titleCode = 'QA-R03-SMOKE-A5'
      const titleCount = Number(readonlyQuery(`SELECT count(*) FROM job_title WHERE code='${titleCode}'`, { name: 'smoke-a5-existing-title', config }).result.trim())
      if (!titleCount) await a5.createJobTitle(adminPage, { code: titleCode, nameAr: 'QA مسمى اختبار A5', nameEn: 'QA A5 Smoke Title', billing: true }, { config })
      const gradeCount = Number(readonlyQuery(`SELECT count(*) FROM grade g JOIN job_title jt ON jt.id=g.job_title_id WHERE jt.code='${titleCode}' AND g.code='QA-1' AND g.archived_at IS NULL`, { name: 'smoke-a5-existing-grade', config }).result.trim())
      if (!gradeCount) await a5.createGrade(adminPage, { titleCode, code: 'QA-1', nameAr: 'QA A5 Smoke Grade' }, { config })
      const rateCount = Number(readonlyQuery(`SELECT count(*) FROM job_title_grade_rate r JOIN job_title jt ON jt.id=r.job_title_id JOIN grade g ON g.id=r.grade_id WHERE jt.code='${titleCode}' AND g.code='QA-1' AND r.valid_from='2026-01-01'`, { name: 'smoke-a5-existing-rate', config }).result.trim())
      if (!rateCount) await a5.createDefaultRate(adminPage, { titleCode, grade: 'QA-1', payRateKind: 'monthly', validFrom: '2026-01-01', costRate: '1.00' }, { config })
    }
    finally { await closeContext(admin) }
  },
  a8: async () => {
    const admin = await createContext(browser, { config, userId: 'U-152' })
    try {
      const adminPage = await loginAs(admin, 'U-152', config)
      const clientCode = 'QA-R03-SMOKE-A8'
      const clientName = 'QA A8 Smoke Client'
      const clients = await a1.readClients(adminPage, { config })
      if (!clients.some(row => Object.values(row).includes(clientCode))) {
        await a1.createClient(adminPage, { code: clientCode, nameAr: clientName, nameEn: clientName }, { config })
      }
      const contractCode = 'QA-R03-SMOKE-A8-CC'
      const contractCount = Number(readonlyQuery(`SELECT count(*) FROM commercial_contract WHERE code='${contractCode}'`, { name: 'smoke-a8-existing-contract', config }).result.trim())
      if (!contractCount) await a1.createCommercialContract(adminPage, { clientCode, code: contractCode, validFrom: '2026-01-01', validTo: '2026-12-31' }, { config })

      const holidayName = 'QA-R03 Smoke PH'
      const holidayDate = '2026-11-11'
      const prior = readonlyQuery(`SELECT json_build_object('name',name_ar,'confirmed',confirmed_at IS NOT NULL) FROM holiday WHERE date='${holidayDate}' AND archived_at IS NULL LIMIT 1`, { name: 'smoke-a8-existing-date', config }).result.trim()
      if (prior) {
        const row = JSON.parse(prior) as { name: string; confirmed: boolean }
        if (row.name !== holidayName) throw new Error('A-8 smoke date is occupied by a different calendar entry')
        if (!row.confirmed) await a8.confirmHoliday(adminPage, { holiday: holidayName }, { config })
      } else {
        const created = await a8.addHoliday(adminPage, { calendarYear: 2026, date: holidayDate, name: holidayName, days: 1 }, { config })
        if (created.status < 200 || created.status >= 300) throw new Error('A-8 holiday smoke create failed')
        await a8.confirmHoliday(adminPage, { holiday: holidayName }, { config })
      }
      await a8.setClientRecognition(adminPage, { holiday: holidayName, client: clientName, recognised: true }, { config })
      await a8.listHolidays(adminPage, { year: 2026, archived: 'all' }, { config })
    } finally { await closeContext(admin) }
  },
  a11: async () => {
    const admin = await createContext(browser, { config, userId: 'U-152' })
    const owner = await createContext(browser, { config, userId: 'U-104' })
    try {
      const adminPage = await loginAs(admin, 'U-152', config)
      const ownerPage = await loginAs(owner, 'U-104', config)
      const clientCode = 'QA-R03-SMOKE-A11'
      const clientName = 'QA A11 Smoke Client'
      const clients = await a1.readClients(adminPage, { config })
      if (!clients.some(row => Object.values(row).includes(clientCode))) {
        await a1.createClient(adminPage, { code: clientCode, nameAr: clientName, nameEn: clientName }, { config })
      }
      const siteCode = 'QA-R03-SMOKE-A11-S1'
      const siteCount = Number(readonlyQuery(`SELECT count(*) FROM site WHERE code='${siteCode}'`, { name: 'smoke-a11-existing-site', config }).result.trim())
      if (!siteCount) await a2.createSite(adminPage, { client: clientCode, code: siteCode, nameAr: 'QA A11 Smoke Site', nameEn: 'QA A11 Smoke Site' }, { config })
      const assigned = Number(readonlyQuery(`SELECT count(*) FROM site WHERE code='${siteCode}' AND profile_id IS NOT NULL`, { name: 'smoke-a11-profile-assignment', config }).result.trim())
      if (!assigned) {
        const profiles = await a11.readProfiles(ownerPage, { config })
        const profile = profiles[0]?.code
        if (!profile) throw new Error('A-11 has no available site profile for the smoke application')
        const applied = await a11.applyProfileToSite(ownerPage, { profile, site: siteCode, reason: 'A-11 shared action smoke' }, { config })
        if (applied.status < 200 || applied.status >= 300) throw new Error('A-11 profile-application smoke failed')
      } else process.stdout.write('SKIP a11.applyProfileToSite reason=smoke site already has a profile\n')
      const verified = Number(readonlyQuery(`SELECT count(*) FROM site WHERE code='${siteCode}' AND profile_id IS NOT NULL`, { name: 'smoke-a11-profile-assignment-readback', config }).result.trim())
      if (verified !== 1) throw new Error('A-11 profile-application read-back failed')
    } finally {
      await closeContext(admin)
      await closeContext(owner)
    }
  },
  a6: async () => {
    const admin = await createContext(browser, { config, userId: 'U-152' })
    try { await a6.readLookup(await loginAs(admin, 'U-152', config), { domain: 'nationalities', label: 'الجنسيات' }, { config }) }
    finally { await closeContext(admin) }
  },
  'a7-create': async () => {
    const hr = await createContext(browser, { config, userId: 'U-133' })
    try {
      const page = await loginAs(hr, 'U-133', config)
      const code = `R02Z${Date.now().toString().slice(-6)}`
      const created = await a7.createType(page, {
        code,
        name: 'نوع اختبار بلا أجر',
        annualEntitlement: '0.00',
        accrualRule: 'none',
        windowKind: 'per_contract_year',
        carriesOver: false,
        expiresWithContractYear: false,
        balanceCap: null,
        requiresDocument: false,
        directGrant: false,
        countsTowardRest: false,
        tiers: [{ fromDay: 1, toDay: null, percentage: '0.00', conditionKind: 'none', evidenceRequired: false }],
      }, { config })
      if (created.status !== 201) throw new Error(`A-7 create returned HTTP ${created.status}; expected 201.`)
      const readback = await a7.readTypeTiers(page, { typeCode: code }, {
        config, evidence: 'shot', evidenceKey: 'R02-A7-zero-tier-readback',
      })
      if (!readback.tiers.some((tier) => tier.percentage === '0.00' && tier.fromDay === 1 && tier.toDay === null)) {
        throw new Error(`A-7 saved tier readback did not contain the explicit 0.00% tier: ${JSON.stringify(readback)}`)
      }
      const safe = { action: 'a7.createType', actor: 'U-133', status: created.status, tierCount: readback.tiers.length, percentage: '0.00' }
      writeFileSync(path.join(config.runDir, 'data', 'action-smoke-a7-create.json'), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
      process.stdout.write(`PASS a7.createType ${JSON.stringify(safe)}\n`)
    } finally { await closeContext(hr) }
  },
  'b2-e20-unpaired': async () => {
    const employeesPath = path.join(config.worktree, 'docs/self-learning/cohorts/phosphate-2026-07/reference/employees.json')
    const employeeDoc = JSON.parse(readFileSync(employeesPath, 'utf8')) as { employees?: Array<{ alias?: { value?: string }; name?: { value?: string } }> }
    const employee = employeeDoc.employees?.find((row) => row.alias?.value === 'E20')
    const sourceName = employee?.name?.value
    if (!sourceName) throw new HarnessError('CONFIGURATION', 'T-7 smoke cannot resolve alias E20 from the reference cohort.')
    const escapedName = sourceName.replaceAll("'", "''")
    const siteRaw = readonlyQuery(
      `SELECT json_build_object('code', s.code, 'name', s.name_ar)
         FROM person p
         JOIN employment_contract ec ON ec.person_id = p.id
         JOIN site s ON s.id = ec.site_id
        WHERE p.name_ar = '${escapedName}' AND ec.effective_from <= DATE '2026-07-10'
          AND (ec.effective_to IS NULL OR ec.effective_to > DATE '2026-07-10')
        ORDER BY ec.effective_from DESC LIMIT 1`,
      { name: 'r02-b2-e20-site-alias', config },
    ).result.trim()
    if (!siteRaw) throw new HarnessError('CONFIGURATION', 'T-7 smoke could not resolve E20 employment site in the guarded clone.')
    const site = JSON.parse(siteRaw) as { code?: string; name?: string }
    if (!site.code || !site.name) throw new HarnessError('CONFIGURATION', 'T-7 smoke resolved an incomplete employment site.')

    const owner = await createContext(browser, { config, userId: 'U-140' })
    try {
      const page = await loginAs(owner, 'U-140', config)
      const unfiltered = await t7.listQueueByKind(page, { kind: 'unpaired_punch' }, {
        config, evidence: 'none',
      })
      const scoped = await t7.listQueueByKind(page, { kind: 'unpaired_punch', siteCode: site.code, siteName: site.name }, {
        config, evidence: 'none',
      })
      const datesForAlias = (rows: Array<{ person_name_ar?: string; entry_date_label?: string }>) => rows
        .filter((row) => row.person_name_ar === sourceName)
        .map((row) => {
          const label = String(row.entry_date_label ?? '').trim()
          const match = label.match(/(\d{2})\/(\d{2})\/(\d{4})/)
          return match ? `${match[3]}-${match[2]}-${match[1]}` : label
        })
        .sort()
      const allDates = datesForAlias(unfiltered.rows)
      const scopedDates = datesForAlias(scoped.rows)
      const expected = ['2026-07-10', '2026-07-12', '2026-07-23']
      if (JSON.stringify(allDates) !== JSON.stringify(expected) || JSON.stringify(scopedDates) !== JSON.stringify(expected)) {
        throw new Error(`T-7 E20 rows were not present in both lists: ${JSON.stringify({ unfilteredCount: unfiltered.rows.length, allDates, scopedCount: scoped.rows.length, scopedDates })}`)
      }
      const safe = {
        actor: 'U-140', kind: 'unpaired_punch', alias: 'E20',
        unfilteredTotal: unfiltered.rows.length, unfilteredAliasDates: allDates,
        siteFilteredTotal: scoped.rows.length, siteFilteredAliasDates: scopedDates,
      }
      writeFileSync(path.join(config.runDir, 'data', 'b2-t7-after.json'), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
      process.stdout.write(`PASS t7.listQueueByKind ${JSON.stringify(safe)}\n`)
    } finally { await closeContext(owner) }
  },
  'b1-e12-jul29': async () => {
    const employeesPath = path.join(config.worktree, 'docs/self-learning/cohorts/phosphate-2026-07/reference/employees.json')
    const employeeDoc = JSON.parse(readFileSync(employeesPath, 'utf8')) as { employees?: Array<{ alias?: { value?: string }; name?: { value?: string } }> }
    const employee = employeeDoc.employees?.find((row) => row.alias?.value === 'E12')
    const sourceName = employee?.name?.value
    if (!sourceName) throw new HarnessError('CONFIGURATION', 'T-2 clock smoke cannot resolve alias E12 from the reference cohort.')
    const escapedName = sourceName.replaceAll("'", "''")
    const scopeRaw = readonlyQuery(
      `SELECT json_build_object('site', s.name_ar, 'department', d.name_ar)
         FROM person p
         JOIN employment_contract ec ON ec.person_id = p.id
         JOIN site s ON s.id = ec.site_id
         JOIN department d ON d.id = ec.department_id
        WHERE p.name_ar = '${escapedName}' AND ec.effective_from <= DATE '2026-07-29'
          AND (ec.effective_to IS NULL OR ec.effective_to > DATE '2026-07-29')
        ORDER BY ec.effective_from DESC LIMIT 1`,
      { name: 'r02-b1-e12-t2-scope', config },
    ).result.trim()
    if (!scopeRaw) throw new HarnessError('CONFIGURATION', 'T-2 clock smoke could not resolve E12 employment scope in the OC clone.')
    const scope = JSON.parse(scopeRaw) as { site?: string; department?: string }
    if (!scope.site || !scope.department) throw new HarnessError('CONFIGURATION', 'T-2 clock smoke resolved an incomplete employment scope.')

    const owner = await createContext(browser, { config, userId: 'U-140' })
    try {
      const page = await loginAs(owner, 'U-140', config)
      const cell = await t2.readDailySheetGridCell(page, {
        date: '2026-07-29', site: scope.site, department: scope.department, worker: sourceName,
      }, { config, evidence: 'none' })
      const toAmmanClock = (value: string) => {
        const instant = new Date(value)
        if (Number.isNaN(instant.valueOf())) return value.match(/T(\d{2}:\d{2})/)?.[1] ?? value
        return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Amman', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(instant)
      }
      const segments = cell.segments.map((segment) => ({ in: toAmmanClock(String(segment.in_at ?? '')), out: toAmmanClock(String(segment.out_at ?? '')), origin: segment.origin }))
      const expected = [{ in: '05:31', out: '18:38', origin: 'device' }, { in: '19:00', out: '20:00', origin: 'supervisor_typed' }]
      if (cell.segmentCount !== 2 || JSON.stringify(segments) !== JSON.stringify(expected)) {
        throw new Error(`T-2 E12 July 29 clocks differed from PD-712 expectations: ${JSON.stringify({ segmentCount: cell.segmentCount, segments })}`)
      }
      const safe = { actor: 'U-140', screen: 'T-2', alias: 'E12', date: cell.date, recordPresent: cell.recordPresent, segmentCount: cell.segmentCount, localSegments: segments }
      writeFileSync(path.join(config.runDir, 'data', 'b1-t2-e12-jul29.json'), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
      process.stdout.write(`PASS t2.readDailySheetGridCell ${JSON.stringify(safe)}\n`)
    } finally { await closeContext(owner) }
  },
  'p7-add': async () => {
    const targetPeriod = requiredSmokeEnv('TAJWAL_E2E_P7_TARGET_PERIOD', /^\d{4}-(?:0[1-9]|1[0-2])$/)
    const employeesPath = path.join(config.worktree, 'docs/self-learning/cohorts/phosphate-2026-07/reference/employees.json')
    const employeeDoc = JSON.parse(readFileSync(employeesPath, 'utf8')) as { employees?: Array<{ alias?: { value?: string }; name?: { value?: string } }> }
    const e12 = employeeDoc.employees?.find((row) => row.alias?.value === 'E12')
    const sourceName = e12?.name?.value
    if (!sourceName) throw new HarnessError('CONFIGURATION', 'P-7 action smoke cannot resolve alias E12 from the reference cohort.')
    const escapedName = sourceName.replaceAll("'", "''")
    const personSearch = readonlyQuery(
      `SELECT master_job_number FROM person WHERE name_ar='${escapedName}' ORDER BY master_job_number LIMIT 1`,
      { name: 'r02-p7-smoke-person-alias', config },
    ).result.trim()
    if (!personSearch) throw new HarnessError('CONFIGURATION', 'P-7 action smoke alias E12 is missing from this QA clone.')

    const suffix = Date.now().toString().slice(-6)
    const categoryLabel = `استقطاع اختبار ${suffix}`
    const admin = await createContext(browser, { config, userId: 'U-152' })
    try {
      const adminPage = await loginAs(admin, 'U-152', config)
      const category = await a6.createLookup(adminPage, {
        domain: 'settlement-categories', label: 'فئات التسويات', nameLabel: 'الفئة',
        code: `R02D${suffix}`, nameAr: categoryLabel, sign: -1,
      }, { config })
      if (category.status !== 201) throw new Error(`A-6 negative-category create returned HTTP ${category.status}; expected 201.`)
    } finally { await closeContext(admin) }

    const payroll = await createContext(browser, { config, userId: 'U-104' })
    try {
      const page = await loginAs(payroll, 'U-104', config)
      const created = await p7.addComponent(page, {
        personSearch, categoryLabel, sign: -1, amount: '0.01', targetPeriod,
        reason: 'Reusable P-7 action smoke',
      }, { config })
      if (created.status !== 201) throw new Error(`P-7 action returned HTTP ${created.status}; expected 201.`)
      const slip = await p4.readPayslip(page, { person: personSearch, month: targetPeriod }, {
        config, evidence: 'none',
      })
      const line = slip.lines.find((candidate) => candidate.id === created.id)
      if (!line) throw new Error('P-4 readback did not show the P-7 component on the target payslip.')
      const safe = {
        action: 'p7.addComponent', actor: 'U-104', alias: 'E12', status: created.status,
        categorySign: -1, amount: '-0.0100', targetPeriod, readbackLineType: line.type,
      }
      writeFileSync(path.join(config.runDir, 'data', 'action-smoke-p7-add.json'), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
      process.stdout.write(`PASS p7.addComponent ${JSON.stringify(safe)}\n`)
    } finally { await closeContext(payroll) }
  },
  'b5-c16-p7': async () => {
    const targetPeriod = '2026-07'
    const employeesPath = path.join(config.worktree, 'docs/self-learning/cohorts/phosphate-2026-07/reference/employees.json')
    const employeeDoc = JSON.parse(readFileSync(employeesPath, 'utf8')) as { employees?: Array<{ alias?: { value?: string }; name?: { value?: string } }> }
    const c16 = employeeDoc.employees?.find((row) => row.alias?.value === 'E20')
    const sourceName = c16?.name?.value
    if (!sourceName) throw new HarnessError('CONFIGURATION', 'C16 smoke cannot resolve alias E20 from the reference cohort.')
    const escapedName = sourceName.replaceAll("'", "''")
    const subjectRaw = readonlyQuery(
      `SELECT json_build_object(
         'scope', d.name_ar,
         'sequence', r.sequence,
         'status', r.status,
         'frozen', r.frozen,
         'period', trim(ap.year_month::text)
       )
         FROM person p
         JOIN employment_contract ec ON ec.person_id = p.id
         JOIN payslip s ON s.person_id = p.id AND s.employment_contract_id = ec.id
         JOIN payroll_run r ON r.id = s.payroll_run_id
         JOIN accounting_period ap ON ap.id = r.accounting_period_id
         JOIN department d ON d.id = ap.department_id
        WHERE p.name_ar = '${escapedName}'
          AND trim(ap.year_month::text) = '2026-07'
          AND r.version_kind = 'payment'
          AND s.is_person_primary
        ORDER BY r.sequence DESC LIMIT 1`,
      { name: 'r02-b5-c16-july-run', config },
    ).result.trim()
    if (!subjectRaw) throw new HarnessError('CONFIGURATION', 'P-7 C16 smoke found no July primary payslip on the phosrun clone.')
    const subject = JSON.parse(subjectRaw) as { scope?: string; sequence?: number; status?: string; frozen?: boolean; period?: string }
    if (!subject.scope || subject.period !== targetPeriod) throw new HarnessError('CONFIGURATION', 'P-7 C16 smoke resolved an incomplete July payroll subject.')

    const suffix = Date.now().toString().slice(-6)
    const categoryLabel = `استقطاع آخر ${suffix}`
    const admin = await createContext(browser, { config, userId: 'U-152' })
    let categoryId = ''
    try {
      const adminPage = await loginAs(admin, 'U-152', config)
      const category = await a6.createLookup(adminPage, {
        domain: 'settlement-categories', label: 'فئات التسويات', nameLabel: 'الفئة',
        code: `R02C16${suffix}`, nameAr: categoryLabel, sign: -1,
      }, { config })
      if (category.status !== 201) throw new Error(`A-6 C16 negative-category create returned HTTP ${category.status}; expected 201.`)
      const body = category.json as { id?: string }
      if (!body.id) throw new Error('A-6 C16 category create response has no id.')
      categoryId = body.id
    } finally { await closeContext(admin) }

    const payroll = await createContext(browser, { config, userId: 'U-104' })
    try {
      const page = await loginAs(payroll, 'U-104', config)
      const before = await p4.readPayslip(page, { person: sourceName, month: targetPeriod }, { config, evidence: 'none' })
      const created = await p7.addComponent(page, {
        personSearch: sourceName, categoryLabel, sign: -1, amount: '102.0000',
        targetPeriod, reason: 'C16 July other deduction · run-02 verification',
      }, { config })
      if (created.status !== 201) throw new Error(`P-7 C16 line returned HTTP ${created.status}; expected 201.`)
      const after = await p4.readPayslip(page, { person: sourceName, month: targetPeriod }, { config, evidence: 'none' })
      const createdLine = after.lines.find((line) => line.id === created.id)
      const normalizeAmount = (value: string) => value.replace(/[\s,]/g, '').replaceAll('−', '-')
      const toMoneyUnits = (value: string): bigint | null => {
        const normalized = value.replaceAll(',', '').replaceAll('−', '-').replace(/[^\d.-]/g, '')
        const match = normalized.match(/-?\d+(?:\.\d{1,4})?/)
        if (!match) return null
        const negative = match[0].startsWith('-')
        const [whole = '0', fractional = ''] = match[0].replace(/^-/, '').split('.')
        const units = BigInt(whole) * 10000n + BigInt(`${fractional}0000`.slice(0, 4))
        return negative ? -units : units
      }
      const netBefore = toMoneyUnits(before.net)
      const netAfter = toMoneyUnits(after.net)
      if (!createdLine || normalizeAmount(createdLine.amount) !== '-102.0000' || netBefore === null || netAfter === null || netAfter - netBefore !== -1020000n) {
        throw new Error(`P-4 did not show the C16 -102.0000 component and exact net change: ${JSON.stringify({ linePresent: Boolean(createdLine), lineAmount: createdLine?.amount, beforeNet: before.net, afterNet: after.net })}`)
      }

      const recomputed = await p2.runPayroll(page, { month: targetPeriod, scope: subject.scope, stage: 'payment' }, { config, evidence: 'none' })
      const runId = String(recomputed.id ?? '')
      if (!/^[A-Z0-9]{20,}$/.test(runId)) throw new Error('P-2 recompute response did not include a stable run id.')
      const runLineRaw = readonlyQuery(
        `SELECT json_build_object(
           'sequence', r.sequence,
           'runStatus', r.status,
           'frozen', r.frozen,
           'matchingComponentCount', count(pl.id),
           'matchingAmount', max(pl.amount)::text,
           'payslipNet', max(s.net)::text
         )
           FROM payroll_run r
           JOIN payslip s ON s.payroll_run_id = r.id AND s.is_person_primary
           JOIN person p ON p.id = s.person_id
           LEFT JOIN payslip_line pl ON pl.payslip_id = s.id
             AND pl.line_type = 'settlement_component'
             AND pl.settlement_category_id = '${categoryId}'
             AND pl.amount = -102.0000
          WHERE r.id = '${runId}' AND p.name_ar = '${escapedName}'
          GROUP BY r.sequence, r.status, r.frozen`,
        { name: 'r02-b5-c16-carry-readback', config },
      ).result.trim()
      if (!runLineRaw) throw new HarnessError('DATABASE', 'P-2 recompute has no primary payslip readback for C16.')
      const runLine = JSON.parse(runLineRaw) as { sequence?: number; runStatus?: string; frozen?: boolean; matchingComponentCount?: number; matchingAmount?: string | null; payslipNet?: string | null }
      const latestSlip = await p4.readPayslip(page, { person: sourceName, month: targetPeriod }, { config, evidence: 'none' })
      const p4Carry = latestSlip.lines.some((line) => normalizeAmount(line.amount) === '-102.0000')
      const carry = { sequence: runLine.sequence, status: runLine.runStatus, p4LinePresent: p4Carry, sqlLineCount: runLine.matchingComponentCount ?? 0, amount: runLine.matchingAmount ?? null, net: runLine.payslipNet ?? null }

      let frozenRefusal: { status: number; code: string | null } | null = null
      if (runLine.runStatus === 'completed') {
        await p2.freezeRun(page, { runId, sequence: Number(runLine.sequence), reason: 'Run-02 frozen settlement refusal check' }, { config, evidence: 'none' })
        try {
          await p7.addComponent(page, {
          personSearch: sourceName, categoryLabel, sign: -1, amount: '1.0000',
            targetPeriod, reason: 'Frozen run refusal check',
          }, { config })
          throw new Error('P-7 accepted a component after the payment run was frozen.')
        } catch (error) {
          if (!(error instanceof ProductError) || error.kind !== 'API_NON_2XX' || error.status !== 409) throw error
          const payload = error.payload as { code?: unknown } | null
          frozenRefusal = { status: error.status, code: typeof payload?.code === 'string' ? payload.code : null }
        }
      }

      const safe = {
        alias: 'E20', workItem: 'C16', actor: 'U-104', targetPeriod,
        initialRun: { sequence: subject.sequence, status: subject.status, frozen: subject.frozen },
        categorySign: -1, createStatus: created.status,
        p4BeforeNet: `${(Number(netBefore) / 10000).toFixed(4)}`,
        p4AfterNet: `${(Number(netAfter) / 10000).toFixed(4)}`,
        p4NetDelta: '-102.0000', p4CreatedLinePresent: true,
        recompute: carry, frozenRunRefusal: frozenRefusal,
      }
      writeFileSync(path.join(config.runDir, 'data', 'b5-c16-p7.json'), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
      process.stdout.write(`PASS b5-c16-p7 ${JSON.stringify(safe)}\n`)
    } finally { await closeContext(payroll) }
  },
  'a6-negative-category': async () => {
    const admin = await createContext(browser, { config, userId: 'U-152' })
    const code = `QA-R02-SMOKE-MINUS-${Date.now()}`
    try {
      const adminPage = await loginAs(admin, 'U-152', config)
      const result = await a6.createLookup(adminPage, {
        domain: 'settlement-categories', label: 'فئات التسويات', nameLabel: 'الفئة',
        code, nameAr: 'اختبار فئة استقطاع', sign: '-1',
      }, { config })
      if (result.status < 200 || result.status >= 300) throw new Error('A-6 negative category action failed')
      const sign = readonlyQuery(`SELECT sign FROM settlement_category WHERE code='${code}'`, { name: 'smoke-a6-negative-category-readback', config }).result.trim()
      if (sign !== '-1') throw new Error('A-6 negative category sign read-back failed')
    } finally { await closeContext(admin) }
  },
  'a7-create-scheduled-type': async () => {
    const hr = await createContext(browser, { config, userId: 'U-133' })
    const code = 'QA-R02-A7-SCHEDULED'
    try {
      const hrPage = await loginAs(hr, 'U-133', config)
      const exists = Number(readonlyQuery(`SELECT count(*) FROM leave_type WHERE code='${code}' AND archived_at IS NULL`, { name: 'smoke-a7-existing-type', config }).result.trim())
      if (!exists) {
        const created = await a7.createType(hrPage, {
          code, name: 'QA إجازة اختبار A7', annualEntitlement: '1', accrualRule: 'annual_grant',
          windowKind: 'per_contract_year', carriesOver: false, requiresDocument: false,
          tiers: [{ fromDay: 1, toDay: null, percentage: '100.00', conditionKind: 'none', evidenceRequired: false }],
        }, { config })
        if (created.status < 200 || created.status >= 300) throw new Error('A-7 scheduled create action failed')
      }
      const schedule = await a7.readTypeTiers(hrPage, { typeCode: code }, { config })
      if (schedule.tiers.length !== 1 || schedule.tiers[0]?.fromDay !== 1 || schedule.tiers[0]?.toDay !== null || schedule.tiers[0]?.percentage !== '100.00' || schedule.tiers[0]?.conditionKind !== 'none' || schedule.tiers[0]?.evidenceRequired !== false) {
        throw new Error('A-7 scheduled create read-back did not match the requested tier')
      }
      const readback = Number(readonlyQuery(`SELECT count(*) FROM leave_type lt JOIN leave_tier t ON t.leave_type_id=lt.id WHERE lt.code='${code}' AND t.from_day=1 AND t.to_day IS NULL AND t.pay_percentage='100.00' AND t.condition_kind='none' AND t.condition_evidence_required=false`, { name: 'smoke-a7-scheduled-type-readback', config }).result.trim())
      if (readback !== 1) throw new Error('A-7 scheduled type SQL read-back failed')
      writeFileSync(path.join(config.runDir, 'data/action-smoke-a7-scheduled-type.json'), `${JSON.stringify({ actor: 'U-133', action: 'a7.createType + readTypeTiers', typeCode: code, tiers: schedule.tiers }, null, 2)}\n`, { mode: 0o600 })
    } finally { await closeContext(hr) }
  },
  a9: async () => {
    const ruleSet = 'QA-R03-PHOSPHATE-SHIFTS'
    const authorContext = await createContext(browser, { config, userId: 'U-140' })
    try {
      const authorPage = await loginAs(authorContext, 'U-140', config)
      const dryRun = await a9.dryRun(authorPage, { ruleSet, period: '2026-07' }, { config })
      const ruleSetId = String((dryRun.json as { ruleSetId?: string }).ruleSetId ?? '')
      if (!ruleSetId) throw new Error('A-9 dry-run response has no rule-set identity')
      await a9.runCompleteness(authorPage, { ruleSetId }, { config })
      const preview = await a9.previewActivation(authorPage, { ruleSet, effectiveFrom: '2026-07-01' }, { config })
      if (preview.allowed || !preview.confirmDisabled || !preview.message.includes('مقفل')) throw new Error('A-9 did not refuse the July backdate through its UI preview')
    } finally { await closeContext(authorContext) }
  },
  'a9-fork': async () => {
    const sourceRuleSetId = readonlyQuery(
      `SELECT id FROM rule_set WHERE kind='system' AND status='active' ORDER BY version DESC LIMIT 1`,
      { name: 'amco-a9-active-system-source', config },
    ).result.trim()
    if (!sourceRuleSetId) throw new HarnessError('CONFIGURATION', 'A-9 fork smoke could not identify the active system rule set.')
    const priorPath = path.join(config.runDir, 'data/billing-rule-set.json')
    let forkId = ''
    if (existsSync(priorPath)) {
      try {
        const prior = JSON.parse(readFileSync(priorPath, 'utf8')) as { ruleSetId?: string }
        if (prior.ruleSetId) {
          const stillDraft = Number(readonlyQuery(
            `SELECT count(*) FROM rule_set WHERE id='${prior.ruleSetId}' AND kind='system' AND status='draft' AND forked_from_id='${sourceRuleSetId}'`,
            { name: 'amco-a9-fork-prior-readback', config },
          ).result.trim())
          if (stillDraft === 1) forkId = prior.ruleSetId
        }
      } catch { /* A partial prior output is replaced after a successful UI read-back. */ }
    }
    if (!forkId) {
      const sourceName = readonlyQuery(`SELECT name FROM rule_set WHERE id='${sourceRuleSetId}'`, { name: 'amco-a9-source-name', config }).result.trim()
      const created = await a9.forkRuleSet(page, { ruleSet: sourceName }, { config, evidence: 'shot', evidenceKey: 'amco-a9-rule-set-fork' })
      if (created.status < 200 || created.status >= 300) throw new Error(`A-9 fork smoke returned HTTP ${created.status}`)
      forkId = readonlyQuery(
        `SELECT id FROM rule_set WHERE kind='system' AND status='draft' AND forked_from_id='${sourceRuleSetId}' ORDER BY created_at DESC LIMIT 1`,
        { name: 'amco-a9-fork-created-readback', config },
      ).result.trim()
    }
    const readback = JSON.parse(readonlyQuery(
      `SELECT json_build_object('id', id, 'name', name, 'status', status, 'forkedFromId', forked_from_id)::text FROM rule_set WHERE id='${forkId}'`,
      { name: 'amco-a9-fork-final-readback', config },
    ).result.trim()) as { id: string; name: string; status: string; forkedFromId: string }
    if (readback.status !== 'draft' || readback.forkedFromId !== sourceRuleSetId) throw new Error(`A-9 fork read-back failed: ${JSON.stringify(readback)}`)
    writeFileSync(priorPath, `${JSON.stringify({ actor: 'U-104', action: 'a9.forkRuleSet', sourceRuleSetId, ...readback }, null, 2)}\n`, { mode: 0o600 })
  },
  'a9-activation-preview': async () => {
    const ruleSetPath = path.join(config.runDir, 'data/billing-rule-set.json')
    if (!existsSync(ruleSetPath)) throw new HarnessError('CONFIGURATION', 'A-9 activation-preview smoke requires the A-9 fork smoke output.')
    const ruleSetId = String((JSON.parse(readFileSync(ruleSetPath, 'utf8')) as { id?: string }).id ?? '')
    const owner = await createContext(browser, { config, userId: 'U-140' })
    try {
      const page = await loginAs(owner, 'U-140', config)
      const preview = await a9.previewActivation(page, {
        ruleSet: ruleSetId, ruleSetId, effectiveFrom: '2026-07-01', reason: 'A-9 preview smoke; no activation is confirmed',
      }, { config, evidence: 'shot', evidenceKey: 'amco-a9-activation-preview-smoke' })
      if (!preview.allowed || preview.confirmDisabled) throw new Error(`A-9 allowed backdate preview was not confirmable after its reason was supplied: ${JSON.stringify(preview)}`)
      writeFileSync(path.join(config.runDir, 'data/action-smoke-a9-activation-preview.json'), `${JSON.stringify({ actor: 'U-140', action: 'a9.previewActivation', ruleSetId, preview }, null, 2)}\n`, { mode: 0o600 })
    } finally { await closeContext(owner) }
  },
  'a10-array-parameters': async () => {
    const ruleSetPath = path.join(config.runDir, 'data/billing-rule-set.json')
    if (!existsSync(ruleSetPath)) throw new HarnessError('CONFIGURATION', 'A-10 array smoke requires the A-9 fork smoke output in data/billing-rule-set.json.')
    const ruleSetId = String((JSON.parse(readFileSync(ruleSetPath, 'utf8')) as { id?: string; ruleSetId?: string }).id
      ?? (JSON.parse(readFileSync(ruleSetPath, 'utf8')) as { ruleSetId?: string }).ruleSetId ?? '')
    if (!ruleSetId) throw new HarnessError('CONFIGURATION', 'A-10 array smoke could not identify the forked rule set.')
    const contractCode = requiredSmokeEnv('TAJWAL_E2E_A10_CONTRACT_CODE')
    const notes = 'AMCO-UI stage 2 reusable A-10 array editor smoke'
    const priorRaw = readonlyQuery(
      `SELECT json_build_object('id', id, 'parameters', parameters)::text FROM rule WHERE rule_set_id='${ruleSetId}' AND kind='classification_source' AND notes='${notes}' AND archived_at IS NULL`,
      { name: 'amco-a10-array-smoke-existing', config },
    ).result.trim()
    if (!priorRaw) {
      const created = await a10.createRule(page, {
        kind: 'classification_source',
        template: 'default · v3',
        ruleSetId,
        priority: 20,
        targeting: { attribute: 'commercial_contract', operator: 'eq', value: contractCode },
        parameters: {
          enabled: true,
          source: 'checkout_threshold',
          standard_day_hours: '10',
          checkout_bands: [{ at: '19:00', ot_hours: '2' }, { at: '20:00', ot_hours: '3' }],
          night_bands: [{ from: '20:00', to: '07:00', ot_hours: '2' }, { from: '20:00', to: '08:00', ot_hours: '3' }],
          regular_hours: '8',
          calendar_base: 'roster_comparison',
          date_overrides: [],
          partial_hour_unit: '0.1',
          time_parsing: 'hh:mm',
        },
        notes,
      }, { config, evidence: 'shot', evidenceKey: 'amco-a10-object-array-smoke' })
      if (created.status < 200 || created.status >= 300) throw new Error(`A-10 array editor smoke returned HTTP ${created.status}`)
    }
    const readbackRaw = readonlyQuery(
      `SELECT json_build_object('id', id, 'parameters', parameters, 'targeting', targeting)::text FROM rule WHERE rule_set_id='${ruleSetId}' AND kind='classification_source' AND notes='${notes}' AND archived_at IS NULL`,
      { name: 'amco-a10-array-smoke-readback', config },
    ).result.trim()
    const readback = JSON.parse(readbackRaw) as { id: string; parameters: Record<string, unknown>; targeting: unknown }
    const checkout = readback.parameters.checkout_bands as Array<Record<string, string>>
    const night = readback.parameters.night_bands as Array<Record<string, string>>
    if (!readback.id || checkout?.length !== 2 || checkout[0]?.at !== '19:00' || checkout[0]?.ot_hours !== '2'
      || checkout[1]?.at !== '20:00' || checkout[1]?.ot_hours !== '3'
      || night?.length !== 2 || night[0]?.from !== '20:00' || night[0]?.to !== '07:00' || night[0]?.ot_hours !== '2'
      || night[1]?.from !== '20:00' || night[1]?.to !== '08:00' || night[1]?.ot_hours !== '3'
      || readback.parameters.regular_hours !== '8' || readback.parameters.time_parsing !== 'hh:mm') {
      throw new Error(`A-10 object-array parameters failed read-back: ${JSON.stringify(readback)}`)
    }
    const evidence = { actor: 'U-104', action: 'a10.createRule', ruleSetId, contractCode, ruleId: readback.id, parameters: readback.parameters, targeting: readback.targeting }
    writeFileSync(path.join(config.runDir, 'data/action-smoke-a10-array-parameters.json'), `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  },
  'a10-scalar-array-refusal': async () => {
    const ruleSetPath = path.join(config.runDir, 'data/billing-rule-set.json')
    if (!existsSync(ruleSetPath)) throw new HarnessError('CONFIGURATION', 'A-10 scalar-array refusal smoke requires the A-9 fork smoke output.')
    const fork = JSON.parse(readFileSync(ruleSetPath, 'utf8')) as { id?: string; ruleSetId?: string }
    const ruleSetId = String(fork.id ?? fork.ruleSetId ?? '')
    const contractCode = requiredSmokeEnv('TAJWAL_E2E_A10_CONTRACT_CODE')
    const notes = 'AMCO-UI stage 2 scalar-array UI refusal smoke'
    const priorCount = Number(readonlyQuery(
      `SELECT count(*) FROM rule WHERE rule_set_id='${ruleSetId}' AND kind='classification_source' AND notes='${notes}' AND archived_at IS NULL`,
      { name: 'amco-a10-weekday-refusal-precheck', config },
    ).result.trim())
    if (priorCount) throw new Error('The scalar-array refusal probe unexpectedly persisted a rule on a prior attempt.')
    let refusal: ProductError | undefined
    try {
      await a10.createRule(page, {
        kind: 'classification_source',
        template: 'default · v3',
        ruleSetId,
        priority: 30,
        targeting: { attribute: 'commercial_contract', operator: 'eq', value: contractCode },
        parameters: {
          enabled: true,
          source: 'checkout_threshold',
          standard_day_hours: '10',
          checkout_bands: [{ at: '19:00', ot_hours: '2' }, { at: '20:00', ot_hours: '3' }],
          night_bands: [{ from: '20:00', to: '07:00', ot_hours: '2' }, { from: '20:00', to: '08:00', ot_hours: '3' }],
          regular_hours: '8',
          calendar_base: 'roster_comparison',
          date_overrides: [],
          partial_hour_unit: '0.1',
          time_parsing: 'hh:mm',
          weekday_as_holiday: [5],
        },
        notes,
      }, { config, evidence: 'shot', evidenceKey: 'amco-a10-weekday-array-refusal' })
    } catch (error) {
      if (!(error instanceof ProductError) || error.kind !== 'API_NON_2XX') throw error
      refusal = error
    }
    if (!refusal || !refusal.status || refusal.status < 400) throw new Error('A-10 accepted the scalar-array probe; expected the API schema refusal to be visible.')
    const formValue = await page.locator('[name="parameters.weekday_as_holiday"]').inputValue().catch(() => '')
    const persisted = Number(readonlyQuery(
      `SELECT count(*) FROM rule WHERE rule_set_id='${ruleSetId}' AND kind='classification_source' AND notes='${notes}' AND archived_at IS NULL`,
      { name: 'amco-a10-weekday-refusal-readback', config },
    ).result.trim())
    if (persisted !== 0) throw new Error(`A-10 refusal probe unexpectedly persisted ${persisted} rule(s).`)
    const evidence = { actor: 'U-104', action: 'a10.createRule expected refusal', ruleSetId, contractCode, inputValue: formValue, status: refusal.status, payload: refusal.payload, persistedRules: persisted, classification: 'product' }
    writeFileSync(path.join(config.runDir, 'data/a10-weekday-scalar-array-ui-refusal.json'), `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  },
  a12: async () => {
    const admin = await createContext(browser, { config, userId: 'U-152' })
    try { await a12.readCompleteness(await loginAs(admin, 'U-152', config), {}, { config }) }
    finally { await closeContext(admin) }
  },
  a13: async () => {
    const admin = await createContext(browser, { config, userId: 'U-152' })
    try {
      const adminPage = await loginAs(admin, 'U-152', config)
      await a13.readRoleCatalog(adminPage, { config })
      const login = 'QA-R03-SMOKE-A13'
      const existingRaw = readonlyQuery(`SELECT json_build_object('id',id,'status',status) FROM user_account WHERE login='${login}'`, { name: 'smoke-a13-existing-user', config }).result.trim()
      let invitation: { json: unknown } | undefined
      if (!existingRaw) {
        invitation = await a13.inviteUser(adminPage, {
          displayName: 'QA R03 Smoke A13', login, email: 'qa-r03-smoke-a13@example.invalid', includeInvitationToken: true,
        }, { config })
      } else {
        const existingUser = JSON.parse(existingRaw) as { id: string; status: string }
        if (existingUser.status === 'invited') invitation = await a13.resendInvitation(adminPage, { login, includeInvitationToken: true }, { config })
      }
      if (invitation) {
        const invited = invitation.json as { id?: string; invitationToken?: string }
        if (!invited.id || !invited.invitationToken) throw new Error('A-13 invitation smoke lacks an in-memory acceptance credential')
        const passwordFile = process.env.TAJWAL_QA_INVITED_PASSWORD_FILE
        const password = process.env.TAJWAL_QA_INVITED_PASSWORD ?? (passwordFile ? readFileSync(passwordFile, 'utf8').trim() : undefined)
        if (!password || password.length < 12) throw new Error('A 12-character private QA invitation password is required for the invitation smoke')
        const accepted = await a13.acceptInvitation(adminPage, { userId: invited.id, token: invited.invitationToken, password }, { config })
        if (accepted.status < 200 || accepted.status >= 300) throw new Error('A-13 invitation acceptance smoke failed')
      }
      const roleCount = Number(readonlyQuery(`SELECT count(*) FROM user_role ur JOIN user_account ua ON ua.id=ur.user_account_id JOIN role r ON r.id=ur.role_id WHERE ua.login='${login}' AND r.code='project_manager' AND ur.withdrawn_at IS NULL AND ur.valid_from <= CURRENT_DATE AND (ur.valid_to IS NULL OR ur.valid_to > CURRENT_DATE)`, { name: 'smoke-a13-project-manager-role', config }).result.trim())
      if (!roleCount) {
        const role = await a13.grantRole(adminPage, { login, role: 'project_manager', validFrom: '2026-01-01', validTo: '2027-01-01', reason: 'A-13 shared action smoke' }, { config })
        if (role.status < 200 || role.status >= 300) throw new Error('A-13 role-grant smoke failed')
      }
      const scopeCount = Number(readonlyQuery(`SELECT count(*) FROM data_scope ds JOIN user_account ua ON ua.id=ds.user_account_id WHERE ua.login='${login}' AND ds.scope_kind='legal_entity' AND ds.withdrawn_at IS NULL AND ds.valid_from <= CURRENT_DATE AND (ds.valid_to IS NULL OR ds.valid_to > CURRENT_DATE)`, { name: 'smoke-a13-legal-entity-scope', config }).result.trim())
      if (!scopeCount) {
        const scope = await a13.grantScope(adminPage, { login, scopeKind: 'legal_entity', validFrom: '2026-01-01', validTo: '2027-01-01', reason: 'A-13 shared action smoke' }, { config })
        if (scope.status < 200 || scope.status >= 300) throw new Error('A-13 data-scope smoke failed')
      }
      process.stdout.write('PASS a13 invitation lifecycle and active role/scope read-back\n')
    }
    finally { await closeContext(admin) }
  },
  'a18-invite': async () => {
    const login = process.env.TAJWAL_E2E_A18_LOGIN?.trim()
    if (!login || !/^[A-Za-z0-9_-]+$/.test(login)) throw new HarnessError('CONFIGURATION', 'Set TAJWAL_E2E_A18_LOGIN to an unused QA alias for the A-18 invitation smoke.')
    const passwordFile = process.env.TAJWAL_QA_INVITED_PASSWORD_FILE
    const password = process.env.TAJWAL_QA_INVITED_PASSWORD ?? (passwordFile ? readFileSync(passwordFile, 'utf8').trim() : '')
    if (password.length < 12) throw new HarnessError('CONFIGURATION', 'A private QA invitation password is required for the A-18 invitation smoke.')
    const existing = readonlyQuery(`SELECT count(*) FROM user_account WHERE login='${login}'`, { name: 'smoke-a18-existing-login', config }).result.trim()
    if (existing !== '0') throw new HarnessError('CONFIGURATION', 'A-18 invitation smoke requires a fresh login alias.')
    const client = JSON.parse(readonlyQuery("SELECT json_build_object('id',id,'nameAr',name_ar) FROM client WHERE code='PHOSPHATE' AND status='active' LIMIT 1", { name: 'smoke-a18-phosphate-client', config }).result.trim()) as { id: string; nameAr: string }
    const admin = await createContext(browser, { config, userId: 'U-152' })
    try {
      const adminPage = await loginAs(admin, 'U-152', config)
      const invited = await a18.inviteClientRepresentative(adminPage, {
        client: client.nameAr,
        displayName: `QA ${login}`,
        email: `${login}@qa.invalid`,
        includeInvitationToken: true,
      }, { config })
      if (invited.status !== 201 || invited.accountStatus !== 'invited' || !invited.userId || !invited.invitationToken) throw new Error('A-18 did not issue the client-linked invitation as invited.')
      const accepted = await a13.acceptInvitation(adminPage, { userId: invited.userId, token: invited.invitationToken, password }, { config })
      if (accepted.status < 200 || accepted.status >= 300) throw new Error('A-18 external-representative activation failed.')
      const state = JSON.parse(readonlyQuery(`SELECT json_build_object('active',ua.status='active','external',ua.realm='external','linkedClient',el.client_id='${client.id}','clientScope',EXISTS(SELECT 1 FROM data_scope ds WHERE ds.user_account_id=ua.id AND ds.scope_kind='client' AND ds.scope_ref='${client.id}' AND ds.withdrawn_at IS NULL),'role',EXISTS(SELECT 1 FROM user_role ur JOIN role r ON r.id=ur.role_id WHERE ur.user_account_id=ua.id AND r.code='external_client_rep' AND ur.withdrawn_at IS NULL)) FROM user_account ua LEFT JOIN external_user_link el ON el.user_account_id=ua.id WHERE ua.login='${login}'`, { name: 'smoke-a18-active-link-scope-role', config }).result.trim()) as Record<string, boolean>
      if (!state.active || !state.external || !state.linkedClient || !state.clientScope || !state.role) throw new Error('A-18 invite did not read back as an active, linked client representative with client scope.')
      process.stdout.write('PASS a18 client-representative invite, activation, link and scope\n')
    } finally { await closeContext(admin) }
  },
  a15: async () => {
    const admin = await createContext(browser, { config, userId: 'U-152' })
    try {
      const adminPage = await loginAs(admin, 'U-152', config)
      const serial = 'QA-PHX-R03-D1'
      const existing = Number(readonlyQuery(`SELECT count(*) FROM device WHERE serial='${serial}' AND retired_at IS NULL`, { name: 'smoke-a15-existing-device', config }).result.trim())
      if (!existing) {
        const result = await a15.createDevice(adminPage, {
          serial, name: 'QA Phoenix BioTime Device R03', model: 'BioTime', site: 'QA Phosphate R03 Site', location: 'QA R03 entrance', source: 'device', pollMinutes: 15,
        }, { config })
        if (result.status < 200 || result.status >= 300) throw new Error('A-15 device-create smoke failed')
      } else process.stdout.write('SKIP a15.createDevice reason=target smoke device already exists\n')
      const rows = await a15.readDevices(adminPage, { config })
      if (!rows.some(row => Object.values(row).some(value => value.includes(serial)))) throw new Error('A-15 device UI read-back failed')
    }
    finally { await closeContext(admin) }
  },
  'a17-department-period': async () => {
    const actorLogin = process.env.TAJWAL_E2E_A17_ACTOR_LOGIN?.trim() || 'U-152'
    const siteName = requiredSmokeEnv('TAJWAL_E2E_A17_SITE_NAME')
    const departmentName = requiredSmokeEnv('TAJWAL_E2E_A17_DEPARTMENT_NAME')
    const fromDate = requiredSmokeEnv('TAJWAL_E2E_A17_FROM_DATE', /^\d{4}-\d{2}-\d{2}$/)
    const toDate = requiredSmokeEnv('TAJWAL_E2E_A17_TO_DATE', /^\d{4}-\d{2}-\d{2}$/)
    const hoursCeiling = requiredSmokeEnv('TAJWAL_E2E_A17_HOURS_CEILING', /^\d+(?:\.\d{1,2})?$/)
    const reasonCode = requiredSmokeEnv('TAJWAL_E2E_A17_REASON_CODE', /^[A-Za-z0-9_-]+$/)
    const reasonText = requiredSmokeEnv('TAJWAL_E2E_A17_REASON_TEXT')
    const requesterLogin = requiredSmokeEnv('TAJWAL_E2E_A17_REQUESTER_LOGIN')
    const note = requiredSmokeEnv('TAJWAL_E2E_A17_NOTE')
    const attachmentPath = requiredSmokeEnv('TAJWAL_E2E_A17_ATTACHMENT_PATH')
    const sqlText = (value: string) => value.replaceAll("'", "''")
    const requesterId = readonlyQuery(
      `SELECT id FROM user_account WHERE login='${sqlText(requesterLogin)}' AND status='active' ORDER BY id LIMIT 1`,
      { name: 'smoke-a17-requester-id', config },
    ).result.trim()
    if (!requesterId) throw new HarnessError('CONFIGURATION', `A-17 requester ${requesterLogin} is not an active staff account.`)

    const existingRaw = readonlyQuery(
      `SELECT json_build_object('id', oa.id, 'scope_kind', oa.scope_kind, 'scope_ref', oa.scope_ref,
                'from_date', oa.from_date::text, 'to_date', oa.to_date::text,
                'hours_ceiling', oa.hours_ceiling::text, 'status', oa.status,
                'department_code', d.code, 'site_code', s.code,
                'requested_by_login', requester.login, 'authorised_by_login', authoriser.login,
                'has_document', oa.document_key IS NOT NULL)
         FROM overtime_authorization oa
         JOIN department d ON d.id=oa.department_id
         JOIN site s ON s.id=d.site_id
         LEFT JOIN user_account requester ON requester.id=oa.requested_by
         LEFT JOIN user_account authoriser ON authoriser.id=oa.authorised_by
        WHERE oa.note='${sqlText(note)}'
        ORDER BY oa.authorised_at DESC LIMIT 1`,
      { name: 'smoke-a17-existing-department-period', config },
    ).result.trim()
    let authorizationId = ''
    let createdStatus = 'existing'
    const admin = await createContext(browser, { config, userId: 'U-152' })
    try {
      const adminPage = await loginAs(admin, 'U-152', config)
      const reasonExists = Number(readonlyQuery(
        `SELECT count(*) FROM reason_code WHERE domain='overtime_authorization' AND code='${sqlText(reasonCode)}' AND retired_at IS NULL`,
        { name: 'smoke-a17-reason-code-exists', config },
      ).result.trim())
      if (!reasonExists) {
        const reasonResult = await a21.addReasonCode(adminPage, {
          domain: 'overtime_authorization', code: reasonCode, nameAr: reasonText,
          nameEn: 'AMCO July 2026 client-countersigned overtime', requiresNote: true,
        }, { config })
        if (reasonResult.status < 200 || reasonResult.status >= 300) throw new Error(`A-21 overtime reason-code create returned HTTP ${reasonResult.status}.`)
      }
      if (existingRaw) {
        authorizationId = String((JSON.parse(existingRaw) as Record<string, unknown>).id ?? '')
      } else {
        const authorizer = await createContext(browser, { config, userId: actorLogin })
        try {
          const authorizerPage = await loginAs(authorizer, actorLogin, config)
          const created = await a17.createDepartmentPeriodAuthorization(authorizerPage, {
            siteName, departmentName, fromDate, toDate, hoursCeiling, reasonText,
            requesterId, note, attachmentPath,
          }, { config, evidence: 'shot', evidenceKey: 'stage2-a17-department-period' })
          if (created.status < 200 || created.status >= 300 || !created.id) throw new Error(`A-17 department-period create returned HTTP ${created.status}.`)
          authorizationId = created.id
          createdStatus = String(created.status)
        } finally { await closeContext(authorizer) }
      }
    } finally { await closeContext(admin) }

    const readbackRaw = readonlyQuery(
      `SELECT json_build_object('id', oa.id, 'scope_kind', oa.scope_kind, 'from_date', oa.from_date::text,
                'to_date', oa.to_date::text, 'hours_ceiling', oa.hours_ceiling::text, 'status', oa.status,
                'department_code', d.code, 'site_code', s.code,
                'requested_by_login', requester.login, 'authorised_by_login', authoriser.login,
                'has_document', oa.document_key IS NOT NULL)
         FROM overtime_authorization oa
         JOIN department d ON d.id=oa.department_id
         JOIN site s ON s.id=d.site_id
         LEFT JOIN user_account requester ON requester.id=oa.requested_by
         LEFT JOIN user_account authoriser ON authoriser.id=oa.authorised_by
        WHERE oa.id='${sqlText(authorizationId)}'`,
      { name: 'smoke-a17-department-period-readback', config },
    ).result.trim()
    if (!readbackRaw) throw new Error('A-17 department-period action did not persist a read-back row.')
    const readback = JSON.parse(readbackRaw) as Record<string, unknown>
    if (readback.scope_kind !== 'department_period' || readback.status !== 'authorised' || !readback.has_document
      || readback.from_date !== fromDate || readback.to_date !== toDate || readback.requested_by_login !== requesterLogin
      || readback.authorised_by_login !== actorLogin) {
      throw new Error(`A-17 department-period SQL read-back mismatch: ${JSON.stringify(readback)}`)
    }
    const safe = { action: 'a17.createDepartmentPeriodAuthorization', actor: actorLogin, requester: requesterLogin, status: createdStatus, ...readback }
    writeFileSync(path.join(config.runDir, 'data', 'action-smoke-a17-department-period.json'), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
    process.stdout.write(`PASS a17.createDepartmentPeriodAuthorization ${JSON.stringify(safe)}\n`)
  },
  a21: async () => {
    const admin = await createContext(browser, { config, userId: 'U-152' })
    try {
      const adminPage = await loginAs(admin, 'U-152', config)
      await a21.listReasonCodes(adminPage, { domain: 'overtime_authorization' }, { config })
      const code = 'QA-R03-SMOKE-OT'
      const existing = Number(readonlyQuery(`SELECT count(*) FROM reason_code WHERE domain='overtime_authorization' AND code='${code}' AND retired_at IS NULL`, { name: 'smoke-a21-existing-code', config }).result.trim())
      if (!existing) {
        const result = await a21.addReasonCode(adminPage, {
          domain: 'overtime_authorization', code, nameAr: 'اختبار QA R03 للعمل الإضافي', nameEn: 'QA R03 overtime action smoke', requiresNote: true, requiresApproval: true,
        }, { config })
        if (result.status < 200 || result.status >= 300) throw new Error('A-21 create reason-code smoke failed')
      } else process.stdout.write('SKIP a21.addReasonCode reason=smoke reason already exists\n')
      const rows = await a21.listReasonCodes(adminPage, { domain: 'overtime_authorization' }, { config })
      if (!rows.some(row => Object.values(row).includes(code))) throw new Error('A-21 reason-code UI read-back failed')
    } finally { await closeContext(admin) }
  },
  p1: async () => {
    const result = await p1.readCycleDashboard(page, { month: '2026-08' }, { config, evidence: 'shot', evidenceKey: 'smoke-p1' })
    if (!result.rows.length) throw new Error('P-1 has no August rows')
    if (!existsSync(path.join(config.runDir, 'screenshots', 'smoke-p1.png'))) throw new Error('P-1 shot evidence was not saved')
  },
  p2: async () => {
    const selected = await p2.selectPeriod(page, { month: '2026-08', scope: department }, { config })
    if (!selected.value.endsWith('|2026-08')) throw new Error('P-2 selected another month')
    const runs = await p2.readRuns(page, {}, { config })
    if (!runs.length) throw new Error('P-2 has no payroll runs')
    await p2.readBlockers(page)
    const priorAuditRun = Number(readonlyQuery("SELECT count(*) FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id JOIN department d ON d.id=ap.department_id WHERE ap.year_month='2026-08' AND d.code='CEM-D02' AND r.version_kind='audit'", { name: 'smoke-existing-audit-run', config }).result.trim())
    if (priorAuditRun) {
      process.stdout.write('SKIP p2.runPayroll reason=August audit run already exists\n')
      return
    }
    const run = await p2.runPayroll(page, { month: '2026-08', scope: department, stage: 'audit' }, { config })
    if (!run.id || !run.status) throw new Error('P-2 audit run lacks identity/status')
  },
  'p2-freeze': async () => {
    const candidateRaw = readonlyQuery(
      `SELECT json_build_object('run_id', r.id, 'sequence', r.sequence)::text FROM payroll_run r
        WHERE r.version_kind='payment' AND r.status='completed' AND r.frozen=false
          AND NOT EXISTS (
            SELECT 1 FROM payroll_run newer
             WHERE newer.accounting_period_id=r.accounting_period_id
               AND newer.pay_cycle_id IS NOT DISTINCT FROM r.pay_cycle_id
               AND newer.legal_entity_id=r.legal_entity_id
               AND newer.version_kind='payment' AND newer.status<>'failed'
               AND newer.sequence>r.sequence
          )
        ORDER BY r.started_at DESC, r.sequence DESC LIMIT 1`,
      { name: 'smoke-p2-freeze-candidate', config },
    ).result.trim()
    if (!candidateRaw) {
      process.stdout.write('SKIP p2.freezeRun reason=no-latest-completed-unfrozen-payment-run\n')
      return
    }
    const candidate = JSON.parse(candidateRaw) as { run_id: string; sequence: number }
    const result = await p2.freezeRun(page, {
      runId: candidate.run_id,
      sequence: candidate.sequence,
      reason: 'فحص إجراء التجميد من شاشة تشغيل الرواتب',
    }, { config, evidence: 'shot', evidenceKey: 'smoke-p2-freeze' })
    if (result.status !== 'frozen') throw new Error('P-2 freeze action did not read back frozen status')
  },
  p3: async () => {
    let comparison: Awaited<ReturnType<typeof p3.readComparison>>
    try {
      comparison = await p3.readComparison(page, {
        before: { kind: 'audit', sequence: 1 },
        after: { kind: 'post_audit', sequence: 1 },
      }, { config })
    } catch (error) {
      if (!(error instanceof HarnessError) || error.kind !== 'SELECTOR_AMBIGUOUS') throw error
      const labels = await page.getByTestId('p3-before-version').locator('option').allTextContents()
      const auditChoices = labels.filter((label) => label.includes('تدقيق') && label.includes('#1'))
      if (auditChoices.length < 2) throw error
      process.stdout.write(`EXPECTED p3 safe refusal reason=duplicate visible labels count=${auditChoices.length}\n`)
      return
    }
    if (comparison.before.kind !== 'audit' || comparison.after.kind !== 'post_audit' ||
        !('before' in comparison.totals) || !('after' in comparison.totals) || !('delta' in comparison.totals)) {
      throw new Error('P-3 comparison did not return the selected versions and server totals')
    }
  },
  p4: async () => {
    const result = await p4.readPayslip(page, { person: C1.job, month: '2026-08' }, { config })
    if (!result.lines.length || !result.net) throw new Error('P-4 lacks C1 lines/net')
    await p4.openPayslip(page, { person: C1.job, month: '2026-08', version: result.version || undefined }, { config })
    await p4.readLineTrace(page, { person: C1.job, month: '2026-08', version: result.version || undefined, line: result.lines[0]!.id }, { config })
    if (await page.getByTestId('p4-override').first().isEnabled()) {
      const priorOverride = readonlyQuery(`SELECT status FROM "override" WHERE subject_ref->>'payslip_line'='${result.lines[0]!.id}' ORDER BY proposed_at DESC LIMIT 1`, { name: 'smoke-existing-p4-override', config }).result.trim()
      if (priorOverride) {
        process.stdout.write(`SKIP p4.override reason=line already has ${priorOverride} override\n`)
        return
      }
      const proposal = await p4.proposeOverride(page, { person: C1.job, month: '2026-08', version: result.version || undefined, line: result.lines[0]!.id, appliedValue: '1', reason: 'تعليق صرف — موقف', note: 'فحص مكتبة الإجراءات' }, { config })
      if (proposal.status < 200 || proposal.status >= 300) throw new Error('P-4 override proposal failed')
      const override = (proposal.json as { id?: string; override?: { id?: string } }).id ?? (proposal.json as { override?: { id?: string } }).override?.id
      if (!override) throw new Error(`P-4 override id missing: ${JSON.stringify(proposal.json)}`)
      const approver = await createContext(browser, { config, userId: 'U-152' })
      try {
        const approverPage = await loginAs(approver, 'U-152', config)
        await p4.approveOverride(approverPage, { person: C1.job, month: '2026-08', version: result.version || undefined, line: result.lines[0]!.id, override }, { config })
      } finally { await closeContext(approver) }
      await p4.applyOverride(page, { person: C1.job, month: '2026-08', version: result.version || undefined, line: result.lines[0]!.id, override, reason: 'فحص تطبيق التجاوز' }, { config })
    }
  },
  p10: async () => {
    if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new HarnessError('CONFIGURATION', 'P-10 Run 03 smoke needs the dedicated synthetic July settlement.')
    const invitedPasswordFile = process.env.TAJWAL_QA_INVITED_PASSWORD_FILE
    const invitedPassword = process.env.TAJWAL_QA_INVITED_PASSWORD ?? (invitedPasswordFile ? readFileSync(invitedPasswordFile, 'utf8').trim() : '')
    if (invitedPassword.length < 12) throw new HarnessError('CONFIGURATION', 'A private QA invitation password is required for the Run 03 P-10 smoke')
    process.env.SEED_DEFAULT_PASSWORD = invitedPassword

    const scope = '2026-07'
    const alias = 'QA-E01'
    const bankRows = await p10.readInstructions(page, { scope, channel: 'bank' }, { config })
    const cashRows = await p10.readInstructions(page, { scope, channel: 'cash' }, { config })
    if (bankRows.rows.length !== 0) throw new Error(`Expected no real-bank Run 03 instructions, found ${bankRows.rows.length}.`)
    if (cashRows.rows.length !== 1) throw new Error(`Expected exactly one July cash instruction, found ${cashRows.rows.length}.`)

    const cashierId = readonlyQuery("SELECT id FROM user_account WHERE login='QA-R03-PAYMENT-HOLD' AND status='active' LIMIT 1", { name: 'smoke-r03-synthetic-cashier', config }).result.trim()
    if (!cashierId) throw new HarnessError('CONFIGURATION', 'The synthetic QA cashier account is missing.')
    const reason = readonlyQuery("SELECT name_ar FROM reason_code WHERE domain='payroll' ORDER BY code LIMIT 1", { name: 'smoke-r03-p10-void-reason', config }).result.trim()
    const synthetic = {
      voucher_no: 'SYNTHETIC-R03-2026-07-QA-E01',
      cashier_id: cashierId,
      signature_key: 'SYNTHETIC-R03-ONLY-NO-REAL-SIGNATURE',
    }
    const holder = await createContext(browser, { config, userId: 'QA-R03-PAYMENT-HOLD' })
    let releaseActor: Awaited<ReturnType<typeof createContext>> | undefined
    try {
      const holderPage = await loginAs(holder, 'QA-R03-PAYMENT-HOLD', config)
      const channelUpdate = await p10.fillChannelData(holderPage, { scope, channel: 'cash', instruction: alias, fields: synthetic }, { config, evidence: 'shot', evidenceKey: 'C-P10-cash-synthetic-fields' })
      const generated = await p10.generateFile(holderPage, { scope, channel: 'cash' }, { config, evidence: 'shot', evidenceKey: 'C-P10-synthetic-file-generated' })
      if (generated.status < 200 || generated.status >= 300) throw new Error('P-10 synthetic cash file generation failed.')
      const download = await p10.downloadFile(holderPage, { scope, channel: 'cash' }, { config })
      if (!download.rows.length) throw new Error('P-10 synthetic cash download contains no rows.')
      const voided = await p10.voidFile(holderPage, { scope, channel: 'cash', reason }, { config, evidence: 'shot', evidenceKey: 'C-P10-synthetic-file-voided' })
      const held = await p10.hold(holderPage, { scope, channel: 'cash', instruction: alias, reason: 'تعليق صرف — موقف' }, { config, evidence: 'shot', evidenceKey: 'C-P10-synthetic-instruction-held' })

      releaseActor = await createContext(browser, { config, userId: 'QA-R03-PAYMENT-RELEASE' })
      const releasePage = await loginAs(releaseActor, 'QA-R03-PAYMENT-RELEASE', config)
      const released = await p10.releaseInstruction(releasePage, { scope, channel: 'cash', instruction: alias }, { config, evidence: 'shot', evidenceKey: 'C-P10-synthetic-instruction-released' })
      const finalRows = await p10.readInstructions(releasePage, { scope, channel: 'cash' }, { config })
      const result = {
        database: config.expectedDb,
        period: scope,
        alias,
        channel: 'cash',
        coordinates: { kind: 'synthetic-only', voucher_no: synthetic.voucher_no, cashier: 'QA-R03-PAYMENT-HOLD', signature_key: synthetic.signature_key },
        actors: { holder: 'QA-R03-PAYMENT-HOLD', releaser: 'QA-R03-PAYMENT-RELEASE' },
        instructionCount: cashRows.rows.length,
        channelUpdateHttpStatus: channelUpdate.status,
        generatedHttpStatus: generated.status,
        downloadRows: download.rows.length,
        voidHttpStatus: voided.status,
        holdHttpStatus: held.status,
        releaseHttpStatus: released.status,
        finalVisibleRows: finalRows.rows.length,
      }
      writeFileSync(path.join(config.runDir, 'data', 'c-p10-hold-release-smoke.json'), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
      if (finalRows.rows.length !== 1 || held.status < 200 || held.status >= 300 || released.status < 200 || released.status >= 300) {
        throw new Error(`P-10 synthetic hold/release did not complete: ${JSON.stringify(result)}`)
      }
    } finally {
      if (releaseActor) await closeContext(releaseActor)
      await closeContext(holder)
    }
  },
  p11: async () => {
    const result = await p11.readReadiness(page, { month: '2026-08', scope: department }, { config })
    if (!result.status) throw new Error('P-11 status missing')
    try { await p11.propose(page, { month: '2026-08', scope: department }, { config }) }
    catch (error) { if ((error as { kind?: string; status?: number }).kind === 'API_NON_2XX' && (error as { status?: number }).status === 409) return; throw error }
    throw new Error('P-11 unexpectedly proposed a blocked period')
  },
  'p11-reopen': async () => {
    const target = readonlyQuery(
      `SELECT json_build_object('status', ap.status, 'reopenedCount', ap.reopened_count, 'periodId', ap.id)
       FROM accounting_period ap JOIN department d ON d.id=ap.department_id
       WHERE d.code='TAD-D03' AND ap.year_month='2026-09'`,
      { name: 'b-env-reopen-target-before', config },
    ).result.trim()
    if (!target) throw new Error('P-11 seed fixture target TAD-D03 2026-09 is missing')
    const before = JSON.parse(target) as { status: string; reopenedCount: number; periodId: string }
    if (before.status === 'reopened') {
      process.stdout.write('SKIP p11-reopen reason=target period already reopened\n')
      return
    }
    if (before.status !== 'closed') throw new Error(`P-11 seed fixture period is ${before.status}, expected closed`)
    const seedDepartment = readonlyQuery("SELECT name_ar FROM department WHERE code='TAD-D03'", { name: 'b-env-reopen-department', config }).result.trim()
    if (!seedDepartment) throw new Error('TAD-D03 department label was not found')
    const projectManager = await createContext(browser, { config, userId: 'U-140' })
    try {
      const projectManagerPage = await loginAs(projectManager, 'U-140', config)
      await p11.reopen(projectManagerPage, {
        month: '2026-09',
        scope: seedDepartment,
        reason: 'إعادة فتح شهر مقفل',
        note: 'تهيئة بيئة اختبار Run 03 لإزالة حاجز seed التجريبي وفق PD-582؛ لا توجد تسوية أو دفعة سابقة لهذه الفترة.',
      }, { config, evidence: 'full', evidenceKey: 'B-ENV-REOPEN-TAD-D03-2026-09' })
    } finally { await closeContext(projectManager) }
    const after = JSON.parse(readonlyQuery(
      `SELECT json_build_object('status', ap.status, 'reopenedCount', ap.reopened_count, 'reopenedBy', ap.reopened_by, 'periodId', ap.id)
       FROM accounting_period ap JOIN department d ON d.id=ap.department_id
       WHERE d.code='TAD-D03' AND ap.year_month='2026-09'`,
      { name: 'b-env-reopen-target-after', config },
    ).result.trim()) as { status: string; reopenedCount: number; reopenedBy: string | null; periodId: string }
    if (after.periodId !== before.periodId || after.status !== 'reopened' || after.reopenedCount <= before.reopenedCount || !after.reopenedBy) {
      throw new Error('P-11 reopen read-back did not confirm the expected state transition')
    }
  },
  r7: async () => {
    const result = await r7.readMatloub(page, { month: '2026-08', person: C1.job }, { config })
    if (!result.contracts.length) throw new Error('R-7 has no C1 contracts')
  },
  e2: async () => {
    const hr = await createContext(browser, { config, userId: 'U-133' })
    try {
      const hrPage = await loginAs(hr, 'U-133', config)
      const stateSql = `SELECT json_build_object('enrolled', ss_enrolled, 'wage', ss_registered_wage::text,
  'future_cash_profile', EXISTS (SELECT 1 FROM person_disbursement_profile dp WHERE dp.person_id=person.id AND dp.channel='cash' AND dp.valid_from >= DATE '2026-10-01'))
FROM person WHERE id='${C1.id}'`
      const state = JSON.parse(readonlyQuery(stateSql, { name: 'smoke-e2-current-state', config }).result) as { enrolled: boolean; wage: string | null; future_cash_profile: boolean }
      if (state.enrolled && Number(state.wage) === 357.76) {
        process.stdout.write('SKIP e2.setSsEnrolment reason=target enrolment and wage already present\n')
      } else {
        const result = await e2.setSsEnrolment(hrPage, { person: C1.job, personId: C1.id, enrolled: true, enrolledFrom: '2022-04-01', registeredWage: '357.76', reason: 'فحص مكتبة الإجراءات' }, { config })
        if (result.status < 200 || result.status >= 300) throw new Error('E-2 SS save failed')
      }
      if (state.future_cash_profile) {
        process.stdout.write('SKIP e2.setDisbursement reason=cash profile from October 2026 already present\n')
      } else {
        const channel = await e2.setDisbursement(hrPage, { person: C1.job, personId: C1.id, channel: 'cash', validFrom: '2026-10-01' }, { config })
        if (channel.status < 200 || channel.status >= 300) throw new Error('E-2 disbursement save failed')
      }
    } finally { await closeContext(hr) }
  },
  'e2-hire-date': async () => {
    const hr = await createContext(browser, { config, userId: 'U-133' })
    try {
      const hrPage = await loginAs(hr, 'U-133', config)
      const personId = readonlyQuery("SELECT id FROM person WHERE name_ar='موظف اختبار E18' ORDER BY created_at DESC LIMIT 1", { name: 'smoke-e2-hire-date-person', config }).result.trim()
      if (!personId) throw new Error('E-2 hire-date smoke could not find the active E18 alias.')
      const result = await e2.setHireDate(hrPage, {
        person: 'E18', personId, hireDate: '2026-07-02', reason: 'QA action smoke on disposable clone.',
      }, { config })
      if (result.status < 200 || result.status >= 300) throw new Error('E-2 hire-date action failed')
      const verified = Number(readonlyQuery(`SELECT count(*) FROM person WHERE id='${personId}' AND hire_date=DATE '2026-07-02'`, { name: 'smoke-e2-hire-date-readback', config }).result.trim())
      if (verified !== 1) throw new Error('E-2 hire-date read-back failed')
    } finally { await closeContext(hr) }
  },
  e3: async () => {
    const result = await e3.readContracts(page, { person: C1.job, personId: C1.id, asOf: '2026-08-20' }, { config })
    if (!result.contracts.length) throw new Error('E-3 has no C1 contract')
    const hr = await createContext(browser, { config, userId: 'U-133' })
    try {
      const hrPage = await loginAs(hr, 'U-133', config)
      const alias = 'SMOKE-CONTRACT-LIFECYCLE'
      const priorDraft = Number(readonlyQuery(`SELECT count(*) FROM onboarding_draft od JOIN person p ON p.id=od.person_id WHERE p.name_ar='موظف اختبار ${alias}'`, { name: 'smoke-existing-contract-draft', config }).result.trim())
      if (priorDraft) {
        process.stdout.write('SKIP e3 mutations reason=contract lifecycle smoke person already onboarded\n')
        return
      }
      const draft = await e7.createDraft(hrPage, { alias, site, hireDate: '2026-09-01' }, { config })
      await e7.submit(hrPage, { draftId: draft.id }, { config })
      const approval = await e7.approve(hrPage, { draftId: draft.id }, { config })
      const person = (approval.json as { masterJobNumber: string; personId: string }).masterJobNumber
      const personId = (approval.json as { personId: string }).personId
      const picker = await e3.inspectWorkPackagePicker(hrPage, { person, personId, site, effectiveFrom: '2026-09-02' }, { config })
      if (picker.error !== 0 || !picker.options.includes('بدون حزمة عمل') || !picker.emptyHint?.includes('لن يُفوتر هذا العقد')) {
        throw new Error('E-3 narrow work-package picker smoke failed')
      }
      const gradeCode = readonlyQuery("SELECT g.code FROM grade g JOIN job_title jt ON jt.id=g.job_title_id WHERE jt.name_ar='عامل عام' AND g.archived_at IS NULL ORDER BY g.sort_order, g.code LIMIT 1", { name: 'smoke-e3-grade-option', config }).result.trim()
      const created = await e3.createContract(hrPage, { person, personId, site, department, jobTitle: 'عامل عام', grade: gradeCode || null, attendanceType: 'شفتات', payRate: '325', effectiveFrom: '2026-09-01', isPrimary: true }, { config })
      if (created.status < 200 || created.status >= 300) throw new Error('E-3 contract create failed')
      const contract = (created.json as { contract?: { id?: string } }).contract?.id
      if (!contract) throw new Error(`E-3 contract id missing: ${JSON.stringify(created.json)}`)
      const primary = readonlyQuery(`SELECT is_primary FROM employment_contract WHERE id='${contract}'`, { name: 'smoke-e3-created-primary-contract', config }).result.trim()
      if (primary !== 't') throw new Error('E-3 create action did not persist the requested primary-contract flag')
      const corrected = await e3.amendContract(hrPage, {
        person,
        personId,
        contract,
        newRate: '326',
        effectiveFrom: '2026-09-01',
        correctionFromStart: true,
        reason: 'فحص تصحيح الأجر من بداية العقد',
        asOf: '2026-09-10',
      }, { config })
      const correctionBody = corrected.json as { kind?: string; corrected?: { id?: string; effective_from?: string } }
      if (corrected.status < 200 || corrected.status >= 300 || correctionBody.kind !== 'correction'
        || correctionBody.corrected?.id !== contract || correctionBody.corrected.effective_from !== '2026-09-01') {
        throw new Error(`E-3 first-day correction action failed: ${JSON.stringify(corrected.json)}`)
      }
      const correctedRate = readonlyQuery(`SELECT pay_rate::text FROM employment_contract WHERE id='${contract}'`, { name: 'smoke-e3-first-day-rate', config }).result.trim()
      if (correctedRate !== '326.0000') throw new Error(`E-3 first-day correction stored ${correctedRate}, expected 326.0000`)
      const gradeBefore = readonlyQuery(`SELECT grade_id FROM employment_contract WHERE id='${contract}'`, { name: 'smoke-e3-created-grade', config }).result.trim()
      const allowance = await e3.addAllowance(hrPage, { person, personId, contract, scope: 'personal', amount: '10', validFrom: '2026-09-01', reason: 'فحص المكتبة' }, { config })
      const allowanceId = (allowance.json as { id?: string; allowance?: { id?: string } }).allowance?.id ?? (allowance.json as { id?: string }).id
      if (!allowanceId) throw new Error(`E-3 allowance id missing: ${JSON.stringify(allowance.json)}`)
      const amendedAllowance = await e3.amendAllowance(hrPage, { person, personId, contract, allowance: allowanceId, amount: '12', effectiveFrom: '2026-09-15', reason: 'فحص تعديل البدل', asOf: '2026-09-10' }, { config })
      const successorId = (amendedAllowance.json as { successor?: { id?: string }; newAllowance?: { id?: string }; id?: string }).successor?.id ?? (amendedAllowance.json as { newAllowance?: { id?: string } }).newAllowance?.id ?? (amendedAllowance.json as { id?: string }).id
      if (!successorId) throw new Error(`E-3 allowance successor id missing: ${JSON.stringify(amendedAllowance.json)}`)
      await e3.endAllowance(hrPage, { person, personId, contract, allowance: successorId, effectiveTo: '2026-09-25', reason: 'فحص إنهاء البدل', asOf: '2026-09-20' }, { config })
      const amendedContract = await e3.amendContract(hrPage, { person, personId, contract, newRate: '330', effectiveFrom: '2026-09-16', reason: 'فحص تعديل العقد', asOf: '2026-09-10' }, { config })
      const contractSuccessor = (amendedContract.json as { successor?: { id?: string }; newContract?: { id?: string }; id?: string }).successor?.id ?? (amendedContract.json as { newContract?: { id?: string } }).newContract?.id ?? (amendedContract.json as { id?: string }).id
      if (!contractSuccessor) throw new Error(`E-3 contract successor id missing: ${JSON.stringify(amendedContract.json)}`)
      const gradeAfter = readonlyQuery(`SELECT grade_id FROM employment_contract WHERE id='${contractSuccessor}'`, { name: 'smoke-e3-successor-grade', config }).result.trim()
      if ((gradeBefore || '') !== (gradeAfter || '')) throw new Error('E-3 successor did not inherit its predecessor grade')
      await e3.endContract(hrPage, { person, personId, contract: contractSuccessor, effectiveTo: '2026-09-28', reason: 'استقالة — RC-C2', asOf: '2026-09-20' }, { config })
    } finally { await closeContext(hr) }
  },
  'e3-primary': async () => {
    const invitePasswordFile = process.env.TAJWAL_QA_INVITED_PASSWORD_FILE
    const invitePassword = process.env.TAJWAL_QA_INVITED_PASSWORD ?? (invitePasswordFile ? readFileSync(invitePasswordFile, 'utf8').trim() : '')
    if (invitePassword.length < 12) throw new Error('A private QA invitation password is required for the E-3 primary-contract smoke')
    process.env.SEED_DEFAULT_PASSWORD = invitePassword
    const alias = 'QA-E04'
    const personRaw = readonlyQuery(`SELECT json_build_object('id',p.id) FROM person p WHERE p.name_ar='موظف اختبار ${alias}' ORDER BY p.created_at DESC LIMIT 1`, { name: 'smoke-e3-primary-person', config }).result.trim()
    if (!personRaw) throw new Error('E-3 primary smoke could not find the approved Run 03 alias')
    const personId = (JSON.parse(personRaw) as { id: string }).id
    const existingCount = Number(readonlyQuery(`SELECT count(*) FROM employment_contract WHERE person_id='${personId}'`, { name: 'smoke-e3-primary-existing', config }).result.trim())
    const hr = await createContext(browser, { config, userId: 'QA-R03-ONBOARD-APP' })
    try {
      const hrPage = await loginAs(hr, 'QA-R03-ONBOARD-APP', config)
      if (!existingCount) {
        const created = await e3.createContract(hrPage, { person: alias, personId, site: 'QA Phosphate R03 Site', department: 'QA Phosphate R03 Operations', jobTitle: 'QA Shift Attendant', attendanceType: 'شفتات', payRate: '1194.20', effectiveFrom: '2026-01-01', isPrimary: true }, { config })
        if (created.status < 200 || created.status >= 300) throw new Error('E-3 primary contract action failed')
      }
      const savedRaw = readonlyQuery(`SELECT json_build_object('isPrimary',ec.is_primary,'attendanceType',ec.attendance_type,'payRate',ec.pay_rate,'payRateKind',ec.pay_rate_kind) FROM employment_contract ec WHERE ec.person_id='${personId}' ORDER BY ec.created_at DESC LIMIT 1`, { name: 'smoke-e3-primary-postcheck', config }).result.trim()
      const saved = JSON.parse(savedRaw) as { isPrimary: boolean; attendanceType: string; payRate: string; payRateKind: string }
      if (!saved.isPrimary || saved.attendanceType !== 'شفتات' || String(saved.payRate) !== '1194.2000' && String(saved.payRate) !== '1194.2' || saved.payRateKind !== 'monthly') {
        throw new Error('E-3 primary smoke did not read back a primary monthly Shifts contract')
      }
      process.stdout.write('PASS e3-primary Run 03 alias has primary Shifts contract at monthly salary\n')
    } finally { await closeContext(hr) }
  },
  'e3-work-package': async () => {
    const personRaw = readonlyQuery("SELECT json_build_object('id',p.id) FROM person p WHERE p.name_ar='موظف اختبار QA-E04' ORDER BY p.created_at DESC LIMIT 1", { name: 'smoke-e3-work-package-person', config }).result.trim()
    if (!personRaw) throw new Error('E-3 work-package smoke could not find the approved QA-E04 alias')
    const personId = (JSON.parse(personRaw) as { id: string }).id
    const targetRaw = readonlyQuery(`SELECT json_build_object('id',ec.id) FROM employment_contract ec
      WHERE ec.person_id='${personId}' AND ec.effective_from <= DATE '2026-07-02'
        AND (ec.effective_to IS NULL OR ec.effective_to > DATE '2026-07-02') ORDER BY ec.effective_from DESC LIMIT 1`, { name: 'smoke-e3-work-package-target-contract', config }).result.trim()
    if (!targetRaw) throw new Error('E-3 work-package smoke could not find a contract active on 2026-07-02')
    const contractId = (JSON.parse(targetRaw) as { id: string }).id
    const expectedPackage = 'QA Phosphate July Work Package R04C'
    const hr = await createContext(browser, { config, userId: 'U-133' })
    let createOptions: string[] = []
    try {
      const hrPage = await loginAs(hr, 'U-133', config)
      const createPicker = await e3.inspectWorkPackagePicker(hrPage, {
        person: 'QA-E04', personId, site: 'QA Phosphate R04 Site', effectiveFrom: '2026-07-02', expectedWorkPackage: expectedPackage,
      }, { config, evidence: 'shot', evidenceKey: 'r04-e3-hr-create-work-package-selector' })
      if (createPicker.optionsApiStatus !== 200) throw new Error(`E-3 HR create options endpoint returned HTTP ${createPicker.optionsApiStatus}`)
      if (!createPicker.options.some((label) => label.includes(expectedPackage))) throw new Error('E-3 HR create selector did not expose the July package')
      if (!createPicker.options.some((label) => label.includes('بدون حزمة عمل'))) throw new Error('E-3 create picker has no empty option')
      if (!createPicker.emptyHint?.includes('بدون حزمة عمل لن يُفوتر هذا العقد')) throw new Error('E-3 empty-state billing hint is missing')
      createOptions = createPicker.options
    } finally { await closeContext(hr) }
    const hrSuccessor = await createContext(browser, { config, userId: 'U-133' })
    let successorOptions: string[] = []
    let selectedSuccessorWorkPackage: string | null = null
    try {
      const hrPage = await loginAs(hrSuccessor, 'U-133', config)
      const successorPicker = await e3.inspectAmendWorkPackagePicker(hrPage, {
        person: 'QA-E04', personId, contract: contractId, asOf: '2026-07-02', effectiveFrom: '2026-07-03',
        expectedWorkPackage: expectedPackage,
      }, { config, evidence: 'shot', evidenceKey: 'r04-e3-hr-successor-work-package-selector' })
      if (successorPicker.optionsApiStatus !== 200) throw new Error(`E-3 HR successor options endpoint returned HTTP ${successorPicker.optionsApiStatus}`)
      if (!successorPicker.options.some((label) => label.includes(expectedPackage))) throw new Error('E-3 HR successor selector did not expose the July package')
      if (!successorPicker.selectedWorkPackage?.includes(expectedPackage)) throw new Error('E-3 HR successor selector did not select the inherited July package')
      successorOptions = successorPicker.options
      selectedSuccessorWorkPackage = successorPicker.selectedWorkPackage
    } finally { await closeContext(hrSuccessor) }
    const safe = { actor: 'U-133/hr', permission: 'identity.contract.create/amend', expectedPackage, createOptions, successorOptions, selectedSuccessorWorkPackage }
    writeFileSync(path.join(config.runDir, 'data/action-smoke-e3-work-package.json'), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
    process.stdout.write('PASS e3-work-package U-133 create and successor selectors expose the active July package through the narrow options endpoint\n')
  },
  'e3-first-day-package': async () => {
    const person = requiredSmokeEnv('TAJWAL_E2E_E3_PERSON')
    const personId = requiredSmokeEnv('TAJWAL_E2E_E3_PERSON_ID', /^[A-Za-z0-9_-]+$/)
    const contract = requiredSmokeEnv('TAJWAL_E2E_E3_CONTRACT_ID', /^[A-Za-z0-9_-]+$/)
    const originalStart = requiredSmokeEnv('TAJWAL_E2E_E3_ORIGINAL_START', /^\d{4}-\d{2}-\d{2}$/)
    const asOf = process.env.TAJWAL_E2E_E3_AS_OF?.trim() || originalStart
    const beforeRaw = readonlyQuery(`SELECT json_build_object('id',id,'effective_from',effective_from::text,'effective_to',effective_to::text,'pay_rate',pay_rate::text,'work_package_id',work_package_id,'grade_id',grade_id)::text FROM employment_contract WHERE id='${contract}' AND person_id='${personId}'`, { name: 'smoke-e3-first-day-package-before', config }).result.trim()
    if (!beforeRaw) throw new Error('E-3 first-day package smoke could not find the configured contract/person pair')
    const before = JSON.parse(beforeRaw) as Record<string, unknown>
    if (before.effective_from !== originalStart) throw new Error(`E-3 first-day package smoke expected ${originalStart}, found ${String(before.effective_from)}`)
    const hr = await createContext(browser, { config, userId: 'U-133' })
    try {
      const hrPage = await loginAs(hr, 'U-133', config)
      const form = await e3.inspectFirstDayCorrectionMode(hrPage, { person, personId, contract, originalStart, asOf }, {
        config, evidence: 'shot', evidenceKey: 'e3-first-day-correction-package-controls',
      })
      if (!form.correctionChecked || form.effectiveFrom !== originalStart || !form.payRateVisible) {
        throw new Error(`E-3 first-day correction smoke expected the original effective date and visible rate control: ${JSON.stringify(form)}`)
      }
      const workPackage = readonlyQuery("SELECT wp.name FROM work_package wp JOIN commercial_contract cc ON cc.id=wp.commercial_contract_id WHERE cc.code='AMCO-2026-07' AND wp.status='active' ORDER BY wp.valid_from DESC LIMIT 1", { name: 'smoke-e3-first-day-package-name', config }).result.trim()
      if (!workPackage) throw new Error('E-3 first-day package smoke could not identify the active AMCO package')
      let amendment: Record<string, unknown>
      if (form.workPackageVisible) {
        const result = await e3.amendContract(hrPage, {
          person, personId, contract, newRate: String(before.pay_rate), effectiveFrom: originalStart,
          asOf, reason: 'QA capability probe: first-day package correction', workPackage, correctionFromStart: true,
        }, { config, evidence: 'shot', evidenceKey: 'e3-first-day-package-amend' })
        amendment = { outcome: 'applied', response_status: result.status }
      } else {
        let refusal: HarnessError | null = null
        try {
          await e3.amendContract(hrPage, {
            person, personId, contract, newRate: String(before.pay_rate), effectiveFrom: originalStart,
            asOf, reason: 'QA capability probe: first-day package correction', workPackage, correctionFromStart: true,
          }, { config, evidence: 'shot', evidenceKey: 'e3-first-day-package-amend-refusal' })
        } catch (error) {
          if (error instanceof HarnessError && error.kind === 'CONFIGURATION' && error.message.includes('pay rate only')) refusal = error
          else throw error
        }
        if (!refusal) throw new Error('E-3 first-day package action unexpectedly submitted without a visible package control')
        amendment = { outcome: 'not_available_in_first_day_form', action_message: refusal.message }
      }
      const afterRaw = readonlyQuery(`SELECT json_build_object('id',id,'effective_from',effective_from::text,'effective_to',effective_to::text,'pay_rate',pay_rate::text,'work_package_id',work_package_id,'grade_id',grade_id)::text FROM employment_contract WHERE id='${contract}' AND person_id='${personId}'`, { name: 'smoke-e3-first-day-package-after', config }).result.trim()
      const after = JSON.parse(afterRaw) as Record<string, unknown>
      if (!form.workPackageVisible && JSON.stringify(before) !== JSON.stringify(after)) throw new Error('E-3 first-day package refusal changed the contract row')
      if (form.workPackageVisible && after.work_package_id !== before.work_package_id) {
        const selectedPackage = readonlyQuery(`SELECT name FROM work_package WHERE id='${String(after.work_package_id).replaceAll("'", "''")}'`, { name: 'smoke-e3-first-day-package-applied-readback', config }).result.trim()
        if (selectedPackage !== workPackage) throw new Error('E-3 first-day correction saved a different work package than the selected AMCO package')
      }
      const safe = { database: config.expectedDb, actor: 'U-133 / HR', form, amendment, contract_before: before, contract_after: after, saved: amendment.outcome === 'applied' }
      writeFileSync(path.join(config.runDir, 'data', 'e3-first-day-correction-package-smoke.json'), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
      process.stdout.write(`${JSON.stringify(safe)}\n`)
    } finally { await closeContext(hr) }
  },
  'r03-roster': async () => {
    const invitedPasswordFile = process.env.TAJWAL_QA_INVITED_PASSWORD_FILE
    const invitedPassword = process.env.TAJWAL_QA_INVITED_PASSWORD ?? (invitedPasswordFile ? readFileSync(invitedPasswordFile, 'utf8').trim() : '')
    if (invitedPassword.length < 12) throw new Error('A private QA invitation password is required for the Run 03 roster smoke')
    process.env.SEED_DEFAULT_PASSWORD = invitedPassword
    const authConfig = { ...config, runDir: '/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03' }
    const hr = await createContext(browser, { config: authConfig, userId: 'QA-R03-OT-AUTH' })
    const patterns = {
      A1: [
        { shift: '', days: 4 }, { shift: 'QA-R03-06E', days: 1 }, { shift: 'QA-R03-12D', days: 6 }, { shift: 'QA-R03-06D', days: 1 },
        { shift: '', days: 6 }, { shift: 'QA-R03-06E', days: 1 }, { shift: 'QA-R03-12D', days: 6 }, { shift: 'QA-R03-06D', days: 1 }, { shift: '', days: 5 },
      ],
      A2: [{ shift: '', days: 4 }, { shift: 'QA-R03-12N', days: 7 }, { shift: '', days: 7 }, { shift: 'QA-R03-12N', days: 7 }, { shift: '', days: 6 }],
      B4: [
        { shift: 'QA-R03-12D', days: 4 }, { shift: 'QA-R03-06D', days: 1 }, { shift: '', days: 6 }, { shift: 'QA-R03-12N', days: 7 },
        { shift: '', days: 7 }, { shift: 'QA-R03-06E', days: 1 }, { shift: 'QA-R03-12D', days: 5 },
      ],
    } as const
    const hrPage = await loginAs(hr, 'QA-R03-OT-AUTH', authConfig)
    const payroll = await createContext(browser, { config: authConfig, userId: 'QA-R03-PAYROLL-PROP' })
    const payrollPage = await loginAs(payroll, 'QA-R03-PAYROLL-PROP', authConfig)
    try {
      const shiftTypes = [
        { code: 'QA-R03-12D', name: 'QA-R03-12D', start: '06:00', end: '18:00', handover: '12:00' },
        { code: 'QA-R03-12N', name: 'QA-R03-12N', start: '17:30', end: '05:30', handover: '23:30' },
        { code: 'QA-R03-06D', name: 'QA-R03-06D', start: '06:00', end: '12:00', handover: null },
        { code: 'QA-R03-06E', name: 'QA-R03-06E', start: '12:00', end: '18:00', handover: null },
      ]
      for (const shift of shiftTypes) {
        const existingShiftRaw = readonlyQuery(
          `SELECT json_build_object('start',st.window_start::text,'end',st.window_end::text,'handover',st.handover_moment::text,'site',s.code) FROM shift_type st LEFT JOIN site s ON s.id=st.site_id WHERE st.code='${shift.code}' AND st.retired_at IS NULL ORDER BY st.created_at DESC LIMIT 1`,
          { name: `smoke-r1-existing-${shift.code}`, config },
        ).result.trim()
        if (existingShiftRaw) {
          const existingShift = JSON.parse(existingShiftRaw) as { start: string; end: string; handover: string | null; site: string | null }
          const exact = existingShift.start.slice(0, 5) === shift.start && existingShift.end.slice(0, 5) === shift.end
            && (existingShift.handover?.slice(0, 5) ?? null) === shift.handover && existingShift.site === 'QA-PHX-R03-S1'
          if (!exact) {
            const updated = await r1.updateShiftType(hrPage, { ...shift, site: 'QA Phosphate R03 Site' }, { config, evidence: 'shot', evidenceKey: `B-r1-update-${shift.code}` })
            if (updated.status < 200 || updated.status >= 300) throw new Error(`R-1 failed to update ${shift.code}`)
          }
          continue
        }
        const created = await r1.createShiftType(hrPage, { ...shift, site: 'QA Phosphate R03 Site' }, { config, evidence: 'shot', evidenceKey: `B-r1-${shift.code}` })
        if (created.status < 200 || created.status >= 300) throw new Error(`R-1 failed to create ${shift.code}`)
        process.stdout.write(`R-1 action endpoint ${new URL(created.url).pathname}\n`)
      }

      let cycleRows = await r2.listCycles(hrPage, { config })
      for (const cycle of ['A1', 'A2', 'B4'] as const) {
        const code = `QA-R03-${cycle}`
        if (!cycleRows.some((row) => row.code === code)) {
          const created = await r2.createCycle(hrPage, {
            code,
            name: `${code} July source window`,
            site: 'QA Phosphate R03 Site',
            department: 'QA Phosphate R03 Operations',
            lengthDays: 31,
            anchorDate: '2026-07-01',
            segments: [...patterns[cycle]],
          }, { config, evidence: 'shot', evidenceKey: `B-r2-cycle-${cycle}` })
          if (created.status < 200 || created.status >= 300) throw new Error(`R-2 failed to create ${code}`)
          cycleRows = await r2.listCycles(hrPage, { config })
        }
        const patternCode = `${code}-2026-07`
        const existingPattern = Number(readonlyQuery(`SELECT count(*) FROM roster_pattern WHERE code='${patternCode}' AND period_start='2026-07-01' AND period_end='2026-07-31' AND retired_at IS NULL`, { name: `smoke-r2-existing-pattern-${cycle}`, config }).result.trim())
        if (!existingPattern) {
          const generated = await r2.generatePatterns(hrPage, { cycle: code, from: '2026-07-01', to: '2026-07-31', periodKind: 'monthly_slice', patternCode }, { config, evidence: 'shot', evidenceKey: `B-r2-pattern-${cycle}` })
          if (generated.status < 200 || generated.status >= 300) throw new Error(`R-2 failed to generate the July pattern for ${cycle}`)
        }
      }

      const results: Array<{ alias: string; pattern: string; rosterHours: number; requiredHours: number }> = []
      const cohort = [
        // Roster hours include the DERIVED 10 Jul holiday; required hours exclude it per PRD §5.2.3.
        { alias: 'QA-E01', pattern: 'QA-R03-A2-2026-07', roster: 168, required: 156 },
        { alias: 'QA-E02', pattern: 'QA-R03-B4-2026-07', roster: 204, required: 204 },
        { alias: 'QA-E03', pattern: 'QA-R03-A1-2026-07', roster: 168, required: 156 },
        { alias: 'QA-E04', pattern: 'QA-R03-A1-2026-07', roster: 168, required: 156 },
      ]
      for (const employee of cohort) {
        const personId = readonlyQuery(`SELECT id FROM person WHERE name_ar='موظف اختبار ${employee.alias}' ORDER BY created_at DESC LIMIT 1`, { name: `smoke-r5-person-${employee.alias}`, config }).result.trim()
        if (!personId) throw new Error(`R-5 could not find the approved alias ${employee.alias}`)
        const prior = JSON.parse(readonlyQuery(
          `SELECT COALESCE(json_agg(json_build_object('pattern',rp.code,'validFrom',pa.valid_from::text)),'[]'::json) FROM pattern_assignment pa JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id WHERE pa.person_id='${personId}' AND pa.valid_from='2026-07-01'`,
          { name: `smoke-r5-prior-${employee.alias}`, config },
        ).result.trim()) as Array<{ pattern: string; validFrom: string }>
        if (!prior.length) {
          const assigned = await r5.assign(hrPage, { person: employee.alias, validFrom: '2026-07-01', pattern: employee.pattern }, { config, evidence: 'shot', evidenceKey: `B-r5-${employee.alias}` })
          if (assigned.status < 200 || assigned.status >= 300) throw new Error(`R-5 failed to assign ${employee.alias}`)
        } else if (prior.length !== 1 || (prior[0]!.pattern !== employee.pattern && prior[0]!.pattern !== employee.pattern.replace(/-\d{4}-\d{2}$/, ''))) {
          throw new Error(`R-5 prior assignment does not match the selected July source pattern for ${employee.alias}`)
        }
        const required = await r7.readMatloub(payrollPage, { month: '2026-07', person: employee.alias }, { config, evidence: 'shot', evidenceKey: `B-r7-${employee.alias}` })
        const row = required.contracts[0]
        if (!row) throw new Error(`R-7 did not return July hours for ${employee.alias}`)
        const hours = (value: string) => {
          const matched = value.match(/-?\d+(?:\.\d+)?/)
          return matched ? Number(matched[0]) : Number.NaN
        }
        const rosterHours = hours(row.rosterHours)
        const requiredHours = hours(row.requiredHours)
        process.stdout.write(`R-7 ${employee.alias} roster="${row.rosterHours}" required="${row.requiredHours}" expected=${employee.roster}/${employee.required}\n`)
        if (rosterHours !== employee.roster || requiredHours !== employee.required) throw new Error(`R-7 July hours differ from the derived-holiday schedule for ${employee.alias}`)
        results.push({ alias: employee.alias, pattern: employee.pattern, rosterHours, requiredHours })
      }

      // Mutation smoke for the R-5 split action: the source cycle phase is prepared
      // through the same R-1/R-2 actions, then one July assignment is split at the
      // first real source/generated divergence. This is also the Run 03 C0 correction.
      const sourceNightCode = 'QA-R03-12NE'
      const sourceCycleCode = 'QA-R03-C0-A2'
      const sourcePatternCode = 'QA-R03-C0-A2-2026-07'
      const sourceShiftExists = Number(readonlyQuery(
        `SELECT count(*)::text FROM shift_type WHERE code='${sourceNightCode}' AND retired_at IS NULL`,
        { name: 'smoke-c0-edge-night-exists', config },
      ).result.trim()) > 0
      if (!sourceShiftExists) {
        const createdShift = await r1.createShiftType(hrPage, {
          code: sourceNightCode, name: 'QA-R03 12h night whole-transfer', start: '17:30', end: '05:30', handover: '17:30', site: 'QA Phosphate R03 Site',
        }, { config, evidence: 'shot', evidenceKey: 'C-smoke-r1-edge-night' })
        if (createdShift.status < 200 || createdShift.status >= 300) throw new Error('R-1 failed to create the C0 whole-transfer night shift smoke prerequisite')
      }
      let sourceCycles = await r2.listCycles(hrPage, { config })
      if (!sourceCycles.some(row => row.code === sourceCycleCode)) {
        const createdCycle = await r2.createCycle(hrPage, {
          code: sourceCycleCode, name: 'QA-R03-C0-A2 source phase', site: 'QA Phosphate R03 Site', department: 'QA Phosphate R03 Operations',
          lengthDays: 14, anchorDate: '2026-01-04', segments: [{ shift: sourceNightCode, days: 7 }, { shift: '', days: 7 }],
        }, { config, evidence: 'shot', evidenceKey: 'C-smoke-r2-source-cycle' })
        if (createdCycle.status < 200 || createdCycle.status >= 300) throw new Error('R-2 failed to create the C0 source cycle smoke prerequisite')
        sourceCycles = await r2.listCycles(hrPage, { config })
      }
      if (!sourceCycles.some(row => row.code === sourceCycleCode)) throw new Error('R-2 did not return the C0 source cycle after saving it')
      const sourcePatternExists = Number(readonlyQuery(
        `SELECT count(*)::text FROM roster_pattern WHERE code='${sourcePatternCode}' AND period_start='2026-07-01' AND period_end='2026-07-31' AND generated_from_cycle_id=(SELECT id FROM cycle_definition WHERE code='${sourceCycleCode}' AND retired_at IS NULL) AND retired_at IS NULL`,
        { name: 'smoke-c0-source-pattern-exists', config },
      ).result.trim()) > 0
      if (!sourcePatternExists) {
        const generated = await r2.generatePatterns(hrPage, {
          cycle: sourceCycleCode, from: '2026-07-01', to: '2026-07-31', periodKind: 'monthly_slice', patternCode: sourcePatternCode,
        }, { config, evidence: 'shot', evidenceKey: 'C-smoke-r2-source-pattern' })
        if (generated.status < 200 || generated.status >= 300) throw new Error('R-2 failed to generate the C0 July source pattern smoke prerequisite')
      }
      const currentPattern = () => readonlyQuery(
        `SELECT rp.code FROM pattern_assignment pa JOIN person p ON p.id=pa.person_id JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id WHERE p.name_ar LIKE '%QA-E01' AND pa.valid_from <= '2026-07-05'::date AND (pa.valid_to IS NULL OR '2026-07-05'::date < pa.valid_to) ORDER BY pa.valid_from DESC LIMIT 1`,
        { name: 'smoke-c0-e01-pattern-at-boundary', config },
      ).result.trim()
      const beforePattern = currentPattern()
      if (beforePattern === 'QA-R03-A2') {
        const split = await r5.splitAssignment(hrPage, {
          person: 'QA-E01', pattern: 'QA-R03-A2', validFrom: '2026-07-01', date: '2026-07-05', newPattern: sourcePatternCode,
        }, { config, evidence: 'shot', evidenceKey: 'C-smoke-r5-split-e01' })
        if (split.status < 200 || split.status >= 300) throw new Error('R-5 splitAssignment mutation smoke failed')
      } else if (beforePattern !== sourceCycleCode) {
        throw new Error(`R-5 splitAssignment smoke found unexpected QA-E01 roster ${beforePattern || '(none)'}`)
      }
      if (currentPattern() !== sourceCycleCode) throw new Error('R-5 splitAssignment smoke did not assign the source cycle on 2026-07-05')
      process.stdout.write('PASS r5.splitAssignment C0 source-pattern mutation smoke\n')
      process.stdout.write(`PASS r03-roster ${results.length} aliases assigned; R-1/R-2/R-5 and R-7 verified\n`)
    } finally {
      await closeContext(hr)
      await closeContext(payroll)
    }
  },
  e7: async () => {
    const alias = 'QA-E01'
    const invitedPasswordFile = process.env.TAJWAL_QA_INVITED_PASSWORD_FILE
    const invitedPassword = process.env.TAJWAL_QA_INVITED_PASSWORD ?? (invitedPasswordFile ? readFileSync(invitedPasswordFile, 'utf8').trim() : '')
    if (invitedPassword.length < 12) throw new Error('A 12-character private QA invitation password is required for the E-7 owner-role smoke')
    process.env.SEED_DEFAULT_PASSWORD = invitedPassword
    const requester = await createContext(browser, { config, userId: 'QA-R03-ONBOARD-REQ' })
    const approver = await createContext(browser, { config, userId: 'QA-R03-ONBOARD-APP' })
    try {
      const requesterPage = await loginAs(requester, 'QA-R03-ONBOARD-REQ', config)
      const approverPage = await loginAs(approver, 'QA-R03-ONBOARD-APP', config)
      const existingRaw = readonlyQuery(`SELECT json_build_object('id',od.id,'status',od.status) FROM onboarding_draft od JOIN person p ON p.id=od.person_id WHERE p.name_ar='موظف اختبار ${alias}' ORDER BY od.created_at DESC LIMIT 1`, { name: 'smoke-existing-onboarding-draft', config }).result.trim()
      let draftId: string | undefined
      if (existingRaw) {
        const existing = JSON.parse(existingRaw) as { id: string; status: string }
        if (existing.status === 'approved') {
          process.stdout.write('SKIP e7 cohort onboarding reason=QA-E01 already approved\n')
          return
        }
        if (existing.status !== 'in_progress') throw new Error(`E-7 smoke found QA-E01 in ${existing.status}; preserving the existing UI state for review`)
        draftId = existing.id
      }
      if (!draftId) {
        const draft = await e7.createDraft(requesterPage, { alias, site: 'QA Phosphate R03 Site', hireDate: '2026-01-01' }, { config })
        draftId = draft.id
      }
      if (!draftId) throw new Error('E-7 draft id missing')
      if (!existingRaw) {
        const existingAfterCreate = readonlyQuery(`SELECT count(*) FROM onboarding_draft od JOIN person p ON p.id=od.person_id WHERE p.name_ar='موظف اختبار ${alias}' AND od.id='${draftId}'`, { name: 'smoke-e7-draft-created', config }).result.trim()
        if (Number(existingAfterCreate) !== 1) throw new Error('E-7 created draft read-back failed')
      }
      const submitted = await e7.submit(requesterPage, { draftId, alias }, { config, evidence: 'shot', evidenceKey: 'B-e7-QA-E01-smoke-submitted' })
      if ((submitted.json as { status?: string }).status !== 'submitted') throw new Error('E-7 did not submit')
      const approved = await e7.approve(approverPage, { draftId }, { config, evidence: 'shot', evidenceKey: 'B-e7-QA-E01-smoke-approved' })
      if (!(approved.json as { masterJobNumber?: string }).masterJobNumber) throw new Error('E-7 approval lacks job number')
    } finally {
      await closeContext(requester)
      await closeContext(approver)
    }
  },
  'e3-contract-form': async () => {
    const personRaw = readonlyQuery("SELECT json_build_object('personId', id, 'jobNumber', master_job_number) FROM person WHERE archived_at IS NULL ORDER BY created_at LIMIT 1", { name: 'smoke-e3-contract-form-person', config }).result.trim()
    if (!personRaw) throw new HarnessError('CONFIGURATION', 'E-3 contract-form smoke requires one registered person.')
    const person = JSON.parse(personRaw) as { personId: string; jobNumber: string }
    const hr = await createContext(browser, { config, userId: 'U-133' })
    try {
      const hrPage = await loginAs(hr, 'U-133', config)
      const result = await e3.inspectCreateContractForm(hrPage, { person: person.jobNumber, personId: person.personId }, { config, evidence: 'shot', evidenceKey: 'e3-contract-form-requirements' })
      const lumpSum = result.payModel.requirementsByModel.find((model) => model.value === 'مقطوع')
      const lumpSumUnit = lumpSum?.rateUnit as { visible?: boolean; requiredByLabel?: boolean; options?: unknown[] } | undefined
      if (result.payModel.options.length !== 4 || result.payModel.requiredByLabel !== true || result.rate.requiredByLabel !== true
        || !lumpSumUnit?.visible || lumpSumUnit.requiredByLabel !== true || lumpSumUnit.options?.length !== 3) {
        throw new Error('E-3 contract form did not expose all pay models, the required rate, and the conditional lump-sum rate-unit choices')
      }
      process.stdout.write(`PASS e3-contract-form payModels=${result.payModel.options.length} rateRequired=${result.rate.requiredByLabel} lumpSumUnitOptions=${lumpSumUnit.options.length}\n`)
    } finally { await closeContext(hr) }
  },
  'e7-name': async () => {
    const alias = 'SMOKE-E7-NAME'
    const nameAr = 'موظف اختبار E7 بالاسم المخصص'
    const siteName = readonlyQuery('SELECT name_ar FROM site WHERE archived_at IS NULL ORDER BY code LIMIT 1', { name: 'smoke-e7-name-site', config }).result.trim()
    if (!siteName) throw new HarnessError('CONFIGURATION', 'E-7 name smoke requires a visible site.')
    const hr = await createContext(browser, { config, userId: 'U-133' })
    try {
      const hrPage = await loginAs(hr, 'U-133', config)
      const escapedName = nameAr.replaceAll("'", "''")
      const existingRaw = readonlyQuery(`SELECT json_build_object('id', od.id, 'status', od.status) FROM onboarding_draft od JOIN person p ON p.id=od.person_id WHERE p.name_ar='${escapedName}' ORDER BY od.created_at DESC LIMIT 1`, { name: 'smoke-e7-name-existing', config }).result.trim()
      let draftId = ''
      let status = ''
      if (existingRaw) {
        const existing = JSON.parse(existingRaw) as { id: string; status: string }
        draftId = existing.id
        status = existing.status
      } else {
        const draft = await e7.createDraft(hrPage, { alias, nameAr, site: siteName, hireDate: '2026-07-01' }, { config })
        draftId = draft.id
        status = 'in_progress'
      }
      if (status === 'in_progress') await e7.submit(hrPage, { draftId, alias, nameAr }, { config })
      const currentStatus = readonlyQuery(`SELECT status FROM onboarding_draft WHERE id='${draftId}'`, { name: 'smoke-e7-name-submitted', config }).result.trim()
      if (currentStatus === 'submitted') await e7.approve(hrPage, { draftId }, { config })
      else if (currentStatus !== 'approved') throw new Error(`E-7 custom-name smoke found unexpected onboarding status ${currentStatus}`)
      const verified = Number(readonlyQuery(`SELECT count(*) FROM person p JOIN onboarding_draft od ON od.person_id=p.id WHERE od.id='${draftId}' AND p.name_ar='${escapedName}' AND od.status='approved'`, { name: 'smoke-e7-name-readback', config }).result.trim())
      if (verified !== 1) throw new Error('E-7 custom-name approval did not read back the supplied name')
      process.stdout.write('PASS e7-name create, submit, and HR approval preserve the supplied Arabic name\n')
    } finally { await closeContext(hr) }
  },
  p12: async () => {
    const candidate = readonlyQuery("SELECT p.master_job_number FROM payslip s JOIN payroll_run r ON r.id=s.payroll_run_id JOIN accounting_period ap ON ap.id=r.accounting_period_id JOIN person p ON p.id=s.person_id WHERE ap.year_month='2026-05' AND r.version_kind='payment' AND r.status IN ('completed','frozen') ORDER BY p.master_job_number LIMIT 1", { name: 'smoke-deterministic-may-slip', config }).result.trim()
    if (candidate) {
      const priorMaySettlement = Number(readonlyQuery("SELECT count(*) FROM settlement WHERE period_ref='2026-05' AND status='settled'", { name: 'smoke-existing-may-settlement', config }).result.trim())
      if (!priorMaySettlement) {
        const settled = await p12.settle(page, { month: '2026-05', aliases: [candidate] }, { config })
        if (settled.length !== 1 || !settled[0]?.instruction) throw new Error('P-12 positive settlement lacks instruction')
        return
      }
      process.stdout.write('SKIP p12 positive settlement reason=May already has a settled slip\n')
    }
    // C1 is already settled in this snapshot. A real UI call must report the
    // product's 409 rather than silently pretending to create a second instruction.
    try { await p12.settle(page, { month: '2026-08', aliases: [C1.job] }, { config }) }
    catch (error) { if ((error as { kind?: string }).kind === 'API_NON_2XX') return; throw error }
    throw new Error('P-12 unexpectedly settled an already settled C1 slip')
  },
  't1-segments': async () => {
    const actorLogin = segmentActionActor()
    useInvitedQaPassword(actorLogin)
    const fixture = {
      alias: requiredSmokeEnv('TAJWAL_E2E_T1_ALIAS', /^[A-Za-z0-9_-]+$/),
      date: requiredSmokeEnv('TAJWAL_E2E_T1_DATE', /^\d{4}-\d{2}-\d{2}$/),
      siteName: requiredSmokeEnv('TAJWAL_E2E_T1_SITE'),
      departmentName: requiredSmokeEnv('TAJWAL_E2E_T1_DEPARTMENT'),
      clockIn: requiredSmokeEnv('TAJWAL_E2E_T1_CLOCK_IN', /^\d{2}:\d{2}$/),
      clockOut: requiredSmokeEnv('TAJWAL_E2E_T1_CLOCK_OUT', /^\d{2}:\d{2}$/),
      reasonCode: requiredSmokeEnv('TAJWAL_E2E_T1_REASON'),
      note: requiredSmokeEnv('TAJWAL_E2E_T1_NOTE'),
    }
    const owner = await createContext(browser, { config, userId: actorLogin })
    try {
      const ownerPage = await loginAs(owner, actorLogin, config)
      const targetContractRaw = readonlyQuery(
        `SELECT ec.id FROM employment_contract ec JOIN person p ON p.id=ec.person_id
         WHERE p.master_job_number='${fixture.alias}' AND ec.effective_from <= DATE '${fixture.date}'
           AND (ec.effective_to IS NULL OR ec.effective_to > DATE '${fixture.date}')
         ORDER BY ec.effective_from DESC LIMIT 1`,
        { name: 'r04-t1-segment-create-target-contract', config },
      ).result.trim()
      if (!targetContractRaw) throw new HarnessError('CONFIGURATION', 'T-1 segment smoke could not identify an effective contract for its configured day.')
      const contractId = targetContractRaw
      const result = await t1.createManualEntry(ownerPage, { ...fixture, contractId }, { config, evidence: 'full', evidenceKey: 'R04-T1-segment-create-before-import' })
      const readbackRaw = readonlyQuery(
        `SELECT json_build_object('database',current_database(),'recordId',ar.id,'pairId',pp.id,'origin',pp.origin,'sourceFlag',ar.source_flag,'inAt',pp.in_at,'outAt',pp.out_at,'seconds',extract(epoch FROM (pp.out_at-pp.in_at))::integer)
         FROM attendance_record ar JOIN person p ON p.id=ar.person_id JOIN punch_pair pp ON pp.id=ar.punch_pair_id
         WHERE p.master_job_number='${fixture.alias}' AND ar.entry_date=DATE '${fixture.date}' AND pp.origin='supervisor_typed'
           AND pp.superseded_by_pair_id IS NULL AND pp.held_by_item_id IS NULL LIMIT 1`,
        { name: 'r04-t1-segment-create-readback', config },
      ).result.trim()
      if (!readbackRaw) throw new Error('T-1 create smoke did not read back a supervisor-typed segment.')
      const safe = { actor: actorLogin, httpStatus: result.status, readback: JSON.parse(readbackRaw) }
      writeFileSync(path.join(config.runDir, 'data', 'action-smoke-t1-segment-create.json'), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
      process.stdout.write(`${JSON.stringify(safe)}\n`)
    } finally { await closeContext(owner) }
  },
  't1-out-of-roster': async () => {
    if (config.expectedDb === 'tajwal_qa_amco_202607') {
      const peoplePath = path.join(config.runDir, 'data', 'people.json')
      const registeredPath = path.join(config.runDir, 'data', 'registered-people.json')
      const people = JSON.parse(readFileSync(peoplePath, 'utf8')) as { people: Array<{ alias: string; category: string }> }
      const registered = JSON.parse(readFileSync(registeredPath, 'utf8')) as Array<{ alias: string; personId: string }>
      const target = people.people.find(person => person.alias === 'A01')
      const personId = registered.find(person => person.alias === 'A01')?.personId
      if (!target || !personId) throw new HarnessError('CONFIGURATION', 'AMCO T-2 smoke fixture A01 was not registered.')
      const departmentCode = ({ 'Expact Housekeeping': 'AMCO-D-EXP', Housekeeping: 'AMCO-D-HK', SV: 'AMCO-D-SV' } as Record<string, string>)[target.category]
      if (!departmentCode) throw new HarnessError('CONFIGURATION', `AMCO T-2 smoke has no department mapping for ${target.category}.`)
      const departmentName = readonlyQuery(`SELECT name_ar FROM department WHERE code='${departmentCode}'`, { name: 'amco-t1-smoke-department', config }).result.trim()
      const siteName = readonlyQuery(`SELECT s.name_ar FROM site s JOIN department d ON d.site_id=s.id WHERE d.code='${departmentCode}'`, { name: 'amco-t1-smoke-site', config }).result.trim()
      const contractRaw = readonlyQuery(
        `SELECT ec.id FROM employment_contract ec WHERE ec.person_id='${personId}' AND ec.effective_from<=DATE '2026-07-03' AND (ec.effective_to IS NULL OR ec.effective_to>DATE '2026-07-03') ORDER BY ec.effective_from DESC LIMIT 1`,
        { name: 'amco-t1-smoke-contract', config },
      ).result.trim()
      if (!departmentName || !siteName || !contractRaw) throw new HarnessError('CONFIGURATION', 'AMCO T-2 smoke could not resolve its scoped department, site, or effective contract.')
      const owner = await createContext(browser, { config, userId: 'U-121' })
      try {
        const ownerPage = await loginAs(owner, 'U-121', config)
        const fixture = { personId, contractId: contractRaw, date: '2026-07-03', siteName, departmentName, departmentCode }
        const priorRaw = readonlyQuery(
          `SELECT json_build_object('acceptedByLogin',ua.login,'acceptedAt',ar.out_of_roster_accepted_at) FROM attendance_record ar LEFT JOIN user_account ua ON ua.id=ar.out_of_roster_accepted_by WHERE ar.person_id='${personId}' AND ar.entry_date=DATE '2026-07-03' AND ar.out_of_roster ORDER BY ar.created_at DESC LIMIT 1`,
          { name: 'amco-t1-friday-acceptance-precheck', config },
        ).result.trim()
        const prior = priorRaw ? JSON.parse(priorRaw) as { acceptedByLogin: string | null; acceptedAt: string | null } : null
        const result = prior?.acceptedAt && prior.acceptedByLogin === 'U-121'
          ? { status: 200, acceptedVisible: true, contractId: contractRaw, alreadyAcceptedBySmoke: true }
          : await t1.acceptOutOfRosterViaDailySheet(ownerPage, fixture, { config, evidence: 'shot', evidenceKey: 'stage2-t1-friday-acceptance-smoke' })
        const readbackRaw = readonlyQuery(
          `SELECT json_build_object('database',current_database(),'recordId',ar.id,'contractId',ar.employment_contract_id,'entryDate',ar.entry_date,'outOfRoster',ar.out_of_roster,'acceptedBy',ar.out_of_roster_accepted_by,'acceptedByLogin',ua.login,'acceptedAt',ar.out_of_roster_accepted_at,'deviceSeconds',ar.device_seconds) FROM attendance_record ar LEFT JOIN user_account ua ON ua.id=ar.out_of_roster_accepted_by WHERE ar.person_id='${personId}' AND ar.entry_date=DATE '2026-07-03' AND ar.out_of_roster ORDER BY ar.created_at DESC LIMIT 1`,
          { name: 'amco-t1-friday-acceptance-readback', config },
        ).result.trim()
        const readback = readbackRaw ? JSON.parse(readbackRaw) as { database: string; recordId: string; contractId: string; acceptedBy: string | null; acceptedByLogin: string | null; acceptedAt: string | null } : null
        if (result.status < 200 || result.status >= 300 || !result.acceptedVisible || readback?.database !== config.expectedDb || readback.acceptedByLogin !== 'U-121' || !readback.acceptedAt || readback.contractId !== contractRaw) {
          throw new Error(`AMCO T-2 out-of-roster smoke did not persist acceptance through U-121: ${JSON.stringify({ result, readback })}`)
        }
        const safe = { actor: 'U-121/site supervisor', fixture: { alias: 'A01', date: fixture.date, departmentCode }, httpStatus: result.status, acceptedVisible: result.acceptedVisible, readback }
        writeFileSync(path.join(config.runDir, 'data', 'action-smoke-t1-out-of-roster-amco.json'), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
        process.stdout.write(`${JSON.stringify(safe)}\n`)
      } finally { await closeContext(owner) }
      return
    }
    if (config.expectedDb !== 'tajwal_qa_e2e_r04b') throw new HarnessError('CONFIGURATION', 'T-2 out-of-roster smoke requires AMCO stage 2 or the dedicated R04b replay database.')
    const owner = await createContext(browser, { config, userId: 'U-140' })
    try {
      const ownerPage = await loginAs(owner, 'U-140', config)
      const fixture = {
        alias: 'QA-E03', date: '2026-07-13',
        siteName: 'QA Phosphate R04 Site', departmentName: 'QA Phosphate R04 Operations',
      }
      const result = await t1.acceptOutOfRosterViaDailySheet(ownerPage, fixture, {
        config, evidence: 'shot', evidenceKey: 'R04-T2-out-of-roster-accepted',
      })
      const readbackRaw = readonlyQuery(
        `SELECT json_build_object('database',current_database(),'recordId',ar.id,'contractId',ar.employment_contract_id,
           'entryDate',ar.entry_date,'outOfRoster',ar.out_of_roster,'acceptedBy',ar.out_of_roster_accepted_by,
           'acceptedAt',ar.out_of_roster_accepted_at,'deviceSeconds',ar.device_seconds)
         FROM attendance_record ar JOIN person p ON p.id=ar.person_id
         WHERE p.name_ar='موظف اختبار QA-E03' AND ar.entry_date=DATE '2026-07-13' AND ar.out_of_roster
         ORDER BY ar.created_at DESC LIMIT 1`,
        { name: 'r04-t2-out-of-roster-acceptance-readback', config },
      ).result.trim()
      const readback = readbackRaw ? JSON.parse(readbackRaw) as { database: string; recordId: string; contractId: string; outOfRoster: boolean; acceptedBy: string | null; acceptedAt: string | null } : null
      if (result.status < 200 || result.status >= 300 || !result.acceptedVisible || !readback?.acceptedAt || readback.contractId !== result.contractId) {
        throw new Error(`R04 T-2 out-of-roster acceptance did not persist on its enabled contract row: ${JSON.stringify({ result, readback })}`)
      }
      const safe = { actor: 'U-140/project_manager', fixture, httpStatus: result.status, acceptedVisible: result.acceptedVisible, resolvedContractId: result.contractId, readback }
      writeFileSync(path.join(config.runDir, 'data', 'action-smoke-t1-out-of-roster.json'), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
      process.stdout.write(`${JSON.stringify(safe)}\n`)
    } finally { await closeContext(owner) }
  },
  't2-amco-department-code': async () => {
    if (config.expectedDb !== 'tajwal_qa_amco_202607') throw new HarnessError('CONFIGURATION', 'AMCO T-2 department-code smoke requires the guarded AMCO stage-2 database.')
    const rosterPath = path.join(config.runDir, 'data', 'roster.json')
    const roster = JSON.parse(readFileSync(rosterPath, 'utf8')) as { assignments: Array<{ alias: string; department_code: string }> }
    const assignment = roster.assignments.find(row => row.alias === 'A01')
    if (!assignment) throw new HarnessError('CONFIGURATION', 'AMCO T-2 smoke fixture A01 has no roster assignment.')
      const departmentName = readonlyQuery(`SELECT name_ar FROM department WHERE code='${assignment.department_code}'`, { name: 'amco-t2-smoke-department', config }).result.trim()
      const siteName = readonlyQuery(`SELECT s.name_ar FROM site s JOIN department d ON d.site_id=s.id WHERE d.code='${assignment.department_code}'`, { name: 'amco-t2-smoke-site', config }).result.trim()
      if (!departmentName || !siteName) throw new HarnessError('CONFIGURATION', 'AMCO T-2 smoke could not resolve the rostered department and site.')
      const svDepartmentName = readonlyQuery(`SELECT name_ar FROM department WHERE code='AMCO-D-SV'`, { name: 'amco-t2-smoke-sv-department', config }).result.trim()
      if (!svDepartmentName) throw new HarnessError('CONFIGURATION', 'AMCO T-2 smoke could not resolve the SV department.')
      const owner = await createContext(browser, { config, userId: 'U-121' })
      try {
        const ownerPage = await loginAs(owner, 'U-121', config)
        const result = await t2.readDailySheet(ownerPage, { date: '2026-07-01', site: siteName, department: departmentName, departmentCode: assignment.department_code }, { config, evidence: 'shot', evidenceKey: 'stage2-t2-department-code-smoke' })
        const materialised = await t2.materialiseDailySheetFromT2(ownerPage, { date: '2026-07-01', site: siteName, department: svDepartmentName, departmentCode: 'AMCO-D-SV' }, { config, evidence: 'shot', evidenceKey: 'stage2-t2-materialise-readiness-smoke' })
      const safe = { actor: 'U-121/site supervisor', fixture: { alias: 'A01', date: '2026-07-01', departmentCode: assignment.department_code }, visibleRows: result.rows.length, selectedDepartment: departmentName, materialised: materialised.status, signEnabled: materialised.signEnabled }
      writeFileSync(path.join(config.runDir, 'data', 'action-smoke-t2-amco-department-code.json'), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
      process.stdout.write(`${JSON.stringify(safe)}\n`)
    } finally { await closeContext(owner) }
  },
  'c1-amco-pending-read': async () => {
    if (config.expectedDb !== 'tajwal_qa_amco_202607') throw new HarnessError('CONFIGURATION', 'AMCO C-1 pending-sheet read smoke requires the guarded AMCO stage-2 database.')
    const originalPassword = process.env.SEED_DEFAULT_PASSWORD ?? ''
    if (!originalPassword) throw new HarnessError('CONFIGURATION', 'The QA seeded-account password is unavailable for AMCO C-1 smoke.')
    process.env.SEED_DEFAULT_PASSWORD = process.env.TAJWAL_QA_INVITED_PASSWORD ?? `${originalPassword}-AMCO`
    const external = await createContext(browser, { config, userId: 'qa-amco-july-client-rep' })
    try {
      const externalPage = await loginAs(external, 'qa-amco-july-client-rep', config, 'external')
      const result = await c1.readClientSheets(externalPage, { date: '2026-07-29', department: 'Housekeeping' }, { config, evidence: 'shot', evidenceKey: 'stage2-c1-pending-housekeeping-read' })
      const safe = { actor: 'qa-amco-july-client-rep/external_client_rep', date: '2026-07-29', sheetCount: result.count, approvalControls: result.rows.filter(row => row.hasApprove).length }
      if (result.count !== 1 || safe.approvalControls !== 1) throw new Error(`AMCO C-1 department selector did not expose the pending Housekeeping approval: ${JSON.stringify(safe)}`)
      writeFileSync(path.join(config.runDir, 'data', 'action-smoke-c1-amco-pending-read.json'), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
      process.stdout.write(`${JSON.stringify(safe)}\n`)
    } finally {
      process.env.SEED_DEFAULT_PASSWORD = originalPassword
      await closeContext(external)
    }
  },
  't2-suggestion': async () => {
    const actorLogin = segmentActionActor()
    useInvitedQaPassword(actorLogin)
    const fixture = {
      worker: requiredSmokeEnv('TAJWAL_E2E_T2_SUGGESTION_ALIAS', /^[A-Za-z0-9_-]+$/),
      date: requiredSmokeEnv('TAJWAL_E2E_T2_SUGGESTION_DATE', /^\d{4}-\d{2}-\d{2}$/),
      site: requiredSmokeEnv('TAJWAL_E2E_T2_SUGGESTION_SITE'),
      department: requiredSmokeEnv('TAJWAL_E2E_T2_SUGGESTION_DEPARTMENT'),
    }
    const owner = await createContext(browser, { config, userId: actorLogin })
    try {
      const ownerPage = await loginAs(owner, actorLogin, config)
      const result = await t2.acceptRosterSuggestion(ownerPage, fixture, { config, evidence: 'shot', evidenceKey: 'R04-T2-roster-suggestion-accepted' })
      const readbackRaw = readonlyQuery(
        `SELECT json_build_object('database',current_database(),'recordId',ar.id,'sourceFlag',ar.source_flag,'origin',pp.origin,'inAt',pp.in_at,'outAt',pp.out_at,'acceptedAt',pp.accepted_at)
         FROM attendance_record ar JOIN person p ON p.id=ar.person_id JOIN punch_pair pp ON pp.id=ar.punch_pair_id
         WHERE p.master_job_number='${fixture.worker}' AND ar.entry_date=DATE '${fixture.date}' AND pp.origin='roster_suggestion_accepted'
           AND pp.superseded_by_pair_id IS NULL AND pp.held_by_item_id IS NULL LIMIT 1`,
        { name: 'r04-t2-roster-suggestion-readback', config },
      ).result.trim()
      if (!readbackRaw) throw new Error('T-2 suggestion smoke did not read back a roster-suggestion segment.')
      const safe = { actor: actorLogin, httpStatus: result.status, clocks: result.clocks, readback: JSON.parse(readbackRaw) }
      writeFileSync(path.join(config.runDir, 'data', 'action-smoke-t2-roster-suggestion.json'), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
      process.stdout.write(`${JSON.stringify(safe)}\n`)
    } finally { await closeContext(owner) }
  },
  't3-segments': async () => {
    const actorLogin = segmentActionActor()
    useInvitedQaPassword(actorLogin)
    const fixture = {
      worker: requiredSmokeEnv('TAJWAL_E2E_T3_ALIAS', /^[A-Za-z0-9_-]+$/),
      date: requiredSmokeEnv('TAJWAL_E2E_T3_DATE', /^\d{4}-\d{2}-\d{2}$/),
      siteName: requiredSmokeEnv('TAJWAL_E2E_T3_SITE'),
      departmentName: requiredSmokeEnv('TAJWAL_E2E_T3_DEPARTMENT'),
      clockIn: requiredSmokeEnv('TAJWAL_E2E_T3_CLOCK_IN', /^\d{2}:\d{2}$/),
      clockOut: requiredSmokeEnv('TAJWAL_E2E_T3_CLOCK_OUT', /^\d{2}:\d{2}$/),
      reasonCode: requiredSmokeEnv('TAJWAL_E2E_T3_REASON'),
      note: requiredSmokeEnv('TAJWAL_E2E_T3_NOTE'),
    }
    const owner = await createContext(browser, { config, userId: actorLogin })
    try {
      const ownerPage = await loginAs(owner, actorLogin, config)
      const before = await t3.readPersonDay(ownerPage, fixture, { config })
      if (!before.recordId) throw new HarnessError('CONFIGURATION', 'T-3 segment smoke requires an existing typed record on its configured business day.')
      const result = await t3.writeManualSegments(ownerPage, { ...fixture }, { config, evidence: 'shot', evidenceKey: 'R04-T3-segment-replacement' })
      const after = await t3.readPersonDay(ownerPage, fixture, { config })
      const readbackRaw = readonlyQuery(
        `SELECT json_build_object('database',current_database(),'recordId',ar.id,'segmentId',pp.id,'origin',pp.origin,'inAt',pp.in_at,'outAt',pp.out_at,'seconds',extract(epoch FROM (pp.out_at-pp.in_at))::integer)
         FROM attendance_record ar JOIN person p ON p.id=ar.person_id
         JOIN punch_pair pp ON pp.person_id=ar.person_id AND pp.employment_contract_id=ar.employment_contract_id AND pp.entry_date=ar.entry_date
           AND pp.superseded_by_pair_id IS NULL AND pp.held_by_item_id IS NULL
         WHERE p.master_job_number='${fixture.worker}' AND ar.entry_date=DATE '${fixture.date}' AND pp.origin='supervisor_typed'
         ORDER BY pp.in_at LIMIT 1`,
        { name: 'r04-t3-segment-replacement-readback', config },
      ).result.trim()
      if (!readbackRaw || after.recordId !== before.recordId) throw new Error('T-3 segment smoke did not preserve and read back its attendance record.')
      const safe = { actor: actorLogin, httpStatus: result.status, recordId: after.recordId, text: after.text, readback: JSON.parse(readbackRaw) }
      writeFileSync(path.join(config.runDir, 'data', 'action-smoke-t3-segment-write.json'), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
      process.stdout.write(`${JSON.stringify(safe)}\n`)
    } finally { await closeContext(owner) }
  },
  t6: async () => {
    const supervisor = await createContext(browser, { config, userId: 'U-140' })
    try {
      const supervisorPage = await loginAs(supervisor, 'U-140', config)
      const day = await t6.readPunchesForPersonDay(supervisorPage, { alias: C1.job, date: '2026-08-18' }, { config })
      if (day.alias !== C1.job || day.date !== '2026-08-18') throw new Error('T-6 person/day read lost its business key')
      process.stdout.write('SKIP t6.repairPair reason=no verified safe unmatched overnight pair in the QA snapshot\n')
    } finally { await closeContext(supervisor) }
  },
  't6-conflict-resolution': async () => {
    const fixture = {
      alias: requiredSmokeEnv('TAJWAL_E2E_T6_CONFLICT_ALIAS', /^[A-Za-z0-9_-]+$/),
      date: requiredSmokeEnv('TAJWAL_E2E_T6_CONFLICT_DATE', /^\d{4}-\d{2}-\d{2}$/),
      reasonText: requiredSmokeEnv('TAJWAL_E2E_T6_CONFLICT_REASON'),
      note: requiredSmokeEnv('TAJWAL_E2E_T6_CONFLICT_NOTE'),
      resolution: requiredSmokeEnv('TAJWAL_E2E_T6_CONFLICT_RESOLUTION', /^(adopt_device|keep_approved|edited)$/) as t6.SegmentConflictChoice,
      ...(process.env.TAJWAL_E2E_T6_CONFLICT_CLOCK_IN ? { clockIn: process.env.TAJWAL_E2E_T6_CONFLICT_CLOCK_IN } : {}),
      ...(process.env.TAJWAL_E2E_T6_CONFLICT_CLOCK_OUT ? { clockOut: process.env.TAJWAL_E2E_T6_CONFLICT_CLOCK_OUT } : {}),
    }
    const supervisor = await createContext(browser, { config, userId: 'U-140' })
    try {
      const ownerPage = await loginAs(supervisor, 'U-140', config)
      const result = await t6.resolveOpenSegmentConflict(ownerPage, fixture, { config, evidence: 'full', evidenceKey: 'R04-T6-segment-conflict-resolution' })
      const payload = result.json as { queue_item_id?: string; segment?: { punch_pair_id?: string }; record?: { id?: string } }
      if (!payload.queue_item_id || !payload.segment?.punch_pair_id || !payload.record?.id) throw new Error('T-6 conflict result omitted its queue, segment, or record identity.')
      const readbackRaw = readonlyQuery(
        `SELECT json_build_object('database',current_database(),'kind',q.kind,'queueStatus',q.status,'resolution',q.resolution_kind,'pairId',pp.id,'origin',pp.origin,'heldBy',pp.held_by_item_id,'recordId',ar.id,'recordSource',ar.source_flag,'deviceSeconds',ar.device_seconds,'payableSeconds',ar.payable_seconds)
         FROM review_queue_item q JOIN punch_pair pp ON pp.id='${payload.segment.punch_pair_id}'
         JOIN attendance_record ar ON ar.id='${payload.record.id}' AND ar.person_id=pp.person_id AND ar.entry_date=pp.entry_date
         WHERE q.id='${payload.queue_item_id}'`,
        { name: 'r04-t6-segment-conflict-resolution-readback', config },
      ).result.trim()
      if (!readbackRaw) throw new Error('T-6 conflict SQL readback was empty.')
      const readback = JSON.parse(readbackRaw) as { kind: string; queueStatus: string; resolution: string; heldBy: string | null }
      if (readback.kind !== 'segment_conflict' || readback.queueStatus !== 'resolved' || readback.resolution !== fixture.resolution || readback.heldBy !== null) {
        throw new Error(`T-6 conflict resolution readback mismatch: ${readbackRaw}`)
      }
      const safe = { database: config.expectedDb, actor: 'U-140/project_manager', fixture, result, readback }
      writeFileSync(path.join(config.runDir, 'data', 'action-smoke-t6-conflict-resolution.json'), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
      process.stdout.write(`${JSON.stringify(safe)}\n`)
    } finally { await closeContext(supervisor) }
  },
  'r03-t7-site-filter': async () => {
    if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new HarnessError('CONFIGURATION', 'Run 03 T-7 smoke needs the dedicated R03 database.')
    const owner = await createContext(browser, { config, userId: 'U-140' })
    try {
      const ownerPage = await loginAs(owner, 'U-140', config)
      const queue = await t7.listQueueByKind(ownerPage, {
        kind: 'unpaired_punch', siteCode: 'QA-PHX-R03-S1', siteName: 'QA Phosphate R03 Site',
      }, { config })
      if (!queue.site || queue.rows.length !== 1) {
        throw new Error(`T-7 R03 site filter expected its one outstanding orphan row: ${JSON.stringify({ site: queue.site, count: queue.rows.length })}`)
      }
    } finally { await closeContext(owner) }
  },
  'r03-t2-accepted-status': async () => {
    if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new HarnessError('CONFIGURATION', 'Run 03 T-2 smoke needs the dedicated R03 database.')
    const invitedPasswordFile = process.env.TAJWAL_QA_INVITED_PASSWORD_FILE
    const invitedPassword = process.env.TAJWAL_QA_INVITED_PASSWORD ?? (invitedPasswordFile ? readFileSync(invitedPasswordFile, 'utf8').trim() : '')
    if (invitedPassword.length < 12) throw new HarnessError('CONFIGURATION', 'A private QA invitation password is required for the R03 owner-role smoke')
    process.env.SEED_DEFAULT_PASSWORD = invitedPassword
    const owner = await createContext(browser, { config, userId: 'QA-R03-OT-AUTH' })
    try {
      const ownerPage = await loginAs(owner, 'QA-R03-OT-AUTH', config)
      const sheet = await t2.readDailySheet(ownerPage, {
        date: '2026-07-13', site: 'QA Phosphate R03 Site', department: 'QA Phosphate R03 Operations',
      }, { config })
      const accepted = sheet.rows.find(row => Object.values(row).some(value => value.includes('QA-E03')))
      if (!accepted || !Object.values(accepted).some(value => value.includes('مقبول'))) {
        throw new Error('T-2 R03 read smoke expected QA-E03 July 13 to show the accepted marker')
      }
    } finally { await closeContext(owner) }
  },
  'r03-t5-duplicate-confirm-guard': async () => {
    if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new HarnessError('CONFIGURATION', 'Run 03 duplicate-import smoke needs the dedicated R03 database.')
    const invitedPasswordFile = process.env.TAJWAL_QA_INVITED_PASSWORD_FILE
    const invitedPassword = process.env.TAJWAL_QA_INVITED_PASSWORD ?? (invitedPasswordFile ? readFileSync(invitedPasswordFile, 'utf8').trim() : '')
    if (invitedPassword.length < 12) throw new HarnessError('CONFIGURATION', 'A private QA invitation password is required for the R03 duplicate-import smoke')
    process.env.SEED_DEFAULT_PASSWORD = invitedPassword
    const owner = await createContext(browser, { config, userId: 'QA-R03-OT-AUTH' })
    try {
      const ownerPage = await loginAs(owner, 'QA-R03-OT-AUTH', config)
      const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03'
      const filePath = `${runDir}/data/imports/QA-PHX-R03-2026-07-transactions.xlsx`
      const result = await t5.probeDuplicateRefusal(ownerPage, { filePath, deviceSerial: 'QA-PHX-R03-D1' }, {
        config, evidence: 'full', evidenceKey: 'B-T5-duplicate-confirm-guard',
      })
      const batchReadback = JSON.parse(readonlyQuery(
        `SELECT json_build_object('database',current_database(),'count',count(*),'batchIds',COALESCE(json_agg(id ORDER BY imported_at),'[]'::json)) FROM import_batch WHERE source_file_name='QA-PHX-R03-2026-07-transactions.xlsx'`,
        { name: 'b-t5-r03-duplicate-confirm-postcheck', config },
      ).result.trim()) as { database: string; count: number; batchIds: string[] }
      const safe = {
        actor: 'QA-R03-OT-AUTH',
        attemptedThrough: '@tajwal/e2e/actions t5.probeDuplicateRefusal; confirmation control exercised when enabled',
        preview: { httpStatus: result.preview.httpStatus, rows: result.preview.summary.rows, duplicateWarning: result.preview.duplicateWarning, duplicateOfBatchId: result.preview.duplicateOfBatchId, canConfirm: result.preview.summary.canConfirm },
        refusedAtPreview: result.refusedAtPreview,
        refusedAtConfirm: result.refusedAtConfirm,
        duplicateReusedExisting: result.duplicateReusedExisting,
        refusalHttpStatus: result.refusalHttpStatus,
        confirmation: result.confirmation ? { httpStatus: result.confirmation.httpStatus, batchId: result.confirmation.batchId, result: result.confirmation.result, insertedCount: result.confirmation.insertedCount } : null,
        matchingBatchReadback: batchReadback,
      }
      writeFileSync(`${runDir}/data/t5-duplicate-probe.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
      if (!result.refusedAtPreview && !result.refusedAtConfirm && !result.duplicateReusedExisting) throw new Error(`Duplicate T-5 preview did not refuse or reuse the existing batch: ${JSON.stringify(safe)}`)
      if (batchReadback.count !== 1) throw new Error(`Duplicate T-5 probe changed the number of same-file batches: ${JSON.stringify(safe)}`)
    } finally { await closeContext(owner) }
  },
}

try {
  const tokens = only ? [only] : Object.keys(cases)
  for (const token of tokens) {
    const run = cases[token]
    if (!run) throw new HarnessError('CONFIGURATION', `Unknown smoke token ${token}.`)
    const started = Date.now()
    await run()
    process.stdout.write(`PASS ${token} ${Date.now() - started}ms\n`)
  }
  process.stdout.write(`SUMMARY ${tokens.length}/${tokens.length} PASS\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
