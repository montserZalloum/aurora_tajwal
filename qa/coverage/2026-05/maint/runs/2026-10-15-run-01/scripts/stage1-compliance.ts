import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { e2, p8 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

type PersonInput = {
  alias: string; hireDate: string; hireDateReason: string | null
  money: Record<string, number>
  ss: { enrolled: boolean; registeredWage: number; enrolledFrom: string | null }
}
type RegisteredPerson = { alias: string; jobNumber: string; personId: string }

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_maint05_202605'
const startDate = '2026-05-01'
const hireDate = '2026-01-01'
const hireDateReason = 'QA placeholder — hire date is a client input (Maint May 2026 coverage)'
if (config.expectedDb !== database || config.apiPort !== 3640 || config.appPort !== 4813) throw new HarnessError('CONFIGURATION', 'MAINT05 E-2/P-8 requires the guarded 3640/4813 stack.')
const runDir = config.runDir
const input = JSON.parse(readFileSync(path.join(runDir, 'data/maint05-setup-map.json'), 'utf8')) as { database: string; people: PersonInput[] }
const registered = JSON.parse(readFileSync(path.join(runDir, 'data/registered-people.json'), 'utf8')) as RegisteredPerson[]
if (input.database !== database || input.people.length !== 42 || registered.length !== 42) throw new HarnessError('CONFIGURATION', 'MAINT05 E-2 needs exactly 42 registered people and setup rows.')
const byAlias = new Map(registered.map((person) => [person.alias, person]))
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const query = (sql: string, key: string) => readonlyQuery(sql, { name: `maint05-e2-${key}`, config }).result.trim()
const readPerson = (person: RegisteredPerson) => {
  const raw = query(`SELECT json_build_object('id',id,'hireDate',hire_date::text,'enrolled',ss_enrolled,
    'registeredWage',coalesce(ss_registered_wage::text,'0'),'enrolledFrom',ss_enrolled_from::text)::text
    FROM person WHERE id=${quote(person.personId)} AND master_job_number=${quote(person.jobNumber)} AND archived_at IS NULL`, `person-${person.alias}`)
  if (!raw) throw new HarnessError('DATABASE', `E-2 could not resolve ${person.alias} by registered person/job number.`)
  return JSON.parse(raw) as { id: string; hireDate: string | null; enrolled: boolean; registeredWage: string; enrolledFrom: string | null }
}
const persist = (file: string, value: unknown) => {
  const target = path.join(runDir, 'data', file)
  mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 })
  writeFileSync(target, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}

const browser = await launchBrowser(config)
const hrContext = await createContext(browser, { config, userId: 'QA-MAINT05-HR' })
const results: Array<Record<string, unknown>> = []
let ssWageRefusal: Record<string, unknown> | null = null
let p8Readback: Record<string, unknown> | null = null
try {
  const hr = await loginAs(hrContext, 'QA-MAINT05-HR', config)
  for (const person of input.people) {
    const registeredPerson = byAlias.get(person.alias)
    if (!registeredPerson) throw new HarnessError('CONFIGURATION', `Missing registered identity for ${person.alias}.`)
    const before = readPerson(registeredPerson)
    const keepMayHireDate = ['N12', 'N41'].includes(person.alias)
    const wantedHire = keepMayHireDate ? startDate : hireDate
    if (before.hireDate !== wantedHire) {
      const changed = await e2.setHireDate(hr, { person: registeredPerson.jobNumber, personId: registeredPerson.personId,
        hireDate: wantedHire, reason: keepMayHireDate ? 'Maint May hire date remains at contract start per CONVENTION HIRE-PLACEHOLDER.' : hireDateReason },
      { config, ...(person.alias === 'N01' ? { evidence: 'shot' as const, evidenceKey: 'stage1-e2-maint05-hire-date' } : {}) }) as { status?: number; json?: unknown }
      if (typeof changed.status === 'number' && (changed.status < 200 || changed.status >= 300)) throw new ProductError('API_NON_2XX', `E-2 hire date returned HTTP ${changed.status} for ${person.alias}.`, { status: changed.status, payload: changed.json })
    }
    const after = readPerson(registeredPerson)
    if (after.hireDate !== wantedHire) throw new HarnessError('DATABASE', `E-2 hire date readback differs for ${person.alias}: ${JSON.stringify(after)}.`)
    results.push({ alias: person.alias, actor: 'QA-MAINT05-HR / scoped HR', path: 'E-2 / setHireDate', requested: wantedHire,
      reason: keepMayHireDate ? 'CONVENTION HIRE-PLACEHOLDER: N12 and N41 remain 2026-05-01.' : hireDateReason,
      saved: after.hireDate, status: keepMayHireDate ? 'kept-at-contract-start' : 'saved' })
  }

  const ssResults: Array<Record<string, unknown>> = []
  for (const person of input.people) {
    const registeredPerson = byAlias.get(person.alias)!
    const before = readPerson(registeredPerson)
    const enrolled = !['N12', 'N39', 'N41'].includes(person.alias) && person.money.BK > 0
    const expectedWage = person.alias === 'N11' ? 600 : person.alias === 'N29' ? 300 : person.alias === 'N31' ? 4000 : Number((person.money.BK / 0.075).toFixed(4))
    if (enrolled !== person.ss.enrolled || (enrolled && Number(person.ss.registeredWage) !== expectedWage)) {
      throw new HarnessError('CONFIGURATION', `SS-BK input for ${person.alias} is not BK/7.5% with the stated exceptions.`)
    }
    if (!enrolled) {
      if (before.enrolled || Number(before.registeredWage) !== 0 || before.enrolledFrom !== null) throw new HarnessError('DATABASE', `${person.alias} is one of the three SS exclusions but is already enrolled.`)
      ssResults.push({ alias: person.alias, actor: 'QA-MAINT05-HR / scoped HR', enrolled: false, registeredWage: 0, saved: false, note: 'N12/N39/N41 excluded by SS-BK ruling.' })
      continue
    }
    let requestedWage = expectedWage
    let attempt: Record<string, unknown> | null = null
    let thrown: string | null = null
    if (before.enrolled !== true || Number(before.registeredWage) !== expectedWage || before.enrolledFrom !== startDate) {
      try {
        attempt = await e2.setSsEnrolment(hr, { person: registeredPerson.jobNumber, personId: registeredPerson.personId, enrolled: true,
          enrolledFrom: startDate, registeredWage: String(expectedWage),
          reason: `CONVENTION SS-BK: ${person.alias} registered wage = BK ÷ 7.5%; May 2026 input.` },
        { config, ...(person.alias === 'N01' ? { evidence: 'shot' as const, evidenceKey: 'stage1-e2-maint05-ss-first-enrolment' } : {}) }) as Record<string, unknown>
      } catch (error) { thrown = error instanceof Error ? `${error.name}: ${error.message}` : String(error) }
    }
    let saved = readPerson(registeredPerson)
    const accepted = attempt && typeof attempt.status === 'number' && Number(attempt.status) >= 200 && Number(attempt.status) < 300
    if (person.alias === 'N31' && !accepted && (thrown !== null || Number(saved.registeredWage) !== 4000)) {
      ssWageRefusal = { alias: 'N31', requestedRegisteredWage: 4000, status: attempt?.status ?? null,
        response: attempt?.json ?? null, error: thrown, databaseAfterAttempt: saved.registeredWage,
        classification: thrown ? 'UI/action refusal; see captured error' : 'server response refusal; see captured response' }
      requestedWage = 2000
      const fallback = await e2.setSsEnrolment(hr, { person: registeredPerson.jobNumber, personId: registeredPerson.personId, enrolled: true,
        enrolledFrom: startDate, registeredWage: '2000', reason: 'CONVENTION SS-BK: attempted source wage 4000 exceeded the offered salary bound; record screen refusal and register at 2000 JOD.' },
      { config, evidence: 'shot', evidenceKey: 'stage1-e2-maint05-ss-n31-bound-fallback' }) as { status?: number; json?: unknown }
      if (typeof fallback.status === 'number' && (fallback.status < 200 || fallback.status >= 300)) throw new ProductError('API_NON_2XX', `E-2 N31 SS fallback returned HTTP ${fallback.status}.`, { status: fallback.status, payload: fallback.json })
      attempt = fallback
      thrown = null
      saved = readPerson(registeredPerson)
    } else if (!accepted && thrown) {
      throw new HarnessError('AUTOMATION', `E-2 SS enrolment did not complete for ${person.alias}: ${thrown}`)
    }
    if (!saved.enrolled || Number(saved.registeredWage) !== requestedWage || saved.enrolledFrom !== startDate) {
      throw new HarnessError('DATABASE', `SS readback differs for ${person.alias}: expected ${requestedWage}, got ${JSON.stringify(saved)}.`)
    }
    ssResults.push({ alias: person.alias, actor: 'QA-MAINT05-HR / scoped HR', enrolled: true, enrolledFrom: saved.enrolledFrom,
      sourceBK: person.money.BK, requestedRegisteredWage: expectedWage, registeredWage: Number(saved.registeredWage),
      sourceRule: 'BK ÷ 7.5%', saved: true, fallbackFrom4000: person.alias === 'N31' && requestedWage === 2000 })
  }

  const bound = { valid_from: '2026-01-01', valid_to: null, ceiling: '3733.0000', floor: null,
    employee_rate: '0.075000', employer_rate: '0.142500', source: 'P-8 manual', confirmed: false }
  const existingBound = JSON.parse(query(`SELECT COALESCE(json_agg(json_build_object('valid_from',to_char(valid_from,'YYYY-MM-DD'),'valid_to',to_char(valid_to,'YYYY-MM-DD'),
    'ceiling',ceiling::text,'floor',floor::text,'employee_rate',employee_rate::text,'employer_rate',employer_rate::text,'source',source,'confirmed',confirmed)
    ORDER BY valid_from),'[]'::json)::text FROM ss_wage_bound WHERE valid_from=DATE '2026-01-01'`, 'ss-bound-before')) as Array<Record<string, unknown>>
  if (existingBound.length > 1) throw new HarnessError('DATABASE', `Duplicate P-8 wage bounds: ${JSON.stringify(existingBound)}.`)
  if (!existingBound.length) {
    const adminContext = await createContext(browser, { config, userId: 'U-152' })
    try {
      const admin = await loginAs(adminContext, 'U-152', config)
      const write = await p8.setWageBound(admin, { valid_from: bound.valid_from, ceiling: bound.ceiling, floor: bound.floor,
        employee_rate: bound.employee_rate, employer_rate: bound.employer_rate },
      { config, evidence: 'shot', evidenceKey: 'stage1-p8-maint05-2026-ss-wage-bound' }) as { status?: number; json?: unknown }
      if (typeof write.status !== 'number' || write.status < 200 || write.status >= 300) throw new ProductError('API_NON_2XX', `P-8 wage bound returned HTTP ${write.status}.`, { status: write.status, payload: write.json })
      p8Readback = { actor: 'U-152 / super-admin; P-8 admin-only', write }
    } finally { await closeContext(adminContext) }
  } else p8Readback = { actor: 'U-152 / super-admin; P-8 admin-only', preexisting: existingBound[0] }
  const afterBound = JSON.parse(query(`SELECT COALESCE(json_agg(json_build_object('valid_from',to_char(valid_from,'YYYY-MM-DD'),'valid_to',to_char(valid_to,'YYYY-MM-DD'),
    'ceiling',ceiling::text,'floor',floor::text,'employee_rate',employee_rate::text,'employer_rate',employer_rate::text,'source',source,'confirmed',confirmed)
    ORDER BY valid_from),'[]'::json)::text FROM ss_wage_bound WHERE valid_from=DATE '2026-01-01'`, 'ss-bound-after')) as Array<Record<string, unknown>>
  if (afterBound.length !== 1 || Object.entries(bound).some(([key, value]) => afterBound[0]?.[key] !== value)) throw new HarnessError('DATABASE', `P-8 bound readback differs: ${JSON.stringify(afterBound)}.`)
  p8Readback = { ...p8Readback, convention: 'CONVENTION SS-BK; adapted Golden May P-8 manual bound, unconfirmed pending customer confirmation.', readback: afterBound[0] }
  persist('stage1-e2-ss-hire-readback.json', { database, hireDate, hireDateReason, people: results, socialSecurity: ssResults,
    n31Refusal: ssWageRefusal, p8WageBound: p8Readback })
  process.stdout.write(`PASS MAINT05 E-2 hire/SS/P-8 ${JSON.stringify({ hireDatesSaved: results.filter(row => row.status === 'saved').length, hireDatesKept: results.filter(row => row.status === 'kept-at-contract-start').length,
    enrolled: ssResults.filter(row => row.enrolled === true).length, exclusions: ssResults.filter(row => row.enrolled === false).map(row => row.alias), N31: ssResults.find(row => row.alias === 'N31')?.registeredWage, N31Refusal: ssWageRefusal, wageBound: afterBound[0] })}\n`)
} finally {
  await closeContext(hrContext)
  await browser.close()
}
