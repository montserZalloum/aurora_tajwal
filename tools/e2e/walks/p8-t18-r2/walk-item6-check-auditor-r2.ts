import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { closeContext, createContext, gotoScreen, launchBrowser, loadConfig, loginAs, step } from '../../index.js'

const RUN_DIR = '/Users/montaser/projects/corex-customers/tajwal-p8-work/runs/t18-walk/r2'
const ROOT = '/Users/montaser/projects/corex-customers/tajwal-p8-work/wt-t18walk'
const config = loadConfig({ HOME: process.env.HOME, PATH: process.env.PATH, TAJWAL_E2E_WORKTREE: ROOT, TAJWAL_E2E_API_PORT: '3001', TAJWAL_E2E_APP_PORT: '5174', TAJWAL_E2E_EXPECTED_DB: 'tajwal_qa_t18walk', TAJWAL_E2E_RUN_DIR: RUN_DIR, TAJWAL_E2E_TIMEOUT_MS: '30000' })

async function main() {
  await mkdir(join(RUN_DIR, 'evidence'), { recursive: true, mode: 0o700 })
  const item2 = JSON.parse(await readFile(join(RUN_DIR, 'evidence', 'walk-item2-r2.json'), 'utf8')) as { runId?: string; run?: { run?: { body?: { requested_by?: string } } } }
  const runId = item2.runId
  const actorId = item2.run?.run?.body?.requested_by
  if (!runId || !actorId) throw new Error('Item 2 run ID or actor is missing from saved evidence.')
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: 'U-152' })
  try {
    const page = await context.newPage()
    page.setDefaultTimeout(10_000)
    await loginAs(context, 'U-152', config)
    const result = await step(page, {
      name: 'P8-T18 item 6 check RP-4 actor filter as seeded internal auditor', actor: 'U-152 internal auditor', screen: 'RP-4',
      action: 'Open RP-4 as the seeded internal auditor and inspect whether the actor directory lookup and payroll-accountant filter are available.',
      expected: 'The auditor can choose the payroll accountant as the event actor.',
    }, async () => {
      await gotoScreen(page, 'RP-4', {}, { config })
      await page.waitForTimeout(1000)
      const actorSelect = page.locator('select[aria-label="الفاعل"]')
      await actorSelect.selectOption({ label: 'محاسب رواتب موقع المرحلة الثامنة' })
      await page.locator('select[aria-label="نوع الإجراء"]').selectOption('read')
      const showReads = page.getByTestId('rp4-include-reads')
      if (!(await showReads.isChecked())) await showReads.check()
      await page.waitForTimeout(600)
      const lookup = await page.evaluate(async () => {
        const response = await fetch('/api/users?page=1&limit=500', { credentials: 'include' })
        return { status: response.status, body: await response.json().catch(() => null) }
      })
      const reportRunRead = await page.evaluate(async ({ runId, actorId }) => {
        const query = new URLSearchParams({ entity_type: 'report_run', entity_id: runId, actor_id: actorId, action: 'read', include_reads: 'true', page: '1', limit: '200' })
        const response = await fetch(`/api/audit?${query.toString()}`, { credentials: 'include' })
        return { status: response.status, body: await response.json().catch(() => null) }
      }, { runId, actorId })
      const available = (await actorSelect.count()) > 0
      const actorOptions = available ? await actorSelect.locator('option').allInnerTexts() : []
      const uiRows = await page.getByTestId('rp4-event-row').allInnerTexts()
      const kinds = await page.locator('button[data-testid^="rp4-kind-"]').evaluateAll((buttons) => buttons.map((button) => button.getAttribute('data-testid')))
      await page.screenshot({ path: join(RUN_DIR, 'screenshots', 'item-6-rp4-auditor-actor-filter.png'), fullPage: true })
      return { lookup: { status: lookup.status }, actorFilterAvailable: available, actorOptions,
        actorSelected: await actorSelect.inputValue(), action: await page.locator('select[aria-label="نوع الإجراء"]').inputValue(), showReads: await showReads.isChecked(),
        reportRunRead: { status: reportRunRead.status, total_row_count: (reportRunRead.body as { total_row_count?: number })?.total_row_count,
          rows: (reportRunRead.body as { rows?: Array<Record<string, unknown>> })?.rows?.map((event) => ({ id: event.id, entity_type: event.entity_type, entity_id: event.entity_id, actor_id: event.actor_id, action: event.action })) },
        uiRows, reportRunVisibleInRP4: uiRows.some((row) => row.includes(runId)), availableKinds: kinds, screenText: await page.locator('body').innerText() }
    }, config)
    await writeFile(join(RUN_DIR, 'evidence', 'item-6-rp4-auditor-actor-filter.json'), JSON.stringify(result, null, 2), { mode: 0o600 })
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
