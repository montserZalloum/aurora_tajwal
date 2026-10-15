import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p9 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { ProductError, HarnessError } from '../../../../../../../tools/e2e/errors.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_shut0405_202605'
const payrollLogin = 'QA-SHUT0405-PAYROLL'
const cycleStart = '2026-04-13'
const expectedAliases = ['S014', 'S027', 'S085', 'S164', 'S260', 'S263']
if (config.expectedDb !== database || config.apiPort !== 3650 || config.appPort !== 4823) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 successor participation requires the guarded DB and ports 3650/4823.')
}

const org = JSON.parse(readFileSync(path.join(config.runDir, 'system/org.json'), 'utf8')) as {
  p9: { cycle: { id: string; period_start: string; period_end: string; declared_standard_day_hours: number } }
}
const world = JSON.parse(readFileSync(path.join(config.runDir, 'system/world.json'), 'utf8')) as {
  contractVersions: Array<{ alias: string; personId: string; contract: { id: string; effective_from: string; effective_to: string; pay_rate: number; supersedes_contract_id: string | null } }>
}
if (org.p9.cycle.period_start !== cycleStart || org.p9.cycle.period_end !== '2026-05-17'
  || org.p9.cycle.declared_standard_day_hours !== 12) {
  throw new HarnessError('CONFIGURATION', 'P-9 saved cycle does not match the SHUT0405 free-date cycle.')
}
const successors = expectedAliases.map((alias) => {
  const rows = world.contractVersions.filter((row) => row.alias === alias && row.contract.supersedes_contract_id !== null)
  if (rows.length !== 1) throw new HarnessError('CONFIGURATION', `Expected one successor contract for ${alias}, found ${rows.length}.`)
  const row = rows[0]!
  return { alias, personId: row.personId, contractId: row.contract.id, effectiveFrom: row.contract.effective_from, dailyRate: String(row.contract.pay_rate), predecessorId: row.contract.supersedes_contract_id }
})

const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const query = (sql: string, name: string) => readonlyQuery(sql, { name, config }).result.trim()
const save = (name: string, value: unknown) => {
  const output = path.join(config.runDir, 'data', name)
  mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
  writeFileSync(output, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}
const existingRaw = query(
  `SELECT coalesce(json_agg(json_build_object('personId',pp.person_id,'contractId',pp.employment_contract_id,'routing',pp.routing,` +
    `'personalDailyRate',pp.personal_daily_rate::text,'joinedAt',pp.joined_at::text) ORDER BY pp.person_id,pp.employment_contract_id),'[]'::json)::text ` +
    `FROM pay_cycle_participation pp WHERE pp.pay_cycle_id=${quote(org.p9.cycle.id)} AND pp.employment_contract_id IN (${successors.map((row) => quote(row.contractId)).join(',')})`,
  'stage3-shut0405-p9-successor-before',
)
const existing = JSON.parse(existingRaw) as Array<Record<string, unknown>>
const existingContractIds = new Set(existing.map((row) => String(row.contractId)))

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: payrollLogin })
const attempts: Array<Record<string, unknown>> = []
try {
  const payroll = await loginAs(context, payrollLogin, config)
  for (const successor of successors) {
    if (existingContractIds.has(successor.contractId)) {
      attempts.push({ ...successor, status: 'already_present', request: null, response: null })
      continue
    }
    let requestBody: unknown = null
    const captureRequest = (request: { method(): string; url(): string; postDataJSON(): unknown }) => {
      if (request.method() === 'POST' && request.url().includes(`/api/pay-cycles/${org.p9.cycle.id}/participants`)) requestBody = request.postDataJSON()
    }
    payroll.on('request', captureRequest)
    try {
      const response = await p9.addParticipant(payroll, {
        cycleId: org.p9.cycle.id,
        personId: successor.personId,
        employmentContractId: successor.contractId,
        routing: 'direct',
        personalDailyRate: successor.dailyRate,
        contractAsOf: successor.effectiveFrom,
        cycleStart,
        rateSourceDocumentKey: null,
        workPackageId: null,
      }, { config })
      attempts.push({ ...successor, status: response.status, request: requestBody, response: response.json, url: response.url })
    } catch (error) {
      const value = error as { status?: unknown; payload?: unknown; kind?: unknown }
      if (!(error instanceof ProductError)) throw error
      attempts.push({ ...successor, status: typeof value.status === 'number' ? value.status : null, request: requestBody,
        response: value.payload ?? null, errorKind: value.kind ?? error.kind, refusal: error.message })
      await payroll.reload()
    } finally {
      payroll.off('request', captureRequest)
    }
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const readbackRaw = query(
  `SELECT json_build_object('database',current_database(),'participants',(SELECT count(*)::int FROM pay_cycle_participation WHERE pay_cycle_id=${quote(org.p9.cycle.id)}),` +
    `'rows',coalesce((SELECT json_agg(json_build_object('personId',pp.person_id,'alias',substring(p.name_ar FROM 'S[0-9]{3}$'),'contractId',pp.employment_contract_id,` +
    `'routing',pp.routing,'personalDailyRate',pp.personal_daily_rate::text,'rateSourceDocumentKey',pp.rate_source_document_key,'workPackageId',pp.work_package_id) ` +
    `ORDER BY p.master_job_number) FROM pay_cycle_participation pp JOIN person p ON p.id=pp.person_id WHERE pp.pay_cycle_id=${quote(org.p9.cycle.id)} ` +
    `AND pp.employment_contract_id IN (${successors.map((row) => quote(row.contractId)).join(',')})),'[]'::json))::text`,
  'stage3-shut0405-p9-successor-readback',
)
const readback = JSON.parse(readbackRaw) as { database: string; participants: number; rows: Array<Record<string, unknown>> }
const attemptedIds = new Set(attempts.filter((row) => row.status === 'already_present' || (typeof row.status === 'number' && row.status >= 200 && row.status < 300)).map((row) => String(row.contractId)))
const savedIds = new Set(readback.rows.map((row) => String(row.contractId)))
const missingSuccessful = [...attemptedIds].filter((id) => !savedIds.has(id))
const report = { database, actor: payrollLogin, cycleId: org.p9.cycle.id,
  workaround: 'Labelled G-86 workaround: add each successor as a P-9 participant through the P-9 UI and its same POST endpoint; routing direct, successor daily rate, no source-document key.',
  before: existing, attempts, readback, missingSuccessful, sqlEvidence: 'see stage3-shut0405-p9-successor-readback SQL evidence' }
save('stage3-p9-successor-participation.json', report)
process.stdout.write(JSON.stringify({ database, actor: payrollLogin, attempted: attempts.length,
  accepted: attempts.filter((row) => typeof row.status === 'number' && row.status >= 200 && row.status < 300).length,
  refused: attempts.filter((row) => typeof row.status === 'number' && row.status >= 400).length,
  successorRows: readback.rows.length, participantCount: readback.participants, missingSuccessful }) + '\n')
if (readback.database !== database || missingSuccessful.length) throw new HarnessError('DATABASE', 'SHUT0405 P-9 successor participation readback did not verify every accepted row.')
