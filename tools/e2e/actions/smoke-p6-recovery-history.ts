import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../browser.js'
import { loadConfig, assertGuardedDatabase } from '../config.js'
import { HarnessError } from '../errors.js'
import { loginAs } from '../auth.js'
import { readonlyQuery } from '../sql.js'
import { p6 } from './index.js'

export async function runP6RecoveryHistorySmoke() {
  const config = loadConfig()
  assertGuardedDatabase(config)
  if (config.expectedDb !== 'tajwal_qa_gfvc_advready' || config.apiPort !== 3743 || config.appPort !== 4943) {
    throw new HarnessError('CONFIGURATION', 'The P-6 recovery-history smoke requires the lane C prepared Shutdown clone and ports.')
  }

  const readHistory = (alias: 'S002' | 'S014') => {
    const raw = readonlyQuery(`
    SELECT json_build_object(
      'alias', '${alias}',
      'advanceId', a.id,
      'installmentAmount', ai.amount::text,
      'duePeriod', ai.due_period,
      'recoveredCount', count(e.id) FILTER (WHERE e.event_type='recovered'),
      'activeRunId', current_run.id,
      'activeRecoveredCount', count(e.id) FILTER (WHERE e.event_type='recovered' AND e.payroll_run_id=current_run.id),
      'activeCycleRecoveredCount', count(e.id) FILTER (WHERE e.event_type='recovered' AND e.payroll_run_id=current_run.id AND e.pay_cycle_id IS NOT NULL),
      'activeMonthlyRecoveredCount', count(e.id) FILTER (WHERE e.event_type='recovered' AND e.payroll_run_id=current_run.id AND e.pay_cycle_id IS NULL),
      'events', coalesce(json_agg(json_build_object(
        'eventType', e.event_type,
        'runSequence', r.sequence,
        'payCycleId', e.pay_cycle_id,
        'periodRef', e.period_ref,
        'amount', e.amount::text
      ) ORDER BY e.occurred_at, e.id) FILTER (WHERE e.id IS NOT NULL), '[]'::json)
    )::text
    FROM advance a
    JOIN advance_installment ai ON ai.advance_id=a.id
    LEFT JOIN LATERAL (
      SELECT pr.id FROM payroll_run pr
       WHERE pr.pay_cycle_id=(SELECT e0.pay_cycle_id FROM advance_instalment_allocation_event e0
         WHERE e0.advance_id=a.id AND e0.sequence=ai.sequence AND e0.pay_cycle_id IS NOT NULL
         ORDER BY e0.occurred_at DESC,e0.id DESC LIMIT 1)
         AND pr.version_kind='payment' AND pr.frozen=true
       ORDER BY pr.sequence DESC LIMIT 1
    ) current_run ON true
    LEFT JOIN advance_instalment_allocation_event e ON e.advance_id=ai.advance_id AND e.sequence=ai.sequence
    LEFT JOIN payroll_run r ON r.id=e.payroll_run_id
    WHERE a.voucher_no='QA-SHUT0405-ADV-${alias}'
      AND ai.due_period='2026-05'
      AND ai.cancelled_at IS NULL
    GROUP BY a.id, ai.amount, ai.due_period, current_run.id
  `, { name: `g88-p6-${alias}-recovery-history-readback`, config }).result.trim()
    if (!raw) throw new HarnessError('CONFIGURATION', `The prepared P-6 recovery-history fixture has no May installment for ${alias}.`)
    return JSON.parse(raw) as {
    alias: string
    advanceId: string
    installmentAmount: string
    duePeriod: string
    recoveredCount: number
    activeRunId: string | null
    activeRecoveredCount: number
    activeCycleRecoveredCount: number
    activeMonthlyRecoveredCount: number
    events: Array<{ eventType: string; runSequence: number | null; payCycleId: string | null; periodRef: string; amount: string }>
  }
  }
  const cycleReadback = readHistory('S002')
  const secondCycleReadback = readHistory('S014')
  if (cycleReadback.alias !== 'S002' || Number(cycleReadback.installmentAmount) !== 60 || cycleReadback.duePeriod !== '2026-05'
    || cycleReadback.activeRecoveredCount !== 1 || cycleReadback.activeCycleRecoveredCount !== 1 || cycleReadback.activeMonthlyRecoveredCount !== 0) {
    throw new Error(`P-6 active cycle recovery SQL differs from expected single JOD 60 recovery: ${JSON.stringify(cycleReadback)}`)
  }
  if (secondCycleReadback.alias !== 'S014' || Number(secondCycleReadback.installmentAmount) !== 70 || secondCycleReadback.duePeriod !== '2026-05'
    || secondCycleReadback.activeRecoveredCount !== 1 || secondCycleReadback.activeCycleRecoveredCount !== 1 || secondCycleReadback.activeMonthlyRecoveredCount !== 0) {
    throw new Error(`P-6 active cycle recovery SQL differs from expected single JOD 70 recovery: ${JSON.stringify(secondCycleReadback)}`)
  }

  const actor = 'QA-SHUT0405-PAYROLL'
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: actor })
  try {
    const page = await loginAs(context, actor, config)
    const cycleUi = await p6.readInstallments(page, { id: cycleReadback.advanceId, keepOpen: true }, {
      config,
      evidence: 'full',
      evidenceKey: 'g88-p6-cycle-recovery-history',
    })
    const cycleRow = cycleUi.rows.find((item) => item.text.includes('2026-05'))
    if (cycleUi.rows.length !== 1 || !cycleRow || !cycleRow.text.includes('استرداد') || !cycleRow.text.includes('نصف الدورة')
      || !cycleRow.text.includes('الإصدار') || !cycleRow.text.includes('60')) {
      throw new Error(`P-6 visible installment recovery history differs from the SQL and rule expectation: ${JSON.stringify(cycleUi.rows)}`)
    }
    const secondCycleUi = await p6.readInstallments(page, { id: secondCycleReadback.advanceId, keepOpen: true }, {
      config,
      evidence: 'shot',
      evidenceKey: 'g88-p6-secondary-cycle-recovery-history',
    })
    const secondCycleRow = secondCycleUi.rows.find((item) => item.text.includes('2026-05'))
    if (secondCycleUi.rows.length !== 1 || !secondCycleRow || !secondCycleRow.text.includes('استرداد') || !secondCycleRow.text.includes('نصف الدورة')
      || !secondCycleRow.text.includes('الإصدار') || !secondCycleRow.text.includes('70')) {
      throw new Error(`P-6 visible secondary cycle installment history differs from SQL and rule expectation: ${JSON.stringify(secondCycleUi.rows)}`)
    }
    const output = {
      database: config.expectedDb,
      actor,
      aliases: ['S002', 'S014'],
      expected: { duePeriod: '2026-05', currentRunRecoveriesPerInstalment: 1, owner: 'cycle half' },
      actual: {
        S002: { amount: cycleReadback.installmentAmount, uiRows: cycleUi.rows, historicalRecoveries: cycleReadback.recoveredCount, currentRunRecoveries: cycleReadback.activeRecoveredCount },
        S014: { amount: secondCycleReadback.installmentAmount, uiRows: secondCycleUi.rows, historicalRecoveries: secondCycleReadback.recoveredCount, currentRunRecoveries: secondCycleReadback.activeRecoveredCount },
      },
      result: 'PASS',
    }
    mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
    writeFileSync(path.join(config.runDir, 'data/g88-p6-cycle-recovery-history.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
    process.stdout.write(`PASS p6.readInstallments recovery history ${JSON.stringify({ cycleAlias: 'S002', cycleRow: cycleRow.text, secondCycleAlias: 'S014', secondCycleRow: secondCycleRow.text })}\n`)
  } finally {
    await closeContext(context)
    await browser.close()
  }
}
