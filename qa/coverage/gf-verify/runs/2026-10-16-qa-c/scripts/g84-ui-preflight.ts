import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a7, p5 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'

type Person = { alias: string; personId: string; jobNumber: string }

const config = loadConfig()
assertGuardedDatabase(config)
if (!['tajwal_qa_gfvc_sick', 'tajwal_qa_gfvc_sickpay', 'tajwal_qa_gfvc_proration'].includes(config.expectedDb ?? '')) {
  throw new HarnessError('CONFIGURATION', 'G-84 UI preflight requires a lane-owned Maint May database.')
}
const registeredPath = path.join(config.worktree, 'qa/coverage/2026-05/maint/runs/2026-10-15-run-01/data/registered-people.json')
const registered = JSON.parse(readFileSync(registeredPath, 'utf8')) as Person[]
const byAlias = (alias: string) => {
  const person = registered.find((row) => row.alias === alias)
  if (!person) throw new HarnessError('CONFIGURATION', `Maint May alias ${alias} is missing.`)
  return person
}
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-MAINT05-HR' })
const summaries: Array<{ alias: string; requestRows: number; balanceRows: number }> = []
let types: unknown
try {
  const page = await loginAs(context, 'QA-MAINT05-HR', config)
  types = await a7.readTypes(page, { expectedNames: ['إجازة سنوية', 'إجازة مرضية'] }, { config })
  for (const alias of ['N02', 'N03', 'N04', 'N05']) {
    const result = await p5.readSummary(page, { person: byAlias(alias).jobNumber, asOf: '2026-05-31' }, { config })
    summaries.push({ alias, requestRows: result.requestRows, balanceRows: result.balanceRows })
    if (alias === 'N02') {
      await page.locator('main table').last().screenshot({
        path: path.join(config.runDir, 'screenshots', 'g84-p5-initial-balance.png'),
        animations: 'disabled',
      })
    }
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const output = { database: config.expectedDb, actor: 'QA-MAINT05-HR', types, summaries }
const outputPath = path.join(config.runDir, 'data', `g84-ui-preflight-${config.expectedDb}.json`)
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`G84 UI PREFLIGHT ${JSON.stringify({ database: config.expectedDb, types: Array.isArray((types as any)?.types) ? (types as any).types.length : null, summaries, output: path.basename(outputPath) })}\n`)
