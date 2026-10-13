import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import * as p12 from '../../../../../../../tools/e2e/actions/p12.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_tadamon_202607' || config.apiPort !== 3570 || config.appPort !== 4743) {
  throw new Error('P-12 readback requires the guarded Tadamon DB and ports 3570/4743.')
}
const reference = JSON.parse(readFileSync(path.join(config.runDir, '../../reference/employees.json'), 'utf8')) as {
  employees: Array<{ alias: string; name: { value: string } }>
}
const employee = reference.employees.find((entry) => entry.alias === 'T01')
if (!employee?.name.value) throw new Error('T01 reference name is missing.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
let read: Awaited<ReturnType<typeof p12.readRunReadiness>>
try {
  const page = await loginAs(context, 'U-104', config)
  read = await p12.readRunReadiness(page, { person: employee.name.value, month: '2026-07' }, {
    config, evidence: 'shot', evidenceKey: 'stage1-p12-post-p2-readiness',
  })
} finally {
  await closeContext(context)
  await browser.close()
}
if (read.assembleEnabled || read.settleEnabled) {
  throw new Error('P-12 exposed an enabled settlement control after the halted P-2 run; no settlement action was clicked.')
}
const output = {
  database: config.expectedDb,
  alias: 'T01',
  period: '2026-07',
  actor: 'U-104/payroll_accountant',
  ...read,
  close_or_payment_actions: 0,
}
const outputPath = path.join(config.runDir, 'data/stage1-p12-post-p2-readiness.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(output)}\n`)
