import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p12 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_shut0405_202605' || config.apiPort !== 3650 || config.appPort !== 4823) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 cycle settlement requires the guarded DB and API/app ports 3650/4823.')
}
const runDir = config.runDir
const markerPath = path.join(runDir, 'data/stage3-p12-cycle-settlement-marker.json')
const outputPath = path.join(runDir, 'data/stage3-p12-settlements-ui.json')
if (existsSync(markerPath) || existsSync(outputPath)) throw new HarnessError('CONFIGURATION', 'SHUT0405 P-12 cycle one-shot guard refused: settlement marker or output already exists.')
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  people: Array<{ alias: string; personId: string; masterJobNumber: string }>; cycle: { id: string }
}
const payment = JSON.parse(readFileSync(path.join(runDir, 'data/stage3-p2-payment-version.json'), 'utf8')) as {
  database: string; cycleId: string; ready: boolean; finalReadback: { paymentRun: { id: string; sequence: number; status: string; frozen: boolean }; slipCount: number }
}
const readiness = JSON.parse(readFileSync(path.join(runDir, 'data/stage3-p12-cycle-readiness-after-payment.json'), 'utf8')) as {
  database: string; cycleId: string; readiness: { readinessText?: string; assembleEnabled?: boolean }
}
if (world.people.length !== 41 || payment.database !== config.expectedDb || payment.cycleId !== world.cycle.id || payment.ready !== true
  || payment.finalReadback.paymentRun.status !== 'frozen' || payment.finalReadback.paymentRun.frozen !== true || payment.finalReadback.slipCount !== 85
  || readiness.database !== config.expectedDb || readiness.cycleId !== world.cycle.id || readiness.readiness.assembleEnabled !== true) {
  throw new HarnessError('CONFIGURATION', `P-12 requires a frozen payment version with 85 slips and an enabled assemble control: ${JSON.stringify({
    people: world.people.length, payment: payment.finalReadback, ready: payment.ready, readiness: readiness.readiness,
  })}.`)
}
const cycleId = world.cycle.id.replaceAll("'", "''")
const beforeRaw = readonlyQuery(`
  SELECT json_build_object('database',current_database(),
    'paymentRun',(SELECT json_build_object('id',id,'sequence',sequence,'versionKind',version_kind,'status',status,'frozen',frozen)
      FROM payroll_run WHERE id='${payment.finalReadback.paymentRun.id.replaceAll("'", "''")}'),
    'paymentSlips',(SELECT count(*)::int FROM payslip WHERE payroll_run_id='${payment.finalReadback.paymentRun.id.replaceAll("'", "''")}'),
    'settlements',(SELECT count(*)::int FROM settlement WHERE pay_cycle_id='${cycleId}'))::text
`, { name: 'stage3-shut0405-p12-before-settlement', config })
const before = JSON.parse(beforeRaw.result.trim()) as { database: string; paymentRun: { status: string; frozen: boolean } | null; paymentSlips: number; settlements: number }
if (before.database !== config.expectedDb || before.paymentRun?.status !== 'frozen' || before.paymentRun.frozen !== true
  || before.paymentSlips !== 85 || before.settlements !== 0) {
  throw new HarnessError('DATABASE', `P-12 one-shot settlement refused: expected frozen 85-slip payment and no cycle settlements: ${JSON.stringify(before)}.`)
}

const bridgeAliases = ['S113','S273','S292']
const orderedPeople = [...world.people.filter(person => bridgeAliases.includes(person.alias)),
  ...world.people.filter(person => !bridgeAliases.includes(person.alias))]
const start = { database: config.expectedDb, cycleId: world.cycle.id, paymentRunId: payment.finalReadback.paymentRun.id,
  actor: 'QA-SHUT0405-PAYROLL', intendedPeople: world.people.length, callsAllowedPerPerson: 1,
  bridgeAliases, startedAt: new Date().toISOString(), state: 'attempting' }
mkdirSync(path.dirname(markerPath), { recursive: true, mode: 0o700 })
writeFileSync(markerPath, `${JSON.stringify(start, null, 2)}\n`, { mode: 0o600 })
const results: Array<Record<string, unknown>> = []
let stopReason: string | null = null
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-SHUT0405-PAYROLL' })
try {
  const page = await loginAs(context, 'QA-SHUT0405-PAYROLL', config)
  for (const person of orderedPeople) {
    try {
      const action = await p12.settlePersonCycle(page, { person: person.masterJobNumber, cycleId: world.cycle.id }, {
        config,
        evidence: results.length < 4 ? 'shot' : 'none',
        evidenceKey: `stage3-p12-shut0405-${person.alias}-settlement`,
      })
      const result = { alias: person.alias, jobNumber: person.masterJobNumber, outcome: 'settled', action }
      results.push(result)
      writeFileSync(outputPath, `${JSON.stringify({ ...start, state: 'in_progress', results, stopReason }, null, 2)}\n`, { mode: 0o600 })
      const value = action as { settlement?: { settlementStatus?: string; paymentInstructionCreated?: boolean } }
      if (value.settlement?.settlementStatus !== 'settled' || value.settlement.paymentInstructionCreated !== true) {
        stopReason = `P-12 returned a non-settled or un-instructed result for ${person.alias}; stopped without retry.`
        break
      }
    } catch (error) {
      const value = error as { name?: unknown; kind?: unknown; status?: unknown; payload?: unknown }
      results.push({ alias: person.alias, jobNumber: person.masterJobNumber, outcome: 'refused_or_failed',
        error: { name: typeof value.name === 'string' ? value.name : 'UnknownError',
          kind: typeof value.kind === 'string' ? value.kind : null,
          status: typeof value.status === 'number' ? value.status : null,
          message: error instanceof Error ? error.message : String(error), payload: value.payload ?? null } })
      stopReason = `P-12 did not complete the one-shot cycle settlement for ${person.alias}; stopped without retry.`
      await page.screenshot({ path: path.join(runDir, `screenshots/stage3-p12-shut0405-${person.alias}-settlement-refusal.png`), fullPage: true }).catch(() => undefined)
      writeFileSync(outputPath, `${JSON.stringify({ ...start, state: 'stopped_on_refusal', results, stopReason }, null, 2)}\n`, { mode: 0o600 })
      break
    }
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const settlementRaw = readonlyQuery(`
  WITH settlement_rows AS (
    SELECT s.id,s.person_id,p.master_job_number AS job_number,substring(p.name_ar FROM 'S[0-9]{3}$') AS alias,
      s.period_ref::text AS period,s.payslip_ids,s.gross::text AS gross,s.deductions::text AS deductions,s.net::text AS net,
      s.net_payable::text AS net_payable,s.status,s.settled_at,pi.id AS payment_instruction_id,pi.channel AS routing,
      pi.status AS payment_status,pi.amount::text AS payment_amount,pi.channel_data
    FROM settlement s JOIN person p ON p.id=s.person_id LEFT JOIN payment_instruction pi ON pi.settlement_id=s.id
    WHERE s.pay_cycle_id='${cycleId}'
  ),
  lines AS (
    SELECT sr.id AS settlement_id,pl.line_type,pl.hour_class,pl.amount,pl.payable,pl.rule_id,pl.settlement_category_id,
      sc.name_ar AS category,pl.quantity_seconds
    FROM settlement_rows sr CROSS JOIN LATERAL unnest(sr.payslip_ids) AS selected(payslip_id)
      JOIN payslip_line pl ON pl.payslip_id=selected.payslip_id
      LEFT JOIN settlement_category sc ON sc.id=pl.settlement_category_id
  ),
  line_totals AS (
    SELECT settlement_id,
      coalesce(sum(abs(amount)) FILTER (WHERE line_type='advance_repayment'),0)::text AS advances_recovered,
      coalesce(sum(abs(amount)) FILTER (WHERE line_type='income_tax'),0)::text AS tax,
      coalesce(sum(abs(amount)) FILTER (WHERE line_type='settlement_component'),0)::text AS settlement_components,
      coalesce(json_agg(json_build_object('lineType',line_type,'hourClass',hour_class,'amount',amount::text,'payable',payable,
        'ruleId',rule_id,'category',category,'quantitySeconds',quantity_seconds) ORDER BY line_type,category),'[]'::json) AS lines
    FROM lines GROUP BY settlement_id
  )
  SELECT json_build_object('database',current_database(),'cycleId','${cycleId}',
    'settlementCount',(SELECT count(*)::int FROM settlement_rows),
    'settledCount',(SELECT count(*)::int FROM settlement_rows WHERE status='settled'),
    'rows',coalesce((SELECT json_agg(json_build_object('settlementId',sr.id,'alias',sr.alias,'jobNumber',sr.job_number,'period',btrim(sr.period),
      'payslipIds',sr.payslip_ids,'gross',sr.gross,'deductions',sr.deductions,'net',sr.net,'netPayable',sr.net_payable,'status',sr.status,
      'settledAt',sr.settled_at,'paymentInstructionId',sr.payment_instruction_id,'routing',sr.routing,'paymentStatus',sr.payment_status,
      'paymentAmount',sr.payment_amount,'channelData',sr.channel_data,'advancesRecovered',lt.advances_recovered,'tax',lt.tax,
      'settlementComponents',lt.settlement_components,'lines',coalesce(lt.lines,'[]'::json)) ORDER BY sr.job_number) FROM settlement_rows sr
      LEFT JOIN line_totals lt ON lt.settlement_id=sr.id),'[]'::json))::text
`, { name: 'stage3-shut0405-p12-settlement-readback', config })
const settlementReadback = JSON.parse(settlementRaw.result.trim()) as {
  database: string; cycleId: string; settlementCount: number; settledCount: number; rows: Array<Record<string, any>>
}
const completedCount = results.filter(result => result.outcome === 'settled'
  && (result.action as { settlement?: { settlementStatus?: string; paymentInstructionCreated?: boolean } }).settlement?.settlementStatus === 'settled'
  && (result.action as { settlement?: { settlementStatus?: string; paymentInstructionCreated?: boolean } }).settlement?.paymentInstructionCreated === true).length
const finalState = stopReason ? 'stopped' : 'completed'
const final = { ...start, state: finalState, results, completedCount, attemptedCount: results.length, stopReason,
  settlementReadback, settlementSqlEvidence: settlementRaw.path, finishedAt: new Date().toISOString() }
writeFileSync(outputPath, `${JSON.stringify(final, null, 2)}\n`, { mode: 0o600 })
writeFileSync(markerPath, `${JSON.stringify({ ...start, state: finalState, completedCount, attemptedCount: results.length,
  stopReason, settlementCount: settlementReadback.settlementCount, settledCount: settlementReadback.settledCount,
  finishedAt: final.finishedAt }, null, 2)}\n`, { mode: 0o600 })
mkdirSync(path.join(runDir, 'system'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'system/settlements.json'), `${JSON.stringify(final, null, 2)}\n`, { mode: 0o600 })
const totals = settlementReadback.rows.reduce((sum, row) => ({ gross: sum.gross + Number(row.gross), advances: sum.advances + Number(row.advancesRecovered ?? 0),
  tax: sum.tax + Number(row.tax ?? 0), components: sum.components + Number(row.settlementComponents ?? 0), net: sum.net + Number(row.net),
  netPayable: sum.netPayable + Number(row.netPayable ?? 0), instructions: sum.instructions + (row.paymentInstructionId ? 1 : 0) }),
  { gross: 0, advances: 0, tax: 0, components: 0, net: 0, netPayable: 0, instructions: 0 })
process.stdout.write(`${JSON.stringify({ database: final.database, state: final.state, stopReason, completedCount, attemptedCount: results.length,
  settlementCount: settlementReadback.settlementCount, settledCount: settlementReadback.settledCount, totals,
  bridgeRows: settlementReadback.rows.filter(row => bridgeAliases.includes(row.alias)), settlementSqlEvidence: settlementRaw.path })}\n`)
