import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import * as a7 from '../../../../../../../tools/e2e/actions/a7.js'
import * as e9 from '../../../../../../../tools/e2e/actions/e9.js'
import * as p5 from '../../../../../../../tools/e2e/actions/p5.js'
import * as t2 from '../../../../../../../tools/e2e/actions/t2.js'
import * as t16 from '../../../../../../../tools/e2e/actions/t16.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_tadamon_202607' || config.apiPort !== 3570 || config.appPort !== 4743) {
  throw new Error('Tadamon world-action smoke requires the guarded working DB and ports 3570/4743.')
}
const reference = JSON.parse(readFileSync(path.join(config.runDir, '../../reference/employees.json'), 'utf8')) as {
  employees: Array<{ alias: string; name: { value: string } }>
}
const person = reference.employees.find((entry) => entry.alias === 'T01')
if (!person?.name.value) throw new Error('Reference person T01 is missing from the Tadamon employee map.')

const browser = await launchBrowser(config)
const results: Record<string, unknown> = {}
async function actor<T>(userId: string, run: (page: Awaited<ReturnType<typeof loginAs>>) => Promise<T>): Promise<T> {
  const context = await createContext(browser, { config, userId })
  try {
    return await run(await loginAs(context, userId, config))
  } finally {
    await closeContext(context)
  }
}

try {
  results['a7-read'] = await actor('U-133', async (page) => {
    const read = await a7.readTypes(page, {}, { config })
    return { typeRows: read.types.length }
  })
  results['e9-read'] = await actor('U-133', async (page) => {
    const read = await e9.readWorkbench(page, {}, { config })
    return { hasBatchPicker: read.hasBatchPicker, planRows: read.planRows, canOpenBatch: read.canOpenBatch }
  })
  results['p5-read'] = await actor('U-133', async (page) => {
    const summary = await p5.readSummary(page, { asOf: '2026-07-31' }, { config })
    const requests = await p5.readRequests(page, { asOf: '2026-07-31' }, { config })
    return { ...summary, requestStatuses: requests.map((request) => request.status) }
  })
  results['e4-map-scope'] = { result: 'N/A', reason: 'The E-4 scope-inspection action requires an open badge sighting; Tadamon has none after all 35 observed badge aliases were mapped.' }
  const cell = await actor('U-121', async (page) => t2.readDailySheetGridCell(page, {
    date: '2026-07-01', site: 'تضامن', department: 'تضامن', worker: person.name.value,
  }, { config }))
  results['t2-grid-cell'] = { date: cell.date, recordPresent: cell.recordPresent, hours: cell.hours, locked: cell.locked, segmentCount: cell.segmentCount }
  results['t2-readiness'] = await actor('U-121', async (page) => {
    try {
      const readiness = await t2.readDailySheetReadiness(page, {
        date: '2026-07-01', site: 'تضامن', department: 'تضامن',
      }, { config })
      return { ready: readiness.ready, blockerCount: readiness.blockers.length, signControlPresent: readiness.signControlPresent, signDisabled: readiness.signDisabled, signReason: readiness.signReason }
    } catch (error) {
      const dom = await page.locator('main button').evaluateAll((buttons) => buttons.map((button) => ({
        text: (button.textContent ?? '').replace(/\s+/g, ' ').trim(),
        testId: button.getAttribute('data-testid'),
        disabled: (button as HTMLButtonElement).disabled,
        title: button.getAttribute('title'),
      })))
      const renderedText = (await page.locator('main').innerText()).replace(/\s+/g, ' ').trim()
      await page.screenshot({ path: path.join(config.runDir, 'screenshots/stage1-t2-readiness-after-final.png'), fullPage: true })
      return { result: 'ERROR', error: error instanceof Error ? error.message : String(error), dom, renderedText }
    }
  })
  if (cell.locked && cell.recordPresent && cell.segmentCount > 0) {
    results['t2-immutable'] = await actor('U-140', async (page) => {
      const result = await t2.assertDailySheetImmutable(page, {
        date: '2026-07-01', site: 'تضامن', department: 'تضامن', worker: person.name.value,
      }, { config })
      return { date: result.date, locked: result.locked, status: result.status, code: result.code }
    })
    results['t2-manual-immutable'] = await actor('U-140', async (page) => {
      const result = await t2.assertManualAttendanceImmutable(page, {
        date: '2026-07-01', site: 'تضامن', department: 'تضامن', worker: person.name.value,
      }, { config })
      return { date: result.date, status: result.status, code: result.code }
    })
  } else {
    results['t2-immutable'] = { result: 'N/A', reason: 'T01 July 1 grid cell was not a locked recorded cell; refusal probe was not sent.' }
    results['t2-manual-immutable'] = { result: 'N/A', reason: 'T01 July 1 grid cell was not a locked recorded cell; refusal probe was not sent.' }
  }
  results['t16-inbox-read'] = await actor('U-112', async (page) => {
    const inbox = await t16.readInbox(page, { from: '2026-07-01', to: '2026-07-31' }, { config })
    return { returnedCount: inbox.returnedCount, pendingCount: inbox.pendingCount, emptyStatesExcluded: true }
  })
} finally {
  await browser.close()
}

const output = {
  database: config.expectedDb,
  period: '2026-07',
  method: 'shared @tajwal/e2e/actions invoked with Tadamon-owned people/site data; stock fix-retest smoke uses Phosphate-pinned fixture paths',
  results,
}
const outPath = path.join(config.runDir, 'data/stage1-tadamon-world-action-smokes.json')
mkdirSync(path.dirname(outPath), { recursive: true, mode: 0o700 })
writeFileSync(outPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(output)}\n`)
