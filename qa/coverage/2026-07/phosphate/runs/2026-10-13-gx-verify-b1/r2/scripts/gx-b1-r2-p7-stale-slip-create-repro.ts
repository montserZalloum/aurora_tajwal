import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/auth.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/config.js'
import { HarnessError, ProductError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/errors.js'
import { p7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/actions/index.js'

const config = loadConfig()
assert.equal(config.expectedDb, 'tajwal_qa_gx_b1r2')
throw new HarnessError(
  'CONFIGURATION',
  'Historical F01 replay is disabled: it was captured with July payment sequences 5/6 while the period was open. Current July is closed with sequence 7; replay could test a different state and may accept a new adjustment. Use the preserved refusal JSON, run map, and trace as evidence.',
)
const runDir = config.runDir
const browser = await launchBrowser(config)
const maker = await createContext(browser, { config, userId: 'QA-GX-QB1-PAYROLL' })
const checker = await createContext(browser, { config, userId: 'QA-GX-QB1-HR' })
let result: Record<string, unknown> = {}

try {
  const page = await loginAs(maker, 'QA-GX-QB1-PAYROLL', config)
  const checkerPage = await loginAs(checker, 'QA-GX-QB1-HR', config)
  let acceptedId: string | undefined
  try {
    const created = await p7.addComponent(page, {
      personSearch: 'موظف اختبار E25',
      categoryLabel: 'استقطاع آخر',
      sign: -1,
      amount: '0.0100',
      targetPeriod: '2026-07',
      reason: 'DERIVED QA P-7 current-slip validation repro',
    }, {
      config,
      evidence: 'full',
      evidenceKey: 'GX-B1-R2-P7-stale-slip-create-refusal',
    })
    acceptedId = created.id
    result = {
      alias: 'E25',
      actor: 'QA-GX-QB1-PAYROLL',
      targetPeriod: '2026-07',
      action: 'p7.addComponent',
      outcome: 'accepted',
      status: created.status,
      createdId: created.id,
      cleanupRequired: true,
    }
  } catch (error) {
    if (!(error instanceof ProductError)) throw error
    const payload = error.payload && typeof error.payload === 'object' ? error.payload as Record<string, unknown> : {}
    const details = payload.details && typeof payload.details === 'object' ? payload.details as Record<string, unknown> : {}
    result = {
      alias: 'E25',
      actor: 'QA-GX-QB1-PAYROLL',
      targetPeriod: '2026-07',
      action: 'p7.addComponent',
      expected: 'P-7 create on the July period resolves the latest computed payslip and accepts a valid one-off request, or refuses for a reason other than stale payslip selection.',
      actual: {
        status: error.status,
        code: payload.code ?? null,
        messageEn: payload.message_en ?? null,
        suppliedPayslipId: details.payslip_id ?? null,
        latestPayslipId: details.latest_payslip_id ?? null,
      },
      trace: 'traces/GX-B1-R2-P7-stale-slip-create-refusal.zip',
    }
  }
  if (acceptedId) {
    try {
      const cancelled = await p7.cancelAdjustment(checkerPage, { id: acceptedId, reason: 'DERIVED QA cleanup for current-slip diagnostic' }, { config })
      result.cleanup = { status: cancelled.status, approvalStatus: cancelled.approvalStatus }
    } catch {
      result.cleanup = { failed: true, note: 'Inspect the returned-id diagnostic component before freeze.' }
    }
  }
} finally {
  await closeContext(maker, { config })
  await closeContext(checker, { config })
  await browser.close()
}

mkdirSync(path.join(runDir, 'data'), { recursive: true })
writeFileSync(path.join(runDir, 'data/gx-b1-r2-p7-stale-slip-create-repro.json'), `${JSON.stringify(result!, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(result!)}\n`)
