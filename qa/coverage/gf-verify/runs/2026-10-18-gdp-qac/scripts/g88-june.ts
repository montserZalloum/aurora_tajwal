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
if (config.expectedDb !== database || config.apiPort !== 3763 || config.appPort !== 4963) {
  throw new Error('G-88 June payment requires the guarded GDP-QAC clone and its assigned ports.')
}

const target = await loadPrivateTarget(config)
let sensitive = await loadSensitiveIdentifiers(config, target)
const advanceRows = await privateRead<{ id: string; amount: string; duePeriod: string }>(config, `
  SELECT a.id,ai.amount::text AS amount,ai.due_period AS "duePeriod"
  FROM advance a JOIN advance_installment ai ON ai.advance_id=a.id
  WHERE a.voucher_no=$1 AND ai.cancelled_at IS NULL AND ai.posted_payslip_line_id IS NULL`, [TARGET_ADVANCE_VOUCHER])
if (advanceRows.length !== 1 || advanceRows[0]!.duePeriod !== '2026-06' || Number(advanceRows[0]!.amount) !== 400) {
  throw new Error('June requires exactly one outstanding JOD 400 target instalment due in 2026-06.')
}
const advance = advanceRows[0]!
const attendanceRows = await privateRead<{ count: number; payableSeconds: number }>(config, `
  SELECT count(DISTINCT entry_date)::int AS count,coalesce(sum(payable_seconds),0)::int AS "payableSeconds" FROM attendance_record
  WHERE person_id=$1 AND entry_date >= DATE '2026-06-01' AND entry_date < DATE '2026-07-01'`, [target.personId])
if (attendanceRows[0]?.count !== 22 || attendanceRows[0].payableSeconds !== 22 * 12 * 3600) {
  throw new Error('June requires the confirmed 22-day, 12-hours-per-day T-5 attendance setup.')
}
const expectedNetBeforeAdvance = Math.round((attendanceRows[0].payableSeconds / 3600) * (Number(target.payRate) / 12) * 10_000) / 10_000
const expectedRecovery = Math.min(Number(advance.amount), expectedNetBeforeAdvance)
if (expectedNetBeforeAdvance !== 440 || expectedRecovery !== 400) {
  throw new Error('Independent June expected-value arithmetic changed; re-evaluate the workday and PD-394 cap inputs.')
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
try {
  const page = await loginAs(context, actor, config)
  const run = await evidenceStep({
    page, config, actor, screen: 'P-2', action: 'Compute the June Shutdown monthly payment version',
    expected: 'The June payment version applies the eligible carried whole instalment once under the independent JOD 440 net-cap oracle.',
    evidenceKey: 'g88-june-monthly-payment', identifiers: sensitive,
    fn: () => p2.runPayroll(page, { month: '2026-06', scope: target.department, stage: 'payment' }, { config, evidence: 'none' }),
  }) as { id: string; sequence: number; status: string; halts: Array<{ code?: string }> }
  const runId = String(run.id ?? '')
  const sequence = Number(run.sequence)
  if (!/^[A-Z0-9]{20,}$/.test(runId) || !Number.isSafeInteger(sequence)) {
    throw new Error('P-2 June payment did not return a run id and sequence.')
  }
  sensitive = [...await loadSensitiveIdentifiers(config, target), runId, advance.id]

  const p4Slip = await evidenceStep({
    page, config, actor, screen: 'P-4', action: 'Read S002’s June payment payslip',
    expected: 'P-4 shows the current June payment slip and one JOD 400 advance-repayment line; SQL ties the line to the owning P-2 run.',
    evidenceKey: 'g88-june-monthly-p4-initial', identifiers: sensitive,
    fn: () => p4.readPayslip(page, { person: target.employeeNumber, month: '2026-06' }, { config, evidence: 'none' }),
  }) as { version: string; versionOptions: Array<{ value: string; label: string }>; status: string; net: string; lines: Array<{ type: string; amount: string }> }

  const p6History = await evidenceStep({
    page, config, actor, screen: 'P-6', action: 'Read the June target instalment allocation',
    expected: 'P-6 shows the JOD 400 target due in June and the current monthly-run allocation.',
    evidenceKey: 'g88-june-monthly-p6-initial', identifiers: sensitive, fullTrace: false,
    fn: () => p6.readInstallments(page, { id: advance.id, keepOpen: true }, { config, evidence: 'none' }),
  }) as { rows: Array<{ key: string; text: string }> }

  const state = readback(config, `WITH target AS (
      SELECT a.id AS advance_id,ai.sequence AS installment_sequence,ai.amount,ai.due_period,
        ai.posted_payslip_line_id,ai.allocation_payroll_run_id,ai.allocation_period_ref,
        ai.allocation_pay_cycle_id,p.id AS person_id
      FROM advance a JOIN advance_installment ai ON ai.advance_id=a.id JOIN person p ON p.id=a.person_id
      WHERE a.voucher_no='${TARGET_ADVANCE_VOUCHER}'
    ), selected AS (SELECT * FROM payroll_run WHERE id='${runId}')
    SELECT json_build_object(
      'database',current_database(),'alias','${ALIAS}',
      'run',(SELECT json_build_object('sequence',sequence,'status',status,'frozen',frozen,
        'payslipCount',(SELECT count(*) FROM payslip WHERE payroll_run_id=selected.id)) FROM selected),
      'target',(SELECT json_build_object('amount',amount::text,'duePeriod',due_period,
        'posted',posted_payslip_line_id IS NOT NULL,'ownerIsThisRun',allocation_payroll_run_id='${runId}',
        'ownerSequence',(SELECT sequence FROM payroll_run WHERE id=allocation_payroll_run_id),
        'ownerPeriod',allocation_period_ref,'ownerCycleIsNull',allocation_pay_cycle_id IS NULL,
        'ownerLineInThisRun',EXISTS(SELECT 1 FROM payslip_line pl JOIN payslip s ON s.id=pl.payslip_id
          WHERE s.payroll_run_id='${runId}' AND pl.id=posted_payslip_line_id)) FROM target),
      'targetRecoveryLines',(SELECT count(*) FROM target t JOIN advance_instalment_allocation_event e
        ON e.advance_id=t.advance_id AND e.sequence=t.installment_sequence AND e.payroll_run_id='${runId}'
        JOIN payslip_line pl ON pl.id=e.payslip_line_id AND pl.line_type='advance_repayment'),
      'targetLineAmount',(SELECT coalesce(sum(pl.amount),0)::text FROM target t
        JOIN advance_instalment_allocation_event e ON e.advance_id=t.advance_id AND e.sequence=t.installment_sequence
          AND e.payroll_run_id='${runId}'
        JOIN payslip_line pl ON pl.id=e.payslip_line_id AND pl.line_type='advance_repayment'),
      'netBeforeAdvance',(SELECT (coalesce(sum(s.net),0)+coalesce(sum((SELECT sum(pl.amount) FROM payslip_line pl
        WHERE pl.payslip_id=s.id AND pl.line_type='advance_repayment')),0))::text
        FROM payslip s JOIN target t ON t.person_id=s.person_id WHERE s.payroll_run_id='${runId}'),
      'lineTotals',(SELECT coalesce(json_agg(json_build_object('type',line_type,'amount',amount::text,'count',line_count)),'[]'::json)
        FROM (SELECT pl.line_type,sum(pl.amount) AS amount,count(*) AS line_count
          FROM payslip s JOIN target t ON t.person_id=s.person_id JOIN payslip_line pl ON pl.payslip_id=s.id
          WHERE s.payroll_run_id='${runId}' GROUP BY pl.line_type) totals),
      'events',(SELECT coalesce(json_agg(json_build_object('type',e.event_type,'period',e.period_ref,
        'targetPeriod',e.target_period_ref,'amount',e.amount::text,'thisRun',e.payroll_run_id='${runId}') ORDER BY e.occurred_at),'[]'::json)
        FROM target t JOIN advance_instalment_allocation_event e
          ON e.advance_id=t.advance_id AND e.sequence=t.installment_sequence)
    )::text`, 'g88-june-initial-readback')

  const p6Text = p6History.rows.map((row) => row.text).join(' ')
  const p6ShowsJune400 = /2026-06/.test(p6Text) && /400[.,]0{2,4}/.test(p6Text)
  const p4SelectedRun = p4Slip.versionOptions.length === 0 || p4Slip.version === runId
  const p4TargetLines = p4Slip.lines.filter((line) => /advance|سلفة|قسط/.test(line.type) && Number(line.amount.replaceAll(',', '')) === 400)
  const pass = Number(state.run.sequence) === sequence && state.run.frozen === false
    && state.target.amount === '400.0000' && state.target.duePeriod === '2026-06'
    && state.target.ownerIsThisRun === true && state.target.ownerSequence === sequence
    && state.target.ownerCycleIsNull === true && Number(state.targetRecoveryLines) === 1
    && Number(state.targetLineAmount) === 400 && Number(state.netBeforeAdvance) === expectedNetBeforeAdvance
    && p4SelectedRun && p4TargetLines.length === 1 && p6ShowsJune400

  saveJson(config, 'g88-june-initial.json', {
    database,
    alias: ALIAS,
    expected: {
      attendanceDays: attendanceRows[0].count,
      payableHours: attendanceRows[0].payableSeconds / 3600,
      dailyRate: target.payRate,
      hourlyRate: Number(target.payRate) / 12,
      netBeforeAdvance: expectedNetBeforeAdvance,
      dueInstalment: advance.amount,
      targetRecovery: expectedRecovery,
      outstandingAfterRecovery: 0,
      owner: 'June monthly payment run; no eligible June pay cycle is assigned to the current primary contract.',
    },
    actual: {
      run: { sequence, status: run.status, frozen: state.run.frozen, payslipCount: state.run.payslipCount, haltCount: run.halts.length },
      state,
      p4: { selectedRunVersion: p4SelectedRun, status: p4Slip.status, displayedNet: p4Slip.net, targetLineCount: p4TargetLines.length },
      p6: { rows: p6History.rows.length, showsJune400: p6ShowsJune400 },
    },
    result: pass ? 'PASS' : 'FAILED',
  })
  if (!pass) throw new Error('June initial run did not match the net-cap, single-line and monthly-owner oracle.')
  process.stdout.write(`PASS G-88 June initial payment: sequence ${sequence} provisionally owns one JOD 400 recovery line; net before advances is JOD ${expectedNetBeforeAdvance}.\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
