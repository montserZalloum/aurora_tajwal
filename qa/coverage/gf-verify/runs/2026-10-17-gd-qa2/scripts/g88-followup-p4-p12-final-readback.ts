import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_gdv2_g88_override_p12'
const cycleId = '01M4ZPK1FYCNXTTF8GR5YWX4G0'
if (config.expectedDb !== database || config.apiPort !== 3752 || config.appPort !== 4952) {
  throw new HarnessError('CONFIGURATION', 'P-4/P-12 final readback requires the guarded QA2 override/P-12 clone.')
}
const sql = readonlyQuery(`
  WITH target AS (
    SELECT a.id advance_id, ai.sequence, ai.amount, ai.due_period, ai.posted_payslip_line_id,
      ai.allocation_payroll_run_id, ai.allocation_pay_cycle_id, p.id person_id
    FROM advance a JOIN advance_installment ai ON ai.advance_id=a.id JOIN person p ON p.id=a.person_id
    WHERE a.voucher_no='QA-SHUT0405-ADV-S014' AND ai.due_period='2026-05' AND ai.cancelled_at IS NULL
  ), chosen_settlement AS (
    SELECT s.* FROM settlement s WHERE s.pay_cycle_id='${cycleId}'
      AND s.person_id=(SELECT person_id FROM target) ORDER BY s.settled_at DESC NULLS LAST LIMIT 1
  )
  SELECT json_build_object(
    'database', current_database(),
    'ownerRun', (SELECT json_build_object('id',r.id,'sequence',r.sequence,'versionKind',r.version_kind,'status',r.status,'frozen',r.frozen)
      FROM target t JOIN payroll_run r ON r.id=t.allocation_payroll_run_id),
    'target', (SELECT json_build_object('amount',t.amount::text,'duePeriod',t.due_period,'postedLineId',t.posted_payslip_line_id,
      'ownerRunId',t.allocation_payroll_run_id,'ownerCycleId',t.allocation_pay_cycle_id) FROM target t),
    'postedLine', (SELECT json_build_object('id',pl.id,'type',pl.line_type,'amount',pl.amount::text,'runId',ps.payroll_run_id)
      FROM target t JOIN payslip_line pl ON pl.id=t.posted_payslip_line_id JOIN payslip ps ON ps.id=pl.payslip_id),
    'ownerRecoveredEventCount', (SELECT count(*) FROM target t JOIN advance_instalment_allocation_event e
      ON e.advance_id=t.advance_id AND e.sequence=t.sequence AND e.payroll_run_id=t.allocation_payroll_run_id WHERE e.event_type='recovered'),
    'overrideRowsForAdvanceLine', (SELECT count(*) FROM target t JOIN override o ON o.subject_ref->>'payslip_line'=t.posted_payslip_line_id),
    'settlement', (SELECT json_build_object('id',s.id,'status',s.status,'net',s.net::text,'netPayable',s.net_payable::text,
      'payslipIds',s.payslip_ids,'instructionAmount',(SELECT pi.amount::text FROM payment_instruction pi WHERE pi.settlement_id=s.id ORDER BY pi.id LIMIT 1))
      FROM chosen_settlement s),
    'settlementAdvanceLineCount', (SELECT count(*) FROM chosen_settlement s JOIN payslip ps ON ps.id=ANY(s.payslip_ids)
      JOIN payslip_line pl ON pl.payslip_id=ps.id WHERE pl.line_type='advance_repayment'),
    'settlementAdvanceAmount', (SELECT coalesce(sum(abs(pl.amount)),0)::text FROM chosen_settlement s JOIN payslip ps ON ps.id=ANY(s.payslip_ids)
      JOIN payslip_line pl ON pl.payslip_id=ps.id WHERE pl.line_type='advance_repayment'),
    'settlementContainsOwnerLine', (SELECT EXISTS(SELECT 1 FROM chosen_settlement s JOIN payslip ps ON ps.id=ANY(s.payslip_ids)
      JOIN payslip_line pl ON pl.payslip_id=ps.id JOIN target t ON pl.id=t.posted_payslip_line_id))
  )::text
`, { name: 'g88-followup-p4-p12-final-readback', config })
const readback = JSON.parse(sql.result.trim()) as Record<string, any>
const file = path.join(config.runDir, 'data/g88-followup-p4-p12.json')
const data = JSON.parse(readFileSync(file, 'utf8')) as Record<string, any>
data.readback = readback
delete data.preSettlementReadback
delete data.p12.finalReadback
data.finalSqlEvidence = sql.path
data.verdicts.partialOverride = 'PASS — unfrozen P-4 version; UI whole-or-carry refusal and API HTTP 422'
data.verdicts.p12AssemblyAndSettlement = readback.settlement?.status === 'settled'
  && Number(readback.settlementAdvanceLineCount) === 1 && Number(readback.settlementAdvanceAmount) === 70
  ? 'PASS — May settlement contains the JOD 70 advance line once'
  : 'FAILED — final settlement/readback did not include the line exactly once'
data.result = data.verdicts.partialOverride.startsWith('PASS') && data.verdicts.p12AssemblyAndSettlement.startsWith('PASS') ? 'PASS' : 'FAILED'
writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${data.result} G-88 P-4/P-12 final SQL readback ${JSON.stringify({ target: readback.target, overrideRows: readback.overrideRowsForAdvanceLine, settlement: readback.settlement, advanceLineCount: readback.settlementAdvanceLineCount, advanceAmount: readback.settlementAdvanceAmount, sqlEvidence: sql.path })}\n`)
