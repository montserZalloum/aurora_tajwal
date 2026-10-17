import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { p6 } from '../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_gdv2_shut_g88_r3'
if (config.expectedDb !== database || config.apiPort !== 3752 || config.appPort !== 4952) {
  throw new HarnessError('CONFIGURATION', 'G-88 advance setup requires the qa2 computed Shutdown clone and assigned ports.')
}
const actors = {
  hr: 'QA-SHUT0405-HR',
  payroll: 'QA-SHUT0405-PAYROLL',
  pm: 'QA-GFVC-G88-PM',
}
const voucherNo = 'QA-GFVC-G88-ZERO-S002'
const amount = 400
const query = (sql: string, name: string) => readonlyQuery(sql, { name, config }).result.trim()
const save = (name: string, value: unknown) => {
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, 'data', name), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}

const before = query(`SELECT json_build_object(
  'existingVoucher', EXISTS(SELECT 1 FROM advance WHERE voucher_no='${voucherNo}'),
  'existingUnpostedMayAdvance', EXISTS(SELECT 1 FROM advance a JOIN person p ON p.id=a.person_id JOIN advance_installment ai ON ai.advance_id=a.id
    WHERE p.master_job_number='90001' AND ai.due_period='2026-05' AND ai.cancelled_at IS NULL AND ai.posted_payslip_line_id IS NULL)
)::text`, 'g88-s002-new-advance-before')
const precondition = JSON.parse(before) as { existingVoucher: boolean; existingUnpostedMayAdvance: boolean }
if (precondition.existingVoucher || precondition.existingUnpostedMayAdvance) {
  throw new HarnessError('DATABASE', `G-88 derived S002 advance would overlap existing data: ${before}`)
}

const browser = await launchBrowser(config)
const hrContext = await createContext(browser, { config, userId: actors.hr })
const payrollContext = await createContext(browser, { config, userId: actors.payroll })
const pmContext = await createContext(browser, { config, userId: actors.pm })
try {
  const hr = await loginAs(hrContext, actors.hr, config)
  const payroll = await loginAs(payrollContext, actors.payroll, config)
  // The dedicated project-manager account was activated through the public
  // invitation form, which requires a 12+ character password. Derive the same
  // value in memory after the ordinary seeded actors have authenticated.
  if (!process.env.SEED_DEFAULT_PASSWORD) throw new HarnessError('CONFIGURATION', 'SEED_DEFAULT_PASSWORD is required; its value is never logged.')
  process.env.SEED_DEFAULT_PASSWORD = `${process.env.SEED_DEFAULT_PASSWORD}-G88-Cycle`
  const pm = await loginAs(pmContext, actors.pm, config)

  const requested = await p6.requestAdvance(hr, {
    person: '90001', amount: String(amount), issueDate: '2026-04-20', firstDuePeriod: '2026-05', instalmentCount: 1,
  }, { config, evidence: 'full', evidenceKey: 'g88-zero-recovery-advance-request' })
  if (requested.status < 200 || requested.status >= 300) {
    throw new ProductError('API_NON_2XX', `P-6 request returned HTTP ${requested.status}.`, { status: requested.status, payload: requested.json })
  }
  const payload = requested.json as { advance?: { id?: string }; request?: { id?: string }; id?: string }
  const created = payload.advance ?? payload.request ?? payload
  const advanceId = String(created.id ?? '')
  if (!advanceId) throw new HarnessError('AUTOMATION', 'P-6 request response omitted the new advance id.')

  await payroll.reload()
  const reviewed = await p6.reviewAdvance(payroll, { id: advanceId, approvedAmount: String(amount) }, {
    config, evidence: 'shot', evidenceKey: 'g88-zero-recovery-advance-review',
  })
  if (reviewed.status < 200 || reviewed.status >= 300) throw new ProductError('API_NON_2XX', `P-6 review returned HTTP ${reviewed.status}.`, { status: reviewed.status, payload: reviewed.json })

  await pm.reload()
  const approved = await p6.approveAdvance(pm, { id: advanceId }, {
    config, evidence: 'full', evidenceKey: 'g88-zero-recovery-advance-approval',
  })
  if (approved.status < 200 || approved.status >= 300) throw new ProductError('API_NON_2XX', `P-6 approval returned HTTP ${approved.status}.`, { status: approved.status, payload: approved.json })

  await payroll.reload()
  const vouchered = await p6.voucherAdvance(payroll, { id: advanceId, voucherNo }, {
    config, evidence: 'shot', evidenceKey: 'g88-zero-recovery-advance-voucher',
  })
  if (vouchered.status < 200 || vouchered.status >= 300) throw new ProductError('API_NON_2XX', `P-6 voucher returned HTTP ${vouchered.status}.`, { status: vouchered.status, payload: vouchered.json })

  await payroll.reload()
  const disbursed = await p6.disburseAdvance(payroll, { id: advanceId }, {
    config, evidence: 'full', evidenceKey: 'g88-zero-recovery-advance-disbursement',
  })
  if (disbursed.status < 200 || disbursed.status >= 300) throw new ProductError('API_NON_2XX', `P-6 disbursement returned HTTP ${disbursed.status}.`, { status: disbursed.status, payload: disbursed.json })

  const installments = await p6.readInstallments(payroll, { id: advanceId, keepOpen: true }, {
    config, evidence: 'shot', evidenceKey: 'g88-zero-recovery-advance-schedule',
  })
  const uiRow = installments.rows.find((row) => row.text.includes('2026-05'))
  if (installments.rows.length !== 1 || !uiRow || !uiRow.text.includes(amount.toFixed(2))) {
    throw new HarnessError('AUTOMATION', `P-6 UI schedule does not show one JOD 400 May instalment: ${JSON.stringify(installments.rows)}`)
  }

  const readback = JSON.parse(query(`SELECT json_build_object(
    'database',current_database(),'alias','S002','voucherNo',a.voucher_no,'status',a.status,
    'requestedAmount',a.requested_amount::text,'approvedAmount',a.approved_amount::text,
    'duePeriod',ai.due_period,'installmentAmount',ai.amount::text,
    'posted',ai.posted_payslip_line_id IS NOT NULL,
    'cycleParticipatesOnPrimary',EXISTS(SELECT 1 FROM pay_cycle_participation pp JOIN pay_cycle c ON c.id=pp.pay_cycle_id
      WHERE c.kind='free_date' AND pp.person_id=a.person_id AND pp.employment_contract_id=(SELECT primary_contract_id FROM person WHERE id=a.person_id))
  )::text FROM advance a JOIN advance_installment ai ON ai.advance_id=a.id WHERE a.id='${advanceId}'`, 'g88-zero-recovery-advance-created')) as Record<string, unknown>
  if (readback.database !== database || readback.voucherNo !== voucherNo || readback.status !== 'disbursed'
    || Number(readback.requestedAmount) !== amount || Number(readback.approvedAmount) !== amount
    || readback.duePeriod !== '2026-05' || Number(readback.installmentAmount) !== amount || readback.posted !== false
    || readback.cycleParticipatesOnPrimary !== true) {
    throw new HarnessError('DATABASE', `G-88 derived advance readback differs: ${JSON.stringify(readback)}`)
  }
  save('g88-zero-recovery-advance.json', {
    database,
    actors,
    alias: 'S002',
    derivedCase: { changedVariable: 'one additional P-6 advance for an existing primary-contract cycle participant', voucherNo, amount, issueDate: '2026-04-20', duePeriod: '2026-05' },
    expected: { status: 'disbursed', installmentAmount: 400, duePeriod: '2026-05', posted: false, primaryContractCycleParticipant: true },
    actual: { ...readback, advanceId: undefined, uiInstallmentRows: installments.rows },
    result: 'PASS',
  })
  process.stdout.write(`PASS G-88 P-6 S002 derived instalment ${JSON.stringify({ amount, duePeriod: readback.duePeriod, primaryContractCycleParticipant: readback.cycleParticipatesOnPrimary })}\n`)
} finally {
  for (const context of [pmContext, payrollContext, hrContext]) await closeContext(context)
  await browser.close()
}
