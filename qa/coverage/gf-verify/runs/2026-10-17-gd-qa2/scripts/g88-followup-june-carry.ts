import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { c1, p2, p6, t1, t2, t16 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { HarnessError, ProductError } from '../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_gdv2_g88_june_followup'
const actors = {
  field: 'QA-SHUT0405-SUPERVISOR',
  payroll: 'QA-SHUT0405-PAYROLL',
  departmentHead: 'QA-SHUT0405-DEPARTMENT-HEAD',
  hr: 'QA-SHUT0405-HR',
  client: 'QA-SHUT0405-CLIENT',
}
const personId = '01M4ZTMC1WGDS74S4S7QHS6X4G'
const contractId = '01M4ZTMH5CVJWE6PAJFKHCEM6J'
const advanceId = '01M54MFMVGZT0V4GK2F52JBEQJ'
const departmentId = '01M4ZNEYGQS6WY0ZJW5T7KT0K3'
const site = 'العطارات — شت داون 2026'
const department = 'Shutdown'
const clientName = 'شركة العطارات للتشغيل والصيانة (OMCO)'
const date = '2026-06-01'
if (config.expectedDb !== database || config.apiPort !== 3752 || config.appPort !== 4952) {
  throw new HarnessError('CONFIGURATION', 'G-88 June carry requires the guarded QA2 follow-up clone and ports.')
}

const save = (name: string, value: unknown) => {
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, 'data', name), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}
const browser = await launchBrowser(config)
const contexts: Array<Awaited<ReturnType<typeof createContext>>> = []
const pages = new Map<string, Awaited<ReturnType<typeof loginAs>>>()
async function pageFor(login: string, external = false) {
  let page = pages.get(login)
  if (!page) {
    const context = await createContext(browser, { config, userId: login })
    contexts.push(context)
    page = await loginAs(context, login, config, external ? 'external' : 'staff')
    pages.set(login, page)
  }
  return page
}

const journey: Record<string, any> = { database, actorRoles: actors, target: { personId, contractId, date, advanceId } }
let gridResponse: Record<string, any> | null = null
try {
  const field = await pageFor(actors.field)
  field.on('response', async response => {
    try {
      const url = new URL(response.url())
      if (url.pathname.endsWith('/attendance/grid') && url.searchParams.get('period') === '2026-06') {
        gridResponse = { status: response.status(), url: `${url.pathname}${url.search}`, body: await response.json() }
      }
    } catch { /* non-JSON response is recorded by the action error */ }
  })
  try {
    journey.t1 = await t1.createManualEntry(field, {
      alias: '90001', date, siteName: site, departmentName: department, contractId,
      clockIn: '08:00', clockOut: '16:00', reasonCode: 'لم تُسجَّل بصمة',
      note: 'حضور يونيو المشتق لاختبار استرداد القسط المرحّل',
    }, { config, evidence: 'full', evidenceKey: 'g88-june-t1-manual-entry' })
    journey.t1.result = 'PASS'
  } catch (error) {
    journey.t1 = { result: 'BLOCKED', errorName: error instanceof Error ? error.name : 'UnknownError',
      errorKind: typeof error === 'object' && error !== null && 'kind' in error ? String((error as { kind: unknown }).kind) : null,
      message: error instanceof Error ? error.message : String(error) }
  }
  journey.t1.gridResponse = gridResponse
  await field.screenshot({ path: path.join(config.runDir, 'screenshots/g88-june-t1-after-attempt.png'), fullPage: true })

  if (journey.t1.result === 'PASS') {
    try {
      journey.t2Materialise = await t2.materialiseDailySheetFromT2(field, { date, site, department }, {
        config, evidence: 'full', evidenceKey: 'g88-june-t2-readiness',
      })
      journey.t2Readiness = await t2.readDailySheetReadiness(field, { date, site, department }, { config, evidence: 'full', evidenceKey: 'g88-june-t2-readiness-confirm' })
      if (!journey.t2Readiness.ready || journey.t2Readiness.signDisabled) throw new ProductError('UI_FEEDBACK_MISMATCH', `June T-2 readiness blocks sign/send: ${JSON.stringify(journey.t2Readiness.blockers)}`)
      journey.t2Submit = await t2.signAndSend(field, { date, site, department, route: 'final' }, { config, evidence: 'full', evidenceKey: 'g88-june-sheet-submit' })
      const head = await pageFor(actors.departmentHead)
      journey.departmentHeadApproval = await t16.approve(head, { date, client: clientName, site, department, route: 'final' }, { config, evidence: 'full', evidenceKey: 'g88-june-sheet-department-approval' })
      const hr = await pageFor(actors.hr)
      journey.hrApproval = await t16.approve(hr, { date, client: clientName, site, department, route: 'final' }, { config, evidence: 'full', evidenceKey: 'g88-june-sheet-hr-approval' })
      const clientPage = await pageFor(actors.client, true)
      journey.clientApproval = await c1.approveSheet(clientPage, { date, department, departmentId, route: 'final' }, { config, evidence: 'full', evidenceKey: 'g88-june-sheet-client-approval' })
      journey.dailySheetApproval = 'PASS'
    } catch (error) {
      journey.dailySheetApproval = { result: 'BLOCKED', errorName: error instanceof Error ? error.name : 'UnknownError',
        errorKind: typeof error === 'object' && error !== null && 'kind' in error ? String((error as { kind: unknown }).kind) : null,
        message: error instanceof Error ? error.message : String(error) }
      const current = pages.get(actors.field)
      if (current) await current.screenshot({ path: path.join(config.runDir, 'screenshots/g88-june-t2-after-attempt.png'), fullPage: true }).catch(() => undefined)
    }
  } else {
    journey.dailySheetApproval = { result: 'BLOCKED', reason: 'T-1 had no June contract row for S002, so no S002 day could enter T-2 approval.' }
    try {
      journey.t2Readiness = await t2.readDailySheetReadiness(field, { date, site, department, allowEmpty: true }, { config, evidence: 'full', evidenceKey: 'g88-june-t2-readiness-no-s002-day' })
      await field.screenshot({ path: path.join(config.runDir, 'screenshots/g88-june-t2-after-attempt.png'), fullPage: true })
    } catch (error) {
      journey.t2Readiness = { result: 'BLOCKED', errorName: error instanceof Error ? error.name : 'UnknownError',
        errorKind: typeof error === 'object' && error !== null && 'kind' in error ? String((error as { kind: unknown }).kind) : null,
        message: error instanceof Error ? error.message : String(error) }
      await field.screenshot({ path: path.join(config.runDir, 'screenshots/g88-june-t2-after-attempt.png'), fullPage: true }).catch(() => undefined)
    }
  }

  const payroll = await pageFor(actors.payroll)
  try {
    journey.p2Selection = await p2.selectPeriod(payroll, { month: '2026-06', scope: department }, { config, evidence: 'full', evidenceKey: 'g88-june-p2-period-selection' })
    journey.p2SelectionResult = 'PASS'
    await payroll.screenshot({ path: path.join(config.runDir, 'screenshots/g88-june-p2-selected.png'), fullPage: true })
    if (journey.t1.result === 'PASS' && journey.dailySheetApproval === 'PASS') {
      const runs: Array<Record<string, any>> = []
      let previous: any
      for (const stage of ['audit', 'post_audit', 'payment'] as const) {
        previous = await p2.runPayroll(payroll, { month: '2026-06', scope: department, stage }, {
          config, evidence: 'full', evidenceKey: `g88-june-p2-${stage}`,
        })
        runs.push({ stage, ...previous })
      }
      journey.p2Runs = runs
      journey.p2Freeze = await p2.freezeRun(payroll, { runId: previous.id, sequence: previous.sequence, reason: 'تثبيت دورة يونيو للتحقق من القسط المرحّل' }, { config, evidence: 'full', evidenceKey: 'g88-june-p2-freeze' })
      journey.juneRun = 'PASS'
    } else {
      try {
        journey.p2JuneAuditAttempt = await p2.runPayroll(payroll, { month: '2026-06', scope: department, stage: 'audit' }, {
          config, evidence: 'full', evidenceKey: 'g88-june-p2-audit-attempt',
        })
        journey.juneRun = { result: 'BLOCKED', reason: 'P-2 audit completed, but S002 has no June contract/attendance. The continuation action g88-followup-june-complete-run.ts completes the monthly versions without adding a second business variable.' }
      } catch (error) {
        journey.p2JuneAuditAttempt = {
          result: 'REFUSED', errorName: error instanceof Error ? error.name : 'UnknownError',
          errorKind: typeof error === 'object' && error !== null && 'kind' in error ? String((error as { kind: unknown }).kind) : null,
          status: typeof error === 'object' && error !== null && 'status' in error ? (error as { status: unknown }).status : null,
          message: error instanceof Error ? error.message : String(error),
          payload: typeof error === 'object' && error !== null && 'payload' in error ? (error as { payload: unknown }).payload : null,
        }
        journey.juneRun = { result: 'BLOCKED', reason: journey.p2JuneAuditAttempt.message }
      }
      await payroll.screenshot({ path: path.join(config.runDir, 'screenshots/g88-june-p2-after-audit-attempt.png'), fullPage: true }).catch(() => undefined)
    }
  } catch (error) {
    journey.p2SelectionResult = 'BLOCKED'
    journey.p2Selection = { errorName: error instanceof Error ? error.name : 'UnknownError',
      errorKind: typeof error === 'object' && error !== null && 'kind' in error ? String((error as { kind: unknown }).kind) : null,
      message: error instanceof Error ? error.message : String(error),
      availableMonths: await payroll.getByTestId('p2-month').locator('option').evaluateAll(options => options.map(option => ({ value: (option as HTMLOptionElement).value, text: (option as HTMLOptionElement).textContent?.trim() ?? '' }))).catch(() => []),
    }
    journey.juneRun = { result: 'BLOCKED', reason: journey.p2Selection.message }
    await payroll.screenshot({ path: path.join(config.runDir, 'screenshots/g88-june-p2-after-attempt.png'), fullPage: true }).catch(() => undefined)
  }

  try {
    journey.p6History = await p6.readInstallments(payroll, { id: advanceId, keepOpen: true }, { config, evidence: 'full', evidenceKey: 'g88-june-p6-carry-state' })
    await payroll.screenshot({ path: path.join(config.runDir, 'screenshots/g88-june-p6-after-read.png'), fullPage: true })
  } catch (error) {
    journey.p6History = { result: 'BLOCKED', errorName: error instanceof Error ? error.name : 'UnknownError',
      errorKind: typeof error === 'object' && error !== null && 'kind' in error ? String((error as { kind: unknown }).kind) : null,
      message: error instanceof Error ? error.message : String(error) }
  }
} finally {
  for (const context of contexts.reverse()) await closeContext(context)
  await browser.close()
}

const sql = readonlyQuery(`
  WITH target AS (
    SELECT a.id advance_id, a.person_id, ai.sequence, ai.amount, ai.due_period, ai.posted_payslip_line_id,
      ai.allocation_payroll_run_id, ai.allocation_period_ref, ai.allocation_pay_cycle_id,
      ec.id contract_id, ec.effective_from, ec.effective_to, ec.status contract_status, ec.department_id, ec.site_id,
      p.master_job_number
    FROM advance a JOIN advance_installment ai ON ai.advance_id=a.id
    JOIN person p ON p.id=a.person_id JOIN employment_contract ec ON ec.id=p.primary_contract_id
    WHERE a.voucher_no='QA-GFVC-G88-ZERO-S002' AND ai.sequence=1
  )
  SELECT json_build_object(
    'database', current_database(),
    'target', (SELECT json_build_object('advanceId',advance_id,'personId',person_id,'jobNumber',master_job_number,
      'sequence',sequence,'amount',amount::text,'due',due_period,'postedLineId',posted_payslip_line_id,
      'ownerRunId',allocation_payroll_run_id,'ownerPeriod',allocation_period_ref,'ownerCycleId',allocation_pay_cycle_id,
      'contractId',contract_id,'contractFrom',effective_from::text,'contractTo',effective_to::text,
      'contractStatus',contract_status,'departmentId',department_id,'siteId',site_id) FROM target),
    'juneAttendance', (SELECT count(*) FROM attendance_record ar JOIN target t ON t.person_id=ar.person_id
      WHERE ar.entry_date >= DATE '2026-06-01' AND ar.entry_date < DATE '2026-07-01' AND NOT ar.voided_by_reattribution),
    'juneDepartmentSheets', (SELECT count(*) FROM daily_sheet WHERE department_id='${departmentId}'
      AND sheet_date >= DATE '2026-06-01' AND sheet_date < DATE '2026-07-01'),
    'juneAccountingPeriods', (SELECT count(*) FROM accounting_period WHERE department_id='${departmentId}' AND year_month='2026-06'),
    'juneRunVersions', (SELECT coalesce(json_agg(json_build_object('id',r.id,'sequence',r.sequence,'versionKind',r.version_kind,
      'status',r.status,'frozen',r.frozen,'payslipCount',(SELECT count(*) FROM payslip ps WHERE ps.payroll_run_id=r.id),
      's002PayslipCount',(SELECT count(*) FROM payslip ps JOIN target t ON t.person_id=ps.person_id WHERE ps.payroll_run_id=r.id),
      's002AdvanceLineCount',(SELECT count(*) FROM payslip ps JOIN target t ON t.person_id=ps.person_id
        JOIN payslip_line pl ON pl.payslip_id=ps.id AND pl.line_type='advance_repayment' WHERE ps.payroll_run_id=r.id)
      ) ORDER BY r.sequence),'[]'::json) FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
      WHERE ap.department_id='${departmentId}' AND ap.year_month='2026-06'),
    'juneMonthlyRuns', (SELECT count(*) FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
      WHERE ap.department_id='${departmentId}' AND ap.year_month='2026-06'),
    'junePayCyclesForContract', (SELECT count(*) FROM pay_cycle_participation pp JOIN pay_cycle pc ON pc.id=pp.pay_cycle_id
      JOIN target t ON t.contract_id=pp.employment_contract_id
      WHERE pc.period_start < DATE '2026-07-01' AND pc.period_end >= DATE '2026-06-01')
  )::text
`, { name: 'g88-june-carry-final-readback', config })
const finalReadback = JSON.parse(sql.result.trim()) as Record<string, any>
journey.finalReadback = finalReadback
journey.sqlEvidence = sql.path
journey.expected = 'PD-762/PD-394: the whole JOD 400 instalment can be posted only when June net covers it; otherwise it remains outstanding with due_period 2026-06 and no posted line.'
journey.classification = 'fixture'
journey.result = finalReadback.target?.postedLineId ? 'REVIEW' : 'BLOCKED'
if (journey.result === 'BLOCKED') {
  journey.blockReason = 'The clone has no S002 contract effective in June (primary contract ends 2026-05-18), no June S002 attendance, no June accounting period/run, and no eligible June pay cycle for the primary contract. P-2/T-1 UI probes and P-6 readback are attached.'
}
save('g88-june-carry-followup.json', journey)
process.stdout.write(`${journey.result} G-88 June carry follow-up ${JSON.stringify({ classification: journey.classification, t1: journey.t1.result, t1Error: journey.t1.message, p2: journey.p2SelectionResult, juneRun: journey.juneRun, target: finalReadback.target, sqlEvidence: sql.path })}\n`)
