import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p4 } from '@tajwal/e2e/actions'
import { closeContext, createContext, launchBrowser } from '../browser.js'
import { loginAs } from '../auth.js'
import { assertGuardedDatabase, loadConfig } from '../config.js'
import { HarnessError } from '../errors.js'

export async function runP4EmptyHaltedSmoke(): Promise<void> {
  const config = loadConfig()
  assertGuardedDatabase(config)
  if (config.expectedDb !== 'tajwal_qa_gdv3_attfirst') {
    throw new HarnessError('CONFIGURATION', 'P-4 empty halted payslip smoke requires the guarded gdv3 attendance-first clone.')
  }
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: 'QA-GD3-PAYROLL' })
  try {
    const page = await loginAs(context, 'QA-GD3-PAYROLL', config)
    const slip = await p4.readPayslip(page, { person: 'N25', month: '2026-05' }, { config, evidence: 'none' })
    if (!/محجوب|موقوف/.test(slip.status) || slip.lines.length !== 0) {
      throw new HarnessError('AUTOMATION', 'P-4 did not read a zero-line halted payslip from its visible status.')
    }
    const result = {
      database: config.expectedDb,
      actor: 'QA-GD3-PAYROLL',
      action: 'p4.readPayslip',
      alias: 'N25',
      month: '2026-05',
      status: slip.status,
      lineCount: slip.lines.length,
      smoke: 'PASS',
    }
    const outputPath = path.join(config.runDir, 'data', 'action-smoke-p4-empty-halted.json')
    mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
    writeFileSync(outputPath, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
  } finally {
    await closeContext(context)
    await browser.close()
  }
}
