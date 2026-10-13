import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/auth.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/config.js'
import { p4, p7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/actions/index.js'

const config = loadConfig()
assert.equal(config.expectedDb, 'tajwal_qa_gx_b1r2')
const runDir = config.runDir
const g20 = JSON.parse(readFileSync(path.join(runDir, 'data/gx-b1-r2-g20-recompute.json'), 'utf8')) as Record<string, any>
const serial = JSON.parse(readFileSync(path.join(runDir, 'data/gx-b1-r2-g27-serial-payment-recompute.json'), 'utf8')) as Record<string, any>
const positive = g20.recomputes[0].result.readback.slips.find((slip: Record<string, any>) => slip.alias === 'E25')
const originalAdjustmentId = positive?.adjustmentLines.find((line: Record<string, any>) => line.status === 'approved')?.adjustmentId
const latestPaymentId = serial.action?.id as string | undefined
assert.ok(originalAdjustmentId)
assert.ok(latestPaymentId)

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-GX-QB1-HR' })
try {
  const page = await loginAs(context, 'QA-GX-QB1-HR', config)
  const before = await p4.readPayslip(page, { person: 'E25', month: '2026-07', version: latestPaymentId }, { config, evidence: 'none' })
  const edited = await p7.editComponent(page, {
    personSearch: 'موظف اختبار E25',
    filterPeriod: '2026-07',
    categoryLabel: 'QA مكافأة مشتقة GX-B1 R2',
    sign: 1,
    amount: '36.0000',
    targetPeriod: '2026-07',
    reason: 'DERIVED pending-freeze lifecycle checkpoint; edit +35.0000 to +36.0000',
  }, { config, evidence: 'shot', evidenceKey: 'GX-B1-R2-G6-pending-E25-positive' })
  const after = await p4.readPayslip(page, { person: 'E25', month: '2026-07', version: latestPaymentId }, { config, evidence: 'shot', evidenceKey: 'GX-B1-R2-G6-P4-pending-E25-retains-approved-effect' })
  assert.ok(edited.id)
  assert.equal(edited.approvalStatus, 'pending')
  const artifact = {
    database: config.expectedDb,
    alias: 'E25',
    actor: 'QA-GX-QB1-HR',
    originalAdjustmentId,
    currentAdjustmentId: edited.id,
    targetRunId: latestPaymentId,
    before: { status: before.status, net: before.net, adjustmentLineAmounts: before.lines.filter((line) => line.type.includes('تسوية')).map((line) => line.amount) },
    edit: { status: edited.status, approvalStatus: edited.approvalStatus, targetPeriod: edited.targetPeriod, requestedAmount: '36.0000', reasonClass: 'DERIVED' },
    after: { status: after.status, net: after.net, adjustmentLineAmounts: after.lines.filter((line) => line.type.includes('تسوية')).map((line) => line.amount) },
    expected: 'The prior approved +35.0000 amount stays effective while the +36.0000 edit is pending; the pending edit must block freeze.',
    actionUsed: ['p4.readPayslip', 'p7.editComponent (unique actionable person/period/category business key)'],
    capturedAt: new Date().toISOString(),
  }
  mkdirSync(path.join(runDir, 'data'), { recursive: true })
  writeFileSync(path.join(runDir, 'data/gx-b1-r2-g6-pending-freeze.json'), `${JSON.stringify(artifact, null, 2)}\n`)
  console.log(JSON.stringify({ output: path.join(runDir, 'data/gx-b1-r2-g6-pending-freeze.json'), id: edited.id, approvalStatus: edited.approvalStatus, netBefore: before.net, netPending: after.net }))
} finally {
  await closeContext(context, { config })
  await browser.close()
}
