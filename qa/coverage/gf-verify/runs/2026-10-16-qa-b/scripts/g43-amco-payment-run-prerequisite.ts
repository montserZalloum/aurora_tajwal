import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p2 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { sanitizeTraceArchive } from '../../../../../../tools/e2e/evidence.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfvb_amco_g43' || config.apiPort !== 3742 || config.appPort !== 4942) {
  throw new Error('G-43 payment-run prerequisite requires the guarded AMCO delta-1 clone on ports 3742/4942.')
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
try {
  const page = await loginAs(context, 'U-104', config)
  const result = await p2.runPayroll(page, {
    month: '2026-07', scope: 'Expact Housekeeping', stage: 'payment',
  }, { config, evidence: 'full', evidenceKey: 'g43-p2-amco-a01-july-payment-prerequisite' })
  const haltsByReason = result.halts.reduce<Record<string, number>>((counts, halt) => {
    counts[halt.reason] = (counts[halt.reason] ?? 0) + 1
    return counts
  }, {})
  const identifiers = result.halts.flatMap((halt) => {
    const text = String(halt.person ?? '')
    const match = text.match(/^(.*?)(\d+)$/)
    return match ? [text, match[1]!, match[2]!] : [text]
  })
  sanitizeTraceArchive(path.join(config.runDir, 'traces/g43-p2-amco-a01-july-payment-prerequisite.zip'), { identifiers })
  const output = {
    database: config.expectedDb, actor: 'U-104 / payroll accountant', scope: 'Expact Housekeeping', month: '2026-07',
    id: result.id, status: result.status, haltCount: result.halts.length, haltsByReason,
  }
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, 'data/g43-amco-p2-payment-prerequisite.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(output)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
