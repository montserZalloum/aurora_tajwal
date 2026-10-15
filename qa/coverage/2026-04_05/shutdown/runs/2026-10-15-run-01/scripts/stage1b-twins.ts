import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { e3 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

type Twin = { alias: string; contractStart: string; contractEnd: string; openingDailyRate: number; segments: Array<{ start: string; end: string }>; twin: { effectiveFrom: string; oldRate: number; newRate: number } | null }
type Registered = { alias: string; personId: string; jobNumber: string; contractId: string }
type ContractVersion = { id: string; personId: string; payRate: string; payRateKind: string; effectiveFrom: string; effectiveTo: string | null; status: string; supersedesContractId: string | null; isPrimary: boolean; workPackageId: string | null }
const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_shut0405_202605'
const hrLogin = 'QA-SHUT0405-HR'
const inputs = JSON.parse(readFileSync(path.join(config.runDir, 'data/stage1b-inputs.json'), 'utf8')) as { people: Twin[]; checks: { twinAliases: string[] } }
const registeredFile = JSON.parse(readFileSync(path.join(config.runDir, 'data/stage1b-registered-people-contracts.json'), 'utf8')) as { database: string; peopleAndBaseContracts: Registered[] }
if (config.expectedDb !== database || config.apiPort !== 3650 || config.appPort !== 4823
  || registeredFile.database !== database || registeredFile.peopleAndBaseContracts.length !== 41 || inputs.checks.twinAliases.length !== 6) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 E-3 dated rate changes require the guarded DB and all six twin rows.')
}
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const query = (sql: string, key: string) => readonlyQuery(sql, { name: `shut0405-twin-amendment-${key}`, config }).result.trim()
const save = (name: string, value: unknown) => {
  const output = path.join(config.runDir, 'data', name)
  mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
  writeFileSync(output, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}
const addDay = (date: string, days: number) => {
  const value = new Date(`${date}T00:00:00.000Z`)
  value.setUTCDate(value.getUTCDate() + days)
  return value.toISOString().slice(0, 10)
}
const people = new Map(registeredFile.peopleAndBaseContracts.map((person) => [person.alias, person]))
const twins = inputs.people.filter((person) => person.twin !== null)
if (twins.length !== 6 || twins.some((person) => !inputs.checks.twinAliases.includes(person.alias))) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 twin set differs from the reference input map.')
}
const versions: Array<Record<string, unknown>> = []
const uiReadbacks: Record<string, unknown> = {}
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: hrLogin })
try {
  const hr = await loginAs(context, hrLogin, config)
  for (const [index, source] of twins.entries()) {
    const person = people.get(source.alias)
    const change = source.twin
    if (!person?.personId || !person.jobNumber || !person.contractId || !change) throw new HarnessError('CONFIGURATION', `E-3 twin mapping is missing for ${source.alias}.`)
    const asOf = addDay(change.effectiveFrom, -1)
    const existingRaw = query(`SELECT coalesce(json_agg(json_build_object('id',ec.id,'personId',ec.person_id,'payRate',ec.pay_rate::text,
      'payRateKind',ec.pay_rate_kind,'effectiveFrom',ec.effective_from::text,'effectiveTo',ec.effective_to::text,'status',ec.status,
      'supersedesContractId',ec.supersedes_contract_id,'isPrimary',ec.is_primary,'workPackageId',ec.work_package_id)
      ORDER BY ec.effective_from,ec.created_at),'[]'::json)::text FROM employment_contract ec
      WHERE ec.person_id=${quote(person.personId)} AND ec.is_primary IS TRUE`, `${source.alias}-before`)
    let rows = JSON.parse(existingRaw) as ContractVersion[]
    if (rows.length === 1) {
      const predecessor = rows[0]!
      if (predecessor.id !== person.contractId || Number(predecessor.payRate) !== change.oldRate || predecessor.effectiveFrom !== source.contractStart) {
        throw new HarnessError('DATABASE', `E-3 twin predecessor differs before dated amendment for ${source.alias}: ${JSON.stringify(predecessor)}.`)
      }
      const amended = await e3.amendContract(hr, {
        person: person.jobNumber, personId: person.personId, contract: person.contractId,
        newRate: String(change.newRate), effectiveFrom: change.effectiveFrom, memoDate: change.effectiveFrom,
        reason: `تعديل معدل يومي بتاريخ ${change.effectiveFrom} حسب جدول SHUT0405`, asOf, correctionFromStart: false,
      }, { config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1b-first-dated-rate-change-e3' } : {}) })
      if (amended.status < 200 || amended.status >= 300) throw new ProductError('API_NON_2XX', `E-3 dated rate change failed for ${source.alias}: HTTP ${amended.status}.`, { status: amended.status, payload: amended.json })
      const afterRaw = query(`SELECT coalesce(json_agg(json_build_object('id',ec.id,'personId',ec.person_id,'payRate',ec.pay_rate::text,
        'payRateKind',ec.pay_rate_kind,'effectiveFrom',ec.effective_from::text,'effectiveTo',ec.effective_to::text,'status',ec.status,
        'supersedesContractId',ec.supersedes_contract_id,'isPrimary',ec.is_primary,'workPackageId',ec.work_package_id)
        ORDER BY ec.effective_from,ec.created_at),'[]'::json)::text FROM employment_contract ec
        WHERE ec.person_id=${quote(person.personId)} AND ec.is_primary IS TRUE`, `${source.alias}-after`)
      rows = JSON.parse(afterRaw) as ContractVersion[]
    }
    if (rows.length !== 2) throw new HarnessError('DATABASE', `E-3 expected exactly two effective-dated contract versions for ${source.alias}; found ${rows.length}.`)
    const predecessor = rows.find((row) => row.effectiveFrom === source.contractStart)
    const successor = rows.find((row) => row.effectiveFrom === change.effectiveFrom)
    if (!predecessor || !successor || predecessor.id !== person.contractId || predecessor.effectiveTo !== change.effectiveFrom
      || Number(predecessor.payRate) !== change.oldRate || predecessor.payRateKind !== 'daily' || predecessor.supersedesContractId !== null
      || successor.effectiveTo !== addDay(source.contractEnd, 1) || Number(successor.payRate) !== change.newRate || successor.payRateKind !== 'daily'
      || successor.supersedesContractId !== predecessor.id || predecessor.status !== 'ended' || successor.status !== 'active'
      || predecessor.workPackageId !== null || successor.workPackageId !== null) {
      throw new HarnessError('DATABASE', `E-3 dated versions/rates differ for ${source.alias}: ${JSON.stringify(rows)}.`)
    }
    const beforeUi = await e3.readContracts(hr, { person: person.jobNumber, personId: person.personId, asOf }, { config })
    const afterUi = await e3.readContracts(hr, { person: person.jobNumber, personId: person.personId, asOf: change.effectiveFrom }, {
      config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1b-twin-successor-ui-readback-s014' } : {}),
    })
    uiReadbacks[source.alias] = { before: beforeUi, after: afterUi }
    const rosterRaw = query(`SELECT coalesce(json_agg(json_build_object('assignmentId',pa.id,'contractId',pa.employment_contract_id,
      'validFrom',pa.valid_from::text,'validTo',pa.valid_to::text,'patternCode',rp.code)
      ORDER BY pa.valid_from,pa.id),'[]'::json)::text FROM pattern_assignment pa JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id
      WHERE pa.person_id=${quote(person.personId)} AND rp.code='SHUT-12D-CYCLE'`, `${source.alias}-roster-transfer`)
    const rosterRows = JSON.parse(rosterRaw) as Array<{ assignmentId: string; contractId: string; validFrom: string; validTo: string | null; patternCode: string }>
    if (!rosterRows.some((row) => row.contractId === predecessor.id && row.validFrom === source.segments[0]?.start && row.validTo === change.effectiveFrom)
      || !rosterRows.some((row) => row.contractId === successor.id && row.validFrom === change.effectiveFrom)) {
      throw new HarnessError('DATABASE', `E-3 dated change did not move/split the R-5 roster tail for ${source.alias}: ${JSON.stringify(rosterRows)}.`)
    }
    versions.push({ alias: source.alias, baseContractId: predecessor.id, effectiveChange: change.effectiveFrom,
      versions: rows, rosterAssignmentsAfterTransfer: rosterRows, uiReadbackBeforeChange: beforeUi, uiReadbackOnChangeDate: afterUi })
    save('stage1b-twin-readback.json', { database, actor: `${hrLogin} / entity-scoped E-3 owner`, correctionFromStart: false, twins: versions })
    process.stdout.write(`PASS SHUT0405 E-3 dated rate change ${source.alias} ${versions.length}/6\n`)
  }
} finally {
  await closeContext(context)
  await browser.close()
}
if (versions.length !== 6) throw new HarnessError('DATABASE', `SHUT0405 E-3 dated twin readback count ${versions.length}, expected 6.`)
save('stage1b-twin-readback.json', {
  database, actor: `${hrLogin} / entity-scoped E-3 owner`, correctionFromStart: false,
  dateSemantics: 'E-3 successor is effective on the listed date; predecessor effective_to is the first date not covered, so it equals the listed date.',
  twins: versions,
})
process.stdout.write(`PASS SHUT0405 E-3 twin versions ${JSON.stringify({ aliases: versions.map((row) => row.alias), versions: 12 })}\n`)
