import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { e3 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_maint05_202605'
const hrLogin = 'QA-MAINT05-HR'
const startDate = '2026-05-01'
if (config.expectedDb !== database || config.apiPort !== 3640 || config.appPort !== 4813) {
  throw new HarnessError('CONFIGURATION', 'MAINT05 E-3 allowance correction requires the guarded 3640/4813 stack.')
}

type RegisteredPerson = { alias: string; personId: string; jobNumber: string }
type ContractRow = { alias: string; id: string }
const registered = JSON.parse(readFileSync(path.join(config.runDir, 'data/registered-people.json'), 'utf8')) as RegisteredPerson[]
const contracts = JSON.parse(readFileSync(path.join(config.runDir, 'data/maint05-contract-create-readback.json'), 'utf8')) as { database: string; contracts: ContractRow[] }
if (registered.length !== 42 || contracts.database !== database || contracts.contracts.length !== 42) {
  throw new HarnessError('CONFIGURATION', 'MAINT05 E-3 allowance correction requires the 42 registered people and contracts.')
}
const personByAlias = new Map(registered.map((person) => [person.alias, person]))
const contractByAlias = new Map(contracts.contracts.map((contract) => [contract.alias, contract.id]))
const esc = (value: string) => value.replaceAll("'", "''")
const query = (sql: string, name: string) => readonlyQuery(sql, { name: `maint05-stage2-${name}`, config }).result.trim()
const readPerson = (alias: 'N15' | 'N16') => {
  const person = personByAlias.get(alias)
  const contract = contractByAlias.get(alias)
  if (!person || !contract) throw new HarnessError('CONFIGURATION', `Missing MAINT05 E-3 identity for ${alias}.`)
  const raw = query(`
    SELECT json_build_object('alias','${alias}','personId',p.id,'contractId',ec.id,
      'contractVersionCount',(SELECT count(*)::int FROM employment_contract x WHERE x.person_id=p.id),
      'allowances',coalesce((SELECT json_agg(json_build_object('id',ca.id,'scope',ca.scope,'amount',ca.amount::text,
        'validFrom',ca.valid_from::text,'validTo',ca.valid_to::text) ORDER BY ca.valid_from,ca.id)
        FROM contract_allowance ca WHERE ca.employment_contract_id=ec.id),'[]'::json))::text
      FROM person p JOIN employment_contract ec ON ec.person_id=p.id
     WHERE p.id='${esc(person.personId)}' AND ec.id='${esc(contract)}' AND p.master_job_number='${esc(person.jobNumber)}'
  `, `personal-${alias}`)
  if (!raw) throw new HarnessError('DATABASE', `MAINT05 E-3 readback returned no contract for ${alias}.`)
  return JSON.parse(raw) as { alias: string; personId: string; contractId: string; contractVersionCount: number; allowances: Array<{ id: string; scope: string; amount: string; validFrom: string; validTo: string | null }> }
}

const beforeN15 = readPerson('N15')
const beforeN16 = readPerson('N16')
const n16Allowance = beforeN16.allowances.filter((row) => row.scope === 'personal' && Number(row.amount) === 100 && row.validFrom === startDate && row.validTo === null)
if (n16Allowance.length !== 1) throw new HarnessError('DATABASE', `Expected exactly one live N16 BB allowance to correct: ${JSON.stringify(beforeN16.allowances)}.`)
const person15 = personByAlias.get('N15')!
const contract15 = contractByAlias.get('N15')!
const n15Allowance = beforeN15.allowances.filter((row) => row.scope === 'personal')
if (n15Allowance.length > 1 || (n15Allowance.length === 1 && (Number(n15Allowance[0]!.amount) !== 100 || n15Allowance[0]!.validFrom !== startDate || n15Allowance[0]!.validTo !== null))) {
  throw new HarnessError('DATABASE', `N15 already has a different personal allowance; refusing to overwrite it: ${JSON.stringify(n15Allowance)}.`)
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: hrLogin })
let refusal: Record<string, unknown> | null = null
let addedN15 = false
try {
  const hr = await loginAs(context, hrLogin, config)
  if (beforeN15.contractVersionCount !== 1 || beforeN16.contractVersionCount !== 1) {
    throw new HarnessError('DATABASE', `Expected one starting contract version for N15/N16: ${JSON.stringify({ beforeN15, beforeN16 })}.`)
  }

  // Probe the requested start-day removal through E-3. The half-open end path should
  // refuse an end date equal to the allowance's 2026-05-01 start without writing.
  try {
    const result = await e3.endAllowance(hr, {
      person: personByAlias.get('N16')!.jobNumber,
      personId: personByAlias.get('N16')!.personId,
      contract: beforeN16.contractId,
      allowance: n16Allowance[0]!.id,
      effectiveTo: startDate,
      reason: 'CONVENTION correction of the prior BB alias input from the first contract day',
      asOf: startDate,
    }, { config, evidence: 'shot', evidenceKey: 'stage2-e3-n16-bb-start-day-refusal' })
    if (result.status < 200 || result.status >= 300) throw new HarnessError('AUTOMATION', `Unexpected E-3 N16 end response: ${result.status}.`)
    throw new ProductError('UI_FEEDBACK_MISMATCH', 'E-3 unexpectedly ended N16 personal allowance at its first day.')
  } catch (error) {
    if (!(error instanceof ProductError) || error.status !== 422) throw error
    refusal = { status: error.status, message: error.message, payload: error.payload ?? null }
  }

  if (!n15Allowance.length) {
    const result = await e3.addAllowance(hr, {
      person: person15.jobNumber,
      personId: person15.personId,
      contract: contract15,
      scope: 'personal',
      amount: '100',
      validFrom: startDate,
      reason: 'QA client input correction — SALARY!BB43 belongs to N15 (Maint May 2026 coverage)',
      note: 'CONVENTION BB-ALIAS-CORRECTION: SALARY!BB43=100 is N15; N16/BB44 is blank. No contract successor is intended.',
    }, { config, evidence: 'shot', evidenceKey: 'stage2-e3-n15-bb-personal-allowance' })
    if (result.status < 200 || result.status >= 300) throw new ProductError('API_NON_2XX', `E-3 N15 personal allowance returned HTTP ${result.status}.`, { status: result.status, payload: result.json })
    addedN15 = true
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const afterN15 = readPerson('N15')
const afterN16 = readPerson('N16')
const validN15 = afterN15.allowances.filter((row) => row.scope === 'personal' && Number(row.amount) === 100 && row.validFrom === startDate && row.validTo === null)
const validN16 = afterN16.allowances.filter((row) => row.scope === 'personal')
if (validN15.length !== 1 || validN16.length !== 1 || Number(validN16[0]!.amount) !== 100
  || afterN15.contractVersionCount !== 1 || afterN16.contractVersionCount !== 1) {
  throw new HarnessError('DATABASE', `MAINT05 personal allowance/contract version readback differs: ${JSON.stringify({ afterN15, afterN16 })}.`)
}

const result = {
  database,
  actor: `${hrLogin} / scoped HR owning role`,
  source: 'SALARY!BB43=100 belongs to N15; SALARY!BB44 is blank for N16.',
  n15: { before: beforeN15, after: afterN15, personalAllowance: validN15[0], addedByE3: addedN15 },
  n16: { before: beforeN16, after: afterN16, personalAllowanceStillPresent: validN16[0], versionCountUnchanged: afterN16.contractVersionCount === beforeN16.contractVersionCount },
  e3StartDayRemovalRefusal: refusal,
  limitation: 'E-3 endAllowance requires effective_to strictly after valid_from; allowance amendment also requires a date after its valid_from. No E-3 allowance correction-from-start control exists. N16 requires the explicitly requested QA-only row correction decision before import.',
}
const output = path.join(config.runDir, 'data/stage2-personal-allowance-correction.json')
mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`MAINT05 E-3 BB correction partial ${JSON.stringify({ database, N15Personal: validN15.length, N16PersonalStillPresent: validN16.length, contractVersions: [afterN15.contractVersionCount, afterN16.contractVersionCount], refusal: refusal?.payload })}\n`)
