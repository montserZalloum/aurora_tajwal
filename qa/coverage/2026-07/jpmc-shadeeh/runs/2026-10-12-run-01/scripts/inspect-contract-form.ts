import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { e3 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_jpmc_202607' || config.apiPort !== 3580 || config.appPort !== 4753) {
  throw new HarnessError('CONFIGURATION', 'E-3 form inspection requires the guarded JPMC & Shadeeh stack.')
}
const people = JSON.parse(readFileSync(path.join(config.runDir, 'data/registered-people.json'), 'utf8')) as Array<{ alias: string; jobNumber: string }>
const person = people.find((entry) => entry.alias === 'J01')
if (!person) throw new HarnessError('CONFIGURATION', 'E-3 form inspection has no approved J01 alias mapping.')

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'qa-jpmc-contract-hr' })
try {
  const seedPassword = process.env.SEED_DEFAULT_PASSWORD ?? ''
  process.env.SEED_DEFAULT_PASSWORD = `${seedPassword}-TADAMON`
  const page = await loginAs(context, 'qa-jpmc-contract-hr', config)
  const inspection = await e3.inspectCreateContractForm(page, { person: person.jobNumber }, { config, evidence: 'shot', evidenceKey: 'stage1-e3-contract-form-inspection' })
  const output = { alias: person.alias, screen: 'E-3', inspection }
  const destination = path.join(config.runDir, 'data/e3-form-inspection.json')
  writeFileSync(destination, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`PASS E-3 create-form inspection for ${person.alias}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
