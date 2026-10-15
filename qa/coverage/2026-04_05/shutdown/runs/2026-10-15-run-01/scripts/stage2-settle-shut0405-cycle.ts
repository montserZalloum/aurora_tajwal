import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p12 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_shut0405_202605' || config.apiPort !== 3650 || config.appPort !== 4823) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 cycle settlement requires the guarded working DB and API/app ports 3650/4823.')
}
const runDir = config.runDir
const markerPath = path.join(runDir, 'data/stage2-shut0405-p12-settlement-marker.json')
const outputPath = path.join(runDir, 'data/stage2-shut0405-p12-settlements-ui.json')
if (existsSync(markerPath) || existsSync(outputPath)) throw new HarnessError('CONFIGURATION', 'SHUT0405 P-12 one-shot guard refused: settlement marker or output already exists.')
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  people: Array<{ alias: string; personId: string; masterJobNumber: string }>; cycle: { id: string }
}
const payslips = JSON.parse(readFileSync(path.join(runDir, 'system/payslips.json'), 'utf8')) as {
  database: string; sequence: number; haltedPayslips: unknown[]; slipCount: number; run: { status: string; sequence: number; id: string } | null
}
if (world.people.length !== 41 || payslips.database !== config.expectedDb || payslips.sequence !== 2
  || payslips.run?.sequence !== 2 || payslips.run.status !== 'completed' || payslips.haltedPayslips.length
  || payslips.slipCount !== 73) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 P-12 requires all 41 participants and a completed, unhalted sequence-2 cycle readback.')
}
const cycleId = world.cycle.id
const results: Array<Record<string, unknown>> = []
const startRecord = { database: config.expectedDb, cycleId, runId: payslips.run.id, actor: 'QA-SHUT0405-PAYROLL',
  intendedPeople: world.people.length, callsAllowedPerPerson: 1, startedAt: new Date().toISOString(), state: 'attempting' }
mkdirSync(path.dirname(markerPath), { recursive: true, mode: 0o700 })
writeFileSync(markerPath, `${JSON.stringify(startRecord, null, 2)}\n`, { mode: 0o600 })

let stopReason: string | null = null
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-SHUT0405-PAYROLL' })
try {
  const page = await loginAs(context, 'QA-SHUT0405-PAYROLL', config)
  for (const person of world.people) {
    const alias = person.alias
    try {
      const action = await p12.settlePersonCycle(page, { person: person.masterJobNumber, cycleId }, {
        config,
        evidence: results.length === 0 ? 'shot' : 'none',
        evidenceKey: `stage2-p12-shut0405-${alias}-settlement`,
      })
      const result = { alias, jobNumber: person.masterJobNumber, outcome: 'settled', action }
      results.push(result)
      writeFileSync(outputPath, `${JSON.stringify({ ...startRecord, state: 'in_progress', results, stopReason }, null, 2)}\n`, { mode: 0o600 })
      if (action.settlement.settlementStatus !== 'settled' || !action.settlement.paymentInstructionCreated) {
        stopReason = `P-12 returned non-settled state for ${alias}: ${JSON.stringify(action.settlement)}.`
        break
      }
    } catch (error) {
      const value = error as { name?: unknown; kind?: unknown; status?: unknown; payload?: unknown }
      const result = { alias, jobNumber: person.masterJobNumber, outcome: 'refused_or_failed',
        error: { name: typeof value.name === 'string' ? value.name : 'UnknownError',
          kind: typeof value.kind === 'string' ? value.kind : null,
          status: typeof value.status === 'number' ? value.status : null,
          message: error instanceof Error ? error.message : String(error),
          payload: value.payload ?? null } }
      results.push(result)
      stopReason = `P-12 did not complete the one-shot cycle settlement for ${alias}; stopped without retry.`
      await page.screenshot({ path: path.join(runDir, `screenshots/stage2-p12-shut0405-${alias}-refusal.png`), fullPage: true }).catch(() => undefined)
      writeFileSync(outputPath, `${JSON.stringify({ ...startRecord, state: 'stopped_on_refusal', results, stopReason }, null, 2)}\n`, { mode: 0o600 })
      break
    }
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const completedCount = results.filter(result => result.outcome === 'settled'
  && (result.action as { settlement?: { settlementStatus?: string; paymentInstructionCreated?: boolean } }).settlement?.settlementStatus === 'settled'
  && (result.action as { settlement?: { settlementStatus?: string; paymentInstructionCreated?: boolean } }).settlement?.paymentInstructionCreated === true).length
const final = { ...startRecord, state: stopReason ? 'stopped' : 'completed', completedCount, attemptedCount: results.length,
  results, stopReason, finishedAt: new Date().toISOString() }
writeFileSync(outputPath, `${JSON.stringify(final, null, 2)}\n`, { mode: 0o600 })
writeFileSync(markerPath, `${JSON.stringify({ ...startRecord, state: final.state, completedCount, attemptedCount: results.length,
  stopReason, finishedAt: final.finishedAt }, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: final.database, cycleId, intendedPeople: 41,
  completedCount, attemptedCount: results.length, stopReason, outputPath })}\n`)
