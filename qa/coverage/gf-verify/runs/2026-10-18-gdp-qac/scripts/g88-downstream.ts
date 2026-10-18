import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { p10, p11 } from '../../../../../../tools/e2e/actions/index.js'
import {
  ALIAS,
  TARGET_ADVANCE_VOUCHER,
  evidenceStep,
  loadPrivateTarget,
  loadSensitiveIdentifiers,
  readback,
  saveJson,
} from './g88-support.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = config.expectedDb
const actor = 'QA-GDPC-G88-PAYROLL'
if (database !== 'tajwal_qa_gdpc_g88_june_carry_retry' || config.apiPort !== 3763 || config.appPort !== 4963) {
  throw new Error('G-88 downstream read requires the June carry retry clone and assigned GDP-QAC ports.')
}

const target = await loadPrivateTarget(config)
const sensitive = [...await loadSensitiveIdentifiers(config, target), target.department, target.site, target.jobTitle]
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
try {
  const page = await loginAs(context, actor, config)
  const instructions = await evidenceStep({
    page, config, actor, screen: 'P-10', action: 'Read the June payment instructions',
    expected: 'P-10 exposes the downstream June settlement instruction without modifying its channel or transmission state.',
    evidenceKey: 'g88-june-p10-instructions', identifiers: sensitive, fullTrace: true,
    fn: () => p10.readInstructions(page, { scope: '2026-06', channel: 'cash' }, { config, evidence: 'none' }),
  }) as { rows: Array<Record<string, string>> }
  const readiness = await evidenceStep({
    page, config, actor, screen: 'P-11', action: 'Read June period close readiness',
    expected: 'P-11 reports the June department close state and blockers without proposing or approving a close.',
    evidenceKey: 'g88-june-p11-readiness', identifiers: sensitive, fullTrace: true,
    fn: () => p11.readReadiness(page, { month: '2026-06', scope: target.department }, { config, evidence: 'none' }),
  }) as {
    status: string
    blockers: Array<unknown>
    approvalBlockers: Array<{ state: string }>
    transmittedDifferences: Array<unknown>
    proposeEnabled: boolean
    approveEnabled: boolean
  }

  const sql = readback(config, `WITH target AS (
      SELECT a.person_id FROM advance a WHERE a.voucher_no='${TARGET_ADVANCE_VOUCHER}'
    ), target_department AS (
      SELECT ec.department_id FROM person p JOIN employment_contract ec ON ec.id=p.primary_contract_id
      JOIN target t ON t.person_id=p.id LIMIT 1
    ), target_slips AS (
      SELECT DISTINCT ps.id FROM payslip ps JOIN payroll_run r ON r.id=ps.payroll_run_id
      JOIN accounting_period ap ON ap.id=r.accounting_period_id CROSS JOIN target t
      WHERE ps.person_id=t.person_id AND ap.year_month='2026-06'
    ), target_settlements AS (
      SELECT s.* FROM settlement s CROSS JOIN target t
      WHERE s.person_id=t.person_id AND s.period_ref='2026-06' AND s.status='settled'
        AND s.payslip_ids && (SELECT array_agg(id) FROM target_slips)
    )
    SELECT json_build_object(
      'database',current_database(),
      'settledTargetRows',(SELECT count(*) FROM target_settlements),
      'targetInstructionCount',(SELECT count(*) FROM payment_instruction pi JOIN target_settlements s ON s.id=pi.settlement_id),
      'instructionStatuses',(SELECT coalesce(json_agg(pi.status),'[]'::json)
        FROM payment_instruction pi JOIN target_settlements s ON s.id=pi.settlement_id),
      'periodStatus',(SELECT ap.status FROM accounting_period ap JOIN target_department d ON d.department_id=ap.department_id
        WHERE ap.year_month='2026-06' LIMIT 1)
    )::text`, 'g88-june-p10-p11-downstream-readback')

  const p10Summary = { instructionRowsVisible: instructions.rows.length }
  const p11Summary = {
    status: readiness.status,
    blockerRows: readiness.blockers.length,
    approvalBlockerRows: readiness.approvalBlockers.length,
    approvalBlockerStates: readiness.approvalBlockers.reduce<Record<string, number>>((counts, row) => {
      counts[row.state] = (counts[row.state] ?? 0) + 1
      return counts
    }, {}),
    transmittedDifferenceRows: readiness.transmittedDifferences.length,
    proposeEnabled: readiness.proposeEnabled,
    approveEnabled: readiness.approveEnabled,
  }
  saveJson(config, 'g88-june-downstream.json', {
    database, alias: ALIAS, actor, period: '2026-06',
    businessActions: { p10: p10Summary, p11: p11Summary },
    readback: sql,
    result: Number(sql.settledTargetRows) === 1 && Number(sql.targetInstructionCount) === 1 ? 'PASS' : 'FAILED',
    classification: Number(sql.settledTargetRows) === 1 && Number(sql.targetInstructionCount) === 1 ? 'PASS' : 'uncertain',
    mutations: 0,
  })
  if (Number(sql.settledTargetRows) !== 1 || Number(sql.targetInstructionCount) !== 1) {
    throw new Error('P-10/P-11 downstream read did not retain exactly one June settlement instruction for S002.')
  }
  process.stdout.write(`PASS G-88 downstream read: P-10 rows=${instructions.rows.length}; P-11 status=${readiness.status}; one settled instruction remains visible; no writes.\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
