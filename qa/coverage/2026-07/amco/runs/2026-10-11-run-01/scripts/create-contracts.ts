import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { e3 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

type PersonInput = { alias: string; name_ar: string; category: string; source_row: number }
type RegisteredPerson = { alias: string; personId: string; jobNumber: string }
const config = loadConfig()
const runDir = config.runDir
const peopleFile = JSON.parse(readFileSync(path.join(runDir, 'data/people.json'), 'utf8')) as { people: PersonInput[] }
const registeredFile = JSON.parse(readFileSync(path.join(runDir, 'data/registered-people.json'), 'utf8')) as RegisteredPerson[]
const registered = new Map(registeredFile.map((person) => [person.alias, person]))
const titles: Record<string, string> = {
  'Expact Housekeeping': 'AMCO-J-EXP',
  Housekeeping: 'AMCO-J-HK',
  SV: 'AMCO-J-SV',
  housekeeping: 'AMCO-J-HK-LC',
}
if (peopleFile.people.length !== 51 || registered.size !== 51) throw new Error('AMCO contract input must contain the 51-person stage-1 cohort.')

assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607' || config.apiPort !== 3560 || config.appPort !== 4733) {
  throw new Error('AMCO E-3 setup requires the guarded working DB and 3560/4733 stack.')
}

const mismatches: Array<Record<string, unknown>> = []
for (const person of peopleFile.people) {
  const registeredPerson = registered.get(person.alias)
  const titleCode = titles[person.category]
  if (!registeredPerson || !titleCode) throw new Error(`No registered person or title code for ${person.alias}.`)
  const found = readonlyQuery(`
    SELECT json_build_object(
             'id', ec.id, 'attendance_type', ec.attendance_type,
             'pay_rate', ec.pay_rate::text, 'pay_rate_kind', ec.pay_rate_kind,
             'effective_from', ec.effective_from::text, 'department_code', d.code,
             'job_title_code', jt.code, 'is_primary', ec.is_primary
           )
      FROM employment_contract ec
      JOIN department d ON d.id = ec.department_id
      JOIN job_title jt ON jt.id = ec.job_title_id
     WHERE ec.person_id = '${registeredPerson.personId}'
       AND ec.effective_from = DATE '2026-07-01'
     ORDER BY ec.created_at DESC
     LIMIT 1
  `, { name: `amco-contract-existing-${person.alias}`, config }).result.trim()
  if (found) {
    const row = JSON.parse(found) as Record<string, unknown>
    if (row.attendance_type !== 'شفتات' || row.pay_rate !== '300.0000' || row.pay_rate_kind !== 'monthly'
      || row.department_code !== ({ 'Expact Housekeeping': 'AMCO-D-EXP', Housekeeping: 'AMCO-D-HK', SV: 'AMCO-D-SV', housekeeping: 'AMCO-D-HK-LC' } as Record<string, string>)[person.category]
      || row.job_title_code !== titleCode || row.is_primary !== true) {
      mismatches.push({ alias: person.alias, existing: row })
    }
  }
}
if (mismatches.length) throw new Error(`Existing E-3 contract(s) do not match the labelled convention: ${JSON.stringify(mismatches)}`)

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-133' })
const created: string[] = []
try {
  const page = await loginAs(context, 'U-133', config)
  for (const person of peopleFile.people) {
    const registeredPerson = registered.get(person.alias)!
    const existingCount = Number(readonlyQuery(
      `SELECT count(*) FROM employment_contract WHERE person_id='${registeredPerson.personId}' AND effective_from=DATE '2026-07-01'`,
      { name: `amco-contract-idempotency-${person.alias}`, config },
    ).result.trim())
    if (existingCount) continue
    const response = await e3.createContract(page, {
      person: person.alias,
      personId: registeredPerson.personId,
      site: 'AMCO H.K. Housekeeping',
      department: person.category,
      jobTitle: person.category,
      jobTitleCode: titles[person.category],
      attendanceType: 'شفتات',
      payRate: '300.0000',
      effectiveFrom: '2026-07-01',
      isPrimary: true,
    }, created.length === 0
      ? { config, evidence: 'shot', evidenceKey: 'stage2-e3-contract-a01' }
      : { config })
    if (response.status < 200 || response.status >= 300) throw new Error(`E-3 create returned HTTP ${response.status} for ${person.alias}.`)
    created.push(person.alias)
    process.stdout.write(`E-3 created ${person.alias} (${created.length}/51)\n`)
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const ids = peopleFile.people.map((person) => `'${registered.get(person.alias)!.personId}'`).join(',')
const raw = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object(
           'person_id', ec.person_id,
           'contract_id', ec.id,
           'attendance_type', ec.attendance_type,
           'pay_rate', ec.pay_rate::text,
           'pay_rate_kind', ec.pay_rate_kind,
           'effective_from', ec.effective_from::text,
           'effective_to', ec.effective_to::text,
           'department_code', d.code,
           'job_title_code', jt.code,
           'is_primary', ec.is_primary
         ) ORDER BY ec.person_id), '[]'::json)
    FROM employment_contract ec
    JOIN department d ON d.id = ec.department_id
    JOIN job_title jt ON jt.id = ec.job_title_id
   WHERE ec.person_id IN (${ids})
     AND ec.effective_from = DATE '2026-07-01'
`, { name: 'amco-contracts-e3-stage2-readback', config }).result.trim()
const rows = JSON.parse(raw) as Array<Record<string, unknown>>
const byId = new Map(rows.map((row) => [String(row.person_id), row]))
for (const person of peopleFile.people) {
  const row = byId.get(registered.get(person.alias)!.personId)
  const expectedDepartment = ({ 'Expact Housekeeping': 'AMCO-D-EXP', Housekeeping: 'AMCO-D-HK', SV: 'AMCO-D-SV', housekeeping: 'AMCO-D-HK-LC' } as Record<string, string>)[person.category]
  if (!row || row.attendance_type !== 'شفتات' || row.pay_rate !== '300.0000' || row.pay_rate_kind !== 'monthly'
    || row.effective_from !== '2026-07-01' || row.department_code !== expectedDepartment
    || row.job_title_code !== titles[person.category] || row.is_primary !== true) {
    throw new Error(`E-3 SQL read-back mismatch for ${person.alias}: ${JSON.stringify(row ?? null)}`)
  }
  row.alias = person.alias
}
if (rows.length !== 51) throw new Error(`E-3 read-back returned ${rows.length}/51 July contracts.`)
const outDir = path.join(runDir, 'data')
mkdirSync(outDir, { recursive: true, mode: 0o700 })
writeFileSync(path.join(outDir, 'contracts.json'), `${JSON.stringify({ convention: 'CONVENTION: شفتات, 300.0000 JOD monthly, effective 2026-07-01; all money outputs are client_input and are not defect-comparison targets.', count: rows.length, createdThisPass: created.length, rows }, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS E-3 contracts ${JSON.stringify({ created: created.length, total: rows.length, attendanceType: 'شفتات', payRate: '300.0000 monthly JOD', effectiveFrom: '2026-07-01' })}\n`)
