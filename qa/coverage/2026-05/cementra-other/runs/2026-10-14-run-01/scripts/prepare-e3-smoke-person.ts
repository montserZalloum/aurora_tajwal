import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { e7 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_cemo05_202605_snap_smoke_actions'
const alias = 'CEMO05-E3-SMOKE'
const nameAr = 'موظف فحص CEMO05 E3'
const site = 'QA-CEMO05 E3 Smoke Site'
const department = 'QA-CEMO05 E3 Smoke Department'
const jobTitle = 'QA-CEMO05 E3 Work Code'
if (config.expectedDb !== database || config.apiPort !== 3610 || config.appPort !== 4783) {
  throw new HarnessError('CONFIGURATION', 'E-3 smoke onboarding requires the disposable CEMO05 clone on ports 3610/4783.')
}
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const existing = Number(readonlyQuery(`SELECT count(*) FROM person WHERE name_ar=${quote(nameAr)} AND archived_at IS NULL`, {
  name: 'cemo05-e3-smoke-person-before', config,
}).result.trim())
if (existing !== 0) throw new HarnessError('DATABASE', 'E-3 smoke onboarding fixture already exists in the disposable clone.')

const browser = await launchBrowser(config)
const supervisorContext = await createContext(browser, { config, userId: 'QA-CEMO05-SMOKE-SUPERVISOR' })
const hrContext = await createContext(browser, { config, userId: 'QA-CEMO05-SMOKE-HR' })
try {
  const supervisor = await loginAs(supervisorContext, 'QA-CEMO05-SMOKE-SUPERVISOR', config)
  const hr = await loginAs(hrContext, 'QA-CEMO05-SMOKE-HR', config)
  const draft = await e7.createDraft(supervisor, { alias, nameAr, site, hireDate: '2026-05-01' }, { config })
  if (!draft.id) throw new HarnessError('AUTOMATION', 'E-7 smoke draft did not return an ID.')
  const submitted = await e7.submit(supervisor, { draftId: draft.id, alias, nameAr }, { config })
  if (submitted.status < 200 || submitted.status >= 300) throw new ProductError('API_NON_2XX', `E-7 smoke submit returned HTTP ${submitted.status}.`)
  const approved = await e7.approve(hr, { draftId: draft.id, alias }, { config })
  if (approved.status < 200 || approved.status >= 300) throw new ProductError('API_NON_2XX', `E-7 smoke approval returned HTTP ${approved.status}.`)
  const body = approved.json as { personId?: string; masterJobNumber?: string }
  if (!body.personId || !body.masterJobNumber) throw new HarnessError('AUTOMATION', 'E-7 smoke approval did not return a person ID and job number.')
  const personRaw = readonlyQuery(`
    SELECT json_build_object('personId',id,'jobNumber',master_job_number)::text
    FROM person WHERE id=${quote(body.personId)} AND name_ar=${quote(nameAr)} AND archived_at IS NULL
  `, { name: 'cemo05-e3-smoke-person-after', config }).result.trim()
  if (!personRaw) throw new HarnessError('DATABASE', 'E-7 smoke person could not be read back.')
  const person = JSON.parse(personRaw) as { personId: string; jobNumber: string }
  if (person.jobNumber !== body.masterJobNumber) throw new HarnessError('DATABASE', 'E-7 smoke job-number read-back differs from the approval response.')
  const fixturePath = path.join(config.runDir, 'data/e3-smoke-fixture.json')
  mkdirSync(path.dirname(fixturePath), { recursive: true, mode: 0o700 })
  writeFileSync(fixturePath, `${JSON.stringify({ database, personId: person.personId, jobNumber: person.jobNumber, site, department, jobTitle }, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`PASS CEMO05 E-7 E-3 smoke person ${JSON.stringify({ alias, site, department, output: path.relative(config.runDir, fixturePath) })}\n`)
} finally {
  await closeContext(hrContext)
  await closeContext(supervisorContext)
  await browser.close()
}
