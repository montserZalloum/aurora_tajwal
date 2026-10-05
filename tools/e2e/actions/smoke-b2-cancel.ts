import { writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '../browser.js'
import { loadConfig } from '../config.js'
import { HarnessError } from '../errors.js'
import { loginAs } from '../auth.js'
import { b2 } from './index.js'

export async function runB2CancelDraftSmoke(): Promise<void> {
  const config = loadConfig()
  if (config.expectedDb !== 'tajwal_qa_e2e_r04e') throw new HarnessError('CONFIGURATION', 'B-2 draft-cancel smoke requires guarded tajwal_qa_e2e_r04e.')
  const invoiceId = process.env.TAJWAL_E2E_B2_CANCEL_INVOICE_ID?.trim()
  const reasonCodeLabelAr = process.env.TAJWAL_E2E_B2_CANCEL_REASON_AR?.trim()
  if (!invoiceId || !reasonCodeLabelAr) throw new HarnessError('CONFIGURATION', 'Set the draft invoice id and visible billing cancellation reason for this smoke.')
  const health = await fetch(`${config.appUrl}/api/health`)
  if (!health.ok || health.headers.get('x-qa-upstream-port') !== String(config.apiPort)) throw new HarnessError('CONFIGURATION', 'QA app proxy is not connected to the guarded API.')

  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: 'U-140' })
  try {
    const page = await loginAs(context, 'U-140', config)
    const result = await b2.cancelDraftInvoice(page, {
      contract: process.env.TAJWAL_E2E_B2_CANCEL_CONTRACT ?? 'CNT-2025-204',
      period: process.env.TAJWAL_E2E_B2_CANCEL_PERIOD ?? '2026-07',
      invoiceId,
      reasonCodeLabelAr,
    }, { config, evidence: 'shot', evidenceKey: 'R04E-B2-cancel-stale-draft' })
    if (result.status !== 'cancelled' || result.invoiceId !== invoiceId) throw new Error('B-2 draft-cancel smoke did not confirm the target invoice cancellation.')
    const evidence = { database: config.expectedDb, actor: 'U-140/project_manager', result, smoke: 'b2.cancelDraftInvoice 1/1 PASS' }
    await writeFile(`${config.runDir}/data/r04e-b2-cancel-stale-draft-smoke.json`, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
    process.stdout.write(`${JSON.stringify(evidence)}\n`)
  } finally {
    await closeContext(context)
    await browser.close()
  }
}
