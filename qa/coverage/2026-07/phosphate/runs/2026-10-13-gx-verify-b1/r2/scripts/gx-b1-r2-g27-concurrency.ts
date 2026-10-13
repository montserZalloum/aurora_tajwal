import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/auth.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/config.js'
import { p2 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/actions/index.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/sql.js'

const config = loadConfig()
assert.equal(config.expectedDb, 'tajwal_qa_gx_b1r2')
const outDir = path.join(config.runDir, 'data')
mkdirSync(outDir, { recursive: true })
const sourceRunDir = path.resolve(config.runDir, '..')
const org = JSON.parse(readFileSync(path.join(sourceRunDir, 'data/qa-org.json'), 'utf8')) as { departmentId: string }
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
try {
  const page = await loginAs(context, 'U-104', config)
  const probe = await p2.probeDirectConcurrentStarts(page, {
    month: '2026-07',
    scope: org.departmentId,
    versionKind: 'payment',
    pollTimeoutMs: 180_000,
  }, { config, evidence: 'full', evidenceKey: 'GX-B1-R2-G27-two-concurrent-payment-starts' })
  const outputPath = path.join(outDir, 'gx-b1-r2-g27-concurrency.json')
  const probeCheckpoint = {
    database: config.expectedDb,
    actor: 'U-104/payroll_accountant',
    request: { month: '2026-07', versionKind: 'payment', distinctIdempotencyKeys: probe.distinctIdempotencyKeys },
    probe,
    actionsUsed: ['p2.probeDirectConcurrentStarts'],
    capturedAt: new Date().toISOString(),
  }
  writeFileSync(outputPath, `${JSON.stringify(probeCheckpoint, null, 2)}\n`)

  const sql = `
    SELECT json_build_object(
      'database',current_database(),
      'julyRuns',COALESCE((SELECT json_agg(json_build_object(
        'id',r.id,'kind',r.version_kind,'sequence',r.sequence,'status',r.status,
        'slipCount',(SELECT count(*) FROM payslip ps WHERE ps.payroll_run_id=r.id),
        'distinctAliasCount',(SELECT count(DISTINCT regexp_replace(p.name_ar,'^موظف اختبار ',''))
          FROM payslip ps JOIN person p ON p.id=ps.person_id WHERE ps.payroll_run_id=r.id),
        'duplicateContractSlipRows',(SELECT count(*) FROM (
          SELECT employment_contract_id FROM payslip WHERE payroll_run_id=r.id
          GROUP BY employment_contract_id HAVING count(*)>1) dup),
        'lineCount',(SELECT count(*) FROM payslip_line pl JOIN payslip ps ON ps.id=pl.payslip_id WHERE ps.payroll_run_id=r.id),
        'duplicateAdjustmentLineGroups',(SELECT count(*) FROM (
          SELECT pl.payslip_id,pl.adjustment_id FROM payslip_line pl JOIN payslip ps ON ps.id=pl.payslip_id
          WHERE ps.payroll_run_id=r.id AND pl.adjustment_id IS NOT NULL
          GROUP BY pl.payslip_id,pl.adjustment_id HAVING count(*)>1) dup),
        'E25AdjustmentLines',(SELECT COALESCE(json_agg(json_build_object('status',pl.adjustment_status,'amount',pl.amount::text)
          ORDER BY pl.sequence),'[]'::json) FROM payslip_line pl JOIN payslip ps ON ps.id=pl.payslip_id
          JOIN person p ON p.id=ps.person_id WHERE ps.payroll_run_id=r.id
          AND regexp_replace(p.name_ar,'^موظف اختبار ','')='E25' AND pl.adjustment_id IS NOT NULL),
        'E40AdvanceLines',(SELECT COALESCE(json_agg(json_build_object('amount',pl.amount::text)
          ORDER BY pl.sequence),'[]'::json) FROM payslip_line pl JOIN payslip ps ON ps.id=pl.payslip_id
          JOIN person p ON p.id=ps.person_id WHERE ps.payroll_run_id=r.id
          AND regexp_replace(p.name_ar,'^موظف اختبار ','')='E40' AND pl.line_type='advance_repayment')
      ) ORDER BY r.started_at,r.version_kind,r.sequence)
        FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.year_month='2026-07'),'[]'::json),
      'E40JulyInstallments',COALESCE((SELECT json_agg(json_build_object(
        'sequence',ai.sequence,'amount',ai.amount::text,'postedLineId',ai.posted_payslip_line_id,
        'migrationPosted',ai.migration_posted,'pointedRunId',pr.id,'pointedRunKind',pr.version_kind,
        'pointedRunSequence',pr.sequence,'pointedRunStatus',pr.status,'pointedLineAmount',pl.amount::text,
        'pointedAlias',regexp_replace(p.name_ar,'^موظف اختبار ','')) ORDER BY ai.sequence)
        FROM advance_installment ai JOIN advance a ON a.id=ai.advance_id JOIN person owner ON owner.id=a.person_id
        LEFT JOIN payslip_line pl ON pl.id=ai.posted_payslip_line_id
        LEFT JOIN payslip ps ON ps.id=pl.payslip_id LEFT JOIN payroll_run pr ON pr.id=ps.payroll_run_id
        LEFT JOIN person p ON p.id=ps.person_id
        WHERE owner.name_ar='موظف اختبار E40' AND ai.due_period='2026-07'),'[]'::json),
      'duplicateRunSequences',(SELECT count(*) FROM (
        SELECT r.accounting_period_id,r.version_kind,r.sequence FROM payroll_run r
        JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.year_month='2026-07'
        GROUP BY r.accounting_period_id,r.version_kind,r.sequence HAVING count(*)>1) dup)
    )::text`
  const result = readonlyQuery(sql, { name: 'gx-b1-r2-g27-concurrency-readback', config })
  if (!result.result) throw new Error('G-27 SQL read-back returned no result.')
  const readback = JSON.parse(result.result) as Record<string, any>
  assert.equal(readback.database, config.expectedDb)
  const aliasesExpected = 11
  const newRunIds = probe.attempts.filter((attempt) => attempt.runId).map((attempt) => attempt.runId)
  const concurrentRunRows = readback.julyRuns.filter((run: Record<string, unknown>) => newRunIds.includes(run.id as string))
  const artifact = {
    ...probeCheckpoint,
    readback,
    concurrentRunRows,
    criteria: {
      no500: probe.attempts.every((attempt) => attempt.httpStatus !== 500),
      twoAcceptedRunsHaveDistinctSequences: probe.attempts.filter((attempt) => attempt.runId).length < 2
        || new Set(probe.attempts.filter((attempt) => attempt.runId).map((attempt) => attempt.sequence)).size === 2,
      acceptedRunsCoverElevenAliases: concurrentRunRows.every((run: Record<string, any>) => run.slipCount === aliasesExpected && run.distinctAliasCount === aliasesExpected),
      noDuplicateContractSlips: concurrentRunRows.every((run: Record<string, any>) => run.duplicateContractSlipRows === 0),
      noDuplicateAdjustmentLinesWithinRun: concurrentRunRows.every((run: Record<string, any>) => run.duplicateAdjustmentLineGroups === 0),
      oneJulyE40InstallmentRecord: readback.E40JulyInstallments.length === 1,
      E40InstallmentPointerTargetsOneOfTheseAcceptedRuns: readback.E40JulyInstallments.length === 1
        && newRunIds.includes(readback.E40JulyInstallments[0].pointedRunId),
    },
    capturedAt: new Date().toISOString(),
  }
  writeFileSync(outputPath, `${JSON.stringify(artifact, null, 2)}\n`)
  console.log(JSON.stringify({ output: outputPath, statuses: probe.attempts.map((attempt) => attempt.httpStatus), outcome: probe.outcome, acceptedRunCount: concurrentRunRows.length }))
} finally {
  await closeContext(context, { config })
  await browser.close()
}
