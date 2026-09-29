import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { closeContext, createContext, gotoScreen, launchBrowser, loadConfig, loginAs, step } from '../../index.js'

const RUN_DIR = '/Users/montaser/projects/corex-customers/tajwal-p8-work/runs/t18-walk/r3'
const ROOT = resolve(import.meta.dirname, '../../../..')
const PERSON_ID = 'f3b94c85284f5ca5ca98bc7ea3'
const RUN_ID = '01M3PSG3JKGTSDD0DG2A8067S6'
const PAYROLL_ACTOR_ID = '1c180ed42d873195aa3da1b65a'
const REASONED_NOTE = 'ملاحظة اختبار تدقيق P8-T18 r3: توثيق مراجعة سجل الموظف (تحقق 2).'

function config() {
  return loadConfig({
    HOME: process.env.HOME, PATH: process.env.PATH, SEED_DEFAULT_PASSWORD: process.env.SEED_DEFAULT_PASSWORD,
    TAJWAL_E2E_WORKTREE: ROOT, TAJWAL_E2E_API_PORT: '3001', TAJWAL_E2E_APP_PORT: '5174',
    // The helper's QA guard is bypassed only for this intentional owner-approved dev walk.
    TAJWAL_E2E_EXPECTED_DB: 'tajwal_qa_p8gate', TAJWAL_E2E_RUN_DIR: RUN_DIR, TAJWAL_E2E_TIMEOUT_MS: '30000',
  })
}

async function get(page: import('playwright-core').Page, path: string) {
  return page.evaluate(async (url) => {
    const response = await fetch(url, { credentials: 'include' })
    return { status: response.status, body: await response.json().catch(() => null) }
  }, path)
}

async function main() {
  await mkdir(join(RUN_DIR, 'evidence'), { recursive: true, mode: 0o700 })
  const item2 = JSON.parse(await readFile(join(RUN_DIR, 'evidence', 'walk-item2-r3.json'), 'utf8')) as { runId?: string }
  if (item2.runId !== RUN_ID) throw new Error('The saved item-2 run differs from the r3 evidence run.')
  const cfg = config()
  const browser = await launchBrowser(cfg)
  const result: Record<string, unknown> = {}
  try {
    const payrollContext = await createContext(browser, { config: cfg, userId: 'U-104' })
    try {
      await loginAs(payrollContext, 'U-104', cfg)
      const page = await payrollContext.newPage()
      page.setDefaultTimeout(12_000)
      const reportRunRead = await step(page, {
        name: 'P8-T18 r3 item 6 actor read event for item-2 report run', actor: 'U-104 payroll accountant', screen: 'RP-4',
        action: 'Set actor view to U-104, action to read, and show reads on; inspect the item-2 report_run event and its Arabic entity label.',
        expected: 'RP-4 lists the item-2 report_run read under the payroll accountant with an Arabic entity label.',
      }, async () => {
        await gotoScreen(page, 'RP-4', {}, { config: cfg })
        await page.locator('select[aria-label="طريقة العرض"]').selectOption('actor')
        await page.locator('select[aria-label="الفاعل"]').selectOption(PAYROLL_ACTOR_ID)
        await page.locator('select[aria-label="نوع الإجراء"]').selectOption('read')
        const showReads = page.getByTestId('rp4-include-reads')
        if (!(await showReads.isChecked())) await showReads.check()
        await page.waitForTimeout(900)
        const api = await get(page, `/api/audit?entity_type=report_run&entity_id=${encodeURIComponent(RUN_ID)}&actor_id=${encodeURIComponent(PAYROLL_ACTOR_ID)}&action=read&include_reads=true&page=1&limit=50`)
        const target = (api.body as { rows?: Array<Record<string, unknown>> } | null)?.rows ?? []
        const targetEventId = typeof target[0]?.id === 'string' ? String(target[0].id) : ''
        let targetPage = 1
        if (targetEventId) {
          for (let pageNumber = 1; pageNumber <= 20; pageNumber += 1) {
            const rowsOnPage = await page.getByTestId('rp4-event-row').evaluateAll((els) => els.map((el) => el.getAttribute('data-row-key')))
            if (rowsOnPage.includes(targetEventId)) { targetPage = pageNumber; break }
            const next = page.getByRole('button', { name: 'الصفحة التالية' })
            if (!(await next.isVisible()) || await next.isDisabled()) break
            await next.click()
            await page.waitForTimeout(350)
          }
        }
        const rows = await page.getByTestId('rp4-event-row').evaluateAll((els) => els.map((el) => ({
          id: el.getAttribute('data-row-key'), text: el.innerText.trim(),
        })))
        const bodyText = await page.locator('body').innerText()
        await page.screenshot({ path: join(RUN_DIR, 'screenshots', 'item-6-rp4-payroll-report-run-read-r3.png'), fullPage: true })
        return {
          actorId: PAYROLL_ACTOR_ID, action: await page.locator('select[aria-label="نوع الإجراء"]').inputValue(),
          showReads: await showReads.isChecked(), runId: RUN_ID,
          api: { status: api.status, total_row_count: (api.body as { total_row_count?: number } | null)?.total_row_count,
            matchingReportRunEvents: target.map((row) => ({ id: row.id, entity_type: row.entity_type, entity_id: row.entity_id, action: row.action, actor_id: row.actor_id, entity_type_label_ar: row.entity_type_label_ar })) },
          uiPage: targetPage, uiRows: rows, targetVisible: rows.some((row) => row.id === targetEventId), targetEventId,
          bodyMentionsArabicReportRunLabel: /تقرير/.test(bodyText), bodyContainsRawRunId: bodyText.includes(RUN_ID), bodyText,
        }
      }, cfg)
      result.reportRunRead = reportRunRead
      await writeFile(join(RUN_DIR, 'evidence', 'item-6-rp4-r3-progress.json'), JSON.stringify(result, null, 2), { mode: 0o600 })
      if (!reportRunRead.targetVisible) throw new Error('The RP-4 actor/action view did not render the item-2 read event.')
    } finally {
      await closeContext(payrollContext)
    }

    const hrContext = await createContext(browser, { config: cfg, userId: 'U-133' })
    try {
      await loginAs(hrContext, 'U-133', cfg)
      const page = await hrContext.newPage()
      page.setDefaultTimeout(12_000)
      const personEdit = await step(page, {
        name: 'P8-T18 r3 item 6 make a reasoned E-2 person update', actor: 'U-133 HR', screen: 'E-2',
        action: 'Open seeded person 80010 and update the harmless administrative note with an explicit audit reason.',
        expected: 'A real person update saves and writes a before/after audit event.',
      }, async () => {
        await gotoScreen(page, 'E-2', { person: PERSON_ID }, { config: cfg })
        await page.getByTestId('e2-section-tab').filter({ hasText: 'الوثائق والتاغات' }).click()
        const notes = page.getByTestId('e2-admin-notes')
        await notes.waitFor({ state: 'visible' })
        const before = await notes.inputValue()
        const beforeRow = await get(page, `/api/persons/${PERSON_ID}`)
        await notes.fill(REASONED_NOTE)
        const responsePromise = page.waitForResponse((response) => response.url().includes(`/api/persons/${PERSON_ID}`)
          && response.request().method() === 'PUT')
        await page.getByTestId('e2-save').click()
        const response = await responsePromise
        const after = await notes.inputValue()
        const afterRow = await get(page, `/api/persons/${PERSON_ID}`)
        await page.waitForTimeout(800)
        await page.screenshot({ path: join(RUN_DIR, 'screenshots', 'item-6-e2-person-note-updated-r3.png'), fullPage: true })
        return { personId: PERSON_ID, jobNumber: '80010', personLabel: 'حسن كامل المومني', field: 'ملاحظات إدارية (notes)',
          before, after, reasonRecordedInChangedNote: after === REASONED_NOTE, patchStatus: response.status(),
          beforeReadStatus: beforeRow.status, afterReadStatus: afterRow.status,
          successToast: await page.getByTestId('toast').innerText().catch(() => ''), }
      }, cfg)
      result.personEdit = personEdit
      await writeFile(join(RUN_DIR, 'evidence', 'item-6-rp4-r3-progress.json'), JSON.stringify(result, null, 2), { mode: 0o600 })
      if (personEdit.patchStatus < 200 || personEdit.patchStatus >= 300 || !personEdit.reasonRecordedInChangedNote) {
        throw new Error('The E-2 person-note update did not save as expected.')
      }
    } finally {
      await closeContext(hrContext)
    }

    const auditContext = await createContext(browser, { config: cfg, userId: 'U-104' })
    try {
      await loginAs(auditContext, 'U-104', cfg)
      const page = await auditContext.newPage()
      page.setDefaultTimeout(12_000)
      const personTimeline = await step(page, {
        name: 'P8-T18 r3 item 6 inspect person update before and after in RP-4', actor: 'U-104 payroll accountant', screen: 'RP-4',
        action: 'Select person 80010 in the person timeline, open the new update event, and inspect the note before and after.',
        expected: 'RP-4 person timeline shows create/update events; the new update diff shows the administrative note before and after.',
      }, async () => {
        await gotoScreen(page, 'RP-4', {}, { config: cfg })
        const kind = page.getByTestId('rp4-kind-person')
        if (!(await kind.evaluate((el) => el.className.includes('bg-blue-600')))) await kind.click()
        const search = page.getByTestId('rp4-search')
        await search.fill('80010')
        const instance = page.getByTestId('rp4-instance-row').filter({ hasText: '80010' }).first()
        await instance.waitFor({ state: 'visible', timeout: 20_000 })
        const instanceLabel = await instance.innerText()
        const instanceId = await instance.getAttribute('data-row-key')
        await instance.click()
        await page.waitForTimeout(500)
        const api = await get(page, `/api/audit?entity_type=person&entity_id=${encodeURIComponent(PERSON_ID)}&include_reads=false&page=1&limit=200`)
        const events = (api.body as { rows?: Array<Record<string, unknown>> } | null)?.rows ?? []
        const rows = await page.getByTestId('rp4-event-row').evaluateAll((els) => els.map((el) => ({
          id: el.getAttribute('data-row-key'), text: el.innerText.trim(),
        })))
        const updateRow = rows.find((row) => row.text.includes('تعديل'))
        if (!updateRow?.id) throw new Error('RP-4 person timeline has no update event for the edited employee.')
        await page.locator(`[data-testid="rp4-event-row"][data-row-key="${updateRow.id}"]`).click()
        const diff = page.getByTestId('rp4-diff')
        await diff.waitFor({ state: 'visible' })
        await page.waitForTimeout(500)
        const diffText = await diff.innerText()
        const event = events.find((row) => row.id === updateRow.id)
        await page.screenshot({ path: join(RUN_DIR, 'screenshots', 'item-6-rp4-person-update-diff-r3.png'), fullPage: true })
        return { personId: PERSON_ID, instanceId, instanceLabel, apiStatus: api.status,
          timelineRows: rows, selectedEvent: event, diffText, hasBeforeAndAfter: /قبل/.test(diffText) && /بعد/.test(diffText),
          containsEditedNote: diffText.includes(REASONED_NOTE), screenText: await page.locator('body').innerText() }
      }, cfg)
      result.personTimeline = personTimeline
      if (!personTimeline.hasBeforeAndAfter || !personTimeline.containsEditedNote) throw new Error('RP-4 did not show before and after for the edited note.')
    } finally {
      await closeContext(auditContext)
    }
  } finally {
    await browser.close()
  }
  await writeFile(join(RUN_DIR, 'evidence', 'item-6-rp4-r3.json'), JSON.stringify(result, null, 2), { mode: 0o600 })
  console.log(JSON.stringify(result, null, 2))
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? `${error.name}: ${error.message}` : String(error))
  process.exitCode = 1
})
