import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p10, p11 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfvc_code' || config.apiPort !== 3743 || config.appPort !== 4943) {
  throw new HarnessError('CONFIGURATION', 'Integrated CEMO P-10 file requires the guarded gfvc July world on ports 3743/4943.')
}
const world = JSON.parse(readFileSync(path.join(config.runDir, 'system/world.json'), 'utf8')) as {
  scope: { department: { id: string; name: string } }
  persons: Array<{ alias: string; jobNumber: string }>
}
const p12Report = JSON.parse(readFileSync(path.join(config.runDir, 'data/gf-integrated-p12-settlements.json'), 'utf8')) as {
  database: string; runId: string; settlements: Array<{ alias: string; settlementId: string; status: string; paymentInstructionId: string; channel: string; instructionStatus: string; amount: string }>
  actionErrors: unknown[]
}
if (p12Report.database !== config.expectedDb || p12Report.settlements.length !== 14 || p12Report.actionErrors.length !== 0
  || p12Report.settlements.some(row => row.status !== 'settled' || row.channel !== 'cash' || row.instructionStatus !== 'incomplete')) {
  throw new HarnessError('CONFIGURATION', 'P-10 file setup requires 14 settled, incomplete cash payment instructions.')
}
const runId = p12Report.runId.replaceAll("'", "''")
const runGuard = readonlyQuery(`
  SELECT json_build_object('database',current_database(),'periodStatus',ap.status,'runStatus',r.status,'runKind',r.version_kind,'frozen',r.frozen,
    'settlements',(SELECT count(*) FROM settlement s WHERE s.period_ref='2026-07' AND s.payslip_ids && (SELECT array_agg(ps.id) FROM payslip ps WHERE ps.payroll_run_id=r.id)),
    'instructions',(SELECT count(*) FROM payment_instruction pi JOIN settlement s ON s.id=pi.settlement_id WHERE s.period_ref='2026-07' AND s.payslip_ids && (SELECT array_agg(ps.id) FROM payslip ps WHERE ps.payroll_run_id=r.id)))::text
    FROM accounting_period ap JOIN payroll_run r ON r.accounting_period_id=ap.id
   WHERE ap.department_id='${world.scope.department.id.replaceAll("'", "''")}' AND ap.year_month='2026-07' AND r.id='${runId}'
`, { name: 'integrated-cemo-p10-before-file-guard', config })
const guard = JSON.parse(runGuard.result.trim()) as { database: string; periodStatus: string; runStatus: string; runKind: string; frozen: boolean; settlements: number; instructions: number }
if (guard.database !== config.expectedDb || guard.periodStatus !== 'open' || guard.runStatus !== 'frozen' || guard.runKind !== 'payment'
  || guard.frozen !== true || guard.settlements !== 14 || guard.instructions !== 14) {
  throw new HarnessError('DATABASE_GUARD', `P-10 file SQL guard refused: ${JSON.stringify(guard)}.`)
}
const actor = readonlyQuery("SELECT id FROM user_account WHERE login='U-104' AND status='active'", { name: 'integrated-cemo-p10-cashier-id', config }).result.trim()
if (!actor) throw new HarnessError('DATABASE_GUARD', 'Active U-104 cashier account was not found.')

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
let beforeRows: Array<Record<string, string>> = []
const channelUpdates: Array<Record<string, unknown>> = []
let afterRows: Array<Record<string, string>> = []
let fileResult: Record<string, unknown> | null = null
let readiness: Record<string, unknown> | null = null
let error: string | null = null
try {
  const page = await loginAs(context, 'U-104', config)
  beforeRows = (await p10.readInstructions(page, { scope: '2026-07', channel: 'cash' }, { config })).rows
  if (beforeRows.length !== 14) throw new HarnessError('CONFIGURATION', `P-10 expected 14 cash instructions; found ${beforeRows.length}.`)
  for (const settlement of p12Report.settlements) {
    const jobNumber = settlement.alias
    const alias = world.persons.find(person => person.jobNumber === jobNumber)?.alias
    if (!alias) throw new HarnessError('DATABASE_GUARD', `P-10 found an unknown person reference ${jobNumber}.`)
    try {
      const response = await p10.fillChannelData(page, {
        scope: '2026-07', channel: 'cash', instruction: settlement.paymentInstructionId,
        fields: { voucher_no: `GFVC-QA-2026-07-${alias}`, cashier_id: actor, signature_key: `GFVC-NOT-REAL-SIGNATURE-${alias}` },
      }, { config, evidence: 'none' })
      channelUpdates.push({ alias, instructionId: settlement.paymentInstructionId, httpStatus: response.status, payload: response.json })
    } catch (caught) {
      channelUpdates.push({ alias, instructionId: settlement.paymentInstructionId, error: caught instanceof Error ? `${caught.name}: ${caught.message}` : String(caught) })
    }
    process.stdout.write(`${alias} P-10-channel=${channelUpdates[channelUpdates.length - 1]?.error ? 'error' : 'updated'}\n`)
  }
  afterRows = (await p10.readInstructions(page, { scope: '2026-07', channel: 'cash' }, { config })).rows
  if (channelUpdates.some(row => row.error)) throw new HarnessError('AUTOMATION', `P-10 failed to prepare cash channel data for one or more instructions: ${JSON.stringify(channelUpdates.filter(row => row.error))}.`)
  fileResult = await p10.generateFile(page, { scope: '2026-07', channel: 'cash' }, {
    config, evidence: 'shot', evidenceKey: 'integrated-p10-cemo-cash-file-generated',
  }) as Record<string, unknown>
  const result = fileResult as { json?: Record<string, unknown> }
  const fileId = String(result.json?.file_id ?? result.json?.id ?? '')
  if (!fileId) throw new HarnessError('AUTOMATION', 'P-10 generated file response omitted its id.')
  const fileSql = readonlyQuery(`
    SELECT json_build_object('database',current_database(),'file',json_build_object('id',f.id,'channel',f.channel,'scopeRef',f.scope_ref,
      'instructionCount',f.instruction_count,'total',f.total::text,'status',f.status,'sha256',f.sha256),
      'filedInstructions',(SELECT count(*) FROM payment_instruction pi WHERE pi.payment_file_id=f.id AND pi.status='normal'),
      'allRunInstructions',(SELECT count(*) FROM payment_instruction pi JOIN settlement s ON s.id=pi.settlement_id
        WHERE s.period_ref='2026-07' AND s.payslip_ids && (SELECT array_agg(ps.id) FROM payslip ps WHERE ps.payroll_run_id='${runId}')))::text
      FROM payment_file f WHERE f.id='${fileId.replaceAll("'", "''")}'
  `, { name: 'integrated-cemo-p10-generated-file-readback', config })
  const fileReadback = JSON.parse(fileSql.result.trim()) as Record<string, unknown>
  readiness = await p11.readReadiness(page, { month: '2026-07', scope: world.scope.department.name }, {
    config, evidence: 'shot', evidenceKey: 'integrated-p11-cemo-readiness-before-close',
  }) as Record<string, unknown>
  const report = { database: config.expectedDb, actor: 'U-104 / payroll accountant', cashierId: actor, period: '2026-07', runId: p12Report.runId,
    guard, beforeRows, channelUpdates, afterRows, fileResult, fileReadback, readiness, sqlEvidence: [runGuard.path, fileSql.path], error }
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, 'data/gf-integrated-p10-file-and-p11-readiness.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(report)}\n`)
} catch (caught) {
  error = caught instanceof Error ? `${caught.name}: ${caught.message}` : String(caught)
  const report = { database: config.expectedDb, actor: 'U-104 / payroll accountant', cashierId: actor, period: '2026-07', runId: p12Report.runId,
    guard, beforeRows, channelUpdates, afterRows, fileResult, readiness, error, sqlEvidence: [runGuard.path] }
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, 'data/gf-integrated-p10-file-and-p11-readiness.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(report)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
