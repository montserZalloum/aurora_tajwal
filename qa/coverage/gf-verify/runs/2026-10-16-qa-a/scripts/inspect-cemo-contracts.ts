import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { e3 } from '../../../../../../tools/e2e/actions/index.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfva_cemo07') throw new HarnessError('CONFIGURATION', 'CEMO contract discovery requires its guarded July clone.')
const peopleFile = path.join(config.runDir, '..', '..', '..', '..', '..', 'qa/coverage/2026-07/cementra-other/runs/2026-10-13-run-01/data/registered-people.json')
const people = JSON.parse(readFileSync(peopleFile, 'utf8')) as Array<{ alias: string; jobNumber: string }>
const selected = people.filter(({ alias }) => /^C(?:0[1-9]|1[0-4])$/.test(alias))
const actor = 'U-133'
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
try {
  const page = await loginAs(context, actor, config)
  const contracts: Array<Record<string, unknown>> = []
  for (const person of selected) {
    const result = await e3.readContracts(page, { person: person.jobNumber, asOf: '2026-07-02' }, { config, evidence: 'none' })
    for (const row of result.contracts) {
      const fields: Record<string, string> = {}
      for (const [key, value] of Object.entries(row)) {
        if (/name|person|job|employee|mobile|national/i.test(key)) continue
        if (key === 'id') continue
        fields[key] = value
      }
      contracts.push({ alias: person.alias, fields, contractKeyPresent: Boolean(row.id), internalContractKey: row.id })
    }
  }
  const safeRows = contracts.map(({ alias, fields }) => ({ alias, fields }))
  const output = { database: config.expectedDb, actorRole: 'HR', asOf: '2026-07-02', contracts: safeRows }
  const destination = path.join(config.runDir, 'data', 'cemo-contract-discovery.json')
  writeFileSync(destination, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify({ database: output.database, aliases: selected.length, contractRows: safeRows.length, fieldKeys: [...new Set(safeRows.flatMap(row => Object.keys(row.fields)))].sort(), output: path.relative(config.runDir, destination) })}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
