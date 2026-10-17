import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { p2, p6, p9, p12 } from '../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_gdv2_shut_g88_r3'
const actor = 'QA-SHUT0405-PAYROLL'
if (config.expectedDb !== database || config.apiPort !== 3752 || config.appPort !== 4952) {
  throw new HarnessError('CONFIGURATION', 'G-88 allocation needs the qa2 Shutdown clone and assigned ports.')
}

const save = (name: string, value: unknown) => {
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, 'data', name), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const queryJson = (sql: string, name: string) => JSON.parse(readonlyQuery(sql, { name, config }).result.trim()) as Record<string, any>
const runIdOf = (run: Record<string, any>, label: string) => {
  const runId = String(run.id ?? '')
  if (!/^[A-Z0-9]{20,}$/.test(runId)) throw new HarnessError('AUTOMATION', `${label} did not return a stable run id.`)
  return runId
}
const sequenceOf = (run: Record<string, any>, label: string) => {
  const sequence = Number(run.sequence)
  if (!Number.isSafeInteger(sequence) || sequence < 1) throw new HarnessError('AUTOMATION', `${label} did not return a positive run sequence.`)
  return sequence
}

const preflight = queryJson(`
  WITH cycle AS (
    SELECT id, legal_entity_id, kind, status, period_start, period_end, advance_batch_id
    FROM pay_cycle WHERE id='01M4ZPK1FYCNXTTF8GR5YWX4G0'
  ), target AS (
    SELECT a.voucher_no, a.id advance_id, p.id person_id, ec.id contract_id, ec.department_id,
      ai.sequence, ai.due_period, ai.amount, ai.posted_payslip_line_id,
      EXISTS (SELECT 1 FROM pay_cycle_participation pp, cycle c
        WHERE pp.pay_cycle_id=c.id AND pp.person_id=p.id AND pp.employment_contract_id=ec.id) AS cycle_participant,
      EXISTS (SELECT 1 FROM pay_cycle_participation pp, cycle c
        WHERE pp.pay_cycle_id=c.id AND pp.person_id=p.id AND pp.employment_contract_id<>ec.id) AS secondary_cycle_participation,
      (SELECT count(*) FROM advance_instalment_allocation_event e
        WHERE e.advance_id=a.id AND e.sequence=ai.sequence) AS prior_events
    FROM advance a
    JOIN person p ON p.id=a.person_id
    JOIN employment_contract ec ON ec.id=p.primary_contract_id
    JOIN advance_installment ai ON ai.advance_id=a.id
    WHERE a.voucher_no IN ('QA-GFVC-G88-CYCLE-S002','QA-SHUT0405-ADV-S014')
      AND ai.due_period='2026-05' AND ai.cancelled_at IS NULL
  )
  SELECT json_build_object(
    'database', current_database(),
    'cycle', (SELECT row_to_json(c) FROM cycle c),
    'windows', (SELECT json_build_object(
      'allEntities', count(*),
      'cycleEntity', count(*) FILTER (WHERE w.legal_entity_id=(SELECT legal_entity_id FROM cycle)),
      'foreignEntities', count(*) FILTER (WHERE w.legal_entity_id<>(SELECT legal_entity_id FROM cycle)),
      'cycleDateOverlap', count(*) FILTER (WHERE w.legal_entity_id=(SELECT legal_entity_id FROM cycle)
        AND w.opens_at < ((SELECT period_end FROM cycle) + 1)::timestamptz
        AND w.closes_at > (SELECT period_start::timestamptz FROM cycle))
      ) FROM advance_request_window w),
    'candidates', (SELECT json_agg(json_build_object(
      'alias', CASE voucher_no WHEN 'QA-GFVC-G88-CYCLE-S002' THEN 'S002' ELSE 'S014' END,
      'advanceId', advance_id, 'personId', person_id, 'contractId', contract_id, 'departmentId', department_id,
      'sequence', sequence, 'duePeriod', due_period, 'amount', amount::text,
      'postedLineId', posted_payslip_line_id, 'cycleParticipant', cycle_participant,
      'secondaryCycleParticipation', secondary_cycle_participation, 'priorEvents', prior_events
    ) ORDER BY voucher_no) FROM target),
    'cycleRunCount', (SELECT count(*) FROM payroll_run r, cycle c WHERE r.pay_cycle_id=c.id),
    'monthlyRunCount', (SELECT count(*) FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
      WHERE ap.year_month='2026-05' AND ap.department_id=(SELECT department_id FROM target WHERE voucher_no='QA-GFVC-G88-CYCLE-S002'))
  )::text
`, 'g88-allocation-preflight')

const candidateByAlias = new Map((preflight.candidates as Array<Record<string, any>>).map((row) => [row.alias, row]))
const participant = candidateByAlias.get('S002')
const nonParticipant = candidateByAlias.get('S014')
if (preflight.database !== database || preflight.cycle?.status !== 'open' || preflight.cycle?.kind !== 'free_date'
  || preflight.cycle?.period_start !== '2026-04-13' || preflight.cycle?.period_end !== '2026-05-17'
  || !participant || participant.cycleParticipant !== true || Number(participant.amount) !== 20 || participant.duePeriod !== '2026-05'
  || !nonParticipant || nonParticipant.cycleParticipant !== true || Number(nonParticipant.amount) !== 70 || nonParticipant.duePeriod !== '2026-05'
  || participant.postedLineId !== null || nonParticipant.postedLineId !== null || Number(participant.priorEvents) !== 0 || Number(nonParticipant.priorEvents) !== 0
  || Number(preflight.cycleRunCount) !== 2 || Number(preflight.monthlyRunCount) !== 0) {
  throw new HarnessError('DATABASE', `G-88 advready preflight is not the prepared May baseline: ${JSON.stringify(preflight)}.`)
}
save('g88-allocation-preflight.json', {
  database,
  cycle: { ...preflight.cycle, advanceBatchId: null },
  windowCounts: preflight.windows,
  expected: { S002: { duePeriod: '2026-05', amount: 20, owner: 'P-9 cycle half' }, S014: { duePeriod: '2026-05', amount: 70, owner: 'P-9 cycle half' } },
  actualCandidates: (preflight.candidates as Array<Record<string, any>>).map(({ alias, duePeriod, amount, postedLineId, cycleParticipant, secondaryCycleParticipation, priorEvents }) => ({ alias, duePeriod, amount, posted: !!postedLineId, cycleParticipant, secondaryCycleParticipation, priorEvents })),
})

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
const checkpoints: Record<string, unknown> = {}
try {
  const page = await loginAs(context, actor, config)
  const visibleCycles = await p9.readFreeDateCycles(page, { config, evidence: 'shot', evidenceKey: 'g88-p9-cycle-visible' })
  const cycleId = String(preflight.cycle.id)
  if (!visibleCycles.some((row) => row.value === cycleId)) throw new HarnessError('SELECTOR_NOT_FOUND', 'P-9 does not show the prepared Shutdown cycle to payroll.')

  checkpoints.preexistingCycleAudit = queryJson(`
    SELECT json_build_object('runs',coalesce(json_agg(json_build_object('id',r.id,'sequence',r.sequence,
      'versionKind',r.version_kind,'status',r.status,'frozen',r.frozen) ORDER BY r.started_at,r.sequence),'[]'::json))::text
    FROM payroll_run r WHERE r.pay_cycle_id=${quote(cycleId)}
  `, 'g88-cycle-baseline-run-readback')

  const cyclePayment1 = await p2.runPayCycle(page, { cycleId, stage: 'payment' }, {
    config, evidence: 'full', evidenceKey: 'g88-cycle-payment-v1',
  }) as unknown as Record<string, any>
  const cyclePayment1Id = runIdOf(cyclePayment1, 'First cycle payment run')
  checkpoints.cyclePayment1 = { id: cyclePayment1Id, sequence: sequenceOf(cyclePayment1, 'First cycle payment run'), status: cyclePayment1.status }
  checkpoints.afterCyclePayment1 = queryJson(`
    SELECT json_build_object(
      'S002', (SELECT json_build_object('duePeriod',ai.due_period,'postedLineId',ai.posted_payslip_line_id,
        'allocationRunId',ai.allocation_payroll_run_id,'allocationCycleId',ai.allocation_pay_cycle_id,
        'allocationEvents',count(e.id) FILTER (WHERE e.event_type='allocation'),
        'recoveredEvents',count(e.id) FILTER (WHERE e.event_type='recovered'))
        FROM advance_installment ai LEFT JOIN advance_instalment_allocation_event e ON e.advance_id=ai.advance_id AND e.sequence=ai.sequence
        WHERE ai.advance_id=${quote(participant.advanceId)} AND ai.sequence=${participant.sequence}
        GROUP BY ai.advance_id,ai.sequence,ai.due_period,ai.posted_payslip_line_id,ai.allocation_payroll_run_id,ai.allocation_pay_cycle_id),
      'S014', (SELECT json_build_object('duePeriod',ai.due_period,'postedLineId',ai.posted_payslip_line_id,
        'allocationRunId',ai.allocation_payroll_run_id,'allocationCycleId',ai.allocation_pay_cycle_id,
        'allocationEvents',count(e.id) FILTER (WHERE e.event_type='allocation'),
        'recoveredEvents',count(e.id) FILTER (WHERE e.event_type='recovered'))
        FROM advance_installment ai LEFT JOIN advance_instalment_allocation_event e ON e.advance_id=ai.advance_id AND e.sequence=ai.sequence
        WHERE ai.advance_id=${quote(nonParticipant.advanceId)} AND ai.sequence=${nonParticipant.sequence}
        GROUP BY ai.advance_id,ai.sequence,ai.due_period,ai.posted_payslip_line_id,ai.allocation_payroll_run_id,ai.allocation_pay_cycle_id)
    )::text
  `, 'g88-after-cycle-payment-v1')

  const monthlyRun = await p2.runPayroll(page, {
    month: '2026-05', scope: String(participant.departmentId), stage: 'payment',
  }, { config, evidence: 'full', evidenceKey: 'g88-monthly-may-payment' }) as unknown as Record<string, any>
  const monthlyRunId = runIdOf(monthlyRun, 'May monthly run')
  const monthlySequence = sequenceOf(monthlyRun, 'May monthly run')
  const monthlyFreeze = await p2.freezeRun(page, {
    runId: monthlyRunId, sequence: monthlySequence, reason: 'تثبيت مسير مايو واختبار توزيع السلف',
  }, { config, evidence: 'full', evidenceKey: 'g88-monthly-may-freeze' })
  checkpoints.monthlyRun = { id: monthlyRunId, sequence: monthlySequence, status: monthlyRun.status, freeze: monthlyFreeze.status }
  checkpoints.afterMonthlyFreeze = queryJson(`
    WITH targets AS (
      SELECT 'S002' alias, p.id person_id FROM advance a JOIN person p ON p.id=a.person_id WHERE a.voucher_no='QA-GFVC-G88-CYCLE-S002'
      UNION ALL
      SELECT 'S014', p.id FROM advance a JOIN person p ON p.id=a.person_id WHERE a.voucher_no='QA-SHUT0405-ADV-S014'
    )
    SELECT json_build_object(
      'S002MonthlyLines', (SELECT coalesce(json_agg(json_build_object('amount',l.amount::text,'periodRef',s.period_ref)), '[]'::json)
        FROM payslip_line l JOIN payslip s ON s.id=l.payslip_id JOIN targets t ON t.person_id=s.person_id AND t.alias='S002'
        WHERE s.payroll_run_id=${quote(monthlyRunId)} AND l.line_type='advance_repayment'),
      'S014MonthlyLines', (SELECT coalesce(json_agg(json_build_object('amount',l.amount::text,'periodRef',s.period_ref)), '[]'::json)
        FROM payslip_line l JOIN payslip s ON s.id=l.payslip_id JOIN targets t ON t.person_id=s.person_id AND t.alias='S014'
        WHERE s.payroll_run_id=${quote(monthlyRunId)} AND l.line_type='advance_repayment'),
      'S014RecoveredMonthlyEvents', (SELECT count(*) FROM advance_instalment_allocation_event e
        WHERE e.advance_id=${quote(nonParticipant.advanceId)} AND e.sequence=${nonParticipant.sequence}
          AND e.event_type='recovered' AND e.pay_cycle_id IS NULL AND e.payroll_run_id=${quote(monthlyRunId)}),
      'S014CycleAllocationEvents', (SELECT count(*) FROM advance_instalment_allocation_event e
        WHERE e.advance_id=${quote(nonParticipant.advanceId)} AND e.sequence=${nonParticipant.sequence}
          AND e.event_type='allocation' AND e.pay_cycle_id=${quote(cycleId)})
    )::text
  `, 'g88-after-monthly-payment-freeze')

  const cyclePayment2 = await p2.runPayCycle(page, { cycleId, stage: 'payment' }, {
    config, evidence: 'full', evidenceKey: 'g88-cycle-payment-v2',
  }) as unknown as Record<string, any>
  const cyclePayment2Id = runIdOf(cyclePayment2, 'Replacement cycle payment run')
  const cyclePayment2Sequence = sequenceOf(cyclePayment2, 'Replacement cycle payment run')
  const cycleFreeze = await p2.freezeRun(page, {
    runId: cyclePayment2Id,
    sequence: cyclePayment2Sequence,
    reason: 'تثبيت دورة الإغلاق واختبار استرداد السلفة',
  }, { config, evidence: 'full', evidenceKey: 'g88-cycle-payment-v2-freeze' })
  checkpoints.cyclePayment2 = { id: cyclePayment2Id, sequence: cyclePayment2Sequence, status: cyclePayment2.status, freeze: cycleFreeze.status }

  const settlement = await p12.settlePersonCycle(page, { person: '90001', cycleId }, {
    config, evidence: 'full', evidenceKey: 'g88-p12-cycle-settlement-s002',
  }) as unknown as Record<string, any>
  checkpoints.cycleSettlement = settlement

  const finalReadback = queryJson(`
    WITH targets AS (
      SELECT 'S002' alias, a.id advance_id, ai.sequence, ai.due_period, ai.amount installment_amount,
        ai.posted_payslip_line_id, ai.allocation_payroll_run_id, ai.allocation_period_ref, ai.allocation_pay_cycle_id,
        p.id person_id
      FROM advance a JOIN advance_installment ai ON ai.advance_id=a.id JOIN person p ON p.id=a.person_id
      WHERE a.voucher_no='QA-GFVC-G88-CYCLE-S002' AND ai.cancelled_at IS NULL
      UNION ALL
      SELECT 'S014', a.id, ai.sequence, ai.amount, ai.posted_payslip_line_id, ai.allocation_payroll_run_id,
        ai.allocation_period_ref, ai.allocation_pay_cycle_id, p.id
      FROM advance a JOIN advance_installment ai ON ai.advance_id=a.id JOIN person p ON p.id=a.person_id
      WHERE a.voucher_no='QA-SHUT0405-ADV-S014' AND ai.cancelled_at IS NULL
    ),
    event_summary AS (
      SELECT t.alias, count(e.id) FILTER (WHERE e.event_type='allocation') allocation_count,
        count(e.id) FILTER (WHERE e.event_type='carried_forward') carried_forward_count,
        count(e.id) FILTER (WHERE e.event_type='recovered') recovered_count,
        count(e.id) FILTER (WHERE e.event_type='recovered' AND e.pay_cycle_id IS NOT NULL) cycle_recovered_count,
        count(e.id) FILTER (WHERE e.event_type='recovered' AND e.pay_cycle_id IS NULL) monthly_recovered_count,
        coalesce(json_agg(json_build_object('eventType',e.event_type,'runSequence',r.sequence,'versionKind',r.version_kind,
          'periodRef',e.period_ref,'targetPeriodRef',e.target_period_ref,'payCycleId',e.pay_cycle_id,'amount',e.amount::text)
          ORDER BY e.occurred_at,e.id) FILTER (WHERE e.id IS NOT NULL), '[]'::json) events
      FROM targets t LEFT JOIN advance_instalment_allocation_event e ON e.advance_id=t.advance_id AND e.sequence=t.sequence
        LEFT JOIN payroll_run r ON r.id=e.payroll_run_id
      GROUP BY t.alias
    ),
    line_summary AS (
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
      'S002', (SELECT json_build_object('amount',t.installment_amount::text,'duePeriod',t.due_period,'postedLineId',t.posted_payslip_line_id,
        'allocationRunId',t.allocation_payroll_run_id,'allocationPeriodRef',t.allocation_period_ref,'allocationCycleId',t.allocation_pay_cycle_id,
        'events',e.events,'lines',l.lines) FROM targets t JOIN event_summary e USING(alias) JOIN line_summary l USING(alias) WHERE t.alias='S002'),
      'S014', (SELECT json_build_object('amount',t.installment_amount::text,'duePeriod',t.due_period,'postedLineId',t.posted_payslip_line_id,
        'allocationRunId',t.allocation_payroll_run_id,'allocationPeriodRef',t.allocation_period_ref,'allocationCycleId',t.allocation_pay_cycle_id,
        'events',e.events,'lines',l.lines) FROM targets t JOIN event_summary e USING(alias) JOIN line_summary l USING(alias) WHERE t.alias='S014'),
      'settlement', (SELECT json_build_object('status',s.status,'periodRef',s.period_ref,'gross',s.gross::text,
        'deductions',s.deductions::text,'net',s.net::text,'netPayable',s.net_payable::text,
        's002AdvanceDeduction',coalesce((SELECT sum(abs(pl.amount)) FROM advance_installment ai
          JOIN payslip_line pl ON pl.id=ai.posted_payslip_line_id JOIN payslip p ON p.id=pl.payslip_id
          WHERE ai.advance_id=${quote(participant.advanceId)} AND ai.sequence=${participant.sequence} AND p.id=ANY(s.payslip_ids)),0)::text,
        'instructionAmount',(SELECT pi.amount::text FROM payment_instruction pi WHERE pi.settlement_id=s.id ORDER BY pi.id LIMIT 1))
        FROM settlement s WHERE s.pay_cycle_id=${quote(cycleId)} AND s.person_id=${quote(participant.personId)}
          AND s.superseded_by_settlement_id IS NULL ORDER BY s.settled_at DESC LIMIT 1)
    )::text
  `, 'g88-final-allocation-and-settlement-readback')
  checkpoints.finalReadback = finalReadback

  const s002Ui = await p6.readInstallments(page, { id: participant.advanceId, keepOpen: true }, {
    config, evidence: 'full', evidenceKey: 'g88-p6-s002-recovery-history',
  })
  const s002UiRow = s002Ui.rows.find((row) => row.text.includes('2026-05'))
  const s014Ui = await p6.readInstallments(page, { id: nonParticipant.advanceId, keepOpen: true }, {
    config, evidence: 'full', evidenceKey: 'g88-p6-s014-secondary-only-history',
  })
  checkpoints.p6History = { S002: s002Ui, S014: s014Ui }

  const s002 = finalReadback.S002 as Record<string, any>
  const s014 = finalReadback.S014 as Record<string, any>
  const settlementRow = finalReadback.settlement as Record<string, any> | null
  const monthlyS002 = (checkpoints.afterMonthlyFreeze as Record<string, any>).S002MonthlyLines as unknown[]
  const monthlyS014 = (checkpoints.afterMonthlyFreeze as Record<string, any>).S014MonthlyLines as Array<Record<string, any>>
  const s014MonthlyRow = s014Ui.rows.find((row) => row.text.includes('2026-05') || row.text.includes('2026-06'))
  const finalCases = {
    participantCycleOwnsOne: s002.events.recovered_count === 1 && s002.events.cycle_recovered_count === 1
      && s002.events.monthly_recovered_count === 0 && s002.lines.some((line: Record<string, any>) => line.runId === cyclePayment2Id && Math.abs(Number(line.amount)) === 20),
    monthlyRunSkipsParticipant: Array.isArray(monthlyS002) && monthlyS002.length === 0,
    secondCycleParticipantOwnedOnce: s014.events.recovered_count === 1 && s014.events.cycle_recovered_count === 1
      && s014.events.monthly_recovered_count === 0 && s014.lines.some((line: Record<string, any>) => line.runId === cyclePayment2Id && Math.abs(Number(line.amount)) === 70),
    replacementPaymentDoesNotDuplicate: s002.events.recovered_count === 1 && s002.events.cycle_recovered_count === 1,
    p6ArabicRecoveryHistory: !!s002UiRow && s002UiRow.text.includes('استرداد') && s002UiRow.text.includes('نصف الدورة')
      && s002UiRow.text.includes('الإصدار') && s002UiRow.text.includes('20'),
    p12SettlementCarriesCycleDeduction: !!settlementRow && settlementRow.status === 'settled'
      && Number(settlementRow.s002AdvanceDeduction) === 20 && Number(settlementRow.instructionAmount) === Number(settlementRow.netPayable),
  }
  const result = {
    database,
    actor,
    aliases: { cycleParticipants: ['S002', 'S014'], isolatedNewCycleParticipant: 'S002' },
    independentExpected: {
      S002: 'May 2026 instalment JOD 20 belongs to the May half of the open Apr 13–May 17 free-date cycle; the overlapping monthly run does not deduct it; replacement payment versions leave one posted recovery.',
      S014: 'May 2026 instalment JOD 70 belongs to the source cycle because its primary contract participates there; the isolated later cycle does not take ownership from the earlier eligible overlapping cycle.',
      P12: 'The frozen cycle settlement carries S002’s JOD 20 advance deduction.',
    },
    checkpoints,
    actual: { S002: s002, S014: s014, settlement: settlementRow },
    verdicts: finalCases,
    result: Object.values(finalCases).every(Boolean) ? 'PASS' : 'FAILED',
  }
  save('g88-advance-cycle-allocation.json', result)
  process.stdout.write(`${result.result} G-88 advances × cycle ${JSON.stringify(finalCases)}${s014MonthlyRow ? ` S014-P6=${JSON.stringify(s014MonthlyRow.text)}` : ''}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
