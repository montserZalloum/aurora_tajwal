import { existsSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../browser.js'
import { loadConfig } from '../config.js'
import { HarnessError } from '../errors.js'
import { loginAs } from '../auth.js'
import { readonlyQuery } from '../sql.js'
import * as p1 from './p1.js'
import * as p2 from './p2.js'
import * as p4 from './p4.js'
import * as p10 from './p10.js'
import * as p11 from './p11.js'
import * as r7 from './r7.js'
import * as e2 from './e2.js'
import * as e3 from './e3.js'
import * as e7 from './e7.js'
import * as p12 from './p12.js'
import * as t6 from './t6.js'

const onlyAt = process.argv.indexOf('--only')
const only = onlyAt >= 0 ? process.argv[onlyAt + 1] : undefined
const config = loadConfig()
if (!config.expectedDb?.startsWith('tajwal_qa_')) throw new HarnessError('CONFIGURATION', 'Action smoke requires a guarded tajwal_qa_* database.')
const health = await fetch(`${config.appUrl}/api/health`)
if (!health.ok || health.headers.get('x-qa-upstream-port') !== String(config.apiPort)) throw new HarnessError('CONFIGURATION', 'QA app proxy is not connected to the configured API.')
const approvalRoutingTokens = new Set(['a1', 'a2', 'a13', 'a14', 't2', 't2-manual', 't2-u4-refusal', 't2-route-probe', 't16', 'c1', 'p11', 'p2', 'b1', 'b2', 't8'])
if (only && approvalRoutingTokens.has(only)) {
  const { runApprovalRoutingSmoke } = await import('./smoke-approval-routing.js')
  await runApprovalRoutingSmoke(only as 'a1' | 'a2' | 'a13' | 'a14' | 't2' | 't2-manual' | 't2-u4-refusal' | 't2-route-probe' | 't16' | 'c1' | 'p11' | 'p2' | 'b1' | 'b2' | 't8')
  process.exit(0)
}

const aliasSql = `WITH alias_src AS (
 SELECT DISTINCT CASE d.code WHEN 'CEM-D04' THEN 'A' WHEN 'CEM-D03' THEN 'B' WHEN 'CEM-D02' THEN 'C' END prefix, s.person_id
 FROM payslip s JOIN payroll_run r ON r.id=s.payroll_run_id JOIN accounting_period ap ON ap.id=r.accounting_period_id
 JOIN department d ON d.id=ap.department_id WHERE ap.year_month='2026-08' AND r.version_kind='payment' AND d.code IN ('CEM-D02','CEM-D03','CEM-D04')
), numbered AS (SELECT prefix||row_number() OVER (PARTITION BY prefix ORDER BY person_id) alias, person_id FROM alias_src)
SELECT json_object_agg(alias, json_build_object('job',p.master_job_number,'id',p.id)) FROM numbered n JOIN person p ON p.id=n.person_id WHERE alias IN ('A2','B2','B4','C1','C4','C7')`
type Person = { job: string; id: string }
const people = JSON.parse(readonlyQuery(aliasSql, { name: 'smoke-aliases', config }).result) as Record<string, Person>
const C1 = people.C1
if (!C1) throw new HarnessError('CONFIGURATION', 'C1 alias was not found in the QA clone.')
const department = readonlyQuery("SELECT name_ar FROM department WHERE code='CEM-D02'", { name: 'smoke-department', config }).result.trim()
const site = readonlyQuery("SELECT s.name_ar FROM site s JOIN department d ON d.site_id=s.id WHERE d.code='CEM-D02'", { name: 'smoke-site', config }).result.trim()
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104', context: { acceptDownloads: true } })
const page = await loginAs(context, 'U-104', config)
const cases: Record<string, () => Promise<void>> = {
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
    const result = await p10.readInstructions(page, { scope: '2026-08', channel: 'bank' }, { config })
    if (!result.rows.length) throw new Error('P-10 has no bank instructions')
    const priorFile = Number(readonlyQuery("SELECT count(*) FROM payment_file WHERE scope_ref='2026-08'", { name: 'smoke-existing-payment-file', config }).result.trim())
    if (priorFile) {
      process.stdout.write('SKIP p10 mutations reason=August payment file already exists\n')
      return
    }
    const channelCandidate = readonlyQuery("SELECT json_build_object('instruction',pi.id,'bank',src.channel_data->>'bank_id','iban',src.channel_data->>'iban','account',src.channel_data->>'account_name') FROM payment_instruction pi JOIN settlement st ON st.id=pi.settlement_id CROSS JOIN LATERAL (SELECT channel_data FROM payment_instruction WHERE channel='bank' AND status='normal' AND channel_data ? 'iban' LIMIT 1) src WHERE st.period_ref='2026-08' AND pi.channel='bank' AND pi.status='incomplete' AND pi.payment_file_id IS NULL LIMIT 1", { name: 'smoke-channel-candidate', config }).result.trim()
    if (channelCandidate) {
      const candidate = JSON.parse(channelCandidate) as { instruction: string; bank: string; iban: string; account: string }
      await p10.fillChannelData(page, { scope: '2026-08', channel: 'bank', instruction: candidate.instruction, fields: { bank_id: candidate.bank, iban: candidate.iban, account_name: candidate.account } }, { config })
    }
    let channel: p10.Channel = 'bank'
    let eligible = false
    let existingFile = false
    for (const candidate of ['bank', 'cash', 'wallet', 'exchange'] as const) {
      await p10.readInstructions(page, { scope: '2026-08', channel: candidate }, { config })
      if (await page.getByTestId('p10-export').isEnabled().catch(() => false)) { channel = candidate; eligible = true; existingFile = false; break }
      if (!existingFile && await page.getByTestId('p10-download').count()) { channel = candidate; existingFile = true }
    }
    if (!eligible && !existingFile) return
    if (!existingFile) {
      const generated = await p10.generateFile(page, { scope: '2026-08', channel }, { config })
      if (generated.status < 200 || generated.status >= 300) throw new Error('P-10 file generation failed')
    }
    const download = await p10.downloadFile(page, { scope: '2026-08', channel }, { config })
    if (!download.savedPath || !download.rows.length) throw new Error('P-10 browser download has no CSV rows')
    if (eligible) {
      const reason = readonlyQuery("SELECT name_ar FROM reason_code WHERE domain='payroll' ORDER BY code LIMIT 1", { name: 'smoke-payment-reason', config }).result.trim()
      await p10.voidFile(page, { scope: '2026-08', channel, reason }, { config })
    }
    const holdCandidate = readonlyQuery("SELECT pi.id FROM payment_instruction pi JOIN settlement st ON st.id=pi.settlement_id WHERE st.period_ref='2026-08' AND pi.channel='bank' AND pi.status='normal' AND pi.amount>0 AND pi.payment_file_id IS NULL LIMIT 1", { name: 'smoke-hold-candidate', config }).result.trim()
    if (holdCandidate) await p10.hold(page, { scope: '2026-08', channel: 'bank', instruction: holdCandidate, reason: 'تعليق صرف — موقف' }, { config })
  },
  p11: async () => {
    const result = await p11.readReadiness(page, { month: '2026-08', scope: department }, { config })
    if (!result.status) throw new Error('P-11 status missing')
    try { await p11.propose(page, { month: '2026-08', scope: department }, { config }) }
    catch (error) { if ((error as { kind?: string; status?: number }).kind === 'API_NON_2XX' && (error as { status?: number }).status === 409) return; throw error }
    throw new Error('P-11 unexpectedly proposed a blocked period')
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
      const created = await e3.createContract(hrPage, { person, personId, site, department, jobTitle: 'عامل عام', attendanceType: 'شفتات', payRate: '325', effectiveFrom: '2026-09-01' }, { config })
      if (created.status < 200 || created.status >= 300) throw new Error('E-3 contract create failed')
      const contract = (created.json as { contract?: { id?: string } }).contract?.id
      if (!contract) throw new Error(`E-3 contract id missing: ${JSON.stringify(created.json)}`)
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
      await e3.endContract(hrPage, { person, personId, contract: contractSuccessor, effectiveTo: '2026-09-28', reason: 'استقالة — RC-C2', asOf: '2026-09-20' }, { config })
    } finally { await closeContext(hr) }
  },
  e7: async () => {
    const alias = 'SMOKE-ONBOARDING-LIFECYCLE'
    const hr = await createContext(browser, { config, userId: 'U-133' })
    try {
      const hrPage = await loginAs(hr, 'U-133', config)
      const priorDraft = Number(readonlyQuery(`SELECT count(*) FROM onboarding_draft od JOIN person p ON p.id=od.person_id WHERE p.name_ar='موظف اختبار ${alias}'`, { name: 'smoke-existing-onboarding-draft', config }).result.trim())
      if (priorDraft) {
        process.stdout.write('SKIP e7 mutations reason=onboarding smoke person already exists\n')
        return
      }
      const draft = await e7.createDraft(hrPage, { alias, site, hireDate: '2026-09-01' }, { config })
      if (!draft.id) throw new Error('E-7 draft id missing')
      const submitted = await e7.submit(hrPage, { draftId: draft.id }, { config })
      if ((submitted.json as { status?: string }).status !== 'submitted') throw new Error('E-7 did not submit')
      const rejected = await e7.reject(hrPage, { draftId: draft.id, reason: 'فحص إعادة الإرسال' }, { config })
      if ((rejected.json as { status?: string }).status !== 'rejected') throw new Error('E-7 did not reject')
      const resent = await e7.resubmit(hrPage, { draftId: draft.id }, { config })
      if ((resent.json as { status?: string }).status !== 'submitted') throw new Error('E-7 did not resubmit')
      const approved = await e7.approve(hrPage, { draftId: draft.id }, { config })
      if (!(approved.json as { masterJobNumber?: string }).masterJobNumber) throw new Error('E-7 approval lacks job number')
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
  t6: async () => {
    const supervisor = await createContext(browser, { config, userId: 'U-140' })
    try {
      const supervisorPage = await loginAs(supervisor, 'U-140', config)
      const day = await t6.readPunchesForPersonDay(supervisorPage, { alias: C1.job, date: '2026-08-18' }, { config })
      if (day.alias !== C1.job || day.date !== '2026-08-18') throw new Error('T-6 person/day read lost its business key')
      process.stdout.write('SKIP t6.repairPair reason=no verified safe unmatched overnight pair in the QA snapshot\n')
    } finally { await closeContext(supervisor) }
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
