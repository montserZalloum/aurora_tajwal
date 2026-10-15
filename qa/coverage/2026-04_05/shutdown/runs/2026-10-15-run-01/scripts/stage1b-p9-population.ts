import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p9 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

type PersonInput = {
  alias: string
  contractStart: string
  openingDailyRate: number
  p9Routing: 'direct' | 'على_راتبه'
  sourceDocumentKey: string
}
type Registered = { alias: string; personId: string; jobNumber: string; contractId: string }

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_shut0405_202605'
const payrollLogin = 'QA-SHUT0405-PAYROLL'
const cycleStart = '2026-04-13'
const cycleEnd = '2026-05-17'
const source = JSON.parse(readFileSync(path.join(config.runDir, 'data/stage1b-inputs.json'), 'utf8')) as { people: PersonInput[]; checks: { people: number; onSalaryCount: number } }
const registered = JSON.parse(readFileSync(path.join(config.runDir, 'data/stage1b-registered-people-contracts.json'), 'utf8')) as { database: string; peopleAndBaseContracts: Registered[] }
const org = JSON.parse(readFileSync(path.join(config.runDir, 'system/org.json'), 'utf8')) as { p9: { cycle: { id: string; period_start: string; period_end: string; declared_standard_day_hours: number; advance_batch_id: string | null } } }
if (config.expectedDb !== database || config.apiPort !== 3650 || config.appPort !== 4823
  || source.people.length !== 41 || source.checks.people !== 41 || source.checks.onSalaryCount !== 3
  || registered.database !== database || registered.peopleAndBaseContracts.length !== 41
  || org.p9.cycle.period_start !== cycleStart || org.p9.cycle.period_end !== cycleEnd
  || org.p9.cycle.declared_standard_day_hours !== 12 || org.p9.cycle.advance_batch_id !== null) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 P-9 population requires the saved cycle, 41 aliases and guarded DB.')
}
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const query = (sql: string, key: string) => readonlyQuery(sql, { name: `shut0405-p9-population-${key}`, config }).result.trim()
const save = (name: string, value: unknown) => {
  const output = path.join(config.runDir, 'data', name)
  mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
  writeFileSync(output, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}
const registeredByAlias = new Map(registered.peopleAndBaseContracts.map((person) => [person.alias, person]))
const refusals: Array<Record<string, unknown>> = []
const completed: Array<Record<string, unknown>> = []
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: payrollLogin })
try {
  const payroll = await loginAs(context, payrollLogin, config)
  for (const [index, personInput] of source.people.entries()) {
    const person = registeredByAlias.get(personInput.alias)
    if (!person?.personId || !person.contractId) throw new HarnessError('CONFIGURATION', `P-9 person/contract mapping is missing for ${personInput.alias}.`)
    const existingRaw = query(`SELECT json_build_object('payCycleId',pp.pay_cycle_id,'personId',pp.person_id,'contractId',pp.employment_contract_id,
      'routing',pp.routing,'personalDailyRate',pp.personal_daily_rate::text,'rateSourceDocumentKey',pp.rate_source_document_key)::text
      FROM pay_cycle_participation pp WHERE pp.pay_cycle_id=${quote(org.p9.cycle.id)} AND pp.person_id=${quote(person.personId)}`,
    `${personInput.alias}-before`)
    if (existingRaw) {
      completed.push({ alias: personInput.alias, existing: JSON.parse(existingRaw) })
      continue
    }
    let refusal: Record<string, unknown> | null = null
    try {
      await p9.addParticipant(payroll, {
        cycleId: org.p9.cycle.id, personId: person.personId, employmentContractId: person.contractId,
        routing: personInput.p9Routing, personalDailyRate: String(personInput.openingDailyRate),
        contractAsOf: personInput.contractStart, cycleStart,
        rateSourceDocumentKey: personInput.sourceDocumentKey,
      }, { config })
      throw new ProductError('UI_FEEDBACK_MISMATCH', `P-9 unexpectedly accepted source document key ${personInput.sourceDocumentKey} for ${personInput.alias}.`)
    } catch (error) {
      if (!(error instanceof ProductError) || error.status !== 422) throw error
      const payload = error.payload as { code?: string; message_ar?: string; message_en?: string; details?: unknown }
      refusal = { classification: 'product', status: error.status, code: payload?.code ?? null, messageAr: payload?.message_ar ?? null,
        messageEn: payload?.message_en ?? error.message, payload: error.payload }
      refusals.push({ alias: personInput.alias, sourceDocumentKey: personInput.sourceDocumentKey, ...refusal })
      if (index === 0) {
        const screenshot = path.join(config.runDir, 'screenshots/stage1b-p9-source-document-refusal.png')
        await payroll.screenshot({ path: screenshot, fullPage: true })
      }
      await payroll.reload()
    }
    if (!refusal) throw new HarnessError('AUTOMATION', `P-9 source-key refusal was not recorded for ${personInput.alias}.`)

    const added = await p9.addParticipant(payroll, {
      cycleId: org.p9.cycle.id, personId: person.personId, employmentContractId: person.contractId,
      routing: personInput.p9Routing, personalDailyRate: String(personInput.openingDailyRate),
      contractAsOf: personInput.contractStart, cycleStart, rateSourceDocumentKey: null,
    }, { config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1b-first-p9-participant' } : {}) })
    if (added.status < 200 || added.status >= 300) throw new ProductError('API_NON_2XX', `P-9 participant ${personInput.alias} returned HTTP ${added.status}.`, { status: added.status, payload: added.json })
    const afterRaw = query(`SELECT json_build_object('payCycleId',pp.pay_cycle_id,'personId',pp.person_id,'contractId',pp.employment_contract_id,
      'routing',pp.routing,'personalDailyRate',pp.personal_daily_rate::text,'rateSourceDocumentKey',pp.rate_source_document_key,
      'workPackageId',pp.work_package_id,'leftAt',pp.left_at::text,'legalEntityId',pp.legal_entity_id)::text
      FROM pay_cycle_participation pp WHERE pp.pay_cycle_id=${quote(org.p9.cycle.id)} AND pp.person_id=${quote(person.personId)}`,
    `${personInput.alias}-after`)
    if (!afterRaw) throw new HarnessError('DATABASE', `P-9 participant ${personInput.alias} was not persisted.`)
    const after = JSON.parse(afterRaw) as { payCycleId: string; personId: string; contractId: string; routing: string; personalDailyRate: string; rateSourceDocumentKey: string | null; workPackageId: string | null; leftAt: string | null; legalEntityId: string }
    if (after.payCycleId !== org.p9.cycle.id || after.personId !== person.personId || after.contractId !== person.contractId || after.routing !== personInput.p9Routing
      || Number(after.personalDailyRate) !== Number(personInput.openingDailyRate) || after.rateSourceDocumentKey !== null
      || after.workPackageId !== null || after.leftAt !== null) {
      throw new HarnessError('DATABASE', `P-9 participant readback differs for ${personInput.alias}: ${JSON.stringify(after)}.`)
    }
    completed.push({ alias: personInput.alias, payCycleId: after.payCycleId, personId: after.personId, contractId: after.contractId,
      routing: after.routing, personalDailyRate: after.personalDailyRate, rateSourceDocumentKey: after.rateSourceDocumentKey,
      sourceKeyRefusal: refusal })
    save('stage1b-p9-population.json', {
      database, actor: `${payrollLogin} / entity-scoped payroll owner`, cycleId: org.p9.cycle.id,
      participantCount: completed.length, participants: completed, sourceDocumentRefusals: refusals,
      limitation: 'P-9 validates rate_source_document_key against stored_object; the source workbook row labels are not uploaded stored objects, so the row label is refused and remains null.',
    })
    process.stdout.write(`PASS SHUT0405 P-9 participant ${personInput.alias} ${completed.length}/41\n`)
  }
  const startAfter = await payroll.getByTestId('p9-start').inputValue()
  if (startAfter !== cycleStart) throw new ProductError('UI_FEEDBACK_MISMATCH', `P-9 contract lookup left the cycle start as ${startAfter}, expected ${cycleStart}.`)
} finally {
  await closeContext(context)
  await browser.close()
}

const participants = JSON.parse(query(`SELECT coalesce(json_agg(json_build_object('payCycleId',pp.pay_cycle_id,'personId',pp.person_id,'alias',substring(p.name_ar FROM 'S[0-9]{3}$'),
  'contractId',pp.employment_contract_id,'legalEntityId',pp.legal_entity_id,'workPackageId',pp.work_package_id,'routing',pp.routing,
  'joinedAt',pp.joined_at::text,'leftAt',pp.left_at::text,'personalDailyRate',pp.personal_daily_rate::text,
  'rateSourceDocumentKey',pp.rate_source_document_key)
  ORDER BY p.master_job_number),'[]'::json)::text FROM pay_cycle_participation pp JOIN person p ON p.id=pp.person_id
  WHERE pp.pay_cycle_id=${quote(org.p9.cycle.id)} AND pp.person_id IN (${registered.peopleAndBaseContracts.map((person) => quote(person.personId)).join(',')})`, 'final-participants')) as Array<Record<string, unknown>>
if (participants.length !== 41 || refusals.length !== 41) throw new HarnessError('DATABASE', `P-9 population counts differ: participants=${participants.length}, source-key refusals=${refusals.length}.`)
const directCount = participants.filter((row) => row.routing === 'direct').length
const onSalaryCount = participants.filter((row) => row.routing === 'على_راتبه').length
if (directCount !== 38 || onSalaryCount !== 3 || participants.some((row) => row.rateSourceDocumentKey !== null || row.workPackageId !== null)) {
  throw new HarnessError('DATABASE', `P-9 route/rate-source population differs: direct=${directCount}, onSalary=${onSalaryCount}.`)
}
save('stage1b-p9-population.json', {
  database, actor: `${payrollLogin} / entity-scoped payroll owner`, cycleId: org.p9.cycle.id,
  participantCount: participants.length, directCount, onSalaryCount, participants,
  sourceDocumentRefusals: refusals,
  limitation: 'P-9 validates rate_source_document_key against stored_object; the source workbook row labels are not uploaded stored objects, so each «المباشرات row N» key is refused with HTTP 422 and remains null.',
})
process.stdout.write(`PASS SHUT0405 P-9 population ${JSON.stringify({ participants: participants.length, directCount, onSalaryCount, refusedSourceDocuments: refusals.length })}\n`)
