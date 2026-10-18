import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { p2, p4, p6 } from '../../../../../../tools/e2e/actions/index.js'
import {
  ALIAS,
  TARGET_ADVANCE_VOUCHER,
  evidenceStep,
  loadPrivateTarget,
  loadSensitiveIdentifiers,
  privateRead,
  readback,
  saveJson,
} from './g88-support.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = config.expectedDb
const actor = 'QA-GDPC-G88-PAYROLL'
if (config.apiPort !== 3763 || config.appPort !== 4963) {
  throw new Error('G-88 June rerun requires the assigned GDP-QAC ports.')
}

const target = await loadPrivateTarget(config)
const targetAdvances = await privateRead<{ id: string }>(config,
  'SELECT id FROM advance WHERE voucher_no=$1', [TARGET_ADVANCE_VOUCHER])
if (targetAdvances.length !== 1) throw new Error('The G-88 target advance did not resolve to one P-6 record.')
const priorRuns = await privateRead<{ id: string; sequence: number; status: string; frozen: boolean }>(config, `
  SELECT DISTINCT pr.id,pr.sequence,pr.status,pr.frozen
  FROM advance a
  JOIN payslip s ON s.person_id=a.person_id
  JOIN payroll_run pr ON pr.id=s.payroll_run_id
  JOIN accounting_period ap ON ap.id=pr.accounting_period_id
  WHERE a.voucher_no=$1 AND ap.year_month='2026-06' AND pr.version_kind='payment' AND pr.pay_cycle_id IS NULL
  ORDER BY pr.sequence`, [TARGET_ADVANCE_VOUCHER])
if (priorRuns.length < 1 || priorRuns.length > 2 || priorRuns[0]!.sequence !== 1
  || (priorRuns.length === 2 && priorRuns[1]!.sequence !== 2)) {
  throw new Error(`The rerun checkpoint expected June sequence 1 and at most one sequence-2 replacement; found ${priorRuns.length} runs.`)
}
const ownerRunId = priorRuns[0]!.id
const existingReplacement = priorRuns.find((candidate) => candidate.sequence === 2)
let sensitive = [...await loadSensitiveIdentifiers(config, target), ownerRunId, ...(existingReplacement ? [existingReplacement.id] : [])]
let stage = 'rerun'
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
try {
  const page = await loginAs(context, actor, config)
  const run = existingReplacement
    ? { id: existingReplacement.id, sequence: existingReplacement.sequence, status: existingReplacement.status, halts: [] as Array<{ code?: string }> }
    : await evidenceStep({
      page, config, actor, screen: 'P-2', action: 'Rerun the June Shutdown monthly payment version',
      expected: 'Sequence 2 takes the current JOD 400 owner while releasing the provisional sequence-1 posting.',
      evidenceKey: 'g88-june-payment-rerun', identifiers: sensitive,
      fn: () => p2.runPayroll(page, { month: '2026-06', scope: target.department, stage: 'payment' }, { config, evidence: 'none' }),
    }) as { id: string; sequence: number; status: string; halts: Array<{ code?: string }> }
  const runId = String(run.id ?? '')
  if (!/^[A-Z0-9]{20,}$/.test(runId) || run.sequence !== 2) {
    throw new Error('P-2 did not create the expected June sequence-2 replacement run.')
  }
  sensitive = [...sensitive, runId]

  stage = 'p4-owner'
  const ownerSlip = await evidenceStep({
    page, config, actor, screen: 'P-4', action: 'Reopen the June owning payslip version',
    expected: 'P-4 sequence 1 retains its single JOD 400 advance-repayment line.',
    evidenceKey: 'g88-june-rerun-p4-owner', identifiers: sensitive,
    fn: () => p4.readPayslip(page, { person: target.employeeNumber, month: '2026-06', version: ownerRunId }, { config, evidence: 'none' }),
  }) as { version: string; versionOptions: Array<{ value: string; label: string }>; status: string; net: string; lines: Array<{ type: string; amount: string }> }
  stage = 'p4-replacement'
  const replacementSlip = await evidenceStep({
    page, config, actor, screen: 'P-4', action: 'Read the June replacement payslip version',
    expected: 'P-4 sequence 2 has no second JOD 400 advance-repayment line.',
    evidenceKey: 'g88-june-rerun-p4-replacement', identifiers: sensitive,
    fn: () => p4.readPayslip(page, { person: target.employeeNumber, month: '2026-06', version: runId }, { config, evidence: 'none' }),
  }) as { version: string; versionOptions: Array<{ value: string; label: string }>; status: string; net: string; lines: Array<{ type: string; amount: string }> }

  stage = 'p6'
  const p6History = await evidenceStep({
    page, config, actor, screen: 'P-6', action: 'Confirm June recovery ownership after rerun',
    expected: 'The June schedule shows JOD 400 recovered, JOD 0 outstanding and sequence 2 as the current owning run.',
    evidenceKey: 'g88-june-rerun-p6-final', identifiers: sensitive,
    fn: () => p6.readInstallments(page, { id: targetAdvances[0]!.id, keepOpen: true }, { config, evidence: 'none' }),
  }) as { rows: Array<{ key: string; text: string }> }

  const state = readback(config, `WITH target AS (
      SELECT a.id AS advance_id,ai.sequence AS installment_sequence,ai.amount,ai.due_period,
        ai.posted_payslip_line_id,ai.allocation_payroll_run_id,ai.allocation_period_ref,
        ai.allocation_pay_cycle_id,p.id AS person_id
      FROM advance a JOIN advance_installment ai ON ai.advance_id=a.id JOIN person p ON p.id=a.person_id
      WHERE a.voucher_no='${TARGET_ADVANCE_VOUCHER}' AND ai.cancelled_at IS NULL
    ), june_runs AS (
      SELECT DISTINCT pr.id,pr.sequence,pr.status,pr.frozen
      FROM payroll_run pr JOIN accounting_period ap ON ap.id=pr.accounting_period_id
      JOIN payslip s ON s.payroll_run_id=pr.id JOIN target t ON t.person_id=s.person_id
      WHERE ap.year_month='2026-06' AND pr.version_kind='payment' AND pr.pay_cycle_id IS NULL
    ), target_lines AS (
      SELECT e.payroll_run_id,e.payslip_line_id,pl.amount
      FROM target t JOIN advance_instalment_allocation_event e
        ON e.advance_id=t.advance_id AND e.sequence=t.installment_sequence
      JOIN payslip_line pl ON pl.id=e.payslip_line_id AND pl.line_type='advance_repayment'
    )
    SELECT json_build_object(
      'database',current_database(),'alias','${ALIAS}',
      'runs',(SELECT coalesce(json_agg(json_build_object('sequence',jr.sequence,'status',jr.status,'frozen',jr.frozen,
        'payslipCount',(SELECT count(*) FROM payslip s WHERE s.payroll_run_id=jr.id),
        'targetRecoveryLines',(SELECT count(*) FROM target_lines tl WHERE tl.payroll_run_id=jr.id),
        'targetLineAmount',(SELECT coalesce(sum(tl.amount),0)::text FROM target_lines tl WHERE tl.payroll_run_id=jr.id)
        ) ORDER BY jr.sequence),'[]'::json) FROM june_runs jr),
      'runCount',(SELECT count(*) FROM june_runs),
      'target',(SELECT json_build_object('amount',amount::text,'duePeriod',due_period,
        'posted',posted_payslip_line_id IS NOT NULL,
        'ownerSequence',(SELECT sequence FROM payroll_run WHERE id=allocation_payroll_run_id),
        'ownerPeriod',allocation_period_ref,'ownerCycleIsNull',allocation_pay_cycle_id IS NULL,
        'currentOwnerLineCount',(SELECT count(*) FROM payslip_line pl JOIN payslip s ON s.id=pl.payslip_id
          WHERE pl.id=posted_payslip_line_id AND pl.line_type='advance_repayment'
            AND s.payroll_run_id=allocation_payroll_run_id),
        'currentOwnerLineAmount',(SELECT pl.amount::text FROM payslip_line pl WHERE pl.id=posted_payslip_line_id),
        'activeRecoveredAmount',CASE WHEN posted_payslip_line_id IS NOT NULL THEN amount ELSE 0 END::text,
        'outstanding',CASE WHEN posted_payslip_line_id IS NOT NULL THEN '0.0000' ELSE amount::text END
        ) FROM target),
      'targetRecoveryLineCount',(SELECT count(*) FROM target_lines),
      'targetRecoveryAmount',(SELECT coalesce(sum(amount),0)::text FROM target_lines),
      'releasedProvisionalEventCount',(SELECT count(*) FROM target t JOIN advance_instalment_allocation_event e
        ON e.advance_id=t.advance_id AND e.sequence=t.installment_sequence
        JOIN june_runs old_run ON old_run.id=e.payroll_run_id AND old_run.sequence=1
        JOIN june_runs new_run ON new_run.id=e.related_run_id AND new_run.sequence=2
        WHERE e.event_type='released' AND e.period_ref='2026-06'),
      'events',(SELECT coalesce(json_agg(json_build_object('type',e.event_type,'period',e.period_ref,
        'targetPeriod',e.target_period_ref,'amount',e.amount::text,
        'runSequence',(SELECT sequence FROM payroll_run WHERE id=e.payroll_run_id),
        'relatedRunSequence',(SELECT sequence FROM payroll_run WHERE id=e.related_run_id),
        'cycleOwnerIsNull',e.pay_cycle_id IS NULL) ORDER BY e.occurred_at),'[]'::json)
        FROM target t JOIN advance_instalment_allocation_event e
          ON e.advance_id=t.advance_id AND e.sequence=t.installment_sequence)
    )::text`, 'g88-june-rerun-readback')
  const ownerTargetLines = ownerSlip.lines.filter((line) => /advance|سلفة|قسط/.test(line.type)
    && Number(line.amount.replaceAll(',', '')) === 400)
  const replacementTargetLines = replacementSlip.lines.filter((line) => /advance|سلفة|قسط/.test(line.type)
    && Number(line.amount.replaceAll(',', '')) === 400)
  const p6Text = p6History.rows.map((row) => row.text).join(' ')
  const p6ShowsRecovered = /2026-06/.test(p6Text) && /400[.,]0{2,4}/.test(p6Text) && /0[.,]0{2,4}/.test(p6Text)
  const pass = (run.status.includes('مكتمل') || run.status === 'completed' || run.status === 'frozen') && run.halts.length === 0
    && Number(state.runCount) === 2 && state.runs[0]?.sequence === 1 && state.runs[1]?.sequence === 2
    && state.target.posted === true && state.target.ownerSequence === 2 && state.target.ownerPeriod === '2026-06'
    && state.target.ownerCycleIsNull === true && Number(state.target.currentOwnerLineCount) === 1
    && state.target.currentOwnerLineAmount === '400.0000' && state.target.activeRecoveredAmount === '400.0000'
    && state.target.outstanding === '0.0000' && Number(state.releasedProvisionalEventCount) === 1
    && Number(state.targetRecoveryLineCount) === 2 && Number(state.targetRecoveryAmount) === 800
    && Number(state.runs[0]?.targetRecoveryLines) === 1 && Number(state.runs[0]?.targetLineAmount) === 400
    && Number(state.runs[1]?.targetRecoveryLines) === 1 && Number(state.runs[1]?.targetLineAmount) === 400
    && ownerSlip.version === ownerRunId && replacementSlip.version === runId
    && ownerTargetLines.length === 1 && replacementTargetLines.length === 1 && p6ShowsRecovered

  saveJson(config, 'g88-june-rerun.json', {
    database, alias: ALIAS,
    expected: { currentOwnerSequence: 2, currentOwnerLineCount: 1, releasedSequence1EventCount: 1, recovered: '400.0000', outstanding: '0.0000' },
    p2: { sequence: run.sequence, status: run.status, haltCount: run.halts.length, rerunAlreadyPerformed: Boolean(existingReplacement) },
    p4: {
      ownerSequence1: { selectedVersion: ownerSlip.version === ownerRunId, displayedNet: ownerSlip.net, targetLineCount: ownerTargetLines.length },
      replacementSequence2: { selectedVersion: replacementSlip.version === runId, displayedNet: replacementSlip.net, targetLineCount: replacementTargetLines.length },
    },
    p6: { rowCount: p6History.rows.length, showsJune400RecoveredAndZeroOutstanding: p6ShowsRecovered },
    readback: state,
    result: pass ? 'PASS' : 'FAILED',
    classification: pass ? 'PASS' : 'uncertain',
    priorAssertion: {
      result: 'FAILED', classification: 'harness',
      reason: 'The first assertion counted both historical payslip versions as active. The replacement released the sequence-1 posting and moved the live installment pointer to sequence 2.',
    },
  })
  if (!pass) throw new Error('The June replacement run changed the single recovery owner or created a duplicate deduction.')
  process.stdout.write('PASS G-88 June rerun: sequence 2 is the sole live JOD 400 owner; the sequence-1 provisional posting was released and P-6 shows JOD 0 outstanding.\n')
} catch (error) {
  const status = typeof error === 'object' && error !== null && 'status' in error ? Number((error as { status: unknown }).status) : null
  saveJson(config, 'g88-june-rerun.json', {
    database, alias: ALIAS, stage,
    result: 'BLOCKED', classification: status === 429 ? 'environment/setup'
      : status !== null && status >= 400 ? 'product'
        : error instanceof Error && 'kind' in error ? 'harness' : 'uncertain',
    errorKind: typeof error === 'object' && error !== null && 'kind' in error ? String((error as { kind: unknown }).kind) : null,
  })
  throw error
} finally {
  await closeContext(context)
  await browser.close()
}
