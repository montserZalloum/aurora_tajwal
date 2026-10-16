import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p5 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'

type Person = { alias: string; jobNumber: string }
const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfvc_sickpay') throw new HarnessError('CONFIGURATION', 'G-84 post-approval balance read requires the lane-owned Maint computed clone.')
const sourceDir = path.join(config.worktree, 'qa/coverage/2026-05/maint/runs/2026-10-15-run-01')
const people = JSON.parse(readFileSync(path.join(sourceDir, 'data/registered-people.json'), 'utf8')) as Person[]
const aliases = ['N09', 'N10'].map((alias) => {
  const person = people.find((row) => row.alias === alias)
  if (!person) throw new HarnessError('CONFIGURATION', `Maint May alias ${alias} is missing.`)
  return person
})

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-MAINT05-HR' })
const output: Array<Record<string, unknown>> = []
try {
  const hr = await loginAs(context, 'QA-MAINT05-HR', config)
  for (const person of aliases) {
    const summary = await p5.readSummary(hr, { person: person.jobNumber, asOf: '2026-05-31' }, { config })
    const requests = await p5.readRequests(hr, { person: person.jobNumber, asOf: '2026-05-31' }, { config }) as Array<{
      leaveType: string; status: string; unpaidLabel: string | null
    }>
    const table = hr.locator('main table').last()
    const balances = await table.evaluate((node) => {
      const headers = [...node.querySelectorAll('thead th')].map((cell) => (cell.textContent ?? '').replace(/\s+/g, ' ').trim())
      const rows = [...node.querySelectorAll('tbody tr')].map((row) => [...row.querySelectorAll('td')]
        .map((cell) => (cell.textContent ?? '').replace(/\s+/g, ' ').trim()))
      return { headers, rows }
    })
    if (person.alias === 'N09') await table.screenshot({
      path: path.join(config.runDir, 'screenshots', 'g84-p5-after-sick-balance.png'),
      animations: 'disabled',
    })
    output.push({
      alias: person.alias,
      summary,
      balances,
      sickRequests: requests.filter((request) => request.leaveType === 'إجازة مرضية')
        .map(({ status, unpaidLabel }) => ({ status, unpaidLabel })),
    })
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const outputPath = path.join(config.runDir, 'data', 'g84-post-approval-balance.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify({ database: config.expectedDb, period: '2026-05', actor: 'QA-MAINT05-HR', people: output }, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`G84 BALANCE READBACK ${JSON.stringify({ database: config.expectedDb, aliases: output.map((row) => row.alias), output: path.basename(outputPath) })}\n`)
