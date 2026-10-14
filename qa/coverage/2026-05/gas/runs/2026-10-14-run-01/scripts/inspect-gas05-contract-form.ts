import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { e3 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gas05_202605' || config.apiPort !== 3620 || config.appPort !== 4793) {
  throw new HarnessError('CONFIGURATION', 'GAS05 E-3 inspection requires the guarded 3620/4793 stack.')
}
const people = JSON.parse(readFileSync(path.join(config.runDir, 'data/registered-people.json'), 'utf8')) as Array<{ alias: string; jobNumber: string }>
const monthly = people.find((person) => person.alias === 'G01')
const daily = people.find((person) => person.alias === 'G02')
if (!monthly || !daily) throw new HarnessError('CONFIGURATION', 'E-3 form inspection needs G01 and G02 onboarding readbacks.')

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-GAS05-HR' })
try {
  const hr = await loginAs(context, 'QA-GAS05-HR', config)
  const monthlyInspection = await e3.inspectCreateContractForm(hr, { person: monthly.jobNumber }, { config, evidence: 'shot', evidenceKey: 'stage1-gas05-e3-form-monthly' })
  const dailyInspection = await e3.inspectCreateContractForm(hr, { person: daily.jobNumber }, { config, evidence: 'shot', evidenceKey: 'stage1-gas05-e3-form-daily' })
  const output = {
    database: config.expectedDb,
    actor: 'QA-GAS05-HR / scoped HR owning role',
    action: 'e3.inspectCreateContractForm; read only; no contract saved',
    monthly: { alias: 'G01', attendanceType: 'شفتات', inspection: monthlyInspection },
    daily: { alias: 'G02', attendanceType: 'يوميات', requestedRate: '14 JOD/day for 8 h = 1.75 JOD/h', inspection: dailyInspection },
  }
  const destination = path.join(config.runDir, 'data/e3-form-inspection.json')
  mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 })
  writeFileSync(destination, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write('PASS GAS05 E-3 monthly and daily form inspection; no contracts saved.\n')
} finally {
  await closeContext(context)
  await browser.close()
}
