import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { closeContext, createContext, gotoScreen, launchBrowser, loadConfig, loginAs, step } from '../../index.js'
import { seedId } from '../../../../api/db/seed/ids.js'

const RUN_DIR = '/Users/montaser/projects/corex-customers/tajwal-p8-work/runs/t18-walk/r2'
const ROOT = resolve(import.meta.dirname, '../../../..')
const TEMPLATE_NAME = 'تقرير رواتب الجولة الثانية دون مرشح'
const RECIPIENTS = [seedId('user_account', 'U-133'), seedId('user_account', 'U-152')]

function config() {
  return loadConfig({ HOME: process.env.HOME, PATH: process.env.PATH, SEED_DEFAULT_PASSWORD: process.env.SEED_DEFAULT_PASSWORD,
    TAJWAL_E2E_WORKTREE: ROOT, TAJWAL_E2E_API_PORT: '3001', TAJWAL_E2E_APP_PORT: '5174',
    TAJWAL_E2E_EXPECTED_DB: 'tajwal_qa_t18walk', TAJWAL_E2E_RUN_DIR: RUN_DIR, TAJWAL_E2E_TIMEOUT_MS: '30000' })
}

async function readApi(page: import('playwright-core').Page, path: string) {
  return page.evaluate(async (url) => {
    const response = await fetch(url, { credentials: 'include' })
    return { status: response.status, body: await response.json().catch(() => null) }
  }, path)
}

async function main() {
  await mkdir(join(RUN_DIR, 'evidence'), { recursive: true, mode: 0o700 })
  const cfg = config()
  const browser = await launchBrowser(cfg)
  const context = await createContext(browser, { config: cfg, userId: 'U-104' })
  const result: Record<string, unknown> = {}
  let schedule: Record<string, unknown> = {}
  try {
    const page = await context.newPage()
    await loginAs(context, 'U-104', cfg)
    result.created = await step(page, {
      name: 'P8-T18 item 4 RP-2 create weekly schedule with two eligible recipients', actor: 'U-104 payroll accountant', screen: 'RP-2',
      action: 'Create a weekly schedule for the published August payroll template and select the seeded HR and internal-auditor recipients from the eligibility picker.',
      expected: 'The picker lists both eligible recipients, and the saved schedule belongs to U-104 with two recipients.',
    }, async () => {
      await gotoScreen(page, 'RP-2', {}, { config: cfg })
      await page.getByTestId('rp2-tabs-option-schedules').click()
      await page.getByTestId('rp2-new-schedule').click()
      const templates = await readApi(page, '/api/report-templates?status=published')
      const templateRows = (templates.body as { rows?: Array<{ id: string; name_ar: string }> }).rows ?? []
      const template = templateRows.find((row) => row.name_ar === TEMPLATE_NAME)
      if (!template) throw new Error('Published unfiltered payroll template was not found for scheduling.')
      await page.getByTestId('rp2-schedule-template').selectOption(template.id)
      const eligibleResponse = await readApi(page, `/api/report-schedules/${template.id}/recipients`)
      const eligible = (eligibleResponse.body as { items?: Array<{ user_account_id: string; display_name_ar: string }> }).items ?? []
      const picker = await page.locator('[data-testid^="rp2-schedule-recipient-"]').evaluateAll((nodes) => nodes.map((node) => ({
        testId: node.getAttribute('data-testid'),
        label: node.parentElement?.innerText ?? node.innerText,
      })))
      await writeFile(join(RUN_DIR, 'evidence', 'item-4-schedule-eligible-recipients.json'), JSON.stringify({ status: eligibleResponse.status, eligible, picker, wanted: RECIPIENTS }, null, 2), { mode: 0o600 })
      const selected = RECIPIENTS.map((id) => eligible.find((option) => option.user_account_id === id))
      if (selected.some((option) => !option)) throw new Error(`The picker did not include both U-133 and U-152. Eligible count=${eligible.length}; ids=${eligible.map((item) => item.user_account_id).join(',')}`)
      for (const id of RECIPIENTS) {
        const checkbox = page.getByTestId(`rp2-schedule-recipient-${id}`)
        await checkbox.waitFor({ state: 'visible' })
        await checkbox.check()
      }
      await page.getByTestId('rp2-schedule-cadence').selectOption('weekly')
      const createResponsePromise = page.waitForResponse((response) => response.request().method() === 'POST' && response.url().includes('/report-schedules'))
      await page.getByTestId('rp2-schedule-create').click()
      const createResponse = await createResponsePromise
      if (!createResponse.ok()) throw new Error(`schedule create returned ${createResponse.status()}`)
      schedule = await createResponse.json() as Record<string, unknown>
      if (!schedule.id) throw new Error('The schedule create response did not include its id.')
      await page.getByTestId('rp2-schedules').waitFor({ state: 'visible' })
      const screenText = await page.locator('body').innerText()
      await page.screenshot({ path: join(RUN_DIR, 'screenshots', 'item-4-schedule-created.png'), fullPage: true })
      result.eligible = eligible
      result.schedule = schedule
      result.screenText = screenText
      return { schedule, eligible, selectedRecipients: selected, scheduleRows: await page.getByTestId('rp2-schedules').innerText(), screenText }
    }, cfg)

    const otherContext = await createContext(browser, { config: cfg, userId: 'U-152' })
    try {
      const otherPage = await otherContext.newPage()
      await loginAs(otherContext, 'U-152', cfg)
      result.creatorScope = await step(otherPage, {
        name: 'P8-T18 W2-12 schedule is visible only to its creator', actor: 'U-152 internal auditor', screen: 'RP-2',
        action: 'Read the schedule list as U-152 after U-104 created the weekly schedule.',
        expected: 'The schedule created by U-104 is absent from U-152’s schedule list.',
      }, async () => {
        await gotoScreen(otherPage, 'RP-2', {}, { config: cfg })
        await otherPage.getByTestId('rp2-tabs-option-schedules').click()
        const read = await readApi(otherPage, '/api/report-schedules')
        const rows = (read.body as { rows?: Array<{ id: string; created_by?: string }> }).rows ?? []
        return { status: read.status, visibleIds: rows.map((row) => row.id), createdScheduleVisible: rows.some((row) => row.id === schedule.id) }
      }, cfg)
    } finally { await closeContext(otherContext) }
    await writeFile(join(RUN_DIR, 'evidence', 'item-4-schedule-created.json'), JSON.stringify(result, null, 2), { mode: 0o600 })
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
