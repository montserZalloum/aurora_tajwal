import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { closeContext, createContext, gotoScreen, launchBrowser, loadConfig, loginAs, step } from '../../index.js'

const RUN_DIR = '/Users/montaser/projects/corex-customers/tajwal-p8-work/runs/t18-walk/r2'
const ROOT = '/Users/montaser/projects/corex-customers/tajwal-p8-work/wt-t18walk'
const config = loadConfig({ HOME: process.env.HOME, PATH: process.env.PATH, TAJWAL_E2E_WORKTREE: ROOT, TAJWAL_E2E_API_PORT: '3001', TAJWAL_E2E_APP_PORT: '5174', TAJWAL_E2E_EXPECTED_DB: 'tajwal_qa_t18walk', TAJWAL_E2E_RUN_DIR: RUN_DIR })

async function main() {
  await mkdir(join(RUN_DIR, 'evidence'), { recursive: true, mode: 0o700 })
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: 'U-104' })
  try {
    const page = await context.newPage()
    page.setDefaultTimeout(10_000)
    await loginAs(context, 'U-104', config)
    const result = await step(page, {
      name: 'P8-T18 item 6 RP-4 person report-read timeline', actor: 'U-104 payroll accountant', screen: 'RP-4',
      action: 'Choose BR-12 employee 80000 and turn on show reads in the person timeline.',
      expected: 'The read event from item 1’s report run appears when reads are shown.',
    }, async () => {
      await gotoScreen(page, 'RP-4', {}, { config })
      await page.getByTestId('rp4-kind-person').click()
      await page.getByTestId('rp4-search').fill('80000')
      const instance = page.getByTestId('rp4-instance-row').filter({ hasText: '80000' }).first()
      await instance.waitFor({ state: 'visible', timeout: 20_000 })
      const instanceLabel = await instance.innerText()
      const personId = await instance.getAttribute('data-row-key')
      await instance.click()
      const includeReads = page.getByTestId('rp4-include-reads')
      if (!(await includeReads.isChecked())) await includeReads.check()
      await page.waitForTimeout(500)
      const timeline = await page.evaluate(async (id) => {
        if (!id) return { status: 0, body: null }
        const r = await fetch(`/api/audit?entity_type=person&entity_id=${encodeURIComponent(id)}&include_reads=true&page=1&limit=200`, { credentials: 'include' })
        return { status: r.status, body: await r.json().catch(() => null) }
      }, personId)
      const events = await page.getByTestId('rp4-event-row').allInnerTexts()
      const text = await page.locator('body').innerText()
      await page.screenshot({ path: join(RUN_DIR, 'screenshots', 'item-6-rp4-person-show-reads.png'), fullPage: true })
      await writeFile(join(RUN_DIR, 'evidence', 'item-6-rp4-person-show-reads.txt'), `${text}\n\nTimeline events:\n${events.join('\n')}`, { mode: 0o600 })
      return { instanceLabel, timeline, eventCount: events.length, events, hasReadEvent: events.some((event) => /قراءة|read/i.test(event)), screenText: text }
    }, config)
    await writeFile(join(RUN_DIR, 'evidence', 'walk-rp4-person-reads.json'), JSON.stringify(result, null, 2), { mode: 0o600 })
    console.log(JSON.stringify(result, null, 2))
  } finally {
    await closeContext(context)
    await browser.close()
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? `${error.name}: ${error.message}` : String(error))
  process.exitCode = 1
})
