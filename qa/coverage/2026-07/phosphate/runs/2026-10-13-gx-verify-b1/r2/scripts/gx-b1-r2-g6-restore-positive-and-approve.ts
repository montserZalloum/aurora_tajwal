import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/auth.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/sql.js'
import { p4, p7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/actions/index.js'

const config = loadConfig()
assert.equal(config.expectedDb, 'tajwal_qa_gx_b1r2')
const runDir = config.runDir
const pending = JSON.parse(readFileSync(path.join(runDir, 'data/gx-b1-r2-g6-pending-freeze.json'), 'utf8')) as Record<string, any>
const serial = JSON.parse(readFileSync(path.join(runDir, 'data/gx-b1-r2-g27-serial-payment-recompute.json'), 'utf8')) as Record<string, any>
const adjustmentId = pending.currentAdjustmentId as string
const run = serial.readback.run as { id: string; sequence: number }
assert.equal(pending.edit.approvalStatus, 'pending')
assert.equal(pending.targetRunId, run.id)

const browser = await launchBrowser(config)
const makerContext = await createContext(browser, { config, userId: 'QA-GX-QB1-HR' })
const checkerContext = await createContext(browser, { config, userId: 'U-133' })
try {
  const maker = await loginAs(makerContext, 'QA-GX-QB1-HR', config)
  const checker = await loginAs(checkerContext, 'U-133', config)
  const before = await p4.readPayslip(maker, { person: 'موظف اختبار E25', month: '2026-07', version: run.id }, { config, evidence: 'none' })
  const edited = await p7.editComponent(maker, {
    id: adjustmentId,
    personSearch: 'موظف اختبار E25',
    filterPeriod: '2026-07',
    categoryLabel: 'QA مكافأة مشتقة GX-B1 R2',
    sign: 1,
    amount: '35.0000',
    targetPeriod: '2026-07',
    reason: 'DERIVED pending freeze resolution; restore requested +35.0000 amount',
  }, { config, evidence: 'shot', evidenceKey: 'gx-b1-r2-g6-reset-positive-edit' })
  const beforeApproval = await p4.readPayslip(maker, { person: 'موظف اختبار E25', month: '2026-07', version: run.id }, { config, evidence: 'none' })
  assert.equal(edited.id, adjustmentId)
  assert.equal(edited.approvalStatus, 'pending')
  assert.equal(beforeApproval.net, before.net)

  const approval = await p7.approveAdjustment(checker, { id: adjustmentId, reason: 'Independent HR checker approves restored DERIVED +35.0000 amount' }, { config, evidence: 'shot', evidenceKey: 'gx-b1-r2-g6-restored-positive-approved' })
  const afterApproval = await p4.readPayslip(checker, { person: 'موظف اختبار E25', month: '2026-07', version: run.id }, { config, evidence: 'none' })
  assert.equal(approval.status, 201)
  assert.equal(afterApproval.net, before.net)

  const sql = `SELECT json_build_object(
    'database',current_database(),
    'run',(SELECT json_build_object('id',pr.id,'kind',pr.version_kind,'sequence',pr.sequence,'frozen',pr.frozen)
      FROM payroll_run pr WHERE pr.id='${run.id}'),
    'E25',(SELECT json_build_object('net',ps.net::text,'adjustments',json_agg(json_build_object('id',pl.adjustment_id,'amount',pl.amount::text,'status',pl.adjustment_status)))
      FROM payslip ps JOIN person p ON p.id=ps.person_id JOIN payslip_line pl ON pl.payslip_id=ps.id
      WHERE ps.payroll_run_id='${run.id}' AND p.name_ar='موظف اختبار E25' AND pl.adjustment_id IS NOT NULL GROUP BY ps.id),
    'audit',(SELECT json_build_object('actions',array_agg(action ORDER BY at,id),'events',count(*),
      'actors',array_agg(DISTINCT actor_id ORDER BY actor_id),'reasonsPresent',bool_and(length(trim(reason))>=3))
      FROM audit_event WHERE entity_type='payslip_line' AND entity_id='${adjustmentId}')
  )::text`
  const raw = readonlyQuery(sql, { name: 'gx-b1-r2-g6-positive-restore-readback', config }).result.trim()
  const readback = JSON.parse(raw) as {
    database: string
    run: { id: string; kind: string; sequence: number; frozen: boolean }
    E25: { net: string; adjustments: Array<{ id: string; amount: string; status: string }> }
    audit: { actions: string[]; events: number; actors: string[]; reasonsPresent: boolean }
  }
  assert.equal(readback.database, config.expectedDb)
  assert.equal(readback.run.id, run.id)
  assert.equal(readback.run.frozen, false)
  assert.equal(readback.E25.net, '563.8428')
  assert.equal(readback.E25.adjustments.filter((line) => line.id === adjustmentId && line.amount === '35.0000' && line.status === 'approved').length, 1)
  assert.ok(readback.audit.actions.includes('update'))
  assert.ok(readback.audit.actions.includes('approve'))
  assert.ok(readback.audit.reasonsPresent)

  const artifact = {
    database: config.expectedDb,
    alias: 'E25',
    actors: { maker: 'QA-GX-QB1-HR', independentChecker: 'U-133' },
    adjustmentId,
    run: { id: run.id, kind: 'payment', sequence: run.sequence },
    edit: { status: edited.status, approvalStatus: edited.approvalStatus, requestedAmount: '35.0000' },
    approval: { status: approval.status },
    p4Nets: { before: before.net, beforeApproval: beforeApproval.net, afterApproval: afterApproval.net },
    readback,
    checks: { restoredToAuthorizedPlus35: true, netPreserved: true, distinctActors: readback.audit.actors.length >= 2 },
    actionsUsed: ['p4.readPayslip', 'p7.editComponent', 'p7.approveAdjustment'],
    capturedAt: new Date().toISOString(),
  }
  mkdirSync(path.join(runDir, 'data'), { recursive: true })
  writeFileSync(path.join(runDir, 'data/gx-b1-r2-g6-positive-restore-approval.json'), `${JSON.stringify(artifact, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(JSON.stringify({ output: path.join(runDir, 'data/gx-b1-r2-g6-positive-restore-approval.json'), checks: artifact.checks, net: afterApproval.net }) + '\n')
} finally {
  await closeContext(makerContext, { config })
  await closeContext(checkerContext, { config })
  await browser.close()
}
