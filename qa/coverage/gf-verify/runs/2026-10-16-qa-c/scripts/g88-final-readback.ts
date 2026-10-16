import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { p6 } from '../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_gfvc_advready'
const cycleId = '01M4ZPK1FYCNXTTF8GR5YWX4G0'
const actor = 'QA-SHUT0405-PAYROLL'
if (config.expectedDb !== database || config.apiPort !== 3743 || config.appPort !== 4943) {
  throw new HarnessError('CONFIGURATION', 'G-88 final read-back requires the guarded lane C Shutdown clone and ports.')
}

const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const queryJson = (sql: string, name: string) => JSON.parse(readonlyQuery(sql, { name, config }).result.trim()) as Record<string, any>
const save = (name: string, value: unknown) => {
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, 'data', name), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}

const finalReadback = queryJson(`
  WITH targets AS (
    SELECT 'S002' alias, a.id advance_id, ai.sequence, ai.due_period, ai.amount installment_amount,
      ai.posted_payslip_line_id, ai.allocation_payroll_run_id, ai.allocation_period_ref, ai.allocation_pay_cycle_id,
      p.id person_id
    FROM advance a JOIN advance_installment ai ON ai.advance_id=a.id JOIN person p ON p.id=a.person_id
    WHERE a.voucher_no='QA-GFVC-G88-CYCLE-S002' AND ai.cancelled_at IS NULL
    UNION ALL
    SELECT 'S014', a.id, ai.sequence, ai.due_period, ai.amount, ai.posted_payslip_line_id, ai.allocation_payroll_run_id,
      ai.allocation_period_ref, ai.allocation_pay_cycle_id, p.id
    FROM advance a JOIN advance_installment ai ON ai.advance_id=a.id JOIN person p ON p.id=a.person_id
    WHERE a.voucher_no='QA-SHUT0405-ADV-S014' AND ai.cancelled_at IS NULL
  ), event_summary AS (
    SELECT t.alias, count(e.id) FILTER (WHERE e.event_type='allocation') allocation_count,
      count(e.id) FILTER (WHERE e.event_type='carried_forward') carried_forward_count,
      count(e.id) FILTER (WHERE e.event_type='recovered') recovered_count,
      count(e.id) FILTER (WHERE e.event_type='recovered' AND e.pay_cycle_id IS NOT NULL) cycle_recovered_count,
      count(e.id) FILTER (WHERE e.event_type='recovered' AND e.pay_cycle_id IS NULL) monthly_recovered_count,
      coalesce(json_agg(json_build_object('eventType',e.event_type,'runSequence',r.sequence,'versionKind',r.version_kind,
        'periodRef',e.period_ref,'targetPeriodRef',e.target_period_ref,'payCycleId',e.pay_cycle_id,'amount',e.amount::text,
        'runId',e.payroll_run_id) ORDER BY e.occurred_at,e.id) FILTER (WHERE e.id IS NOT NULL), '[]'::json) events
    FROM targets t LEFT JOIN advance_instalment_allocation_event e ON e.advance_id=t.advance_id AND e.sequence=t.sequence
      LEFT JOIN payroll_run r ON r.id=e.payroll_run_id
    GROUP BY t.alias
  ), line_summary AS (
    SELECT t.alias,
      coalesce(json_agg(json_build_object('runId',r.id,'runSequence',r.sequence,'versionKind',r.version_kind,
        'payCycleId',r.pay_cycle_id,'periodRef',e.period_ref,'amount',e.amount::text,'lineAmount',l.amount::text)
        ORDER BY r.sequence) FILTER (WHERE e.id IS NOT NULL), '[]'::json) lines
    FROM targets t LEFT JOIN advance_instalment_allocation_event e ON e.advance_id=t.advance_id
      AND e.sequence=t.sequence AND e.event_type='recovered'
    LEFT JOIN payroll_run r ON r.id=e.payroll_run_id
    LEFT JOIN payslip_line l ON l.id=e.payslip_line_id
    GROUP BY t.alias
  )
  SELECT json_build_object(
    'database',current_database(),
    'cycleRuns',(SELECT coalesce(json_agg(json_build_object('id',r.id,'sequence',r.sequence,'status',r.status,
      'versionKind',r.version_kind,'frozen',r.frozen) ORDER BY r.sequence),'[]'::json) FROM payroll_run r WHERE r.pay_cycle_id=${quote(cycleId)}),
    'S002',(SELECT json_build_object('amount',t.installment_amount::text,'duePeriod',t.due_period,'postedLineId',t.posted_payslip_line_id,
      'allocationRunId',t.allocation_payroll_run_id,'allocationPeriodRef',t.allocation_period_ref,'allocationCycleId',t.allocation_pay_cycle_id,
      'events',json_build_object('allocation_count',e.allocation_count,'carried_forward_count',e.carried_forward_count,
        'recovered_count',e.recovered_count,'cycle_recovered_count',e.cycle_recovered_count,
        'monthly_recovered_count',e.monthly_recovered_count,'events',e.events),'lines',l.lines)
      FROM targets t JOIN event_summary e USING(alias) JOIN line_summary l USING(alias) WHERE t.alias='S002'),
    'S014',(SELECT json_build_object('amount',t.installment_amount::text,'duePeriod',t.due_period,'postedLineId',t.posted_payslip_line_id,
      'allocationRunId',t.allocation_payroll_run_id,'allocationPeriodRef',t.allocation_period_ref,'allocationCycleId',t.allocation_pay_cycle_id,
      'events',json_build_object('allocation_count',e.allocation_count,'carried_forward_count',e.carried_forward_count,
        'recovered_count',e.recovered_count,'cycle_recovered_count',e.cycle_recovered_count,
        'monthly_recovered_count',e.monthly_recovered_count,'events',e.events),'lines',l.lines)
      FROM targets t JOIN event_summary e USING(alias) JOIN line_summary l USING(alias) WHERE t.alias='S014'),
    'monthlyMayLines',(SELECT json_build_object(
      'S002',coalesce((SELECT json_agg(json_build_object('amount',pl.amount::text)) FROM payslip_line pl JOIN payslip s ON s.id=pl.payslip_id
        JOIN targets t ON t.person_id=s.person_id AND t.alias='S002' WHERE s.payroll_run_id=r.id AND pl.line_type='advance_repayment'),'[]'::json),
      'S014',coalesce((SELECT json_agg(json_build_object('amount',pl.amount::text)) FROM payslip_line pl JOIN payslip s ON s.id=pl.payslip_id
        JOIN targets t ON t.person_id=s.person_id AND t.alias='S014' WHERE s.payroll_run_id=r.id AND pl.line_type='advance_repayment'),'[]'::json),
      'runId',r.id,'sequence',r.sequence)
      FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
      WHERE ap.year_month='2026-05' AND ap.department_id=(SELECT department_id FROM employment_contract ec
        JOIN person p ON p.primary_contract_id=ec.id WHERE p.master_job_number='90001') ORDER BY r.started_at DESC LIMIT 1),
    'settlement',(SELECT json_build_object('status',s.status,'periodRef',s.period_ref,'gross',s.gross::text,
      'deductions',s.deductions::text,'net',s.net::text,'netPayable',s.net_payable::text,
      's002AdvanceDeductionLineAmount',coalesce((SELECT sum(abs(pl.amount)) FROM advance_installment ai
        JOIN payslip_line pl ON pl.id=ai.posted_payslip_line_id JOIN payslip p ON p.id=pl.payslip_id
        WHERE ai.advance_id=(SELECT advance_id FROM targets WHERE alias='S002') AND ai.sequence=1 AND p.id=ANY(s.payslip_ids)),0)::text,
      's002DueMayTotal',coalesce((SELECT sum(ai.amount) FROM advance_installment ai
        WHERE ai.advance_id IN (SELECT advance_id FROM targets WHERE alias='S002' UNION ALL
          SELECT a.id FROM advance a JOIN person p ON p.id=a.person_id WHERE p.master_job_number='90001')
          AND ai.due_period='2026-05' AND ai.cancelled_at IS NULL),0)::text,
      'advanceRepaymentLines',(SELECT coalesce(json_agg(json_build_object('lineId',pl.id,'amount',pl.amount::text)),'[]'::json)
        FROM payslip_line pl WHERE pl.payslip_id=ANY(s.payslip_ids) AND pl.line_type='advance_repayment'),
      'instructionAmount',(SELECT pi.amount::text FROM payment_instruction pi WHERE pi.settlement_id=s.id ORDER BY pi.id LIMIT 1))
      FROM settlement s WHERE s.pay_cycle_id=${quote(cycleId)} AND s.person_id=(SELECT person_id FROM targets WHERE alias='S002')
        AND s.superseded_by_settlement_id IS NULL ORDER BY s.settled_at DESC LIMIT 1)
  )::text
`, 'g88-final-allocation-and-settlement-readback')

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
try {
  const page = await loginAs(context, actor, config)
  const s002Id = String(queryJson(`SELECT json_build_object('id',id)::text FROM advance WHERE voucher_no='QA-GFVC-G88-CYCLE-S002'`, 'g88-s002-id').id)
  const s014Id = String(queryJson(`SELECT json_build_object('id',id)::text FROM advance WHERE voucher_no='QA-SHUT0405-ADV-S014'`, 'g88-s014-id').id)
  const s002Ui = await p6.readInstallments(page, { id: s002Id, keepOpen: true }, {
    config, evidence: 'full', evidenceKey: 'g88-p6-s002-recovery-history',
  })
  const s014Ui = await p6.readInstallments(page, { id: s014Id }, {
    config, evidence: 'full', evidenceKey: 'g88-p6-s014-recovery-history',
  })
  const s002Text = s002Ui.rows.find((row) => row.text.includes('2026-05'))?.text ?? ''
  const s014Text = s014Ui.rows.find((row) => row.text.includes('2026-05'))?.text ?? ''
  const s002 = finalReadback.S002 as Record<string, any>
  const s014 = finalReadback.S014 as Record<string, any>
  const settlement = finalReadback.settlement as Record<string, any> | null
  const monthly = finalReadback.monthlyMayLines as Record<string, any> | null
  const activeRecovered = (row: Record<string, any>) => row.events.events.filter((event: Record<string, any>) =>
    event.eventType === 'recovered' && event.runId === row.allocationRunId).length
  const currentSettlementLine = settlement?.advanceRepaymentLines?.find((line: Record<string, any>) => line.lineId === s002.postedLineId)
  const verdicts = {
    S002OneActiveCycleRecoveryAfterRelease: activeRecovered(s002) === 1 && s002.events.cycle_recovered_count === 2
      && s002.events.monthly_recovered_count === 0 && Number(s002.amount) === 20,
    S014OneActiveCycleRecoveryAfterRelease: activeRecovered(s014) === 1 && s014.events.cycle_recovered_count === 2
      && s014.events.monthly_recovered_count === 0 && Number(s014.amount) === 70,
    overlappingMonthlySkippedBoth: !!monthly && (monthly.S002 as unknown[]).length === 0 && (monthly.S014 as unknown[]).length === 0,
    replacementHasOneActiveRecoveryPerInstalment: activeRecovered(s002) === 1 && activeRecovered(s014) === 1
      && !!s002.postedLineId && !!s014.postedLineId,
    P6ShowsArabicRunHalfAmount: s002Text.includes('استرداد') && s002Text.includes('نصف الدورة') && s002Text.includes('الإصدار') && s002Text.includes('20')
      && s014Text.includes('استرداد') && s014Text.includes('نصف الدورة') && s014Text.includes('الإصدار') && s014Text.includes('70'),
    P12CarriesCycleDeduction: !!settlement && settlement.status === 'settled' && !!currentSettlementLine
      && Number(currentSettlementLine.amount) === Number(settlement.s002DueMayTotal)
      && Number(settlement.s002AdvanceDeductionLineAmount) === Number(settlement.s002DueMayTotal)
      && Number(settlement.instructionAmount) === Number(settlement.netPayable),
  }
  const result = { database, actor, independentExpected: {
    S002: 'May JOD 20 is recovered once in the eligible free-date cycle half; the overlapping monthly run does not recover it.',
    S014: 'May JOD 70 is recovered once in its primary-contract source cycle half; the later isolated overlapping cycle cannot take ownership.',
    P12: 'The frozen cycle settlement includes S002’s JOD 20 advance deduction.',
  }, finalReadback, ui: { S002: s002Ui, S014: s014Ui }, verdicts,
    result: Object.values(verdicts).every(Boolean) ? 'PASS' : 'FAILED' }
  save('g88-advance-cycle-allocation.json', result)
  process.stdout.write(`${result.result} G-88 final read-back ${JSON.stringify(verdicts)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
