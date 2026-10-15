import { readFileSync } from 'node:fs'
import path from 'node:path'
import { a11 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_maint05_202605' || config.apiPort !== 3640 || config.appPort !== 4813) throw new Error('MAINT05 profile read needs the guarded 3640/4813 stack.')
const profileName = 'Maint May payroll — May 2026 QA-MAINT05'
const registered = JSON.parse(readFileSync(path.join(config.runDir, 'data/registered-people.json'), 'utf8')) as unknown[]
if (registered.length !== 42) throw new Error('Maint person registration must be complete before profile readback.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-MAINT05-PAYROLL' })
try {
  const page = await loginAs(context, 'QA-MAINT05-PAYROLL', config)
  const profiles = await a11.readProfiles(page, { config })
  const match = profiles.find((row) => row.text.includes(profileName)) ?? null
  process.stdout.write(`${JSON.stringify({ profileName, visibleRows: profiles.length, match, rows: profiles.map((row) => ({ id: row.id, text: row.text })) })}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
