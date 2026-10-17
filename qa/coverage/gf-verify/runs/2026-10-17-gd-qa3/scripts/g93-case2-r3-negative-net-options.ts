import { p4 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase } from '../../../../../../tools/e2e/config.js'
import { actionOptions, config, saveData, saveShot } from './g93-helpers.js'

async function main(): Promise<void> {
  assertGuardedDatabase(config)
  if (config.expectedDb !== 'tajwal_qa_gdv3_g93_r3' || config.apiPort !== 3753 || config.appPort !== 4953) {
    throw new Error('Negative-net decision inspection requires the fresh guarded fixed-build clone and assigned ports.')
  }
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: 'QA-GD3-PAYROLL' })
  try {
    const page = await loginAs(context, 'QA-GD3-PAYROLL', config)
    const decision = await p4.inspectNegativeNetDecision(page, { person: 'N03', month: '2026-05' }, actionOptions)
    const screenshot = await saveShot(page, 'g93-case2-fixed-r3-negative-net-decision-options')
    const output = { case: 'G-93-2 read-only representative negative-net decision options', alias: 'N03',
      selectedDecision: decision.selectedDecision, decisionOptions: decision.decisionOptions, screenshot }
    saveData('g93-case2-r3-negative-net-options', output)
    process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
  } finally {
    await closeContext(context)
    await browser.close()
  }
}

main().catch((error: unknown) => {
  console.error(`G-93 negative-net decision inspection stopped: ${error instanceof Error ? error.message : 'Unclassified harness failure.'}`)
  process.exitCode = 1
})
