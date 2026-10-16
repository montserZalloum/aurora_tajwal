import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { c1, e3, p2, p11, p12, t2, t16 } from '../../../../../../tools/e2e/actions/index.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../tools/e2e/errors.js'
import { step } from '../../../../../../tools/e2e/evidence.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfva_maint05_settled') {
  throw new HarnessError('CONFIGURATION', 'G-82 lock refusal requires the guarded Maint May clone used for the primary retest.')
}
const dates = ['2026-05-01', '2026-05-02']
const month = '2026-05'
const site = 'MHD صيانة — العطارات'
const department = 'Maintenance'
const target = { alias: 'N16', jobNumber: '90015' }
const actors = {
  hr: 'QA-MAINT05-HR',
  payroll: 'QA-MAINT05-PAYROLL',
  supervisor: 'QA-MAINT05-SUPERVISOR',
  departmentHead: 'QA-MAINT05-DEPARTMENT-HEAD',
  client: 'QA-MAINT05-CLIENT',
}
const outputDir = path.join(config.runDir, 'data')
const screenshotDir = path.join(config.runDir, 'screenshots')
mkdirSync(outputDir, { recursive: true, mode: 0o700 })
mkdirSync(screenshotDir, { recursive: true, mode: 0o700 })

const browser = await launchBrowser(config)
const contexts: Array<Awaited<ReturnType<typeof createContext>>> = []
const failures: Array<Record<string, unknown>> = []
const routeEvidence: Array<Record<string, unknown>> = []
let payrollOutcomes: Array<Record<string, unknown>> = []
let closeOutcome: Record<string, unknown> | null = null
let settlementOutcome: Record<string, unknown> | null = null
let lockedState = false
let refusalOutcome: Record<string, unknown> | null = null

async function rolePage(userId: string, realm: 'staff' | 'external' = 'staff') {
  const context = await createContext(browser, { config, userId })
  contexts.push(context)
  return { context, page: await loginAs(context, userId, config, realm) }
}

function errorSummary(stage: string, error: unknown): Record<string, unknown> {
  if (error instanceof ProductError) {
    const payload = error.payload && typeof error.payload === 'object' ? error.payload as Record<string, unknown> : {}
    const details = payload.details && typeof payload.details === 'object' ? payload.details as Record<string, unknown> : {}
    const field = Array.isArray(details.fields) ? details.fields[0] as Record<string, unknown> | undefined : undefined
    return { stage, classification: 'product', kind: error.kind, status: error.status ?? null,
      code: payload.code ?? field?.code ?? null, messageAr: payload.message_ar ?? field?.message_ar ?? null }
  }
  return { stage, classification: error instanceof HarnessError ? 'harness' : 'uncertain',
    kind: error instanceof HarnessError ? error.kind : error instanceof Error ? error.name : 'unknown',
    message: error instanceof Error ? error.message : 'Unknown failure.' }
}

let hr: Awaited<ReturnType<typeof rolePage>>['page'] | null = null
try {
  const hrSession = await rolePage(actors.hr)
  const payrollSession = await rolePage(actors.payroll)
  const supervisorSession = await rolePage(actors.supervisor)
  const headSession = await rolePage(actors.departmentHead)
  const clientSession = await rolePage(actors.client, 'external')
  hr = hrSession.page
  const payroll = payrollSession.page
  const supervisor = supervisorSession.page
  const departmentHead = headSession.page
  const client = clientSession.page

  // Recreate a live negative-test row through E-3. The earlier successful G-82 row stays voided.
  try {
    const contracts = (await e3.readContracts(hr, { person: target.jobNumber, asOf: '2026-05-01' }, { config })).contracts.filter((row) => row.id)
    if (contracts.length !== 1) throw new HarnessError('CONFIGURATION', `G-82 lock fixture expected one N16 contract and found ${contracts.length}.`)
    const contractId = contracts[0]!.id
    let rows = (await e3.readAllowances(hr, { person: target.jobNumber, contract: contractId, asOf: '2026-05-01' }, { config })).allowances
    let activePersonal = rows.filter((row) => row.scope.includes('شخصي') && !row.scope.includes('ملغى') && Number(row.amount.replaceAll(',', '')) === 100)
    if (activePersonal.length === 0) {
      await e3.addAllowance(hr, { person: target.jobNumber, contract: contractId, scope: 'personal', amount: '100', validFrom: '2026-05-01',
        reason: 'G-82 QA fixture for settled-run refusal.', note: 'Isolated negative-test row; the prior row remains voided.' }, { config })
      rows = (await e3.readAllowances(hr, { person: target.jobNumber, contract: contractId, asOf: '2026-05-01' }, { config })).allowances
      activePersonal = rows.filter((row) => row.scope.includes('شخصي') && !row.scope.includes('ملغى') && Number(row.amount.replaceAll(',', '')) === 100)
    }
    if (activePersonal.length !== 1) throw new HarnessError('DATABASE_GUARD', 'G-82 lock fixture needs exactly one live personal 100 JOD allowance for N16.')
    const allowanceKey = activePersonal[0]!.id
    await hr.getByTestId('dialog-e3-allowances').screenshot({ path: path.join(screenshotDir, 'g82-settled-active-allowance.png'), animations: 'disabled' })

    // Move the two pre-existing unsigned Maint sheets through the normal approval chain.
    const beforeApproval = await p11.readReadiness(payroll, { month, scope: department }, { config })
    for (const date of dates) {
      if (beforeApproval.approvalBlockers.some((item) => item.entryDate === date && item.state === 'unsigned')) {
        const sent = await t2.signAndSend(supervisor, { date, site, department, route: 'final' }, { config, evidence: 'full' })
        routeEvidence.push({ date, stage: 'site_supervisor_signed', status: sent.status })
      }
    }
    for (const date of dates) {
      const pending = await t16.readInbox(departmentHead, { from: date, to: date, department }, { config })
      if (pending.pendingCount > 0) {
        const approved = await t16.approve(departmentHead, { date, site, department, route: 'final' }, { config })
        routeEvidence.push({ date, stage: 'department_head', status: approved.status })
      }
    }
    for (const date of dates) {
      const pending = await t16.readInbox(hr, { from: date, to: date, department }, { config })
      if (pending.pendingCount > 0) {
        const approved = await t16.approve(hr, { date, site, department, route: 'final' }, { config })
        routeEvidence.push({ date, stage: 'hr', status: approved.status })
      }
    }
    for (const date of dates) {
      const portal = await c1.readClientSheets(client, { date, department }, { config })
      if (portal.rows.some((row) => row.hasApprove)) {
        const approved = await c1.approveSheet(client, { date, department, route: 'final' }, { config })
        routeEvidence.push({ date, stage: 'external_client_rep', status: approved.status })
      }
    }

    const readinessAfterRouting = await p11.readReadiness(payroll, { month, scope: department }, { config })
    const approvalsReady = readinessAfterRouting.approvalBlockers.length === 0
    if (!approvalsReady) {
      failures.push({ stage: 'approval-routing', classification: 'environment', approvalBlockers: readinessAfterRouting.approvalBlockers.map((item) => ({
        state: item.state, entryDate: item.entryDate, station: item.station, workerCount: item.workerCount,
      })) })
    }

    if (approvalsReady) {
      const paymentRun = await p2.runPayroll(payroll, { month, scope: department, stage: 'payment' }, { config })
      payrollOutcomes.push({ stage: 'payment', status: paymentRun.status, halts: paymentRun.halts.length })
      const closeReady = await p11.readReadiness(payroll, { month, scope: department }, { config })
      closeOutcome = { readinessStatus: closeReady.status, blockers: closeReady.blockers.length,
        approvalBlockers: closeReady.approvalBlockers.length, paymentRun: closeReady.paymentRun,
        proposeEnabled: closeReady.proposeEnabled, approveEnabled: closeReady.approveEnabled }
      if (closeReady.proposeEnabled) {
        const proposed = await p11.propose(payroll, { month, scope: department }, { config })
        const afterProposal = await p11.readReadiness(payroll, { month, scope: department }, { config })
        closeOutcome = { ...closeOutcome, proposeStatus: proposed.status, approveEnabledAfterProposal: afterProposal.approveEnabled }
        if (afterProposal.approveEnabled) {
          const closed = await p11.approve(payroll, { month, scope: department }, { config })
          const afterClose = await p11.readReadiness(payroll, { month, scope: department }, { config })
          closeOutcome = { ...closeOutcome, closeStatus: closed.status, finalStatus: afterClose.status }
        }
      }
      const p12Readiness = await p12.readRunReadiness(payroll, { person: target.jobNumber, month }, { config })
      if (p12Readiness.settleEnabled) {
        const settled = await p12.settlePerson(payroll, { person: target.jobNumber, month }, { config })
        settlementOutcome = { assemblyStatus: settled.assembly.settlementStatus, assemblyRows: settled.assembly.payslipRows,
          settleStatus: settled.settlement.settlementStatus, paymentInstructionCreated: settled.settlement.paymentInstructionCreated }
      } else {
        settlementOutcome = { readinessVisible: p12Readiness.readinessVisible, assembleEnabled: p12Readiness.assembleEnabled,
          settleEnabled: p12Readiness.settleEnabled }
      }
    }

    const periodState = await readonlyQuery(`
      WITH target_department AS (
        SELECT d.id FROM department d JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id
        WHERE d.name_ar='Maintenance' AND s.name_ar='MHD صيانة — العطارات'
          AND c.name_ar='شركة العطارات للتشغيل والصيانة (OMCO)'
      )
      SELECT json_build_object('periodStatus',(SELECT ap.status FROM accounting_period ap JOIN target_department td ON td.id=ap.department_id WHERE ap.year_month='2026-05'),
        'closed',EXISTS(SELECT 1 FROM accounting_period ap JOIN target_department td ON td.id=ap.department_id WHERE ap.year_month='2026-05' AND ap.status='closed'),
        'payrollRunCount',(SELECT count(*) FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id JOIN target_department td ON td.id=ap.department_id WHERE ap.year_month='2026-05'))::text
    `, { name: 'g82-settled-refusal-state-preflight', config })
    const state = JSON.parse(periodState.result.trim()) as { periodStatus: string | null; closed: boolean; payrollRunCount: number }
    lockedState = state.closed || (settlementOutcome as Record<string, unknown> | null)?.settleStatus === 'settled'
    if (!lockedState) {
      failures.push({ stage: 'lock-state', classification: 'environment', periodStatus: state.periodStatus,
        closed: state.closed, settlementStatus: (settlementOutcome as Record<string, unknown> | null)?.settleStatus ?? null,
        paymentRunCount: state.payrollRunCount })
    } else {
      if (!hr) throw new HarnessError('AUTOMATION', 'The owning HR page was unavailable for the locked-state refusal.')
      await hr.goto('about:blank')
      try {
        refusalOutcome = await step(hr, {
          name: 'G-82 closed or settled allowance void refusal',
          actor: 'QA-MAINT05-HR', screen: 'E-3',
          action: 'Attempt to void the active N16 personal allowance after its May month is closed or the slip is settled.',
          expected: 'E-3 refuses with an Arabic explanation to end the allowance from a later date.',
        }, async () => {
          try {
            const response = await e3.voidAllowance(hr!, { person: target.jobNumber, contract: contracts[0]!.id,
              allowance: allowanceKey, reason: 'G-82 locked-state refusal verification.', asOf: '2026-05-01' }, { config })
            throw new ProductError('UI_FEEDBACK_MISMATCH', 'E-3 allowed a void after the month was closed or its slip was settled.', { status: response.status })
          } catch (error) {
            if (!(error instanceof ProductError) || !error.status || error.status < 400) throw error
            const payload = error.payload && typeof error.payload === 'object' ? error.payload as Record<string, unknown> : {}
            const details = payload.details && typeof payload.details === 'object' ? payload.details as Record<string, unknown> : {}
            const field = Array.isArray(details.fields) ? details.fields[0] as Record<string, unknown> | undefined : undefined
            const dialogText = await hr!.getByTestId('dialog-e3-allowance-void').innerText().catch(() => '')
            const messageAr = String(payload.message_ar ?? field?.message_ar ?? '')
            const visibleArabic = /[\u0600-\u06FF]/.test(dialogText)
            if (!visibleArabic || !messageAr.includes('إنهاء')) {
              throw new ProductError('UI_FEEDBACK_MISMATCH', 'E-3 locked-state refusal did not show the expected Arabic later-date guidance.', {
                status: error.status, payload: { code: payload.code ?? field?.code ?? null, message_ar: messageAr, visibleArabic },
              })
            }
            await hr!.getByTestId('dialog-e3-allowance-void').screenshot({ path: path.join(screenshotDir, 'g82-settled-refusal-arabic.png'), animations: 'disabled' })
            await hr!.goto('about:blank')
            return { alias: target.alias, status: error.status, code: payload.code ?? field?.code ?? null, messageAr, visibleArabic,
              refusalTextVisible: true, expectedRefusal: true }
          }
        }, config, { evidence: 'full' }) as Record<string, unknown>
      } catch (error) {
        refusalOutcome = errorSummary('locked-state-void', error)
      }
    }
  } catch (error) {
    failures.push(errorSummary('workflow', error))
  }

  const aliasReadback = readonlyQuery(`
    WITH target_department AS (
      SELECT d.id FROM department d JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id
      WHERE d.name_ar='Maintenance' AND s.name_ar='MHD صيانة — العطارات'
        AND c.name_ar='شركة العطارات للتشغيل والصيانة (OMCO)'
    )
    SELECT json_build_object(
      'database',current_database(),'alias','N16',
      'period',json_build_object('status',(SELECT ap.status FROM accounting_period ap JOIN target_department td ON td.id=ap.department_id WHERE ap.year_month='2026-05')),
      'allowances',(SELECT COALESCE(json_agg(json_build_object('scope',ca.scope,'amount',ca.amount::text,'validFrom',ca.valid_from::text,
        'voided',ca.voided_at IS NOT NULL,'reasonSaved',ca.void_reason IS NOT NULL) ORDER BY ca.scope,ca.voided_at),'[]'::json)
        FROM contract_allowance ca JOIN employment_contract ec ON ec.id=ca.employment_contract_id JOIN person p ON p.id=ec.person_id
        WHERE p.master_job_number='90015'),
      'approvals',json_build_object(
        'sheets',(SELECT count(*) FROM daily_sheet ds JOIN target_department td ON td.id=ds.department_id WHERE ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01'),
        'routedSheets',(SELECT count(DISTINCT ds.id) FROM daily_sheet ds JOIN target_department td ON td.id=ds.department_id JOIN approval_instance ai ON ai.daily_sheet_id=ds.id WHERE ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01'),
        'completedInstances',(SELECT count(*) FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id JOIN target_department td ON td.id=ds.department_id WHERE ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01' AND ai.state='completed'),
        'incompleteInstances',(SELECT count(*) FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id JOIN target_department td ON td.id=ds.department_id WHERE ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01' AND ai.state<>'completed'),
        'openSheets',(SELECT count(*) FROM daily_sheet ds JOIN target_department td ON td.id=ds.department_id WHERE ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01' AND ds.status='open')
      )
    )::text
  `, { name: 'g82-settled-refusal-alias-readback', config })
  const output = {
    gap: 'G-82 locked-state refusal', database: config.expectedDb, actors: Object.values(actors),
    routedApprovalEvidence: routeEvidence, payrollOutcomes, closeOutcome, settlementOutcome, lockedState, refusalOutcome, failures,
    sqlEvidence: path.relative(config.runDir, aliasReadback.path).split(path.sep).join('/'),
    readback: JSON.parse(aliasReadback.result.trim()),
  }
  writeFileSync(path.join(outputDir, 'g82-settled-refusal.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify({ gap: 'G-82 locked-state refusal', lockedState, refusedInArabic: (refusalOutcome as Record<string, unknown> | null)?.expectedRefusal === true,
    approvalActions: routeEvidence.length, failures: failures.length, periodStatus: (output.readback as Record<string, any>).period.status })}\n`)
} finally {
  for (const context of contexts.reverse()) await closeContext(context)
  await browser.close()
}
