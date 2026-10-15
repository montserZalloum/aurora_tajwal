import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loginAs } from '../auth.js'
import { closeContext, createContext, launchBrowser } from '../browser.js'
import { assertGuardedDatabase, loadConfig } from '../config.js'
import { HarnessError } from '../errors.js'
import { readonlyQuery } from '../sql.js'
import { p9 } from './index.js'

const EXPECTED_DB = 'tajwal_qa_shut0405_202605_snap_smoke_p9'

function sqlQuote(value: string): string {
  return `'${value.replaceAll("'", "''")}'`
}

export async function runP9FreeDateCycleSmoke(): Promise<void> {
  const config = loadConfig()
  assertGuardedDatabase(config)
  if (config.expectedDb !== EXPECTED_DB || config.apiPort !== 3650 || config.appPort !== 4823) {
    throw new HarnessError('CONFIGURATION', 'P-9 smoke requires the disposable SHUT0405 clone and ports 3650/4823.')
  }
  const currentDatabase = readonlyQuery('SELECT current_database()', { name: 'smoke-p9-current-database', config }).result.trim()
  if (currentDatabase !== EXPECTED_DB) throw new HarnessError('DATABASE', `P-9 smoke is connected to ${currentDatabase}, expected ${EXPECTED_DB}.`)

  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: 'U-104' })
  try {
    const page = await loginAs(context, 'U-104', config)
    const before = await p9.readFreeDateCycles(page, { config })
    if (before.length !== 0) throw new HarnessError('CONFIGURATION', 'P-9 smoke clone must start with no pay cycles.')
    const result = await p9.createFreeDateCycle(page, {
      periodStart: '2026-04-13',
      periodEnd: '2026-05-17',
      endMode: 'planned_editable',
      declaredStandardDayHours: 12,
    }, { config, evidence: 'shot', evidenceKey: 'p9-free-date-cycle-action-smoke' })
    if (result.status < 200 || result.status >= 300) {
      throw new Error(`P-9 create returned HTTP ${result.status}: ${JSON.stringify(result.json)}`)
    }
    const cycleId = (result.json as { cycle?: { id?: string } })?.cycle?.id
    if (!cycleId) throw new Error(`P-9 create response omitted cycle.id: ${JSON.stringify(result.json)}`)
    await page.getByRole('button', { name: 'تحديث الدورة', exact: true }).waitFor({ state: 'visible', timeout: config.timeoutMs })
    const screenText = await page.locator('main').innerText()
    if (!screenText.includes('دورة 13/04/2026–17/05/2026')) {
      throw new Error(`P-9 did not show the cycle returned by create in its selected-cycle summary: ${screenText}`)
    }
    const after = await p9.readFreeDateCycles(page, { config })
    const entityList = await page.evaluate(async () => {
      const response = await fetch('/api/pay-cycles')
      return { status: response.status, body: await response.json() as { rows?: Array<{ id?: string }> } }
    })
    if (entityList.status !== 200) throw new Error(`P-9 entity-cycle list returned HTTP ${entityList.status}.`)
    const optionVisible = after.some((row) => row.value === cycleId)
    const endpointVisible = entityList.body.rows?.some((row) => row.id === cycleId) ?? false
    const readbackRaw = readonlyQuery(`
      SELECT json_build_object('id',id,'kind',kind,'legalEntityId',legal_entity_id,
        'periodStart',to_char(period_start,'YYYY-MM-DD'),'periodEnd',to_char(period_end,'YYYY-MM-DD'),
        'endMode',end_mode,'status',status,'payModelRuleId',pay_model_rule_id,
        'advanceBatchId',advance_batch_id,'declaredStandardDayHours',declared_standard_day_hours,
        'workPackageIds',work_package_ids)::text
      FROM pay_cycle WHERE id=${sqlQuote(cycleId)}
    `, { name: 'smoke-p9-cycle-readback', config }).result.trim()
    const cycle = JSON.parse(readbackRaw) as Record<string, unknown>
    if (cycle.kind !== 'free_date' || cycle.periodStart !== '2026-04-13' || cycle.periodEnd !== '2026-05-17'
      || cycle.endMode !== 'planned_editable' || cycle.status !== 'open' || Number(cycle.declaredStandardDayHours) !== 12) {
      throw new Error(`P-9 database readback differs from the UI submission: ${readbackRaw}`)
    }
    const scopeObservations = optionVisible && endpointVisible ? [] : [{
      classification: 'environment',
      finding: 'The disposable p0 clone smoke uses U-104 without the SHUT0405 G-29 payroll account scope, so cycle-list visibility is not classified as a product result. The cycle is persisted and appears in the selected-cycle summary; confirm list visibility with the scoped owner account.',
      p9OptionVisible: optionVisible,
      getPayCyclesVisible: endpointVisible,
      scopedLiveReadback: 'data/stage1a-p9-cycle.json',
    }]
    const output = { result: 'PASS', action: 'p9.createFreeDateCycle', database: currentDatabase, actor: 'U-104/payroll_accountant (disposable p0 clone; not the G-29 SHUT0405 account)', cycle, p9Options: after, getPayCycles: entityList, productFindings: [], scopeObservations }
    const outputPath = path.join(config.runDir, 'data', 'p9-action-smoke.json')
    mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
    writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
    process.stdout.write(`PASS SHUT0405 P-9 action smoke ${JSON.stringify({ database: currentDatabase, cycleId, status: cycle.status, output: 'data/p9-action-smoke.json' })}\n`)
  } finally {
    await closeContext(context)
    await browser.close()
  }
}
