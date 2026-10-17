import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { p2, p6 } from '../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_gdv2_shut_g88_r3'
const actor = 'QA-SHUT0405-PAYROLL'
const cycleId = '01M4ZPK1FYCNXTTF8GR5YWX4G0'
if (config.expectedDb !== database || config.apiPort !== 3752 || config.appPort !== 4952) throw new HarnessError('CONFIGURATION', 'G-88 zero recovery requires the guarded QA2 stack.')
const save = (name: string, value: unknown) => {
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, 'data', name), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}
const query = (sql: string, name: string) => JSON.parse(readonlyQuery(sql, { name, config }).result.trim()) as Record<string, any>
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
try {
  const page = await loginAs(context, actor, config)
  const before = query(`SELECT json_build_object('cycleRuns',(SELECT count(*) FROM payroll_run WHERE pay_cycle_id='${cycleId}'),'target',(SELECT json_build_object('amount',ai.amount::text,'due',ai.due_period,'posted',ai.posted_payslip_line_id,'owner',ai.allocation_payroll_run_id) FROM advance a JOIN advance_installment ai ON ai.advance_id=a.id WHERE a.voucher_no='QA-GFVC-G88-ZERO-S002'))::text`, 'g88-zero-recovery-before')
  const result = await p2.runPayCycle(page, { cycleId, stage: 'payment' }, { config, evidence: 'full', evidenceKey: 'g88-zero-recovery-cycle-payment' }) as unknown as Record<string, any>
  const runId = String(result.id ?? '')
  const sequence = Number(result.sequence)
  if (!/^[A-Z0-9]{20,}$/.test(runId) || !Number.isSafeInteger(sequence)) throw new HarnessError('AUTOMATION', 'Zero-recovery payment did not return a stable run id and sequence.')
  const frozen = await p2.freezeRun(page, { runId, sequence, reason: 'تثبيت دورة مايو لاختبار ترحيل القسط غير المغطى' }, { config, evidence: 'full', evidenceKey: 'g88-zero-recovery-freeze' })
  const readback = query(`WITH target AS (SELECT a.id,ai.sequence,ai.amount,ai.due_period,ai.posted_payslip_line_id,ai.allocation_payroll_run_id,ai.allocation_period_ref,ai.allocation_pay_cycle_id,p.id person_id FROM advance a JOIN advance_installment ai ON ai.advance_id=a.id JOIN person p ON p.id=a.person_id WHERE a.voucher_no='QA-GFVC-G88-ZERO-S002') SELECT json_build_object('database',current_database(),'run',json_build_object('id','${runId}','sequence',${sequence},'status',(SELECT status FROM payroll_run WHERE id='${runId}'),'frozen',(SELECT frozen FROM payroll_run WHERE id='${runId}')),'target',(SELECT json_build_object('advanceId',id,'amount',amount::text,'due',due_period,'posted',posted_payslip_line_id,'ownerRun',allocation_payroll_run_id,'ownerPeriod',allocation_period_ref,'ownerCycle',allocation_pay_cycle_id) FROM target),'events',(SELECT coalesce(json_agg(json_build_object('type',e.event_type,'period',e.period_ref,'target',e.target_period_ref,'amount',e.amount::text) ORDER BY e.occurred_at),'[]'::json) FROM target t JOIN advance_instalment_allocation_event e ON e.advance_id=t.id AND e.sequence=t.sequence),'netBeforeAdvance',(SELECT coalesce(sum(pl.amount),0)::text FROM payslip s JOIN payslip_line pl ON pl.payslip_id=s.id WHERE s.payroll_run_id='${runId}' AND s.person_id=(SELECT person_id FROM target) AND pl.line_type NOT IN ('advance_repayment','income_tax','social_security')),'advanceLines',(SELECT coalesce(json_agg(json_build_object('amount',pl.amount::text,'type',pl.line_type)),'[]'::json) FROM payslip s JOIN payslip_line pl ON pl.payslip_id=s.id WHERE s.payroll_run_id='${runId}' AND s.person_id=(SELECT person_id FROM target) AND pl.line_type='advance_repayment'),'nextMonthFixture',(SELECT count(*) FROM daily_sheet ds WHERE ds.department_id=(SELECT ec.department_id FROM person p JOIN employment_contract ec ON ec.id=p.primary_contract_id WHERE p.id=(SELECT person_id FROM target)) AND ds.sheet_date >= DATE '2026-06-01' AND ds.sheet_date < DATE '2026-07-01'))::text`, 'g88-zero-recovery-readback')
  const p6History = await p6.readInstallments(page, { id: String(readback.target.advanceId), keepOpen: true }, { config, evidence: 'full', evidenceKey: 'g88-zero-recovery-p6-history' })
  const juneFixture = Number(readback.nextMonthFixture) > 0
  const out = { database, actor, before, run: result, freeze: frozen.status, readback, p6History, expected: 'PD-394 allows only whole instalments covered by net after SS and tax. This JOD 400 instalment exceeds S002 cycle net, so recovery is zero and the amount remains outstanding, carried to June.', verdict: { zeroRecovery: readback.target.posted === null && !(readback.advanceLines as unknown[]).length, preservedOutstanding: readback.target.amount === '400.0000' && readback.target.due === '2026-06', carryStep: juneFixture ? 'requires next eligible June run' : 'BLOCKED: no June daily-sheet fixture for this person' }, result: readback.target.posted === null && !(readback.advanceLines as unknown[]).length && readback.target.amount === '400.0000' ? 'PASS' : 'FAILED' }
  save('g88-zero-recovery.json', out)
  process.stdout.write(`${out.result} G-88 zero recovery ${JSON.stringify(out.verdict)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
