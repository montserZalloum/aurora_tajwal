import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { e3 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== (process.env.TAD_RUN_DB ?? 'tajwal_qa_tadamon_202607') || config.apiPort !== 3570 || config.appPort !== 4743) {
  throw new Error('E-3 form inspection requires the guarded Tadamon database and 3570/4743 stack.')
}
const browser = await launchBrowser(config)
const contractHrLogin = 'qa-tadamon-contract-hr'
const context = await createContext(browser, { config })
try {
  process.env.SEED_DEFAULT_PASSWORD = `${process.env.SEED_DEFAULT_PASSWORD ?? ''}-TADAMON`
  const page = await loginAs(context, contractHrLogin, config)
  const people = JSON.parse((await import('node:fs')).readFileSync(path.join(config.runDir, 'data/registered-people.json'), 'utf8')) as Array<{ alias: string; jobNumber: string }>
  const first = people.find((person) => person.alias === 'T01')
  if (!first) throw new Error('T01 Master ID is missing from the sanitized registration map.')
  const resolved = await page.evaluate(async (jobNumber) => {
    const response = await fetch(`/api/persons/by-job-number/${encodeURIComponent(jobNumber)}`)
    const row = response.ok ? await response.json() as { id?: string } : null
    return { status: response.status, personId: row?.id ?? '' }
  }, first.jobNumber)
  if (resolved.status !== 200 || !resolved.personId) throw new Error(`E-1 job-number lookup returned HTTP ${resolved.status} for alias ${first.alias}.`)
  const result = await e3.inspectCreateContractForm(page, { person: first.jobNumber, personId: resolved.personId }, { config })
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, 'data/stage1-r2-e3-contract-options.json'), `${JSON.stringify({ actor: contractHrLogin, role: 'الموارد البشرية', alias: first.alias, result }, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify({ alias: first.alias, result })}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
