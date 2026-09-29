import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { closeContext, createContext, gotoScreen, launchBrowser, loadConfig, loginAs, step } from '../../index.js'

const RUN_DIR = '/Users/montaser/projects/corex-customers/tajwal-p8-work/runs/t18-walk/r3'
const ROOT = resolve(import.meta.dirname, '../../../..')
const TEMPLATE_NAME = 'تقرير رواتب الجولة الثانية دون مرشح'
const SCHEDULE_ID = '01M3PFBJ27GGD1NY17P8EMMXCQ'
const RECIPIENTS = [
  { id: 'U-133', name: 'ريم الشوابكة' },
  { id: 'U-152', name: 'عبدالله الطراونة' },
]

function config() {
  return loadConfig({ HOME: process.env.HOME, PATH: process.env.PATH, SEED_DEFAULT_PASSWORD: process.env.SEED_DEFAULT_PASSWORD,
    TAJWAL_E2E_WORKTREE: ROOT, TAJWAL_E2E_API_PORT: '3001', TAJWAL_E2E_APP_PORT: '5174',
    TAJWAL_E2E_EXPECTED_DB: 'tajwal_qa_p8gate', TAJWAL_E2E_RUN_DIR: RUN_DIR, TAJWAL_E2E_TIMEOUT_MS: '30000' })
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
  const result: Record<string, unknown> = {}
  let scheduledRunForNotifications: Record<string, unknown> | undefined
  try {
    const creator = await createContext(browser, { config: cfg, userId: 'U-104' })
    try {
      const page = await creator.newPage()
      await loginAs(creator, 'U-104', cfg)
      const began = Date.now()
      let scheduledRun: Record<string, unknown> | undefined
      let historyPayload: unknown
      for (let attempt = 0; attempt < 60; attempt += 1) {
        const read = await readApi(page, '/api/report-runs?size=50')
        const rows = (read.body as { rows?: Array<Record<string, unknown>> }).rows ?? []
        scheduledRun = rows.find((row) => row.schedule_id === SCHEDULE_ID && row.trigger === 'scheduled')
        historyPayload = read.body
        if (scheduledRun) break
        await page.waitForTimeout(1000)
      }
      result.sweepWaitMs = Date.now() - began
      result.scheduledRun = scheduledRun ?? null
      scheduledRunForNotifications = scheduledRun
      result.historyPayload = historyPayload
      if (scheduledRun) {
        result.item4History = await step(page, {
          name: 'P8-T18 item 4 RP-2 scheduled run history', actor: 'U-104 payroll accountant', screen: 'RP-2',
          action: 'Open the report history after the due weekly schedule is swept.',
          expected: 'The schedule run appears in history with the Arabic trigger «مجدول».',
        }, async () => {
          await gotoScreen(page, 'RP-2', {}, { config: cfg })
          const history = await page.getByTestId('rp2-history').innerText()
          const matchingRows = await page.getByTestId('rp2-history').locator('tbody tr').allInnerTexts()
          const matching = matchingRows.filter((row) => row.includes(TEMPLATE_NAME) && row.includes('مجدول'))
          await page.screenshot({ path: join(RUN_DIR, 'screenshots', 'item-4-rp2-scheduled-history-r3.png'), fullPage: true })
          await writeFile(join(RUN_DIR, 'evidence', 'item-4-rp2-scheduled-history-r3.txt'), `${history}\n\nMatching scheduled rows:\n${matching.join('\n')}\n`, { mode: 0o600 })
          return { matchingScheduledRows: matching, history, run: scheduledRun }
        }, cfg)
      } else {
        result.item4History = { error: 'No scheduled run appeared within 60 seconds of the psql hook.' }
      }
    } finally { await closeContext(creator) }

    const notificationResults: Record<string, unknown> = {}
    for (const recipient of RECIPIENTS) {
      const context = await createContext(browser, { config: cfg, userId: recipient.id })
      try {
        const page = await context.newPage()
        await loginAs(context, recipient.id, cfg)
        notificationResults[recipient.id] = await step(page, {
          name: `P8-T18 item 4 N-1 scheduled report notification for ${recipient.id}`, actor: `${recipient.name} schedule recipient`, screen: 'N-1',
          action: `Open N-1 as ${recipient.name} and inspect the notification for the scheduled payroll report.`,
          expected: 'The recipient has one in-app notification for the scheduled report run.',
        }, async () => {
          await gotoScreen(page, 'N-1', {}, { config: cfg })
          const rows = await page.getByTestId('n1-notification-row').allInnerTexts().catch(() => [])
          const matching = rows.filter((row) => row.includes(TEMPLATE_NAME))
          const notificationRead = await readApi(page, '/api/notifications?limit=50')
          const notificationRows = (notificationRead.body as { rows?: Array<Record<string, unknown>> }).rows ?? []
          const firedAt = String(scheduledRunForNotifications?.queued_at ?? '')
          const newReportNotifications = notificationRows.filter((row) => row.kind === 'report_ready'
            && String(row.created_at ?? '') >= firedAt
            && (String(row.title_ar ?? '').includes(TEMPLATE_NAME) || String(row.body_ar ?? '').includes(TEMPLATE_NAME)
              || String(row.link ?? '').includes(String(scheduledRunForNotifications?.id ?? ''))))
          const renderedForThisRun = matching.filter((row) => !/\d{2}\/\d{2}\/\d{4}/.test(row) || row.includes(String(scheduledRunForNotifications?.id ?? '')))
          const notificationCopy = newReportNotifications.map((row) => `${String(row.title_ar ?? '')} ${String(row.body_ar ?? '')}`).join('\n')
          const containsRawTemplateKey = /rpt_[A-Za-z0-9_]+/.test(notificationCopy)
          const containsSpecRef = notificationCopy.includes('§4.11')
          const body = await page.locator('body').innerText()
          await page.screenshot({ path: join(RUN_DIR, 'screenshots', `item-4-n1-${recipient.id}.png`), fullPage: true })
          await writeFile(join(RUN_DIR, 'evidence', `item-4-n1-${recipient.id}.txt`), `${body}\n\nMatching notification rows (${matching.length}):\n${matching.join('\n')}\n`, { mode: 0o600 })
          return { recipient, notificationRows: rows, matchingCount: matching.length, matching, newReportNotifications, renderedForThisRun,
            newNotificationCount: newReportNotifications.length, containsRawTemplateKey, containsSpecRef, notificationReadStatus: notificationRead.status, body }
        }, cfg)
      } finally { await closeContext(context) }
    }
    result.notifications = notificationResults
    await writeFile(join(RUN_DIR, 'evidence', 'item-4-schedule-firing-r3.json'), JSON.stringify(result, null, 2), { mode: 0o600 })
    console.log(JSON.stringify(result, null, 2))
  } finally { await browser.close() }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? `${error.name}: ${error.message}` : String(error))
  process.exitCode = 1
})
