import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p12 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_shut0405_202605' || config.apiPort !== 3650 || config.appPort !== 4823) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 payment readback requires the guarded DB and API/app ports 3650/4823.')
}
const runDir = config.runDir
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  people: Array<{ alias: string; masterJobNumber: string }>; cycle: { id: string }
}
const cycleId = world.cycle.id.replaceAll("'", "''")
const raw = readonlyQuery(`
  WITH payment AS (SELECT id,pay_cycle_id,sequence,version_kind,status,frozen,started_at,computed_at
    FROM payroll_run WHERE pay_cycle_id='${cycleId}' AND version_kind='payment' ORDER BY started_at DESC,sequence DESC LIMIT 1),
  slips AS (SELECT ps.id AS payslip_id,ps.payroll_run_id,ps.person_id,ps.employment_contract_id,trim(ps.period_ref) AS period,
    ps.is_person_primary,ps.status,ps.halt_reason,ps.gross::text AS gross,ps.deductions::text AS deductions,ps.net::text AS net,
    p.master_job_number AS job_number,substring(p.name_ar FROM 'S[0-9]{3}$') AS alias,
    coalesce((SELECT json_agg(json_build_object('id',pl.id,'lineType',pl.line_type,'hourClass',pl.hour_class,'quantitySeconds',pl.quantity_seconds,
      'quantity',pl.quantity::text,'unitRate',pl.unit_rate::text,'exactAmount',pl.exact_amount::text,'amount',pl.amount::text,'payable',pl.payable,
      'sourceStatus',pl.source_status,'ruleId',pl.rule_id,'ruleSetId',pl.rule_set_id,'ruleSetVersion',pl.rule_set_version,'adjustmentStatus',pl.adjustment_status,
      'settlementCategory',sc.name_ar,'sequence',pl.sequence) ORDER BY pl.sequence)
      FROM payslip_line pl LEFT JOIN settlement_category sc ON sc.id=pl.settlement_category_id WHERE pl.payslip_id=ps.id),'[]'::json) AS lines
    FROM payslip ps JOIN person p ON p.id=ps.person_id JOIN payment r ON r.id=ps.payroll_run_id),
  halves AS (SELECT period,count(*)::int AS slips,count(DISTINCT person_id)::int AS people,
      count(*) FILTER (WHERE status='halted' OR halt_reason IS NOT NULL)::int AS halted,
      coalesce(sum(gross::numeric),0)::text AS gross,coalesce(sum(deductions::numeric),0)::text AS deductions,
      coalesce(sum(net::numeric),0)::text AS net FROM slips GROUP BY period)
  SELECT json_build_object('database',current_database(),
    'paymentRun',(SELECT json_build_object('id',id,'payCycleId',pay_cycle_id,'sequence',sequence,'versionKind',version_kind,
      'status',status,'frozen',frozen,'startedAt',started_at,'computedAt',computed_at) FROM payment),
    'slipCount',(SELECT count(*)::int FROM slips),
    'slips',coalesce((SELECT json_agg(json_build_object('payslipId',payslip_id,'runId',payroll_run_id,'personId',person_id,
      'alias',alias,'jobNumber',job_number,'contractId',employment_contract_id,'period',period,'isPersonPrimary',is_person_primary,
      'status',status,'haltReason',halt_reason,'gross',gross,'deductions',deductions,'net',net,'lines',lines)
      ORDER BY job_number,period,employment_contract_id) FROM slips),'[]'::json),
    'halves',coalesce((SELECT json_agg(json_build_object('period',period,'slips',slips,'people',people,'halted',halted,'gross',gross,'deductions',deductions,'net',net)
      ORDER BY period) FROM halves),'[]'::json),
    'haltedPayslips',coalesce((SELECT json_agg(json_build_object('alias',alias,'contractId',employment_contract_id,'period',period,'status',status,'haltReason',halt_reason)
      ORDER BY job_number,period) FROM slips WHERE status='halted' OR halt_reason IS NOT NULL),'[]'::json),
    'settlementCount',(SELECT count(*)::int FROM settlement WHERE pay_cycle_id='${cycleId}'),
    'advanceInstallments',coalesce((SELECT json_agg(json_build_object('alias',substring(p.name_ar FROM 'S[0-9]{3}$'),'amount',ai.amount::text,
      'duePeriod',btrim(ai.due_period::text),'postedLineId',ai.posted_payslip_line_id,'lineAmount',pl.amount::text,
      'period',trim(ps.period_ref),'runSequence',r.sequence,'runKind',r.version_kind) ORDER BY p.master_job_number)
      FROM advance_installment ai JOIN advance a ON a.id=ai.advance_id JOIN person p ON p.id=a.person_id
      LEFT JOIN payslip_line pl ON pl.id=ai.posted_payslip_line_id LEFT JOIN payslip ps ON ps.id=pl.payslip_id
      LEFT JOIN payroll_run r ON r.id=ps.payroll_run_id WHERE ai.due_period='2026-05'
        AND p.name_ar ~ 'S[0-9]{3}$' AND substring(p.name_ar FROM 'S[0-9]{3}$') IN (${world.people.map(person => `'${person.alias}'`).join(',')})),'[]'::json)
  )::text
`, { name: 'stage3-shut0405-payment-payslip-readback', config })
const readback = JSON.parse(raw.result.trim()) as {
  database: string; paymentRun: { id: string; payCycleId: string; sequence: number; versionKind: string; status: string; frozen: boolean } | null
  slipCount: number; slips: Array<Record<string, unknown>>; halves: Array<Record<string, unknown>>; haltedPayslips: unknown[]
  settlementCount: number; advanceInstallments: Array<Record<string, unknown>>
}
if (readback.database !== config.expectedDb || readback.paymentRun?.payCycleId !== world.cycle.id
  || readback.paymentRun.versionKind !== 'payment' || readback.paymentRun.status !== 'frozen' || readback.paymentRun.frozen !== true
  || readback.slipCount !== 85 || readback.haltedPayslips.length || readback.settlementCount !== 0) {
  throw new HarnessError('DATABASE', `SHUT0405 payment readback did not show the frozen 85-slip version and no settlements: ${JSON.stringify({
    database: readback.database, paymentRun: readback.paymentRun, slipCount: readback.slipCount,
    halted: readback.haltedPayslips.length, settlementCount: readback.settlementCount,
  })}.`)
}
const person = world.people.find(row => row.alias === 'S001')
if (!person) throw new HarnessError('CONFIGURATION', 'P-12 readiness requires the scoped S001 participant.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-SHUT0405-PAYROLL' })
let readiness: Record<string, unknown>
try {
  const page = await loginAs(context, 'QA-SHUT0405-PAYROLL', config)
  readiness = await p12.readCycleReadiness(page, { person: person.masterJobNumber, cycleId: world.cycle.id }, {
    config, evidence: 'shot', evidenceKey: 'stage3-p12-shut0405-postfreeze-cycle-readiness',
  }) as unknown as Record<string, unknown>
  await page.screenshot({ path: path.join(runDir, 'screenshots/stage3-p12-shut0405-postfreeze-cycle-readiness.png'), fullPage: true })
} finally {
  await closeContext(context)
  await browser.close()
}
const readinessValue = readiness as { readinessText?: string; assembleEnabled?: boolean; settleEnabled?: boolean }
const readinessReport = { database: config.expectedDb, actor: 'QA-SHUT0405-PAYROLL', cycleId: world.cycle.id, person: person.alias,
  paymentRun: readback.paymentRun, paymentSlipCount: readback.slipCount, settlementsBefore: readback.settlementCount,
  readiness, readbackSqlEvidence: raw.path, readAt: new Date().toISOString() }
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage3-p12-cycle-readiness-after-payment.json'), `${JSON.stringify(readinessReport, null, 2)}\n`, { mode: 0o600 })
const systemPayslips = { database: config.expectedDb, cycleId: world.cycle.id, sequence: readback.paymentRun.sequence,
  run: readback.paymentRun, slipCount: readback.slipCount, slips: readback.slips, halves: readback.halves,
  bothHalvesPriced: (readback.halves as Array<{ period: string }>).some(row => row.period === '2026-04')
    && (readback.halves as Array<{ period: string }>).some(row => row.period === '2026-05'),
  haltedPayslips: readback.haltedPayslips, advanceInstallments: readback.advanceInstallments, sqlEvidence: raw.path }
mkdirSync(path.join(runDir, 'system'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'system/payslips.json'), `${JSON.stringify(systemPayslips, null, 2)}\n`, { mode: 0o600 })
const paymentReportPath = path.join(runDir, 'data/stage3-p2-payment-version.json')
const paymentReport = JSON.parse(readFileSync(paymentReportPath, 'utf8')) as Record<string, unknown>
const finalRun = readback.paymentRun
const finalHalves = readback.halves as Array<{ period: string; halted: number }>
const ready = finalRun.status === 'frozen' && finalRun.frozen === true && readback.slipCount === 85
  && finalHalves.some(row => row.period === '2026-04') && finalHalves.some(row => row.period === '2026-05')
  && readback.haltedPayslips.length === 0 && readinessValue.assembleEnabled === true
const updatedPaymentReport = { ...paymentReport, finalReadback: readback, finalSqlEvidence: raw.path,
  postFreezeP12Readiness: readinessReport.readiness, postFreezeReadinessEvidence: 'stage3-p12-cycle-readiness-after-payment.json',
  ready, stopReason: ready ? null : `Frozen payment run/readiness gate not ready: ${JSON.stringify({ paymentRun: finalRun, readiness: readinessValue })}.`,
  statusInterpretation: 'P-2 freeze changes payroll_run.status from completed to frozen; frozen is the required P-12 state.' }
writeFileSync(paymentReportPath, `${JSON.stringify(updatedPaymentReport, null, 2)}\n`, { mode: 0o600 })
const markerPath = path.join(runDir, 'data/stage3-p2-payment-version-marker.json')
writeFileSync(markerPath, `${JSON.stringify({ database: config.expectedDb, cycleId: world.cycle.id, paymentRunId: finalRun.id,
  paymentSequence: finalRun.sequence, state: ready ? 'frozen' : 'stopped', stopReason: updatedPaymentReport.stopReason,
  finishedAt: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: config.expectedDb, paymentRun: finalRun, slipCount: readback.slipCount,
  halves: readback.halves, advances: { count: readback.advanceInstallments.length,
    total: readback.advanceInstallments.reduce((sum, row) => sum + Number(row.amount), 0) },
  p12Readiness: readiness, ready, sqlEvidence: raw.path })}\n`)
