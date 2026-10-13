import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/auth.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/sql.js'
import { p2 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/actions/index.js'

const config = loadConfig()
assert.equal(config.expectedDb, 'tajwal_qa_gx_b1r2')
const runDir = config.runDir
const org = JSON.parse(readFileSync(path.resolve(runDir, '..', 'data/qa-org.json'), 'utf8')) as { departmentId: string }
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-GX-QB1-PAYROLL' })

try {
  const page = await loginAs(context, 'QA-GX-QB1-PAYROLL', config)
  const run = await p2.runPayroll(page, { month: '2026-07', scope: org.departmentId, stage: 'payment' }, {
    config,
    evidence: 'shot',
    evidenceKey: 'GX-B1-R2-G27-serial-payment-recompute',
  })
  assert.ok(run.id && /^[A-Za-z0-9_-]{8,64}$/.test(run.id), 'P-2 must return the serial recompute id.')
  assert.match(run.status, /مكتمل/, 'The serial payment recompute must complete.')

  const sql = `
    SELECT json_build_object(
      'database', current_database(),
      'run', (SELECT json_build_object('id',pr.id,'period',ap.year_month,'kind',pr.version_kind,
        'sequence',pr.sequence,'status',pr.status,'frozen',pr.frozen,'computedAt',pr.computed_at)
        FROM payroll_run pr JOIN accounting_period ap ON ap.id=pr.accounting_period_id WHERE pr.id='${run.id}'),
      'slipCount', (SELECT count(*) FROM payslip ps WHERE ps.payroll_run_id='${run.id}'),
      'distinctAliasCount', (SELECT count(DISTINCT regexp_replace(p.name_ar,'^موظف اختبار ',''))
        FROM payslip ps JOIN person p ON p.id=ps.person_id WHERE ps.payroll_run_id='${run.id}'),
      'duplicateContractSlipRows', (SELECT count(*) FROM (
        SELECT ps.person_id,ps.employment_contract_id,count(*) AS rows
        FROM payslip ps WHERE ps.payroll_run_id='${run.id}' GROUP BY ps.person_id,ps.employment_contract_id HAVING count(*)>1
      ) duplicates),
      'totalLineCount', (SELECT count(*) FROM payslip_line pl JOIN payslip ps ON ps.id=pl.payslip_id WHERE ps.payroll_run_id='${run.id}'),
      'slips', COALESCE((SELECT json_agg(json_build_object(
        'alias',regexp_replace(p.name_ar,'^موظف اختبار ',''),'net',ps.net::text,
        'lineCount',(SELECT count(*) FROM payslip_line pl WHERE pl.payslip_id=ps.id),
        'adjustmentLines',COALESCE((SELECT json_agg(json_build_object('adjustmentId',pl.adjustment_id,'status',pl.adjustment_status,'amount',pl.amount::text)
          ORDER BY pl.sequence) FROM payslip_line pl WHERE pl.payslip_id=ps.id AND pl.adjustment_id IS NOT NULL),'[]'::json),
        'advanceLines',COALESCE((SELECT json_agg(json_build_object('lineId',pl.id,'amount',pl.amount::text)
          ORDER BY pl.sequence) FROM payslip_line pl WHERE pl.payslip_id=ps.id AND pl.line_type='advance_repayment'),'[]'::json)
      ) ORDER BY regexp_replace(p.name_ar,'^موظف اختبار ','')) FROM payslip ps JOIN person p ON p.id=ps.person_id WHERE ps.payroll_run_id='${run.id}'),'[]'::json),
      'julyInstallment', (SELECT json_build_object('amount',ai.amount::text,'duePeriod',ai.due_period,
        'postedLineId',ai.posted_payslip_line_id,'pointedRunId',pr.id,'pointedRunKind',pr.version_kind,
        'pointedRunSequence',pr.sequence,'pointedLineAmount',pl.amount::text,
        'pointedAlias',regexp_replace(p.name_ar,'^موظف اختبار ',''),'pointerMatchesCurrentRun',pr.id='${run.id}')
        FROM advance_installment ai JOIN advance a ON a.id=ai.advance_id JOIN person owner ON owner.id=a.person_id
        LEFT JOIN payslip_line pl ON pl.id=ai.posted_payslip_line_id LEFT JOIN payslip ps ON ps.id=pl.payslip_id
        LEFT JOIN payroll_run pr ON pr.id=ps.payroll_run_id LEFT JOIN person p ON p.id=ps.person_id
        WHERE owner.name_ar='موظف اختبار E40' AND ai.due_period='2026-07')
    )::text`
  const raw = readonlyQuery(sql, { name: 'gx-b1-r2-g27-serial-payment-readback', config }).result.trim()
  const readback = JSON.parse(raw) as {
    database: string
    run: { id: string; period: string; kind: string; sequence: number; status: string; frozen: boolean; computedAt: string }
    slipCount: number
    distinctAliasCount: number
    duplicateContractSlipRows: number
    totalLineCount: number
    slips: Array<{ alias: string; net: string; lineCount: number; adjustmentLines: Array<{ adjustmentId: string; status: string; amount: string }>; advanceLines: Array<{ lineId: string; amount: string }> }>
    julyInstallment: { amount: string; duePeriod: string; postedLineId: string; pointedRunId: string; pointedRunKind: string; pointedRunSequence: number; pointedLineAmount: string; pointedAlias: string; pointerMatchesCurrentRun: boolean }
  }
  assert.equal(readback.database, config.expectedDb)
  assert.equal(readback.run.id, run.id)
  assert.equal(readback.run.period, '2026-07')
  assert.equal(readback.run.kind, 'payment')
  assert.equal(readback.run.status, 'completed')
  assert.equal(readback.slipCount, 11)
  assert.equal(readback.distinctAliasCount, 11)
  assert.equal(readback.duplicateContractSlipRows, 0)
  assert.equal(readback.totalLineCount, 45)
  assert.deepEqual(readback.slips.map((slip) => slip.alias), ['E04', 'E05', 'E12', 'E16', 'E18', 'E20', 'E25', 'E27', 'E37', 'E39', 'E40'])
  const e20 = readback.slips.find((slip) => slip.alias === 'E20')!
  const e25 = readback.slips.find((slip) => slip.alias === 'E25')!
  const e40 = readback.slips.find((slip) => slip.alias === 'E40')!
  assert.equal(e20.adjustmentLines.length, 1)
  assert.equal(e20.adjustmentLines[0]?.status, 'cancelled')
  assert.equal(e20.adjustmentLines[0]?.amount, '0.0000')
  assert.equal(e20.net, '598.1540')
  assert.equal(e25.adjustmentLines.length, 1)
  assert.equal(e25.adjustmentLines[0]?.amount, '35.0000')
  assert.equal(e25.adjustmentLines[0]?.status, 'approved')
  assert.equal(e25.net, '563.8428')
  assert.equal(e40.advanceLines.length, 1)
  assert.equal(e40.advanceLines[0]?.amount, '400.0000')
  assert.equal(e40.net, '85.0000')
  assert.equal(readback.julyInstallment.amount, '400.0000')
  assert.equal(readback.julyInstallment.pointedAlias, 'E40')
  assert.equal(readback.julyInstallment.pointedRunId, run.id)
  assert.equal(readback.julyInstallment.pointedRunKind, 'payment')
  assert.equal(readback.julyInstallment.pointedRunSequence, readback.run.sequence)
  assert.equal(readback.julyInstallment.pointerMatchesCurrentRun, true)

  const artifact = {
    database: config.expectedDb,
    actor: 'QA-GX-QB1-PAYROLL',
    trigger: 'serial same-kind payment recompute after the concurrent payment starts had disagreed on latest P-7 slip selection',
    action: { name: 'p2.runPayroll', statusText: run.status, id: run.id, sequence: run.sequence ?? readback.run.sequence, kind: 'payment' },
    readback,
    checks: {
      all11CohortAliasesOnce: true,
      noDuplicateContractSlips: true,
      adjustmentPlus35ExactlyOnce: true,
      cancelledMinus102ZeroEffectAndHistory: true,
      E40JulyRecoveryExactlyOnce: true,
      installmentPointerMatchesCurrentRun: true,
    },
    actionsUsed: ['p2.runPayroll'],
    capturedAt: new Date().toISOString(),
  }
  mkdirSync(path.join(runDir, 'data'), { recursive: true })
  writeFileSync(path.join(runDir, 'data/gx-b1-r2-g27-serial-payment-recompute.json'), `${JSON.stringify(artifact, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(JSON.stringify({ output: path.join(runDir, 'data/gx-b1-r2-g27-serial-payment-recompute.json'), run: artifact.action, checks: artifact.checks }) + '\n')
} finally {
  await closeContext(context, { config })
  await browser.close()
}
