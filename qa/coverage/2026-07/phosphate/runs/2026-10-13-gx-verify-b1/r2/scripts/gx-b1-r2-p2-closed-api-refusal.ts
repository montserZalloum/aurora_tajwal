import assert from 'node:assert/strict'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p2 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/auth.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b1r2') throw new Error('Closed-period API probe requires the guarded QB1 R2 clone.')
const runDir = config.runDir
const parentDir = path.resolve(runDir, '..')
const org = JSON.parse(readFileSync(path.join(parentDir, 'data/qa-org.json'), 'utf8')) as { departmentId: string }
assert.match(org.departmentId, /^[A-Za-z0-9_-]{8,64}$/)
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-GX-QB1-PAYROLL' })
let probe: Awaited<ReturnType<typeof p2.probeDirectConcurrentStarts>>
try {
  const page = await loginAs(context, 'QA-GX-QB1-PAYROLL', config)
  probe = await p2.probeDirectConcurrentStarts(page, {
    month: '2026-07', scope: org.departmentId, versionKind: 'audit', pollTimeoutMs: 10_000,
  }, { config, evidence: 'shot', evidenceKey: 'GX-B1-R2-P2-closed-July-two-start-refusal' })
} finally {
  await closeContext(context)
  await browser.close()
}

const sql = readonlyQuery(`
  SELECT json_build_object(
    'database', current_database(),
    'period', (SELECT json_build_object('status',status,'snapshotRunId',snapshot_run_id,'reopenedCount',reopened_count)
      FROM accounting_period WHERE year_month='2026-07'),
    'julyRunCount', (SELECT count(*) FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.year_month='2026-07'),
    'latestJulyPaymentRun', (SELECT json_build_object('id',r.id,'sequence',r.sequence,'status',r.status,'frozen',r.frozen)
      FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.year_month='2026-07' AND r.version_kind='payment'
      ORDER BY r.started_at DESC,r.id DESC LIMIT 1)
  )::text
`, { name: 'gx-b1-r2-p2-closed-july-no-new-run-readback', config })
if (!sql.result) throw new Error('Closed-period P-2 run readback returned no result.')
const readback = JSON.parse(sql.result) as Record<string, unknown>
assert.equal(readback.database, config.expectedDb)
const output = {
  database: config.expectedDb,
  actor: 'QA-GX-QB1-PAYROLL',
  month: '2026-07',
  expected: 'both same-owner direct start requests refuse with PeriodClosed; no July run is created',
  probe,
  sqlReadback: readback,
  sqlReadbackArtifact: path.relative(runDir, sql.path),
  actionUsed: 'p2.probeDirectConcurrentStarts',
  capturedAt: new Date().toISOString(),
}
mkdirSync(path.join(runDir, 'data'), { recursive: true })
writeFileSync(path.join(runDir, 'data', 'gx-b1-r2-p2-closed-api-refusal.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(output)}\n`)
