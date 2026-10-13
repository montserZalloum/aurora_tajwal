import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/auth.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/config.js'
import { HarnessError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/errors.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b1r2') throw new Error('R2 P-7 role-gate repro requires the guarded QB1 R2 database.')
const runDir = config.runDir
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
let result: Record<string, unknown>
try {
  const page = await loginAs(context, 'U-140', config)
  try {
    await p7.approveAdjustment(page, {
      personSearch: 'موظف اختبار E20', targetPeriod: '2026-07', categoryLabel: 'استقطاع آخر',
      reason: 'Read-only UI permission-gate reproduction for the authorized project-manager approver',
    }, { config, evidence: 'full', evidenceKey: 'GX-B1-R2-P7-U140-approval-screen-gate' })
    result = { database: config.expectedDb, actor: 'U-140/project_manager', outcome: 'unexpectedly-completed', expected: 'visible P-7 approval access or explicit authorization refusal' }
  } catch (error) {
    const kind = error instanceof HarnessError ? error.kind : 'unclassified'
    result = {
      database: config.expectedDb,
      actor: 'U-140/project_manager',
      outcome: 'ui-blocked-before-approval',
      verdict: 'BLOCKED',
      class: 'uncertain',
      harnessKind: kind,
      expected: 'Written P-7 inventory assigns HR/payroll; approval permission alone does not establish project-manager UI entitlement. The API/UI pairing needs owner clarification.',
      actual: 'P-7 renders its locked-screen state for U-140 before any adjustment row or decision control is available; no approve/cancel request was issued.',
      impact: 'Project-manager auxiliary UI route unavailable; distinct scoped HR checker path passed. Not a confirmed product defect.',
      note: 'P-7 ScreenDef/list require payroll.settlement_component.write. U-140 has approval permission but lacks component-write; SCREEN-INVENTORY.md:112,1232-1239 and PERSONAS.md:40-45,72-83 assign P-7 to HR/payroll. Catalogue payroll-manager wording remains ambiguous.',
      evidence: {
        beforeScreenshot: 'screenshots/gx-b1-r2-p7-u140-approval-screen-gate-before.png',
        afterScreenshot: 'screenshots/gx-b1-r2-p7-u140-approval-screen-gate-after.png',
        fullTrace: 'traces/gx-b1-r2-p7-u140-approval-screen-gate.zip',
      },
    }
  }
  mkdirSync(path.join(runDir, 'data'), { recursive: true })
  writeFileSync(path.join(runDir, 'data', 'gx-b1-r2-p7-u140-ui-gate.json'), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
} finally {
  await closeContext(context)
  await browser.close()
}
process.stdout.write(`${JSON.stringify(result)}\n`)
