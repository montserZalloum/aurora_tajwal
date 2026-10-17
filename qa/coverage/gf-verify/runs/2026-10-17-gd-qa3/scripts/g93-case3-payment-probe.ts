import { p2 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase } from '../../../../../../tools/e2e/config.js'
import { actionOptions, config, saveData, saveShot, scopeFor } from './g93-helpers.js'

async function main(): Promise<void> {
  assertGuardedDatabase(config)
  if (config.expectedDb !== 'tajwal_qa_gdv3_attfirst') throw new Error('Case 3 probe requires the assigned guarded clone.')
  const scope = scopeFor('N25')
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: 'QA-GD3-PAYROLL' })
  try {
    const page = await loginAs(context, 'QA-GD3-PAYROLL', config)
    const result = await p2.startPayment(page, { month: '2026-05', scope: scope.departmentId }, actionOptions)
    const screenshot = await saveShot(page, 'g93-case3-payment-probe')
    const output = result.refused
      ? { result: 'refused', status: result.status, code: result.code, messageAr: result.message,
          detailsKeys: Object.keys(result.details as Record<string, unknown>), screenshot, verdict: 'BLOCKED' }
      : { result: 'started', responseKeys: Object.keys(result.response), screenshot, verdict: 'BLOCKED' }
    saveData('g93-case3-payment-probe', output)
    process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
  } finally {
    await closeContext(context)
    await browser.close()
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : 'Unclassified harness failure.'
  console.error(`G-93 case 3 payment probe stopped: ${message}`)
  process.exitCode = 1
})
