import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { e2 } from '../../../../../../../tools/e2e/actions/index.js'

type RegisteredPerson = { alias: string; jobNumber: string }
const targetAliases = ['M02','M03','M04','M07','M08','M09','M12','M14','M16','M18','M24','M27','M29','M31','M32','M33','M35','M37','M40','M45','M48','M49','M50','M53','M55','M56','M59','M60'] as const
const hireDate = '2026-01-01'
const reason = 'QA placeholder — hire date is a client input (Cementra May 2026 coverage)'
const config = loadConfig()
assertGuardedDatabase(config)
const runDir = config.runDir
const expectedDb = 'tajwal_qa_cem05_202605'
if (config.expectedDb !== expectedDb || config.apiPort !== 3600 || config.appPort !== 4773) {
  throw new Error('E-2 Cementra hire-date setup refuses a database or port mismatch.')
}
const registered = JSON.parse(readFileSync(path.join(runDir, 'data/registered-people.json'), 'utf8')) as RegisteredPerson[]
const people = new Map(registered.map((person) => [person.alias, person]))
const query = (sql: string, name: string) => readonlyQuery(sql, { name, config }).result.trim()
if (query('SELECT current_database()', 'e2-hire-date-database') !== expectedDb) {
  throw new Error('E-2 hire-date setup refused because its database identity did not match r2.')
}
function personReadback(jobNumber: string) {
  const raw = query(`SELECT json_build_object('id',id,'master_job_number',master_job_number,'hire_date',hire_date::text)::text
    FROM person WHERE master_job_number='${jobNumber}' AND archived_at IS NULL`, `e2-hire-date-person-${jobNumber}`)
  if (!raw) throw new Error(`E-2 could not resolve registered person ${jobNumber}.`)
  return JSON.parse(raw) as { id: string; master_job_number: string; hire_date: string | null }
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-133' })
const results: Array<Record<string, unknown>> = []
try {
  const hr = await loginAs(context, 'U-133', config)
  for (const alias of targetAliases) {
    const person = people.get(alias)
    if (!person?.jobNumber) throw new Error(`E-2 registered job number is missing for ${alias}.`)
    const before = personReadback(person.jobNumber)
    let action: unknown = null
    let actionError: string | null = null
    if (before.hire_date !== hireDate) {
      try {
        action = await e2.setHireDate(hr, {
          person: person.jobNumber,
          personId: before.id,
          hireDate,
          reason,
        }, { config })
      } catch (error) {
        actionError = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
      }
    }
    const after = personReadback(person.jobNumber)
    const actionStatus = action && typeof action === 'object' ? (action as { status?: number }).status ?? null : null
    const saved = after.hire_date === hireDate && (actionError === null) && (actionStatus === null || (actionStatus >= 200 && actionStatus < 300))
    results.push({
      alias,
      actor: 'U-133 / HR',
      path: 'E-2 / e2.setHireDate',
      before: before.hire_date,
      requested: hireDate,
      reason,
      action_status: actionStatus,
      action_response: action,
      action_error: actionError,
      after: after.hire_date,
      saved,
      refusal: saved ? null : {
        class: actionError ? 'harness-or-environment; inspect message' : 'unclassified refusal; inspect API response and follow any named path once',
        message: actionError ?? JSON.stringify(action),
      },
    })
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const output = {
  database: expectedDb,
  convention: 'CONVENTION EMPLOYMENT-DATES: 2026-01-01 is the authorized QA placeholder for the 28 listed advance-bearers only; it is not client-confirmed.',
  hire_date: hireDate,
  reason,
  results,
  succeeded: results.filter((result) => result.saved === true).map((result) => result.alias),
  refused: results.filter((result) => result.saved !== true).map((result) => result.alias),
}
const outputPath = path.join(runDir, 'data/stage1-cem05-e2-hire-dates.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(output)}\n`)
