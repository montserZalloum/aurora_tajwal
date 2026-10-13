import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_tadamon_202607') throw new Error('Register diagnosis requires the guarded Tadamon database.')
const people = JSON.parse((await import('node:fs')).readFileSync(path.join(config.runDir, 'data/registered-people.json'), 'utf8')) as Array<{ alias: string; jobNumber: string }>
const target = people.find((person) => person.alias === 'T01')
if (!target) throw new Error('T01 Master ID is missing from the sanitized registration map.')
const escapedNumber = target.jobNumber.replaceAll("'", "''")
const database = JSON.parse(readonlyQuery(`SELECT json_build_object('database',current_database(),'person_count',count(DISTINCT p.id),'number_match_count',count(DISTINCT p.id) FILTER (WHERE p.master_job_number='${escapedNumber}'),'probation_count',count(DISTINCT p.id) FILTER (WHERE p.status='probation'),'contract_count',count(DISTINCT ec.id))::text FROM onboarding_draft od JOIN person p ON p.id=od.person_id JOIN site s ON s.id=od.site_id JOIN client c ON c.id=s.client_id LEFT JOIN employment_contract ec ON ec.person_id=p.id WHERE c.name_ar='شركة مناجم الفوسفات الأردنية' AND s.name_ar='تضامن' AND od.status='approved'`, { name: 'tadamon-e1-register-diagnostic-readback', config }).result.trim()) as Record<string, number | string>
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-133' })
try {
  const page = await loginAs(context, 'U-133', config)
  const api = await page.evaluate(async (jobNumber) => {
    const listResponse = await fetch(`/api/persons?q=${encodeURIComponent(jobNumber)}&page=1&limit=50`, { credentials: 'include' })
    const listBody = await listResponse.json().catch(() => ({})) as { code?: string; rows?: Array<{ master_job_number?: string; status?: string }> }
    const lookupResponse = await fetch(`/api/persons/by-job-number/${encodeURIComponent(jobNumber)}`, { credentials: 'include' })
    const lookupBody = await lookupResponse.json().catch(() => ({})) as { code?: string }
    return {
      list: { status: listResponse.status, code: listBody.code ?? null, rows: (listBody.rows ?? []).map((row) => ({ master_job_number: row.master_job_number ?? '', status: row.status ?? '' })) },
      lookup: { status: lookupResponse.status, code: lookupBody.code ?? null },
    }
  }, target.jobNumber)
  const result = { alias: target.alias, jobNumber: target.jobNumber, database, api }
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, 'data/e1-register-diagnostic.json'), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
