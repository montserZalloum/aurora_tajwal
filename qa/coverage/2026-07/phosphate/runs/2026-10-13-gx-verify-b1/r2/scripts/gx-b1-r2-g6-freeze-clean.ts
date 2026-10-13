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
const final = JSON.parse(readFileSync(path.join(runDir, 'data/gx-b1-r2-g6-final-readback.json'), 'utf8')) as Record<string, any>
const run = final.target as { runId: string; sequence: number; kind: string }
assert.equal(final.checks.editRestoredToPlus35AndApproved, true)
assert.equal(final.checks.netStill563_8428, true)
assert.equal(final.checks.stillUnfrozen, true)

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-GX-QB1-PAYROLL' })
try {
  const page = await loginAs(context, 'QA-GX-QB1-PAYROLL', config)
  const frozen = await p2.freezeRun(page, {
    runId: run.runId,
    sequence: run.sequence,
    reason: 'G-6 freeze latest July payment after pending adjustments were independently approved',
  }, { config, evidence: 'shot', evidenceKey: 'gx-b1-r2-g6-successful-freeze' })
  assert.equal(frozen.status, 'frozen')

  const raw = readonlyQuery(`SELECT json_build_object(
    'database',current_database(),
    'run',(SELECT json_build_object('id',pr.id,'kind',pr.version_kind,'sequence',pr.sequence,'status',pr.status,'frozen',pr.frozen)
      FROM payroll_run pr WHERE pr.id='${run.runId}'),
    'pendingAdjustmentLines',(SELECT count(*) FROM payslip_line pl JOIN payslip ps ON ps.id=pl.payslip_id
      WHERE ps.payroll_run_id='${run.runId}' AND pl.adjustment_status='pending')
  )::text`, { name: 'gx-b1-r2-g6-successful-freeze-readback', config }).result.trim()
  const readback = JSON.parse(raw) as {
    database: string
    run: { id: string; kind: string; sequence: number; status: string; frozen: boolean }
    pendingAdjustmentLines: number
  }
  assert.equal(readback.database, config.expectedDb)
  assert.equal(readback.run.id, run.runId)
  assert.equal(readback.run.frozen, true)
  assert.equal(readback.run.status, 'frozen')
  assert.equal(readback.pendingAdjustmentLines, 0)

  const artifact = {
    database: config.expectedDb,
    actor: 'QA-GX-QB1-PAYROLL',
    result: { status: frozen.status, response: frozen.response },
    readback,
    evidence: 'screenshots/gx-b1-r2-g6-successful-freeze.png',
    actionUsed: 'p2.freezeRun',
    capturedAt: new Date().toISOString(),
  }
  mkdirSync(path.join(runDir, 'data'), { recursive: true })
  writeFileSync(path.join(runDir, 'data/gx-b1-r2-g6-successful-freeze.json'), `${JSON.stringify(artifact, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(JSON.stringify({ output: path.join(runDir, 'data/gx-b1-r2-g6-successful-freeze.json'), run: readback.run, pendingAdjustmentLines: readback.pendingAdjustmentLines }) + '\n')
} finally {
  await closeContext(context, { config })
  await browser.close()
}
