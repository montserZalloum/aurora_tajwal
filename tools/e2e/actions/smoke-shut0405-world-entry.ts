import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a5, e3, e7, p6, p9 } from './index.js'
import { loginAs } from '../auth.js'
import { closeContext, createContext, launchBrowser } from '../browser.js'
import { assertGuardedDatabase, loadConfig } from '../config.js'
import { HarnessError, ProductError } from '../errors.js'
import { readonlyQuery } from '../sql.js'

const EXPECTED_DB = 'tajwal_qa_shut0405_202605_snap_smoke_world'
const SITE = 'العطارات — شت داون 2026'
const DEPARTMENT = 'Shutdown'
const ALIAS = 'SMOKE-S001'
const DISPLAY_NAME = `موظف اختبار ${ALIAS}`
const CYCLE_START = '2026-04-13'
const START = '2026-04-27'
type AdvanceBody = { id?: string; status?: string; requested_amount?: string; approved_amount?: string; voucher_no?: string }
function advanceBody(value: unknown): AdvanceBody {
  const response = value as { advance?: AdvanceBody } & AdvanceBody
  return response.advance ?? response
}

export async function runShut0405WorldEntrySmoke(): Promise<void> {
  const config = loadConfig()
  assertGuardedDatabase(config)
  if (config.expectedDb !== EXPECTED_DB || config.apiPort !== 3650 || config.appPort !== 4823) {
    throw new HarnessError('CONFIGURATION', 'SHUT0405 world-action smoke requires the disposable org clone and ports 3650/4823.')
  }
  const cycleFile = path.join(config.runDir, 'data', 'stage1a-p9-cycle.json')
  const cycleReadback = JSON.parse(readFileSync(cycleFile, 'utf8')) as { cycle?: { id?: string } }
  const cycleId = cycleReadback.cycle?.id
  if (!cycleId) throw new HarnessError('CONFIGURATION', 'SHUT0405 P-9 smoke needs the retained stage1a cycle id.')

  const browser = await launchBrowser(config)
  const supervisorContext = await createContext(browser, { config, userId: 'QA-SHUT0405-SUPERVISOR' })
  const hrContext = await createContext(browser, { config, userId: 'QA-SHUT0405-HR' })
  const payrollContext = await createContext(browser, { config, userId: 'QA-SHUT0405-PAYROLL' })
  const pmContext = await createContext(browser, { config, userId: 'QA-SHUT0405-PM' })
  let sourceKeyRefusal: Record<string, unknown> | null = null
  let participantResult: unknown
  let advanceResult: Record<string, unknown> = {}
  try {
    const supervisor = await loginAs(supervisorContext, 'QA-SHUT0405-SUPERVISOR', config)
    const hr = await loginAs(hrContext, 'QA-SHUT0405-HR', config)
    const payroll = await loginAs(payrollContext, 'QA-SHUT0405-PAYROLL', config)
    const pm = await loginAs(pmContext, 'QA-SHUT0405-PM', config)

    const escapedDisplayName = DISPLAY_NAME.replaceAll("'", "''")
    const existingTitleCount = Number(readonlyQuery(
      "SELECT count(*) FROM job_title WHERE name_ar='SHUT-UI action smoke' AND archived_at IS NULL",
      { name: 'shut0405-smoke-existing-title', config },
    ).result.trim())
    let titleStatus: number | 'existing' = 'existing'
    if (!existingTitleCount) {
      const title = await a5.createJobTitle(hr, { nameAr: 'SHUT-UI action smoke', nameEn: 'SHUT-UI action smoke', billing: false }, { config })
      if (title.status < 200 || title.status >= 300) throw new Error(`A-5 smoke title create returned HTTP ${title.status}.`)
      titleStatus = title.status
    }

    const existingPersonRaw = readonlyQuery(
      `SELECT json_build_object('personId',id,'masterJobNumber',master_job_number)::text FROM person WHERE name_ar='${escapedDisplayName}' AND status <> 'draft' AND archived_at IS NULL ORDER BY created_at DESC LIMIT 1`,
      { name: 'shut0405-smoke-existing-person', config },
    ).result.trim()
    let personResult: Record<string, unknown>
    let person: { personId: string; masterJobNumber: string }
    if (existingPersonRaw) {
      person = JSON.parse(existingPersonRaw) as { personId: string; masterJobNumber: string }
      personResult = { status: 'existing', personId: person.personId, masterJobNumber: person.masterJobNumber }
    } else {
      const draft = await e7.createDraft(supervisor, { alias: ALIAS, nameAr: DISPLAY_NAME, site: SITE, hireDate: START }, { config })
      const submitted = await e7.submit(supervisor, { draftId: draft.id, alias: ALIAS, nameAr: DISPLAY_NAME }, { config })
      if (submitted.status < 200 || submitted.status >= 300) throw new Error(`E-7 smoke submit returned HTTP ${submitted.status}.`)
      const approved = await e7.approve(hr, { draftId: draft.id, alias: ALIAS }, { config })
      const approvedBody = approved.json as { personId?: string; masterJobNumber?: string }
      if (approved.status < 200 || approved.status >= 300 || !approvedBody.personId || !approvedBody.masterJobNumber) {
        throw new Error(`E-7 smoke approval did not return a person/job number: ${JSON.stringify(approved.json)}`)
      }
      person = { personId: approvedBody.personId, masterJobNumber: approvedBody.masterJobNumber }
      personResult = { status: approved.status, personId: person.personId, masterJobNumber: person.masterJobNumber }
    }

    const existingContractRaw = readonlyQuery(
      `SELECT json_build_object('id',id)::text FROM employment_contract WHERE person_id='${person.personId.replaceAll("'", "''")}' AND effective_from=DATE '${START}' ORDER BY created_at DESC LIMIT 1`,
      { name: 'shut0405-smoke-existing-contract', config },
    ).result.trim()
    let contractId: string
    if (existingContractRaw) {
      contractId = (JSON.parse(existingContractRaw) as { id: string }).id
    } else {
      const contract = await e3.createContract(hr, {
      person: person.masterJobNumber,
      personId: person.personId,
      site: SITE,
      department: DEPARTMENT,
      jobTitle: 'SHUT-UI action smoke',
      attendanceType: 'يوميات',
      payRate: '17',
      effectiveFrom: START,
      effectiveTo: '2026-05-17',
      isPrimary: true,
      }, { config })
      if (contract.status < 200 || contract.status >= 300) throw new Error(`E-3 smoke contract returned HTTP ${contract.status}.`)
      const contractBody = contract.json as { id?: string; contract?: { id?: string } }
      contractId = contractBody.contract?.id ?? contractBody.id ?? ''
      if (!contractId) throw new Error(`E-3 smoke response omitted contract id: ${JSON.stringify(contract.json)}`)
    }

    try {
      await p9.addParticipant(payroll, {
        cycleId, personId: person.personId, employmentContractId: contractId,
        routing: 'direct', personalDailyRate: '17', contractAsOf: START, cycleStart: CYCLE_START,
        rateSourceDocumentKey: 'المباشرات row 2',
      }, { config })
      throw new Error('P-9 accepted a non-stored source-document key; expected a stored-object refusal.')
    } catch (error) {
      if (!(error instanceof ProductError) || error.status !== 422) throw error
      sourceKeyRefusal = { classification: 'product', status: error.status, message: error.message, payload: error.payload }
    }

    await payroll.reload()
    participantResult = await p9.addParticipant(payroll, {
      cycleId, personId: person.personId, employmentContractId: contractId,
      routing: 'direct', personalDailyRate: '17', contractAsOf: START, cycleStart: CYCLE_START,
      rateSourceDocumentKey: null,
    }, { config, evidence: 'shot', evidenceKey: 'shut0405-p9-participant-action-smoke' })
    const cycleStartAfterPopulation = await payroll.getByTestId('p9-start').inputValue()
    if (cycleStartAfterPopulation !== CYCLE_START) {
      throw new Error(`P-9 participant contract lookup did not restore the unsaved cycle-start field: ${cycleStartAfterPopulation}`)
    }

    await p6.openRequestWindow(hr, {
      scope: 'all', opensAt: '2026-10-15T00:00', closesAt: '2026-10-17T00:00',
    }, { config })
    const request = await p6.requestAdvance(hr, {
      person: DISPLAY_NAME, amount: '10', issueDate: START, firstDuePeriod: '2026-05', instalmentCount: 1,
    }, { config, evidence: 'shot', evidenceKey: 'shut0405-p6-request-action-smoke' })
    const requestBody = advanceBody(request.json)
    if (!requestBody.id) throw new Error(`P-6 smoke request returned no id: ${JSON.stringify(request.json)}`)
    advanceResult.request = { id: requestBody.id, status: requestBody.status, amount: requestBody.requested_amount }

    const reviewed = await p6.reviewAdvance(payroll, { id: requestBody.id, approvedAmount: '10' }, { config })
    const reviewBody = advanceBody(reviewed.json)
    const approvedAdvance = await p6.approveAdvance(pm, { id: requestBody.id }, { config })
    const approvedAdvanceBody = advanceBody(approvedAdvance.json)
    const voucherNo = 'QA-SHUT0405-SMOKE-ADV'
    const vouchered = await p6.voucherAdvance(payroll, { id: requestBody.id, voucherNo }, { config })
    const disbursed = await p6.disburseAdvance(payroll, { id: requestBody.id }, { config })
    const installments = await p6.readInstallments(payroll, { id: requestBody.id }, { config })
    const installmentText = installments.rows.map(row => row.text).join(' ')
    if (!installmentText.includes('2026-05') || !installmentText.includes('10.00')) {
      throw new Error(`P-6 smoke installment did not show the May 2026 full recovery: ${installmentText}`)
    }
    advanceResult = {
      ...advanceResult,
      reviewStatus: reviewBody.status,
      approvalStatus: approvedAdvanceBody.status,
      voucher: { voucherNo, label: 'synthetic QA marker; no external voucher asserted' },
      voucherStatus: advanceBody(vouchered.json).status,
      disbursementStatus: advanceBody(disbursed.json).status,
      installments,
    }

    const output = {
      result: 'PASS', database: EXPECTED_DB,
      actions: ['p9.addParticipant', 'p6.openRequestWindow', 'p6.requestAdvance', 'p6.reviewAdvance', 'p6.approveAdvance', 'p6.voucherAdvance', 'p6.disburseAdvance', 'p6.readInstallments'],
      actorRoles: { onboarding: 'QA-SHUT0405-SUPERVISOR → QA-SHUT0405-HR', jobTitleContractAndParticipant: 'QA-SHUT0405-HR / entity-scoped owning role', advanceRequest: 'QA-SHUT0405-HR', advanceReview: 'QA-SHUT0405-PAYROLL', advanceApproval: 'QA-SHUT0405-PM', voucherAndDisbursement: 'QA-SHUT0405-PAYROLL' },
      titleStatus,
      personResult,
      sourceKeyRefusal,
      participantResult,
      participantContractLookup: { contractAsOf: START, restoredCycleStart: cycleStartAfterPopulation },
      advanceResult,
    }
    mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
    writeFileSync(path.join(config.runDir, 'data', 'shut0405-world-action-smoke.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
    process.stdout.write(`PASS SHUT0405 P-9 participant and P-6 advance action smoke ${JSON.stringify({ database: EXPECTED_DB, sourceKeyRefusal: true, installmentRows: installments.rows.length })}\n`)
  } finally {
    await closeContext(pmContext)
    await closeContext(payrollContext)
    await closeContext(hrContext)
    await closeContext(supervisorContext)
    await browser.close()
  }
}
