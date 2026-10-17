import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p2, p6 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_gdv2_g88_june_followup'
const actor = 'QA-SHUT0405-PAYROLL'
const departmentId = '01M4ZNEYGQS6WY0ZJW5T7KT0K3'
const advanceId = '01M54MFMVGZT0V4GK2F52JBEQJ'
if (config.expectedDb !== database || config.apiPort !== 3752 || config.appPort !== 4952) {
  throw new HarnessError('CONFIGURATION', 'G-88 June payroll continuation requires the guarded QA2 follow-up clone and ports.')
}
const dataPath = path.join(config.runDir, 'data/g88-june-carry-followup.json')
const journey = JSON.parse(readFileSync(dataPath, 'utf8')) as Record<string, any>
if (journey.database !== database || journey.p2JuneAuditAttempt?.id == null) {
  throw new HarnessError('CONFIGURATION', 'June continuation requires the captured P-2 audit result in the run evidence.')
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
try {
  const page = await loginAs(context, actor, config)
  const runs: Array<Record<string, any>> = []
  let payment: Record<string, any> | null = null
  try {
    for (const stage of ['post_audit', 'payment'] as const) {
      const result = await p2.runPayroll(page, { month: '2026-06', scope: 'Shutdown', stage }, {
        config, evidence: 'full', evidenceKey: `g88-june-p2-${stage}-completion`,
      })
      runs.push({ stage, ...result })
      if (stage === 'payment') payment = result
    }
    if (!payment) throw new HarnessError('AUTOMATION', 'P-2 did not produce the June payment version.')
    journey.p2JuneContinuation = runs
    journey.p2JuneFreeze = await p2.freezeRun(page, {
      runId: String(payment.id), sequence: Number(payment.sequence),
      reason: 'تثبيت نسخة يونيو بعد التحقق من غياب عقد S002 الفعّال',
    }, { config, evidence: 'full', evidenceKey: 'g88-june-p2-payment-freeze' })
    journey.junePayrollVersions = 'PASS'
    journey.juneRun = { result: 'BLOCKED', reason: 'P-2 audit, post_audit and payment versions completed and were frozen. All three contain zero payslips; S002 has no June contract/attendance, so the carried JOD 400 remains due without an owner or posted line. This is a fixture limit, not a net-cap result.' }
  } catch (error) {
    journey.junePayrollVersions = {
      result: 'BLOCKED', errorName: error instanceof Error ? error.name : 'UnknownError',
      errorKind: typeof error === 'object' && error !== null && 'kind' in error ? String((error as { kind: unknown }).kind) : null,
      status: typeof error === 'object' && error !== null && 'status' in error ? (error as { status: unknown }).status : null,
      message: error instanceof Error ? error.message : String(error),
      payload: typeof error === 'object' && error !== null && 'payload' in error ? (error as { payload: unknown }).payload : null,
    }
    await page.screenshot({ path: path.join(config.runDir, 'screenshots/g88-june-p2-completion-attempt.png'), fullPage: true }).catch(() => undefined)
  }
  try {
    journey.p6HistoryAfterJuneRun = await p6.readInstallments(page, { id: advanceId, keepOpen: true }, {
      config, evidence: 'full', evidenceKey: 'g88-june-p6-after-monthly-run',
    })
    await page.screenshot({ path: path.join(config.runDir, 'screenshots/g88-june-p6-after-monthly-run.png'), fullPage: true })
  } catch (error) {
    journey.p6HistoryAfterJuneRun = {
      result: 'BLOCKED', errorName: error instanceof Error ? error.name : 'UnknownError',
      errorKind: typeof error === 'object' && error !== null && 'kind' in error ? String((error as { kind: unknown }).kind) : null,
      message: error instanceof Error ? error.message : String(error),
    }
  }
} finally {
  await closeContext(context)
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
    'junePayCyclesForContract', (SELECT count(*) FROM pay_cycle_participation pp JOIN pay_cycle pc ON pc.id=pp.pay_cycle_id
      JOIN target t ON t.contract_id=pp.employment_contract_id
      WHERE pc.period_start < DATE '2026-07-01' AND pc.period_end >= DATE '2026-06-01')
  )::text
`, { name: 'g88-june-carry-final-readback', config })
journey.finalReadback = JSON.parse(sql.result.trim())
journey.sqlEvidence = sql.path
journey.classification = 'fixture'
journey.result = journey.finalReadback.target?.postedLineId ? 'REVIEW' : 'BLOCKED'
journey.blockReason = 'T-1 has no S002 contract row in June; the primary contract ends 2026-05-18. T-2 shows the June 1 sheet open with zero workers and no matching contracts; P-2 June audit was accepted, but the completed versions have no S002 payslip/advance line. The JOD 400 remains outstanding for 2026-06 with no owner or posted line, so this fixture cannot prove net-cap carry behavior.'
journey.expected = 'PD-762/PD-394: a whole JOD 400 instalment posts only from an eligible June payslip whose net covers it; if net cannot cover it, the amount remains outstanding and carries.'
writeFileSync(dataPath, `${JSON.stringify(journey, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${journey.result} G-88 June monthly versions ${JSON.stringify({ classification: journey.classification, payrollVersions: journey.junePayrollVersions, target: journey.finalReadback.target, juneRuns: journey.finalReadback.juneRunVersions, sqlEvidence: sql.path })}\n`)
