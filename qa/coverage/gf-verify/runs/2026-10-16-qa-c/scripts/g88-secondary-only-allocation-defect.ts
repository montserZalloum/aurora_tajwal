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
if (config.expectedDb !== 'tajwal_qa_gfvc_adv' || config.apiPort !== 3743 || config.appPort !== 4943) {
  throw new HarnessError('CONFIGURATION', 'The G-88 secondary-only repro requires the lane C Shutdown world clone and ports.')
}
const actor = 'QA-SHUT0405-PAYROLL'
const result = JSON.parse(readonlyQuery(`
  SELECT json_build_object(
    'alias', 'S014',
    'advanceId', a.id,
    'expectedPrimaryContractOwner', 'monthly run',
    'duePeriodNow', ai.due_period,
    'amount', ai.amount::text,
    'posted', ai.posted_payslip_line_id IS NOT NULL,
    'cycleParticipantContracts', (SELECT count(*) FROM pay_cycle_participation pp
      WHERE pp.pay_cycle_id='01M4ZPK1FYCNXTTF8GR5YWX4G0' AND pp.person_id=a.person_id),
    'primaryContractParticipates', EXISTS (SELECT 1 FROM pay_cycle_participation pp
      JOIN person p ON p.id=pp.person_id
      WHERE pp.pay_cycle_id='01M4ZPK1FYCNXTTF8GR5YWX4G0' AND pp.person_id=a.person_id
        AND pp.employment_contract_id=p.primary_contract_id),
    'events', coalesce(json_agg(json_build_object(
      'eventType', e.event_type,
      'runSequence', r.sequence,
      'runKind', r.version_kind,
      'periodRef', e.period_ref,
      'targetPeriodRef', e.target_period_ref,
      'cycleId', e.pay_cycle_id,
      'amount', e.amount::text
    ) ORDER BY e.occurred_at,e.id) FILTER (WHERE e.id IS NOT NULL), '[]'::json)
  )::text
  FROM advance a
  JOIN advance_installment ai ON ai.advance_id=a.id
  LEFT JOIN advance_instalment_allocation_event e ON e.advance_id=ai.advance_id AND e.sequence=ai.sequence
  LEFT JOIN payroll_run r ON r.id=e.payroll_run_id
  WHERE a.voucher_no='QA-SHUT0405-ADV-S014'
  GROUP BY a.id,a.person_id,ai.sequence,ai.due_period,ai.amount,ai.posted_payslip_line_id
`, { name: 'g88-secondary-only-cycle-allocation-defect-readback', config }).result.trim()) as Record<string, any>
if (result.alias !== 'S014' || Number(result.amount) !== 70 || result.cycleParticipantContracts !== 1
  || result.primaryContractParticipates !== false || !result.events.some((event: Record<string, any>) => event.eventType === 'allocation' && event.cycleId)
  || !result.events.some((event: Record<string, any>) => event.eventType === 'carried_forward' && event.targetPeriodRef === '2026-06')) {
  throw new HarnessError('DATABASE', `G-88 secondary-only owner repro could not be confirmed from the ledger: ${JSON.stringify(result)}.`)
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
try {
  const page = await loginAs(context, actor, config)
  const installment = await p6.readInstallments(page, { id: result.advanceId ?? result.advance_id, keepOpen: true }, {
    config, evidence: 'full', evidenceKey: 'g88-s014-secondary-only-cycle-allocation-defect',
  })
  const text = installment.rows.map((row) => row.text).join(' | ')
  if (!text.includes('2026-06') || !text.includes('تخصيص') || !text.includes('ترحيل')) {
    throw new Error(`P-6 UI did not render the SQL-confirmed secondary-only allocation/carry-forward history: ${text}`)
  }
  const output = {
    database: config.expectedDb,
    actor,
    alias: 'S014',
    expected: 'The primary contract is not enrolled in the free-date cycle, so its May instalment remains available to monthly payroll.',
    actual: { ...result, advanceId: undefined, p6InstallmentRows: installment.rows },
    classification: 'product',
    result: 'FAILED',
  }
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, 'data/g88-secondary-only-cycle-allocation-defect.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`CONFIRMED G-88 secondary-only cycle allocation defect ${JSON.stringify({ alias: 'S014', duePeriodNow: result.duePeriodNow, eventTypes: result.events.map((event: Record<string, any>) => event.eventType) })}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
