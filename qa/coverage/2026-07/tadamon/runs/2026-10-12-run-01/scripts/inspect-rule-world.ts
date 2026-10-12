import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a9, a11 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_tadamon_202607') throw new Error('Rule world inspection requires the guarded Tadamon working database.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-152' })
try {
  const page = await loginAs(context, 'U-152', config)
  const ruleSets = await a9.readRuleSets(page, {}, { config })
  const profiles = await a11.readProfiles(page, { config })
  const result = { actor: 'U-152', ruleSets, profiles }
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, 'data/rule-world-before.json'), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify({ ruleSetCount: ruleSets.length, ruleSets, profileCount: profiles.length, profiles })}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
