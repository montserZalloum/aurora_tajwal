import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/auth.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/sql.js'
import { ProductError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/errors.js'
import { p2 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/actions/index.js'

const config = loadConfig()
assert.equal(config.expectedDb, 'tajwal_qa_gx_b1r2')
const runDir = config.runDir
const g6 = JSON.parse(readFileSync(path.join(runDir, 'data/gx-b1-r2-g6-pending-freeze.json'), 'utf8')) as Record<string, any>
const serial = JSON.parse(readFileSync(path.join(runDir, 'data/gx-b1-r2-g27-serial-payment-recompute.json'), 'utf8')) as Record<string, any>
const run = serial.readback.run as { id: string; sequence: number; frozen: boolean }
assert.equal(g6.targetRunId, run.id)
assert.equal(g6.edit.approvalStatus, 'pending')
assert.equal(g6.after.net, g6.before.net)
assert.equal(run.frozen, false)

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-GX-QB1-PAYROLL' })
try {
  const page = await loginAs(context, 'QA-GX-QB1-PAYROLL', config)
  let refusal: { status: number; code: string | null; pendingAdjustments: number | null; messageAr: string | null } | null = null
  try {
    await p2.freezeRun(page, {
      runId: run.id,
      sequence: run.sequence,
      reason: 'Freeze refused while DERIVED +36.0000 adjustment is pending',
    }, { config, evidence: 'shot', evidenceKey: 'gx-b1-r2-g6-pending-freeze-refusal' })
  } catch (error) {
    if (!(error instanceof ProductError) || error.kind !== 'API_NON_2XX' || error.status !== 409) throw error
    const payload = error.payload && typeof error.payload === 'object' ? error.payload as Record<string, unknown> : {}
    const nested = payload.error && typeof payload.error === 'object' ? payload.error as Record<string, unknown> : {}
    const details = payload.details && typeof payload.details === 'object' ? payload.details as Record<string, unknown>
      : nested.details && typeof nested.details === 'object' ? nested.details as Record<string, unknown> : {}
    refusal = {
      status: error.status,
      code: typeof payload.code === 'string' ? payload.code : typeof nested.code === 'string' ? nested.code : null,
      pendingAdjustments: typeof details.pending_adjustments === 'number' ? details.pending_adjustments : null,
      messageAr: typeof payload.messageAr === 'string' ? payload.messageAr : typeof nested.messageAr === 'string' ? nested.messageAr : null,
    }
  }
  assert.ok(refusal, 'P-2 freeze must return its expected 409 while one pending adjustment is on the latest payment run.')
  assert.equal(refusal.status, 409)
  assert.equal(refusal.pendingAdjustments, 1)

  const sql = `SELECT json_build_object(
    'database',current_database(),
    'run',(SELECT json_build_object('id',pr.id,'kind',pr.version_kind,'sequence',pr.sequence,'status',pr.status,'frozen',pr.frozen)
      FROM payroll_run pr WHERE pr.id='${run.id}'),
    'pendingAdjustmentLines',(SELECT count(*) FROM payslip_line pl JOIN payslip ps ON ps.id=pl.payslip_id
      WHERE ps.payroll_run_id='${run.id}' AND pl.adjustment_status='pending'),
    'pendingE25',(SELECT json_build_object('alias',regexp_replace(p.name_ar,'^موظف اختبار ',''),'amount',pl.amount::text,'status',pl.adjustment_status)
      FROM payslip_line pl JOIN payslip ps ON ps.id=pl.payslip_id JOIN person p ON p.id=ps.person_id
      WHERE ps.payroll_run_id='${run.id}' AND p.name_ar='موظف اختبار E25' AND pl.adjustment_status='pending'
      ORDER BY pl.sequence DESC LIMIT 1)
  )::text`
  const raw = readonlyQuery(sql, { name: 'gx-b1-r2-g6-pending-freeze-readback', config }).result.trim()
  const readback = JSON.parse(raw) as {
    database: string
    run: { id: string; kind: string; sequence: number; status: string; frozen: boolean }
    pendingAdjustmentLines: number
    pendingE25: { alias: string; amount: string; status: string } | null
  }
  assert.equal(readback.database, config.expectedDb)
  assert.equal(readback.run.id, run.id)
  assert.equal(readback.run.frozen, false)
  assert.equal(readback.pendingAdjustmentLines, 1)
  assert.deepEqual(readback.pendingE25, { alias: 'E25', amount: '35.0000', status: 'pending' })

  const artifact = {
    database: config.expectedDb,
    actor: 'QA-GX-QB1-PAYROLL',
    run: { id: run.id, kind: 'payment', sequence: run.sequence },
    pendingEdit: { alias: 'E25', proposedAmount: '36.0000', currentSlipAmountRetained: '35.0000' },
    refusal,
    readback,
    actionUsed: 'p2.freezeRun',
    screenshot: 'screenshots/gx-b1-r2-g6-pending-freeze-refusal.png',
    capturedAt: new Date().toISOString(),
  }
  mkdirSync(path.join(runDir, 'data'), { recursive: true })
  writeFileSync(path.join(runDir, 'data/gx-b1-r2-g6-pending-freeze-probe.json'), `${JSON.stringify(artifact, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(JSON.stringify({ output: path.join(runDir, 'data/gx-b1-r2-g6-pending-freeze-probe.json'), refusal, frozen: readback.run.frozen, pendingAdjustmentLines: readback.pendingAdjustmentLines }) + '\n')
} finally {
  await closeContext(context, { config })
  await browser.close()
}
