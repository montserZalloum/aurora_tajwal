import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { closeContext, createContext, gotoScreen, launchBrowser, loadConfig, loginAs, step } from '../../index.js'

const RUN_DIR = '/Users/montaser/projects/corex-customers/tajwal-p8-work/runs/t18-walk/r2'
const ROOT = '/Users/montaser/projects/corex-customers/tajwal-p8-work/wt-t18walk'
const config = loadConfig({ HOME: process.env.HOME, PATH: process.env.PATH, TAJWAL_E2E_WORKTREE: ROOT, TAJWAL_E2E_API_PORT: '3001', TAJWAL_E2E_APP_PORT: '5174', TAJWAL_E2E_EXPECTED_DB: 'tajwal_qa_t18walk', TAJWAL_E2E_RUN_DIR: RUN_DIR, TAJWAL_E2E_TIMEOUT_MS: '30000' })

async function get(page: import('playwright-core').Page, url: string) {
  return page.evaluate(async (path) => {
    const response = await fetch(path, { credentials: 'include' })
    return { status: response.status, body: await response.json().catch(() => null) }
  }, url)
}

async function main() {
  await mkdir(join(RUN_DIR, 'evidence'), { recursive: true, mode: 0o700 })
  const item2 = JSON.parse(await readFile(join(RUN_DIR, 'evidence', 'walk-item2-r2.json'), 'utf8')) as {
    runId?: string
    run?: { run?: { body?: { requested_by?: string } } }
  }
  if (!item2.runId || !item2.run?.run?.body?.requested_by) throw new Error('Item 2 run ID or requesting actor is missing from the saved evidence.')
  const actorId = item2.run.run.body.requested_by

  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: 'U-104' })
  try {
    const page = await context.newPage()
    page.setDefaultTimeout(10_000)
    await loginAs(context, 'U-104', config)
    const globalRead = await step(page, {
      name: 'P8-T18 item 6 RP-4 report_run read with reads shown', actor: 'U-104 payroll accountant', screen: 'RP-4',
      action: 'Set actor to the payroll accountant, action to read, and show reads on; inspect whether item 2’s report_run event is listed.',
      expected: 'RP-4 lists the report_run read event produced by item 2.',
    }, async () => {
      await gotoScreen(page, 'RP-4', {}, { config })
      await page.getByTestId('rp4-kind-person').click()
      await page.waitForTimeout(1000)
      const usersLookup = await get(page, '/api/users?page=1&limit=500')
      const actor = page.locator('select[aria-label="الفاعل"]')
      const actorFilterAvailable = (await actor.count()) > 0
      if (actorFilterAvailable) {
        const hasActorOption = await actor.locator('option').evaluateAll((options) => options.some((option) => option.textContent?.trim() === 'أحمد الرياحي'))
        if (hasActorOption) await actor.selectOption({ label: 'أحمد الرياحي' })
      }
      await page.locator('select[aria-label="نوع الإجراء"]').selectOption('read')
      const readsToggle = page.getByTestId('rp4-include-reads')
      if (!(await readsToggle.isChecked())) await readsToggle.check()
      await page.waitForTimeout(600)
      const actorReadEvents = await get(page, `/api/audit?actor_id=${encodeURIComponent(actorId)}&action=read&include_reads=true&page=1&limit=200`)
      const reportRunTimeline = await get(page, `/api/audit?entity_type=report_run&entity_id=${encodeURIComponent(item2.runId)}&actor_id=${encodeURIComponent(actorId)}&action=read&include_reads=true&page=1&limit=200`)
      const events = (actorReadEvents.body as { rows?: Array<Record<string, unknown>> } | null)?.rows ?? []
      const targetEvents = events.filter((event) => event.entity_type === 'report_run' && event.entity_id === item2.runId)
      const directRows = (reportRunTimeline.body as { rows?: Array<Record<string, unknown>> } | null)?.rows ?? []
      const uiRows = await page.getByTestId('rp4-event-row').allInnerTexts()
      const visibleText = await page.locator('body').innerText()
      await page.screenshot({ path: join(RUN_DIR, 'screenshots', 'item-6-rp4-report-run-read.png'), fullPage: true })
      return {
        runId: item2.runId,
        actorId,
        controls: { actorFilterAvailable, actor: actorFilterAvailable ? await actor.inputValue() : null,
          action: await page.locator('select[aria-label="نوع الإجراء"]').inputValue(), showReads: await readsToggle.isChecked() },
        usersLookup: { status: usersLookup.status, body: usersLookup.body },
        actorReadEvents: { status: actorReadEvents.status, total_row_count: (actorReadEvents.body as { total_row_count?: number } | null)?.total_row_count,
          reportRunReadEvents: targetEvents.map((event) => ({ id: event.id, entity_type: event.entity_type, entity_id: event.entity_id, actor_id: event.actor_id, action: event.action })) },
        directReportRunTimeline: { status: reportRunTimeline.status, total_row_count: (reportRunTimeline.body as { total_row_count?: number } | null)?.total_row_count,
          rows: directRows.map((event) => ({ id: event.id, entity_type: event.entity_type, entity_id: event.entity_id, actor_id: event.actor_id, action: event.action })) },
        uiRows,
        reportRunVisibleInRP4: uiRows.some((row) => row.includes('قراءة') && row.includes(item2.runId)) || visibleText.includes(item2.runId),
        screenText: visibleText,
      }
    }, config)
    await writeFile(join(RUN_DIR, 'evidence', 'item-6-rp4-report-run-read.json'), JSON.stringify(globalRead, null, 2), { mode: 0o600 })

    const personTimeline = await step(page, {
      name: 'P8-T18 item 6 RP-4 person create and update before/after', actor: 'U-104 payroll accountant', screen: 'RP-4',
      action: 'Search for seeded employee 80000, open the person timeline, then select a create or update event and inspect the server-projected before/after diff.',
      expected: 'A person timeline displays create/update events and the selected event shows before and after values.',
    }, async () => {
      const actor = page.locator('select[aria-label="الفاعل"]')
      if ((await actor.count()) > 0) await actor.selectOption('الكل')
      await page.locator('select[aria-label="نوع الإجراء"]').selectOption('الكل')
      const readsToggle = page.getByTestId('rp4-include-reads')
      if (await readsToggle.isChecked()) await readsToggle.uncheck()
      const readActionPages = async (action: 'create' | 'update') => {
        const collected: Array<Record<string, unknown>> = []
        let total = 0
        let status = 0
        for (let pageNumber = 1; pageNumber <= 10; pageNumber += 1) {
          const response = await get(page, `/api/audit?action=${action}&include_reads=true&page=${pageNumber}&limit=200`)
          status = response.status
          const body = response.body as { rows?: Array<Record<string, unknown>>; total_row_count?: number } | null
          total = body?.total_row_count ?? total
          collected.push(...(body?.rows ?? []))
          if (collected.length >= total || (body?.rows ?? []).length === 0) break
        }
        return { status, total, rows: collected }
      }
      const creates = await readActionPages('create')
      const updates = await readActionPages('update')
      const createRows = creates.rows
      const updateRows = updates.rows
      const personCreates = await get(page, '/api/audit?entity_type=person&action=create&include_reads=true&page=1&limit=200')
      const personUpdates = await get(page, '/api/audit?entity_type=person&action=update&include_reads=true&page=1&limit=200')
      const personCreateRows = (personCreates.body as { rows?: Array<Record<string, unknown>> } | null)?.rows ?? []
      const personUpdateRows = (personUpdates.body as { rows?: Array<Record<string, unknown>> } | null)?.rows ?? []
      const updatePeople = new Set(personUpdateRows.filter((event) => typeof event.entity_id === 'string').map((event) => String(event.entity_id)))
      const createPeople = new Set(personCreateRows.filter((event) => typeof event.entity_id === 'string').map((event) => String(event.entity_id)))
      const candidateId = [...updatePeople].find((id) => createPeople.has(id) && personUpdateRows.some((event) => event.entity_id === id
        && typeof event.before === 'object' && event.before !== null && typeof event.after === 'object' && event.after !== null))
        ?? [...updatePeople].find((id) => createPeople.has(id))
      const candidateUpdate = personUpdateRows.find((event) => event.entity_id === candidateId)
      const candidateDocument = (candidateUpdate?.after ?? candidateUpdate?.before) as Record<string, unknown> | null | undefined
      const candidateSearch = typeof candidateDocument?.master_job_number === 'string'
        ? candidateDocument.master_job_number
        : typeof candidateDocument?.name_ar === 'string' ? candidateDocument.name_ar : (candidateId ?? '80000')
      const search = page.getByTestId('rp4-search')
      await search.fill(candidateSearch)
      const instance = page.getByTestId('rp4-instance-row').filter({ hasText: candidateSearch }).first()
      await instance.waitFor({ state: 'visible', timeout: 20_000 })
      const instanceLabel = await instance.innerText()
      const personId = await instance.getAttribute('data-row-key')
      await instance.click()
      await page.waitForTimeout(700)
      const timelineApi = await get(page, `/api/audit?entity_type=person&entity_id=${encodeURIComponent(personId ?? '')}&include_reads=false&page=1&limit=200`)
      const timelineBody = timelineApi.body as { rows?: Array<Record<string, unknown>>; total_row_count?: number } | null
      const eventRows = await page.getByTestId('rp4-event-row').evaluateAll((rows) => rows.map((row) => ({ id: row.getAttribute('data-row-key'), text: row.textContent?.trim() ?? '' })))
      const visibleText = await page.locator('body').innerText()
      const target = eventRows.find((row) => /تعديل/.test(row.text)) ?? eventRows.find((row) => /إنشاء/.test(row.text))
      let selectedEvent: Record<string, unknown> | null = null
      let diffText = ''
      let diffApi: unknown = null
      if (target?.id) {
        await page.locator(`[data-testid="rp4-event-row"][data-row-key="${target.id}"]`).click()
        await page.getByTestId('rp4-diff').waitFor({ state: 'visible' })
        await page.waitForTimeout(600)
        diffText = await page.getByTestId('rp4-diff').innerText()
        diffApi = await get(page, `/api/audit/${encodeURIComponent(target.id)}/diff`)
        selectedEvent = timelineBody?.rows?.find((event) => event.id === target.id) ?? null
      }
      await page.screenshot({ path: join(RUN_DIR, 'screenshots', 'item-6-rp4-person-create-update-diff.png'), fullPage: true })
      return {
        instanceLabel,
        personId,
        globalCandidates: { createStatus: creates.status, createTotal: creates.total, createRowCount: createRows.length,
          updateStatus: updates.status, updateTotal: updates.total, updateRowCount: updateRows.length,
          personCreateStatus: personCreates.status, personCreateTotal: (personCreates.body as { total_row_count?: number } | null)?.total_row_count,
          personCreateRowCount: personCreateRows.length, personUpdateStatus: personUpdates.status,
          personUpdateTotal: (personUpdates.body as { total_row_count?: number } | null)?.total_row_count,
          personUpdateRowCount: personUpdateRows.length, createPersonCount: createPeople.size, updatePersonCount: updatePeople.size, candidateId, candidateSearch,
          createTypes: [...new Set(createRows.map((event) => event.entity_type))], updateTypes: [...new Set(updateRows.map((event) => event.entity_type))] },
        timeline: { status: timelineApi.status, total_row_count: timelineBody?.total_row_count,
          eventCount: eventRows.length, createCount: eventRows.filter((row) => row.text === 'إنشاء').length,
          updateCount: eventRows.filter((row) => row.text === 'تعديل').length, eventRows },
        selectedEvent,
        diffApi,
        diffText,
        diffHasBeforeAndAfter: /قبل/.test(diffText) && /بعد/.test(diffText),
        screenText: visibleText,
      }
    }, config)
    await writeFile(join(RUN_DIR, 'evidence', 'item-6-rp4-person-timeline.json'), JSON.stringify(personTimeline, null, 2), { mode: 0o600 })
    console.log(JSON.stringify({ globalRead, personTimeline }, null, 2))
  } finally {
    await closeContext(context)
    await browser.close()
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? `${error.name}: ${error.message}` : String(error))
  process.exitCode = 1
})
