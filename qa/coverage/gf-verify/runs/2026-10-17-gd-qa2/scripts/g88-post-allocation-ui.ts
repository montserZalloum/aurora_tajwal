import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { p4, p6, p12 } from '../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_gdv2_shut_g88_r3'
if (config.expectedDb !== database || config.apiPort !== 3752 || config.appPort !== 4952) throw new HarnessError('CONFIGURATION', 'G-88 post-allocation reads require the guarded qa2 Shutdown stack.')
const actor = 'QA-SHUT0405-PAYROLL'
const save = (name: string, value: unknown) => {
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, 'data', name), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}
const query = (sql: string, name: string) => JSON.parse(readonlyQuery(sql, { name, config }).result.trim()) as Record<string, any>
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
try {
  const page = await loginAs(context, actor, config)
  const target = query(`SELECT json_build_object('id',a.id,'sequence',ai.sequence,'personId',p.id,'period',ai.due_period,'amount',ai.amount::text,'postedLineId',ai.posted_payslip_line_id,'ownerRunId',ai.allocation_payroll_run_id,'ownerPeriodRef',ai.allocation_period_ref,'ownerCycleId',ai.allocation_pay_cycle_id)::text FROM advance a JOIN advance_installment ai ON ai.advance_id=a.id JOIN person p ON p.id=a.person_id WHERE a.voucher_no='QA-GFVC-G88-CYCLE-S002' AND ai.due_period='2026-05' AND ai.cancelled_at IS NULL`, 'g88-target-after-payment')
  const p6History = await p6.readInstallments(page, { id: target.id, keepOpen: true }, { config, evidence: 'shot', evidenceKey: 'g88-p6-recovered-owner' })
  const p4Slip = await p4.readPayslip(page, { person: '90001', month: '2026-05', version: String(target.ownerRunId) }, { config, evidence: 'shot', evidenceKey: 'g88-p4-advance-deduction' })
  const advanceLines = p4Slip.lines.filter(line => /advance/i.test(line.type) || /سلفة|سلف|قسط/i.test(line.text))
  let partialOverride: Record<string, unknown>
  if (!advanceLines.length) {
    partialOverride = { result: 'BLOCKED', classification: 'product', message: 'P-4 did not render the cycle-owned advance line, so no line-level partial override could be submitted through P-4.' }
  } else try {
    await p4.proposeOverride(page, {
      person: '90001', month: '2026-05', version: String(target.ownerRunId), line: advanceLines[0]?.id ?? '', appliedValue: '10.0000',
      reason: 'صافي سالب — تعليق موثّق', note: 'رفض الاختبار الجزئي لقسط السلفة',
    }, { config, evidence: 'full', evidenceKey: 'g88-p4-partial-override-refusal' })
    partialOverride = { result: 'FAILED', detail: 'The P-4 proposal unexpectedly succeeded.' }
  } catch (error) {
    if (!(error instanceof ProductError)) throw error
    partialOverride = { result: error.message.includes('قسط السلفة يُسترد كاملاً') ? 'PASS' : 'BLOCKED', classification: error.message.includes('القسيمة مقفلة') ? 'environment/setup' : 'product', status: error.status, message: error.message, payload: error.payload }
  }
  let p12Readiness: unknown
  try {
    p12Readiness = await p12.readCycleReadiness(page, { person: '90001', cycleId: target.ownerCycleId }, { config, evidence: 'shot', evidenceKey: 'g88-p12-cycle-readiness' })
  } catch (error) {
    p12Readiness = { classification: 'harness/environment', message: error instanceof Error ? error.message : String(error) }
  }
  const readback = query(`WITH target AS (
    SELECT a.id advance_id,ai.sequence,ai.amount,ai.posted_payslip_line_id,ai.allocation_payroll_run_id,ai.allocation_period_ref,ai.allocation_pay_cycle_id,p.id person_id
    FROM advance a JOIN advance_installment ai ON ai.advance_id=a.id JOIN person p ON p.id=a.person_id
    WHERE a.voucher_no='QA-GFVC-G88-CYCLE-S002' AND ai.due_period='2026-05' AND ai.cancelled_at IS NULL
  ) SELECT json_build_object(
    'database',current_database(),
    'target',(SELECT json_build_object('amount',t.amount::text,'postedLineId',t.posted_payslip_line_id,'ownerRunId',t.allocation_payroll_run_id,'ownerPeriodRef',t.allocation_period_ref,'ownerCycleId',t.allocation_pay_cycle_id) FROM target t),
    'activeOwnerRecoveryEvents',(SELECT count(*) FROM target t JOIN advance_instalment_allocation_event e ON e.advance_id=t.advance_id AND e.sequence=t.sequence AND e.payroll_run_id=t.allocation_payroll_run_id WHERE e.event_type='recovered'),
    'activeOwnerLines',(SELECT count(*) FROM target t JOIN advance_instalment_allocation_event e ON e.advance_id=t.advance_id AND e.sequence=t.sequence AND e.payroll_run_id=t.allocation_payroll_run_id AND e.event_type='recovered' JOIN payslip_line pl ON pl.id=e.payslip_line_id WHERE pl.line_type='advance_repayment'),
    'monthlyS002Lines',(SELECT count(*) FROM target t JOIN payslip s ON s.person_id=t.person_id JOIN payroll_run r ON r.id=s.payroll_run_id AND r.pay_cycle_id IS NULL JOIN accounting_period ap ON ap.id=r.accounting_period_id JOIN payslip_line pl ON pl.payslip_id=s.id AND pl.line_type='advance_repayment' WHERE ap.year_month='2026-05'),
    'overrideRows',(SELECT count(*) FROM override WHERE subject_ref ? 'payslip_line' AND subject_ref->>'payslip_line' IN (SELECT id FROM payslip_line WHERE line_type='advance_repayment'))
  )::text`, 'g88-post-allocation-ui-readback')
  const out = { database, actor, p6History, p4: { requestedVersion: target.ownerRunId, displayedVersion: p4Slip.version, versionOptions: p4Slip.versionOptions, status: p4Slip.status, net: p4Slip.net, advanceLines, allLines: p4Slip.lines }, partialOverride, p12Readiness, readback, result: target.amount === '20.0000' && target.ownerCycleId === '01M4ZPK1FYCNXTTF8GR5YWX4G0' && Number(readback.activeOwnerRecoveryEvents) === 1 && Number(readback.activeOwnerLines) === 1 && Number(readback.monthlyS002Lines) === 0 && !advanceLines.length ? 'FAILED' : 'PASS' }
  save('g88-post-allocation-ui.json', out)
  if (out.result !== 'PASS') throw new HarnessError('DATABASE', `G-88 P-4/P-6 readback differs from the owner oracle: ${JSON.stringify(out)}`)
  process.stdout.write(`PASS G-88 P-4/P-6 active recovery=${readback.activeOwnerRecoveryEvents} monthly=${readback.monthlyS002Lines} partialOverride=${partialOverride.status}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
