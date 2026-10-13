import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/auth.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/config.js'
import { p12 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/actions/index.js'

const config = loadConfig()
assert.equal(config.expectedDb, 'tajwal_qa_gx_b1r2')
const people = ['E04','E05','E12','E16','E18','E20','E25','E27','E37','E39','E40']
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-GX-QB1-PAYROLL' })
try {
  const page = await loginAs(context, 'QA-GX-QB1-PAYROLL', config)
  const results: Array<Record<string, unknown>> = []
  const started = performance.now()
  for (const alias of people) {
    const result = await p12.readRunReadiness(page, { person: `موظف اختبار ${alias}`, month: '2026-07' }, {
      config,
      evidence: alias === 'E27' ? 'shot' : 'none',
      ...(alias === 'E27' ? { evidenceKey: 'gx-b1-r2-p12-zero-E27-readiness' } : {}),
    })
    results.push({
      alias,
      readinessVisible: result.readinessVisible,
      readinessText: result.readinessText.replace(/موظف اختبار E\d{2}/g, '<cohort-person>'),
      assembleControlPresent: result.assembleControlPresent,
      assembleEnabled: result.assembleEnabled,
      settleControlPresent: result.settleControlPresent,
      settleEnabled: result.settleEnabled,
    })
  }
  const artifact = {
    database: config.expectedDb,
    month: '2026-07',
    actor: 'QA-GX-QB1-PAYROLL',
    results,
    totalFullActionMs: Math.round((performance.now() - started) * 100) / 100,
    evidence: 'screenshots/gx-b1-r2-p12-zero-E27-readiness.png',
    actionUsed: 'p12.readRunReadiness',
    capturedAt: new Date().toISOString(),
  }
  assert.equal(results.length, 11)
  assert.ok(results.every((row) => row.readinessVisible === true))
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true })
  writeFileSync(path.join(config.runDir, 'data/gx-b1-r2-p12-readiness.json'), `${JSON.stringify(artifact, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(JSON.stringify({ output: path.join(config.runDir, 'data/gx-b1-r2-p12-readiness.json'), people: results.length, allVisible: true, totalFullActionMs: artifact.totalFullActionMs }) + '\n')
} finally {
  await closeContext(context, { config })
  await browser.close()
}
