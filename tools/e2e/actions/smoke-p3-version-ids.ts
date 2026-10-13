import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../browser.js'
import { loginAs } from '../auth.js'
import { loadConfig } from '../config.js'
import { HarnessError } from '../errors.js'
import { readComparison } from './p3.js'

function required(name: string): string {
  const value = process.env[name]?.trim()
  if (!value) throw new HarnessError('CONFIGURATION', `Set ${name} for the P-3 returned-ID smoke.`)
  return value
}

function version(prefix: 'BEFORE' | 'AFTER'): { kind: 'audit' | 'post_audit' | 'payment'; sequence: number; runId: string } {
  const kind = required(`TAJWAL_E2E_P3_${prefix}_KIND`)
  if (kind !== 'audit' && kind !== 'post_audit' && kind !== 'payment') {
    throw new HarnessError('CONFIGURATION', 'P-3 smoke kind must be audit, post_audit or payment.')
  }
  const sequence = Number(required(`TAJWAL_E2E_P3_${prefix}_SEQUENCE`))
  if (!Number.isSafeInteger(sequence) || sequence < 1) throw new HarnessError('CONFIGURATION', 'P-3 smoke sequence must be a positive integer.')
  return { kind, sequence, runId: required(`TAJWAL_E2E_P3_${prefix}_RUN_ID`) }
}

/** Read-only live smoke over two existing product-returned run IDs. */
export async function runP3VersionIdsSmoke() {
  const config = loadConfig()
  if (!config.expectedDb?.startsWith('tajwal_qa_')) throw new HarnessError('CONFIGURATION', 'P-3 returned-ID smoke requires a guarded QA database.')
  const actor = required('TAJWAL_E2E_P3_OWNER')
  const before = version('BEFORE')
  const after = version('AFTER')
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: actor })
  try {
    const page = await loginAs(context, actor, config)
    const comparison = await readComparison(page, { before, after }, { config, evidence: 'none' })
    if (comparison.before.runId !== before.runId || comparison.after.runId !== after.runId ||
        !('before' in comparison.totals) || !('after' in comparison.totals) || !('delta' in comparison.totals)) {
      throw new HarnessError('AUTOMATION', 'P-3 smoke did not return the exact requested versions and server totals.')
    }
    const expectedDelta = process.env.TAJWAL_E2E_P3_EXPECTED_DELTA?.trim()
    if (expectedDelta !== undefined && comparison.totals.delta !== expectedDelta) {
      throw new HarnessError('AUTOMATION', 'P-3 smoke delta differs from the independently expected delta.')
    }
    const result = { outcome: 'PASS', database: config.expectedDb, actor, comparison }
    mkdirSync(path.join(config.runDir, 'data'), { recursive: true })
    writeFileSync(path.join(config.runDir, 'data', 'p3-version-ids-smoke.json'), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
    process.stdout.write(`PASS p3-version-ids ${JSON.stringify(result)}\n`)
    return result
  } finally {
    await closeContext(context)
    await browser.close()
  }
}
