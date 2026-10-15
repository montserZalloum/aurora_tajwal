import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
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
if (config.expectedDb !== database || config.apiPort !== 3640 || config.appPort !== 4813) {
  throw new HarnessError('CONFIGURATION', 'MAINT05 E-3 allowance entry requires the guarded 3640/4813 stack.')
}

type InputAllowance = { alias: string; scope: 'general' | 'personal' | 'purpose'; amount: number; sourceCell: string; prorated?: boolean; requestedKind?: string }
const setup = JSON.parse(readFileSync(path.join(config.runDir, 'data/maint05-setup-map.json'), 'utf8')) as {
  database: string; people: Array<{ alias: string; moneyCells: Record<string, string> }>; allowances: InputAllowance[]
  controls: { people: number; positiveGeneralRows: number; personalRows: number; bonusRows: number; bonusTotal: number }
}
const contractsReadback = JSON.parse(readFileSync(path.join(config.runDir, 'data/maint05-contract-create-readback.json'), 'utf8')) as {
  database: string; contracts: Array<{ alias: string; id: string }>
}
const registeredPeople = JSON.parse(readFileSync(path.join(config.runDir, 'data/registered-people.json'), 'utf8')) as Array<{ alias: string; jobNumber: string }>
const contractByAlias = new Map(contractsReadback.contracts.map((row) => [row.alias, row.id]))
const jobNumberByAlias = new Map(registeredPeople.map((row) => [row.alias, row.jobNumber]))
const aliasByJobNumber = new Map(registeredPeople.map((row) => [row.jobNumber, row.alias]))
const positiveAllowances = setup.allowances.filter((item) => item.amount > 0)
if (setup.database !== database || contractsReadback.database !== database || setup.people.length !== 42 || contractsReadback.contracts.length !== 42
  || registeredPeople.length !== 42 || positiveAllowances.length !== 52 || setup.controls.positiveGeneralRows !== 38
  || setup.controls.personalRows !== 1 || setup.controls.bonusRows !== 13 || setup.controls.bonusTotal !== 800) {
  throw new HarnessError('CONFIGURATION', `MAINT05 allowance inputs differ from the 42-person setup map: ${JSON.stringify({ contracts: contractsReadback.contracts.length, positive: positiveAllowances.length, controls: setup.controls })}.`)
}
for (const item of positiveAllowances) {
  if (!contractByAlias.get(item.alias) || !jobNumberByAlias.get(item.alias)) throw new HarnessError('CONFIGURATION', `Missing E-3 contract or job number for ${item.alias}.`)
}
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const contractIds = contractsReadback.contracts.map((row) => quote(row.id)).join(',')
const readRows = (name: string) => {
  const raw = readonlyQuery(`
    SELECT coalesce(json_agg(json_build_object('jobNumber',p.master_job_number,'contractId',ec.id,'scope',ca.scope,'amount',ca.amount::text,
      'validFrom',ca.valid_from::text,'validTo',ca.valid_to::text,'note',ca.note,'createdBy',ca.created_by)
      ORDER BY p.master_job_number,ca.scope,ca.valid_from),'[]'::json)::text
    FROM contract_allowance ca JOIN employment_contract ec ON ec.id=ca.employment_contract_id JOIN person p ON p.id=ec.person_id
    WHERE ec.id IN (${contractIds})
  `, { name, config })
  const rows = JSON.parse(raw.result.trim()) as Array<Record<string, unknown>>
  for (const row of rows) {
    const alias = aliasByJobNumber.get(String(row.jobNumber))
    if (!alias) throw new HarnessError('DATABASE_GUARD', 'Allowance readback returned an unrecognized Maint job number.')
    row.alias = alias
  }
  return { rows, path: raw.path }
}
const initial = readRows('maint05-stage1-allowance-count-before')
if (initial.rows.length > positiveAllowances.length) throw new HarnessError('DATABASE_GUARD', `Unexpected Maint allowance rows before E-3 entry: ${initial.rows.length}.`)
for (const row of initial.rows) {
  const item = positiveAllowances.find((expected) => expected.alias === row.alias && expected.scope === row.scope)
  if (!item || Number(row.amount) !== item.amount || row.validFrom !== '2026-05-01' || row.validTo !== null) {
    throw new HarnessError('DATABASE_GUARD', `Existing Maint allowance does not match an authorized input: ${JSON.stringify(row)}.`)
  }
}

const browser = await launchBrowser(config)
const contexts: Array<Awaited<ReturnType<typeof createContext>>> = []
const outcomes: Array<Record<string, unknown>> = []
try {
  const context = await createContext(browser, { config, userId: hrLogin })
  contexts.push(context)
  const hr = await loginAs(context, hrLogin, config)

  const currentRows = readRows('maint05-stage1-allowance-count-during').rows
  for (const [index, item] of positiveAllowances.entries()) {
    if (currentRows.some((row) => row.alias === item.alias && row.scope === item.scope)) continue
    const result = await e3.addAllowance(hr, {
      person: jobNumberByAlias.get(item.alias)!,
      contract: contractByAlias.get(item.alias)!,
      scope: item.scope,
      amount: String(item.amount),
      validFrom: '2026-05-01',
      reason: `QA client input — ${item.sourceCell} (Maint May 2026 coverage)`,
      note: `${item.sourceCell}; source input, not a product adjustment.${item.requestedKind === 'bonus' ? ' Bonus is not an E-3 scope; purpose is the closest available flat allowance scope.' : ''}`,
    }, {
      config,
      ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1-e3-maint05-first-general-allowance' } : {}),
    }) as { status?: number; json?: unknown }
    if ((result.status ?? 0) < 200 || (result.status ?? 0) >= 300) {
      throw new ProductError('API_NON_2XX', `E-3 allowance creation returned HTTP ${result.status} for ${item.alias} ${item.sourceCell}.`, { status: result.status })
    }
    outcomes.push({ alias: item.alias, sourceCell: item.sourceCell, scope: item.scope, amount: item.amount, validFrom: '2026-05-01', status: result.status ?? null })
  }
} finally {
  for (const context of contexts.reverse()) await closeContext(context)
  await browser.close()
}

const final = readRows('maint05-stage1-allowance-readback')
if (final.rows.length !== positiveAllowances.length) throw new HarnessError('DATABASE_GUARD', `Allowance readback expected ${positiveAllowances.length} rows and found ${final.rows.length}.`)
for (const item of positiveAllowances) {
  const matches = final.rows.filter((row) => row.alias === item.alias && row.scope === item.scope)
  if (matches.length !== 1 || Number(matches[0]!.amount) !== item.amount || matches[0]!.validFrom !== '2026-05-01' || matches[0]!.validTo !== null) {
    throw new HarnessError('DATABASE_GUARD', `E-3 allowance readback did not match ${item.sourceCell} for ${item.alias}: ${JSON.stringify(matches)}.`)
  }
}
const moneyReadback = setup.people.map((person) => {
  const rows = final.rows.filter((row) => row.alias === person.alias)
  const amountFor = (scope: InputAllowance['scope']) => Number(rows.find((row) => row.scope === scope)?.amount ?? 0)
  const expected = setup.allowances.filter((item) => item.alias === person.alias)
  for (const item of expected) if (amountFor(item.scope) !== item.amount) throw new HarnessError('DATABASE_GUARD', `Allowance amount readback differs for ${person.alias}/${item.scope}.`)
  return { alias: person.alias, contractId: contractByAlias.get(person.alias), generalD: amountFor('general'), personalBB: amountFor('personal'), bonusBCAsPurpose: amountFor('purpose'), rows }
})
const result = {
  database,
  actor: `${hrLogin} (scoped HR, owning role)`,
  path: 'E-3 contract → recurring allowances → add allowance',
  inputConvention: 'D general (prorated by the active allowance rule), BB N16 personal 100 (flat), BC on 13 people / 800 JOD entered as purpose (closest available flat allowance scope) because E-3 does not offer bonus; all valid from 2026-05-01.',
  entered: outcomes,
  countBefore: initial.rows.length,
  countAfter: final.rows.length,
  moneyReadback,
  unsupported: [{ requested: 'bonus allowance scope for BC', offered: 'purpose allowance scope', effect: 'flat, not prorated; bonus line semantics unavailable in E-3 recurring allowances' }],
  sqlEvidence: final.path,
}
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/stage1-allowances-readback.json'), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS MAINT05 E-3 allowances ${JSON.stringify({ database, actor: result.actor, countBefore: result.countBefore, countAfter: result.countAfter,
  generalPositive: setup.controls.positiveGeneralRows, personal: setup.controls.personalRows, purposeForBonus: setup.controls.bonusRows, bonusTotal: setup.controls.bonusTotal, sqlEvidence: result.sqlEvidence })}\n`)
