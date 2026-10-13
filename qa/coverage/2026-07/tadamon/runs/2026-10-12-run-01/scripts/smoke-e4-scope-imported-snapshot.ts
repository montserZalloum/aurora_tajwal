import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import * as e4 from '../../../../../../../tools/e2e/actions/e4.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_tadamon_202607_snap_imported' || config.apiPort !== 3570 || config.appPort !== 4743) {
  throw new Error('E-4 scope smoke requires the guarded imported Tadamon snapshot on ports 3570/4743.')
}
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-133' })
let result: Awaited<ReturnType<typeof e4.inspectMappingScope>>
try {
  const page = await loginAs(context, 'U-133', config)
  result = await e4.inspectMappingScope(page, {}, {
    config, evidence: 'shot', evidenceKey: 'stage1-e4-scope-open-imported-snapshot',
  })
} finally {
  await closeContext(context)
  await browser.close()
}
if (result.openSightingCount !== 35 || !result.siteScopeDefault || !result.deviceScopeExplicit) {
  throw new Error(`E-4 scope smoke readback mismatch: ${JSON.stringify(result)}`)
}
const output = { database: config.expectedDb, actor: 'U-133/HR', token: 'e4-map-scope', status: 'PASS', mutated: false, ...result }
const outputPath = path.join(config.runDir, 'data/stage1-e4-scope-smoke.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(output)}\n`)
