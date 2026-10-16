import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p2, p11, p12, t2 } from '../../../../../../tools/e2e/actions/index.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { ProductError } from '../../../../../../tools/e2e/errors.js'
import { step } from '../../../../../../tools/e2e/evidence.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfva_maint05_settled') throw new Error('G-82 payment and settlement readiness is restricted to the guarded Maint May clone.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-MAINT05-PAYROLL' })
const supervisorContext = await createContext(browser, { config, userId: 'QA-MAINT05-SUPERVISOR' })
try {
  const payrollPage = await loginAs(context, 'QA-MAINT05-PAYROLL', config)
  const supervisorPage = await loginAs(supervisorContext, 'QA-MAINT05-SUPERVISOR', config)
  const outcome = await step(payrollPage, {
    name: 'G-82 settled-run refusal readiness', actor: 'QA-MAINT05-PAYROLL', screen: 'P-2 → P-11 → P-12 → T-2',
    action: 'Attempt the payment run and inspect the close, settlement and two unsigned-sheet readiness gates.',
    expected: 'A settled-run void refusal can be attempted only if the normal close and freeze gates are ready; existing approvals remain routed.',
  }, async () => {
    let payment: Record<string, unknown>
    try {
      const result = await p2.runPayroll(payrollPage, { month: '2026-05', scope: 'Maintenance', stage: 'payment' }, { config })
      payment = { sequence: result.sequence, status: result.status, halts: result.halts.length }
    } catch (error) {
      if (!(error instanceof ProductError)) throw error
      const payload = error.payload && typeof error.payload === 'object' ? error.payload as Record<string, unknown> : {}
      payment = { status: 'refused', httpStatus: error.status ?? null, code: payload.code ?? null,
        messageAr: payload.message_ar ?? null }
    }
    const p11Readiness = await p11.readReadiness(payrollPage, { month: '2026-05', scope: 'Maintenance' }, { config })
    const p12Readiness = await p12.readRunReadiness(payrollPage, { person: '90015', month: '2026-05' }, { config })
    return {
      payment,
      p11: { status: p11Readiness.status, blockers: p11Readiness.blockers.length,
        approvalBlockers: p11Readiness.approvalBlockers.length, proposeEnabled: p11Readiness.proposeEnabled,
        approveEnabled: p11Readiness.approveEnabled },
      p12: { readinessVisible: p12Readiness.readinessVisible, assembleEnabled: p12Readiness.assembleEnabled,
        settleEnabled: p12Readiness.settleEnabled, showsFreezeGate: p12Readiness.readinessText.includes('تجميد') },
    }
  }, config, { evidence: 'full' })
  const sheetReadiness = []
  for (const date of ['2026-05-01', '2026-05-02']) {
    const result = await t2.readDailySheetReadiness(supervisorPage, { date, site: 'MHD صيانة — العطارات', department: 'Maintenance' }, { config })
    sheetReadiness.push({ date, ready: result.ready, blockerCount: result.blockers.length,
      blockerKinds: [...new Set(result.blockers.map((item) => item.kind))], signDisabled: result.signDisabled })
  }
  const aliasReadback = await readonlyQuery(`
    WITH target_department AS (
      SELECT d.id FROM department d JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id
      WHERE d.name_ar='Maintenance' AND s.name_ar='MHD صيانة — العطارات'
        AND c.name_ar='شركة العطارات للتشغيل والصيانة (OMCO)'
    )
    SELECT json_build_object(
      'database',current_database(),
      'periodStatus',(SELECT ap.status FROM accounting_period ap JOIN target_department td ON td.id=ap.department_id WHERE ap.year_month='2026-05'),
      'runs',(SELECT COALESCE(json_agg(json_build_object('sequence',r.sequence,'kind',r.version_kind,'status',r.status) ORDER BY r.sequence),'[]'::json)
        FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id JOIN target_department td ON td.id=ap.department_id WHERE ap.year_month='2026-05'),
      'targetSettlementCount',(SELECT count(*) FROM settlement ps JOIN person p ON p.id=ps.person_id WHERE p.master_job_number='90015' AND ps.period_ref='2026-05' AND ps.status<>'superseded')
    )::text
  `, { name: 'g82-payment-settlement-alias-readback', config })
  const output = {
    gap: 'G-82 locked-state refusal preflight', database: config.expectedDb,
    ...outcome,
    sheets: sheetReadiness,
    sqlEvidence: path.relative(config.runDir, aliasReadback.path).split(path.sep).join('/'),
    readback: JSON.parse(aliasReadback.result.trim()),
  }
  const outDir = path.join(config.runDir, 'data')
  mkdirSync(outDir, { recursive: true, mode: 0o700 })
  writeFileSync(path.join(outDir, 'g82-payment-settlement-preflight.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify({ paymentStatus: output.payment.status, paymentCode: output.payment.code ?? null,
    periodStatus: output.readback.periodStatus, p11ApprovalBlockers: output.p11.approvalBlockers,
    p12SettleEnabled: output.p12.settleEnabled, showsFreezeGate: output.p12.showsFreezeGate })}\n`)
} finally {
  await closeContext(supervisorContext)
  await closeContext(context)
  await browser.close()
}
