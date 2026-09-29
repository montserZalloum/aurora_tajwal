import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { closeContext, createContext, gotoScreen, launchBrowser, loadConfig, loginAs, step } from '../../index.js'
import { drainReportRuns, sweepReportSchedules, whenReportDrainIdle } from '../../../../api/src/surfaces/reporting/index.js'

const RUN_DIR = '/Users/montaser/projects/corex-customers/tajwal-p8-work/runs/t18-walk/r2'
const TEMPLATE_NAME = 'تقرير رواتب T18 — نسخة 3'

function browserConfig() {
  return loadConfig({
    HOME: process.env.HOME, PATH: process.env.PATH,
    TAJWAL_E2E_WORKTREE: process.cwd(), TAJWAL_E2E_API_PORT: '3001', TAJWAL_E2E_APP_PORT: '5174',
    TAJWAL_E2E_EXPECTED_DB: 'tajwal_qa_t18walk', TAJWAL_E2E_RUN_DIR: RUN_DIR, TAJWAL_E2E_TIMEOUT_MS: '30000',
  })
}

async function publishedTemplateId(page: import('playwright-core').Page): Promise<string> {
  return await page.evaluate(async (expectedName) => {
    const response = await fetch('/api/report-templates?status=published', { credentials: 'include' })
    if (!response.ok) throw new Error(`published template read returned ${response.status}`)
    const payload = await response.json() as { rows?: Array<{ id: string; name_ar: string }> }
    return payload.rows?.find((row) => row.name_ar === expectedName)?.id ?? ''
  }, TEMPLATE_NAME)
}

async function capture(page: import('playwright-core').Page, file: string) {
  const text = await page.locator('body').innerText()
  const ids = await page.locator('[data-testid]').evaluateAll((nodes) => nodes.flatMap((node) => {
    const id = node.getAttribute('data-testid')
    return id && (node as HTMLElement).offsetParent !== null ? [id] : []
  }))
  await writeFile(join(RUN_DIR, 'evidence', file), `${text}\n\nVisible test IDs:\n${ids.join('\n')}\n`, { mode: 0o600 })
  return { text, ids }
}

async function main(): Promise<void> {
  await mkdir(join(RUN_DIR, 'evidence'), { recursive: true, mode: 0o700 })
  const config = browserConfig()
  const browser = await launchBrowser(config)
  const outcomes: Record<string, unknown> = {}

  try {
    const supervisor = await createContext(browser, { config, userId: 'U-112' })
    try {
      const page = await supervisor.newPage()
      try {
        outcomes.item3 = await step(page, {
          name: 'P8-T18 item 3 RP-2 JPMC site-scoped supervisor', actor: 'U-112 JPMC site-scoped supervisor', screen: 'RP-2',
          action: 'Run the same published template as the site-scoped supervisor.',
          expected: 'Only rows inside the supervisor’s JPMC scope and the server-computed scoped totals appear.',
        }, async () => {
          await loginAs(supervisor, 'U-112', config)
          await gotoScreen(page, 'RP-2', {}, { config })
          const templateId = await publishedTemplateId(page)
          if (!templateId) throw new Error('The published RP-1 template is not visible to the site-scoped supervisor.')
          await page.getByTestId(`rp2-catalog-${templateId}`).click()
          await page.getByTestId('rp2-period').fill('2026-09')
          await page.getByTestId('rp2-run').click()
          await page.getByTestId('rp2-row-count').waitFor({ state: 'visible', timeout: 60_000 })
          const captured = await capture(page, 'item-3-rp2-supervisor.txt')
          return {
            templateId,
            rowCount: await page.getByTestId('rp2-row-count').innerText(),
            resultRows: await page.getByTestId('rp2-rows').innerText(),
            hasOutOfScopeSite: captured.text.includes('عمّان') || captured.text.includes('NUR'),
            screenText: captured.text,
          }
        }, config)
      } catch (error) {
        outcomes.item3 = { error: error instanceof Error ? error.stack ?? error.message : String(error) }
      }
    } finally { await closeContext(supervisor) }

    const accountant = await createContext(browser, { config, userId: 'U-104' })
    let schedule: Record<string, unknown> = {}
    try {
      const page = await accountant.newPage()
      try {
        outcomes.item4Create = await step(page, {
          name: 'P8-T18 item 4 create weekly RP-2 schedule', actor: 'U-104 payroll accountant', screen: 'RP-2',
          action: 'Create a weekly schedule for the published report and select U-133 and U-152 as recipients.',
          expected: 'The schedule is weekly, belongs to its creator, and stores exactly two authorized recipients.',
        }, async () => {
          await loginAs(accountant, 'U-104', config)
          await gotoScreen(page, 'RP-2', {}, { config })
          const templateId = await publishedTemplateId(page)
          if (!templateId) throw new Error('The published RP-1 template was not available for scheduling.')
          await page.getByTestId('rp2-tabs-option-schedules').click()
          await page.getByTestId('rp2-new-schedule').click()
          await page.getByTestId('rp2-schedule-template').selectOption(templateId)
          await page.getByTestId('rp2-schedule-cadence').selectOption('weekly')
          const users = await page.evaluate(async () => {
            const response = await fetch('/api/users?realm=staff&status=active&limit=200', { credentials: 'include' })
            if (!response.ok) throw new Error(`user directory read returned ${response.status}`)
            return await response.json() as { rows?: Array<{ id: string; login: string; display_name: string }> }
          })
          const recipients = ['U-133', 'U-152'].map((login) => users.rows?.find((user) => user.login === login)).filter(Boolean)
          if (recipients.length !== 2) throw new Error(`Required active recipients were not listed: ${recipients.map((user) => user?.login).join(',')}`)
          for (const recipient of recipients) await page.getByTestId(`rp2-schedule-recipient-${recipient!.id}`).check()
          const scheduleCreate = page.waitForResponse((response) => response.request().method() === 'POST' && response.url().includes('/report-schedules'))
          await page.getByTestId('rp2-schedule-create').click()
          const createdResponse = await scheduleCreate
          if (!createdResponse.ok()) throw new Error(`Schedule create returned ${createdResponse.status()}`)
          await page.getByTestId('rp2-schedules').waitFor({ state: 'visible' })
          const created = await createdResponse.json() as Record<string, unknown>
          schedule = created
          const captured = await capture(page, 'item-4-schedule-created.txt')
          return {
            id: created.id,
            cadence: created.cadence,
            recipients: recipients.map((user) => ({ id: user!.id, login: user!.login, display_name: user!.display_name })),
            createdBy: created.created_by,
            scheduleRowText: await page.getByTestId('rp2-schedules').innerText(),
            screenText: captured.text,
          }
        }, config)
      } catch (error) {
        outcomes.item4Create = { error: error instanceof Error ? error.stack ?? error.message : String(error) }
      }

      if (schedule.id) {
        try {
          outcomes.item4Trigger = await step(page, {
            name: 'P8-T18 item 4 trigger schedule test hook', actor: 'U-104 payroll accountant', screen: 'RP-2',
            action: 'Trigger the created due schedule through the exported schedule sweep hook, then drain its report run.',
            expected: 'A scheduled run completes and appears in RP-2 history with trigger مجدول.',
          }, async () => {
            const futureNow = new Date(Date.now() + 8 * 24 * 60 * 60 * 1000)
            await sweepReportSchedules(futureNow)
            await drainReportRuns()
            await whenReportDrainIdle()
            await gotoScreen(page, 'RP-2', {}, { config })
            await page.getByTestId('rp2-history').waitFor({ state: 'visible' })
            const history = await page.getByTestId('rp2-history').innerText()
            const rows = await page.getByTestId('rp2-history').locator('tbody tr').allInnerTexts()
            const scheduled = rows.find((row) => row.includes(TEMPLATE_NAME) && row.includes('مجدول'))
            const captured = await capture(page, 'item-4-schedule-run-history.txt')
            return { scheduleId: schedule.id, futureHookTime: futureNow.toISOString(), scheduledHistoryRow: scheduled ?? null, history, screenText: captured.text }
          }, config)
        } catch (error) {
          outcomes.item4Trigger = { error: error instanceof Error ? error.stack ?? error.message : String(error) }
        }
      }
    } finally { await closeContext(accountant) }

    const creatorScopeCheck = await createContext(browser, { config, userId: 'U-152' })
    try {
      const page = await creatorScopeCheck.newPage()
      try {
        outcomes.w2_12 = await step(page, {
          name: 'P8-T18 ruling W2-12 creator schedule scope', actor: 'U-152 super administrator', screen: 'RP-2',
          action: 'Read the schedule list as a different schedule manager.',
          expected: 'A schedule created by U-104 is not visible in another creator’s list.',
        }, async () => {
          await loginAs(creatorScopeCheck, 'U-152', config)
          await gotoScreen(page, 'RP-2', {}, { config })
          await page.getByTestId('rp2-tabs-option-schedules').click()
          const response = await page.evaluate(async () => {
            const r = await fetch('/api/report-schedules', { credentials: 'include' })
            return { status: r.status, body: await r.json().catch(() => null) }
          })
          const rows = (response.body as { rows?: Array<{ id: string }> } | null)?.rows ?? []
          return { status: response.status, visibleScheduleIds: rows.map((row) => row.id), createdScheduleVisible: rows.some((row) => row.id === schedule.id) }
        }, config)
      } catch (error) { outcomes.w2_12 = { error: error instanceof Error ? error.stack ?? error.message : String(error) } }
    } finally { await closeContext(creatorScopeCheck) }

    for (const recipientId of ['U-133', 'U-152']) {
      const recipientContext = await createContext(browser, { config, userId: recipientId })
      try {
        const page = await recipientContext.newPage()
        const key = `notification_${recipientId}`
        try {
          outcomes[key] = await step(page, {
            name: `P8-T18 item 4 N-1 notification for ${recipientId}`, actor: `${recipientId} scheduled report recipient`, screen: 'N-1',
            action: 'Open the in-app inbox and look for the scheduled report notification.',
            expected: 'The recipient sees one in-app notification for the scheduled run.',
          }, async () => {
            await loginAs(recipientContext, recipientId, config)
            await gotoScreen(page, 'N-1', {}, { config })
            await page.getByTestId('n1-notification-row').first().waitFor({ state: 'visible' })
            const rows = await page.getByTestId('n1-notification-row').allInnerTexts()
            const matching = page.getByTestId('n1-notification-row').filter({ hasText: TEMPLATE_NAME })
            const count = await matching.count()
            let detail: string | null = null
            if (count) {
              await matching.first().click()
              detail = await page.getByTestId('n1-notification-detail-body').innerText()
            }
            const captured = await capture(page, `${key}.txt`)
            return { matchingNotificationCount: count, matchingNotificationDetails: detail, notificationRows: rows, screenText: captured.text }
          }, config)
        } catch (error) { outcomes[key] = { error: error instanceof Error ? error.stack ?? error.message : String(error) } }
      } finally { await closeContext(recipientContext) }
    }

    const auditContext = await createContext(browser, { config, userId: 'U-104' })
    try {
      const page = await auditContext.newPage()
      try {
        outcomes.item6UserAccount = await step(page, {
          name: 'P8-T18 item 6 RP-4 accountant audit timeline', actor: 'U-104 payroll accountant', screen: 'RP-4',
          action: 'Choose the seeded accountant account and inspect login and role-grant events with before/after.',
          expected: 'The timeline shows the accountant login and role grant; selected events show the server diff.',
        }, async () => {
          await loginAs(auditContext, 'U-104', config)
          await gotoScreen(page, 'RP-4', {}, { config })
          await page.getByTestId('rp4-kind-user-account').click()
          await page.getByTestId('rp4-search').fill('U-104')
          await page.getByTestId('rp4-instance-row').first().waitFor({ state: 'visible', timeout: 20_000 })
          await page.getByTestId('rp4-instance-row').first().click()
          await page.waitForTimeout(500)
          const eventCount = await page.getByTestId('rp4-event-row').count()
          const events = await page.getByTestId('rp4-event-row').allInnerTexts()
          const captured = await capture(page, 'item-6-rp4-user-account.txt')
          let loginDiff: string | null = null
          const loginEvent = page.getByTestId('rp4-event-row').filter({ hasText: /دخول|تسجيل|login/i })
          if (await loginEvent.count()) {
            await loginEvent.first().click()
            loginDiff = (await page.getByTestId('rp4-diff').count()) ? await page.getByTestId('rp4-diff').innerText() : null
          }
          let grantDiff: string | null = null
          const updateEvent = page.getByTestId('rp4-event-row').filter({ hasText: /تعديل|منح|update/i })
          if (await updateEvent.count()) {
            await updateEvent.first().click()
            grantDiff = (await page.getByTestId('rp4-diff').count()) ? await page.getByTestId('rp4-diff').innerText() : null
          }
          return { eventCount, events, loginDiff, grantDiff, screenText: captured.text }
        }, config)
      } catch (error) { outcomes.item6UserAccount = { error: error instanceof Error ? error.stack ?? error.message : String(error) } }
    } finally { await closeContext(auditContext) }

    await writeFile(join(RUN_DIR, 'evidence', 'walk-schedule-audit.json'), JSON.stringify({ schedule, outcomes }, null, 2), { mode: 0o600 })
    console.log(JSON.stringify({ schedule, outcomes }, null, 2))
  } finally {
    await browser.close()
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? `${error.name}: ${error.message}` : String(error))
  process.exitCode = 1
})
