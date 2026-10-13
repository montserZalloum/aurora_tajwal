import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p4 } from '../../../../../../../tools/e2e/actions/index.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'

type Person = { alias: string; jobNumber: string }
const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607_r2b' || config.apiPort !== 3560 || config.appPort !== 4733) {
  throw new Error('AMCO P-4 payslip UI readback requires guarded r2b and 3560/4733.')
}
const people = JSON.parse(readFileSync(path.join(config.runDir, 'data', 'registered-people.json'), 'utf8')) as Person[]
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
try {
  const page = await loginAs(context, 'U-104', config)
  const readbacks = [] as Array<Record<string, unknown>>
  for (const person of people) {
    const result = await p4.readPayslip(page, { person: person.jobNumber, month: '2026-07' }, {
      config,
      evidence: person.alias === 'A01' ? 'shot' : 'none',
      ...(person.alias === 'A01' ? { evidenceKey: 'r2b-p4-payslip-a01-ui-readback' } : {}),
    })
    readbacks.push({ alias: person.alias, ...result })
  }
  const output = {
    database: config.expectedDb,
    actor: 'U-104 / Payroll',
    period: '2026-07',
    ui_readbacks: readbacks,
    screenshot: 'r2b-p4-payslip-a01-ui-readback',
  }
  const outputPath = path.join(config.runDir, 'data', 'payslip-ui-readback-r2b.json')
  mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
  writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify({ database: output.database, actor: output.actor, period: output.period, aliases_read: readbacks.length, sample_line_count: (readbacks[0]?.lines as unknown[] | undefined)?.length ?? 0, screenshot: output.screenshot, file: 'data/payslip-ui-readback-r2b.json' }, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
