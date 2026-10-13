import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/auth.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/sql.js'
import { p4 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/actions/index.js'

const config = loadConfig()
assert.equal(config.expectedDb, 'tajwal_qa_gx_b1r2')
const runDir = config.runDir
const pending = JSON.parse(readFileSync(path.join(runDir, 'data/gx-b1-r2-g6-pending-freeze.json'), 'utf8')) as Record<string, any>
const freeze = JSON.parse(readFileSync(path.join(runDir, 'data/gx-b1-r2-g6-pending-freeze-probe.json'), 'utf8')) as Record<string, any>
const serial = JSON.parse(readFileSync(path.join(runDir, 'data/gx-b1-r2-g27-serial-payment-recompute.json'), 'utf8')) as Record<string, any>
const adjustmentId = pending.currentAdjustmentId as string
const run = serial.readback.run as { id: string; sequence: number }
assert.equal(pending.targetRunId, run.id)
assert.equal(freeze.run.id, run.id)

const sql = `SELECT json_build_object(
  'database',current_database(),
  'run',(SELECT json_build_object('id',pr.id,'kind',pr.version_kind,'sequence',pr.sequence,'status',pr.status,'frozen',pr.frozen)
    FROM payroll_run pr WHERE pr.id='${run.id}'),
  'E25',(SELECT json_build_object('net',ps.net::text,'adjustments',json_agg(json_build_object('id',pl.adjustment_id,'amount',pl.amount::text,'status',pl.adjustment_status)))
    FROM payslip ps JOIN person p ON p.id=ps.person_id JOIN payslip_line pl ON pl.payslip_id=ps.id
    WHERE ps.payroll_run_id='${run.id}' AND p.name_ar='موظف اختبار E25' AND pl.adjustment_id IS NOT NULL GROUP BY ps.id),
  'audit',(SELECT json_build_object('actions',array_agg(ae.action ORDER BY ae.at,ae.id),'events',count(*),
    'actors',array_agg(DISTINCT CASE ua.login WHEN 'QA-GX-QB1-HR' THEN 'QA-GX-QB1-HR' WHEN 'U-133' THEN 'U-133' ELSE 'other-role' END ORDER BY CASE ua.login WHEN 'QA-GX-QB1-HR' THEN 'QA-GX-QB1-HR' WHEN 'U-133' THEN 'U-133' ELSE 'other-role' END),
    'reasonsPresent',bool_and(length(trim(ae.reason))>=3))
    FROM audit_event ae LEFT JOIN user_account ua ON ua.id=ae.actor_id
    WHERE ae.entity_type='payslip_line' AND ae.entity_id='${adjustmentId}')
)::text`
const raw = readonlyQuery(sql, { name: 'gx-b1-r2-g6-final-positive-readback', config }).result.trim()
const readback = JSON.parse(raw) as {
  database: string
  run: { id: string; kind: string; sequence: number; status: string; frozen: boolean }
  E25: { net: string; adjustments: Array<{ id: string; amount: string; status: string }> }
  audit: { actions: string[]; events: number; actors: string[]; reasonsPresent: boolean }
}
assert.equal(readback.database, config.expectedDb)
assert.equal(readback.run.id, run.id)
assert.equal(readback.run.frozen, false)
assert.equal(readback.E25.net, '563.8428')
assert.equal(readback.E25.adjustments.filter((line) => line.amount === '35.0000' && line.status === 'approved').length, 1)
assert.ok(readback.audit.actions.includes('update'))
assert.ok(readback.audit.actions.includes('approve'))
assert.ok(readback.audit.reasonsPresent)

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-133' })
try {
  const page = await loginAs(context, 'U-133', config)
  const payslip = await p4.readPayslip(page, { person: 'موظف اختبار E25', month: '2026-07', version: run.id }, { config, evidence: 'none' })
  assert.equal(payslip.net, 'صافي الشخص (المُجمَّع) 563.8428')
  const artifact = {
    database: config.expectedDb,
    alias: 'E25',
    actor: 'U-133 (read-only verification)',
    target: { runId: run.id, kind: 'payment', sequence: run.sequence },
    p4: { net: payslip.net, status: payslip.status },
    readback,
    linkedFreezeRefusal: 'gx-b1-r2-g6-pending-freeze-probe.json',
    checks: { editRestoredToPlus35AndApproved: true, netStill563_8428: true, stillUnfrozen: true },
    actionsUsed: ['p4.readPayslip'],
    capturedAt: new Date().toISOString(),
  }
  mkdirSync(path.join(runDir, 'data'), { recursive: true })
  writeFileSync(path.join(runDir, 'data/gx-b1-r2-g6-final-readback.json'), `${JSON.stringify(artifact, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(JSON.stringify({ output: path.join(runDir, 'data/gx-b1-r2-g6-final-readback.json'), checks: artifact.checks, net: payslip.net }) + '\n')
} finally {
  await closeContext(context, { config })
  await browser.close()
}
