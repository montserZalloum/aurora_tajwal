import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/auth.js'
import { ProductError, HarnessError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/errors.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/config.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b1r2') throw new Error('Post-close P-7 UI probes require the guarded QB1 R2 clone.')
const actor = 'QA-GX-QB1-PAYROLL'
const personSearch = 'موظف اختبار E25'
const categoryLabel = 'QA مكافأة مشتقة GX-B1 R2'
const period = '2026-07'
const evidence = (key: string) => ({ config, evidence: 'shot' as const, evidenceKey: key })
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
const results: Record<string, unknown> = {}
try {
  const page = await loginAs(context, actor, config)
  try {
    results.create = await p7.addComponent(page, {
      personSearch, categoryLabel, sign: 1, amount: '0.0100', targetPeriod: period,
      reason: 'DERIVED QA post-close UI refusal probe',
    }, evidence('GX-B1-R2-P7-postclose-ui-create'))
  } catch (error) {
    if (error instanceof ProductError) {
      const payload = error.payload && typeof error.payload === 'object' ? error.payload as Record<string, unknown> : {}
      const nested = payload.error && typeof payload.error === 'object' ? payload.error as Record<string, unknown> : {}
      results.create = { outcome: 'product-refusal', httpStatus: error.status ?? null, code: payload.code ?? nested.code ?? null }
    } else if (error instanceof HarnessError) results.create = { outcome: 'ui-action-did-not-reach-api', harnessKind: error.kind }
    else results.create = { outcome: 'unexpected-error', errorName: error instanceof Error ? error.name : 'unknown' }
  }
  try {
    results.edit = await p7.editComponent(page, {
      personSearch, filterPeriod: period, categoryLabel, sign: 1, amount: '0.0100', targetPeriod: period,
      reason: 'DERIVED QA post-close UI refusal probe',
    }, evidence('GX-B1-R2-P7-postclose-ui-edit'))
  } catch (error) {
    if (error instanceof ProductError) {
      const payload = error.payload && typeof error.payload === 'object' ? error.payload as Record<string, unknown> : {}
      const nested = payload.error && typeof payload.error === 'object' ? payload.error as Record<string, unknown> : {}
      results.edit = { outcome: 'product-refusal', httpStatus: error.status ?? null, code: payload.code ?? nested.code ?? null }
    } else if (error instanceof HarnessError) results.edit = { outcome: 'ui-action-did-not-reach-api', harnessKind: error.kind }
    else results.edit = { outcome: 'unexpected-error', errorName: error instanceof Error ? error.name : 'unknown' }
  }
  try {
    results.approve = await p7.approveAdjustment(page, {
      personSearch, targetPeriod: period, categoryLabel,
      reason: 'DERIVED QA post-close UI refusal probe',
    }, evidence('GX-B1-R2-P7-postclose-ui-approve'))
  } catch (error) {
    if (error instanceof ProductError) {
      const payload = error.payload && typeof error.payload === 'object' ? error.payload as Record<string, unknown> : {}
      const nested = payload.error && typeof payload.error === 'object' ? payload.error as Record<string, unknown> : {}
      results.approve = { outcome: 'product-refusal', httpStatus: error.status ?? null, code: payload.code ?? nested.code ?? null }
    } else if (error instanceof HarnessError) results.approve = { outcome: 'ui-action-did-not-reach-api', harnessKind: error.kind }
    else results.approve = { outcome: 'unexpected-error', errorName: error instanceof Error ? error.name : 'unknown' }
  }
  try {
    results.cancel = await p7.cancelAdjustment(page, {
      personSearch, targetPeriod: period, categoryLabel,
      reason: 'DERIVED QA post-close UI refusal probe',
    }, evidence('GX-B1-R2-P7-postclose-ui-cancel'))
  } catch (error) {
    if (error instanceof ProductError) {
      const payload = error.payload && typeof error.payload === 'object' ? error.payload as Record<string, unknown> : {}
      const nested = payload.error && typeof payload.error === 'object' ? payload.error as Record<string, unknown> : {}
      results.cancel = { outcome: 'product-refusal', httpStatus: error.status ?? null, code: payload.code ?? nested.code ?? null }
    } else if (error instanceof HarnessError) results.cancel = { outcome: 'ui-action-did-not-reach-api', harnessKind: error.kind }
    else results.cancel = { outcome: 'unexpected-error', errorName: error instanceof Error ? error.name : 'unknown' }
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const output = {
  database: config.expectedDb,
  actor: 'QA-GX-QB1-PAYROLL',
  alias: 'E25',
  period,
  uiActionOutcomes: results,
  actionsUsed: ['p7.addComponent', 'p7.editComponent', 'p7.approveAdjustment', 'p7.cancelAdjustment'],
  capturedAt: new Date().toISOString(),
}
mkdirSync(path.join(config.runDir, 'data'), { recursive: true })
writeFileSync(path.join(config.runDir, 'data', 'gx-b1-r2-p7-postclose-ui.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(output)}\n`)
