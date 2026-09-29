import { mkdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve, join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { closeContext, createContext, gotoScreen, launchBrowser, loadConfig, loginAs, step } from '../../index.js'

const RUN_DIR = '/Users/montaser/projects/corex-customers/tajwal-p8-work/runs/t18-walk/r2'

function browserConfig() {
  return loadConfig({
    HOME: process.env.HOME,
    PATH: process.env.PATH,
    SEED_DEFAULT_PASSWORD: process.env.SEED_DEFAULT_PASSWORD,
    TAJWAL_E2E_WORKTREE: process.cwd(),
    TAJWAL_E2E_API_PORT: '3001',
    TAJWAL_E2E_APP_PORT: '5174',
    TAJWAL_E2E_EXPECTED_DB: 'tajwal_qa_t18walk',
    TAJWAL_E2E_RUN_DIR: RUN_DIR,
    TAJWAL_E2E_TIMEOUT_MS: '30000',
  })
}

async function snapshot(page: import('playwright-core').Page, name: string) {
  const body = await page.locator('body').innerText()
  const testids = await page.locator('[data-testid]').evaluateAll((nodes) => nodes.flatMap((node) => {
    const id = node.getAttribute('data-testid')
    return id && (node as HTMLElement).offsetParent !== null ? [id] : []
  }))
  await writeFile(join(RUN_DIR, 'evidence', `${name}.txt`), `${body}\n\nVisible test IDs:\n${testids.join('\n')}\n`, { mode: 0o600 })
  return { text: body, testids }
}

async function main(): Promise<void> {
  await mkdir(join(RUN_DIR, 'evidence'), { recursive: true, mode: 0o700 })
  await mkdir(join(RUN_DIR, 'exports'), { recursive: true, mode: 0o700 })
  const config = browserConfig()
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: 'U-104' })
  const result: Record<string, unknown> = {}
  try {
    const page = await context.newPage()
    await step(page, {
      name: 'P8-T18 item 1 RP-1 payroll designer', actor: 'U-104 payroll accountant', screen: 'RP-1',
      action: 'Open the report designer and choose the payroll root.',
      expected: 'The payroll semantic fields and live server preview are available.',
    }, async () => {
      await loginAs(context, 'U-104', config)
      await gotoScreen(page, 'RP-1', {}, { config })
      await page.getByTestId('rp1-root').selectOption('payslip')
      await page.getByTestId('rp1-field-net').waitFor({ state: 'visible' })
      await page.waitForTimeout(700)
      const captured = await snapshot(page, 'item-1-rp1-start')
      result.rp1VisibleFields = captured.testids.filter((id) => id.startsWith('rp1-field-'))
      result.rp1StartText = captured.text
      return { fields: result.rp1VisibleFields, filteredCallout: captured.text.includes('إجماليات على نطاق مُرشَّح') }
    }, config)

    await step(page, {
      name: 'P8-T18 item 1 RP-1 add report columns', actor: 'U-104 payroll accountant', screen: 'RP-1',
      action: 'Add employee name and site columns.', expected: 'The selected preview columns include employee name and site.',
    }, async () => {
      for (const key of ['name', 'site']) {
        const field = page.getByTestId(`rp1-field-${key}`)
        if (!(await field.isChecked())) await field.check()
      }
      return { name: await page.getByTestId('rp1-field-name').isChecked(), site: await page.getByTestId('rp1-field-site').isChecked() }
    }, config)

    await step(page, {
      name: 'P8-T18 item 1 RP-1 AND filters', actor: 'U-104 payroll accountant', screen: 'RP-1',
      action: 'Add site = JPMC AND held = yes in one filter group.',
      expected: 'The server preview shows the filtered row count and filtered-versus-unfiltered callout.',
    }, async () => {
      await page.getByTestId('rp1-build-tabs-option-filters').click()
      await page.getByTestId('rp1-add-group').click()
      await page.getByTestId('rp1-add-condition').click()
      await page.getByTestId('rp1-add-condition').click()
      await page.getByTestId('rp1-filter-field-0-0').selectOption('site')
      await page.getByTestId('rp1-filter-op-0-0').selectOption('eq')
      await page.getByTestId('rp1-filter-value-0-0').fill('JPMC')
      await page.getByTestId('rp1-filter-field-0-1').selectOption('held')
      await page.getByTestId('rp1-filter-op-0-1').selectOption('is_true')
      await page.waitForTimeout(900)
      const captured = await snapshot(page, 'item-1-rp1-filtered')
      result.rp1FilteredText = captured.text
      return {
        hasAmberCallout: await page.getByTestId('rp1-filtered-totals-callout').count() === 1,
        callout: await page.getByTestId('rp1-filtered-totals-callout').count() ? await page.getByTestId('rp1-filtered-totals-callout').innerText() : null,
        preview: await page.getByTestId('rp1-preview').count() ? await page.getByTestId('rp1-preview').innerText() : null,
        error: await page.getByTestId('rp1-error').count() ? await page.getByTestId('rp1-error').innerText() : null,
      }
    }, config)

    await step(page, {
      name: 'P8-T18 item 1 RP-1 group and totals', actor: 'U-104 payroll accountant', screen: 'RP-1',
      action: 'Group by site, total net, and try the ratio total.',
      expected: 'Net is selectable; overtime percentage is disabled with the ratio hint.',
    }, async () => {
      await page.getByTestId('rp1-build-tabs-option-group').click()
      await page.getByTestId('rp1-group-add').selectOption('site')
      await page.getByTestId('rp1-build-tabs-option-totals').click()
      const net = page.getByTestId('rp1-total-net')
      if (!(await net.isChecked())) await net.check()
      const ratio = page.getByTestId('rp1-total-overtime_pay_percent')
      const ratioDisabled = await ratio.isDisabled()
      const captured = await snapshot(page, 'item-1-rp1-grouped-totals')
      result.rp1GroupedText = captured.text
      return { netChecked: await net.isChecked(), ratioDisabled, ratioHintVisible: captured.text.includes('نسبة/سعر — لا يُجمع') }
    }, config)

    let template: Record<string, unknown> = {}
    const templateName = 'تقرير رواتب T18 — نسخة 3'
    await step(page, {
      name: 'P8-T18 item 1 RP-1 save and publish', actor: 'U-104 payroll accountant', screen: 'RP-1',
      action: 'Save the report as a draft and publish it.', expected: 'The authored template moves from مسوّدة to منشور.',
    }, async () => {
      await page.getByTestId('rp1-save').click()
      await page.getByTestId('rp1-template-name').fill(templateName)
      await page.getByTestId('rp1-confirm-save').click()
      await page.getByTestId('rp1-template-status').waitFor({ state: 'visible' })
      const draftStatus = await page.getByTestId('rp1-template-status').innerText()
      const templates = await page.evaluate(async () => {
        const response = await fetch('/api/report-templates?status=draft', { credentials: 'include' })
        if (!response.ok) throw new Error(`template read returned ${response.status}`)
        return await response.json() as { rows?: Array<Record<string, unknown>> }
      })
      template = templates.rows?.find((row) => row.name_ar === templateName) ?? {}
      if (!template.id) throw new Error('The saved draft is missing from the creator-visible draft list.')
      await page.getByTestId('rp1-publish').click()
      await page.getByTestId('rp1-template-status').filter({ hasText: 'منشور' }).waitFor({ state: 'visible' })
      result.template = { id: template.id, name_ar: template.name_ar, draftStatus, finalStatus: await page.getByTestId('rp1-template-status').innerText() }
      return result.template
    }, config)

    const templateId = String(template.id ?? '')
    if (!templateId) throw new Error('RP-1 create response did not contain the template id.')

    let runTemplate: Record<string, unknown> = {}
    const runTemplateName = 'تقرير رواتب الجولة الثانية دون مرشح'
    await step(page, {
      name: 'P8-T18 item 2 RP-1 publish unfiltered payroll template', actor: 'U-104 payroll accountant', screen: 'RP-1',
      action: 'Create a separate payroll template without filters, with net grouped by site and included in totals.',
      expected: 'The published template has non-empty payroll rows for the seeded August period.',
    }, async () => {
      await gotoScreen(page, 'RP-1', {}, { config })
      await page.getByTestId('rp1-root').selectOption('payslip')
      await page.getByTestId('rp1-field-net').waitFor({ state: 'visible' })
      for (const key of ['name', 'site', 'net']) {
        const field = page.getByTestId(`rp1-field-${key}`)
        if (!(await field.isChecked())) await field.check()
      }
      await page.getByTestId('rp1-build-tabs-option-group').click()
      await page.getByTestId('rp1-group-add').selectOption('site')
      await page.getByTestId('rp1-build-tabs-option-totals').click()
      const netTotal = page.getByTestId('rp1-total-net')
      if (!(await netTotal.isChecked())) await netTotal.check()
      const preview = await snapshot(page, 'item-2-rp1-unfiltered-preview')
      await page.getByTestId('rp1-save').click()
      await page.getByTestId('rp1-template-name').fill(runTemplateName)
      await page.getByTestId('rp1-confirm-save').click()
      await page.getByTestId('rp1-template-status').waitFor({ state: 'visible' })
      const drafts = await page.evaluate(async () => {
        const response = await fetch('/api/report-templates?status=draft', { credentials: 'include' })
        if (!response.ok) throw new Error(`template read returned ${response.status}`)
        return await response.json() as { rows?: Array<Record<string, unknown>> }
      })
      runTemplate = drafts.rows?.find((row) => row.name_ar === runTemplateName) ?? {}
      if (!runTemplate.id) throw new Error('The unfiltered report draft is missing from the creator-visible list.')
      await page.getByTestId('rp1-publish').click()
      await page.getByTestId('rp1-template-status').filter({ hasText: 'منشور' }).waitFor({ state: 'visible' })
      result.unfilteredTemplate = { id: runTemplate.id, name_ar: runTemplate.name_ar, preview: preview.text }
      return result.unfilteredTemplate
    }, config)

    const runTemplateId = String(runTemplate.id ?? '')
    if (!runTemplateId) throw new Error('RP-1 unfiltered template did not return an id.')

    await step(page, {
      name: 'P8-T18 item 2 RP-2 catalog and August run', actor: 'U-104 payroll accountant', screen: 'RP-2',
      action: 'Open the separate unfiltered published template, run August 2026, and page from page 1 to page 3.',
      expected: 'The catalog contains the template, row count is non-zero, and server totals and total row count match on pages 1 and 3.',
    }, async () => {
      await gotoScreen(page, 'RP-2', {}, { config })
      await page.getByTestId(`rp2-catalog-${runTemplateId}`).click()
      await page.getByTestId('rp2-period').fill('2026-08')
      const createRun = page.waitForResponse((response) => response.request().method() === 'POST' && response.url().includes('/report-runs'))
      await page.getByTestId('rp2-run').click()
      const created = await createRun
      if (!created.ok()) throw new Error(`report run returned ${created.status()}`)
      const run = await created.json() as { run_id?: string }
      await page.getByTestId('rp2-row-count').waitFor({ state: 'visible', timeout: 60_000 })
      const rowCount1 = await page.getByTestId('rp2-row-count').innerText()
      const table1 = await page.getByTestId('rp2-rows').innerText()
      const totals1 = await page.getByTestId('rp2-rows').locator('tfoot').innerText().catch(() => '')
      const rowCountValue = Number(rowCount1.match(/\((\d+)\)/)?.[1] ?? 0)
      const next = page.getByTestId('rp2-next')
      const canPageThree = rowCountValue > 100 && await next.isEnabled()
      if (canPageThree) {
        await next.click()
        await page.getByTestId('rp2-row-count').filter({ hasText: 'صفحة 2' }).waitFor()
        await next.click()
        await page.getByTestId('rp2-row-count').filter({ hasText: 'صفحة 3' }).waitFor()
      }
      const rowCount3 = await page.getByTestId('rp2-row-count').innerText()
      const table3 = await page.getByTestId('rp2-rows').innerText()
      const totals3 = await page.getByTestId('rp2-rows').locator('tfoot').innerText().catch(() => '')
      const pageData = await page.evaluate(async (id) => {
        const readPage = async (pageNumber: number) => {
          const response = await fetch(`/api/report-runs/${id}/rows?page=${pageNumber}&size=50`, { credentials: 'include' })
          return { status: response.status, body: await response.json().catch(() => null) as Record<string, unknown> | null }
        }
        return { page1: await readPage(1), page3: await readPage(3) }
      }, String(run.run_id ?? ''))
      const captured = await snapshot(page, 'item-2-rp2-run-page-3')
      result.rp2RunText = captured.text
      result.pagination = { rowCount1, rowCount3, rowCountValue, totals1, totals3, canPageThree, pageData, table1, table3 }
      return {
        catalogTemplateId: runTemplateId,
        runId: run.run_id,
        period: '2026-08',
        rowCountTextPage1: rowCount1,
        rowCountTextPage3: rowCount3,
        rowCountValue,
        totalsPage1: totals1,
        totalsPage3: totals3,
        tablePage1: table1,
        tablePage3: table3,
        page3ReachedInUi: rowCount3.includes('صفحة 3'),
        apiPage1: pageData.page1,
        apiPage3: pageData.page3,
        history: await page.getByTestId('rp2-history').innerText(),
        screenText: captured.text,
      }
    }, config)

    const requireFromApi = createRequire(resolve(process.cwd(), 'package.json'))
    const ExcelJS = requireFromApi('exceljs') as { Workbook: new () => { xlsx: { readFile(path: string): Promise<void> }; worksheets: Array<{ name: string; views?: Array<{ rightToLeft?: boolean }>; rowCount: number; actualColumnCount: number; getRow(n: number): { values: unknown[]; cell(n: number): { value: unknown; type: number; numFmt: string } } }> } }
    const excelPath = join(RUN_DIR, 'exports', 'p8-t18-rp2.xlsx')
    await step(page, {
      name: 'P8-T18 item 2 RP-2 Excel export', actor: 'U-104 payroll accountant', screen: 'RP-2',
      action: 'Download the run workbook and inspect it with ExcelJS.', expected: 'Workbook is right-to-left; numeric values remain numbers; totals row count and معلومات metadata are present.',
    }, async () => {
      const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('rp2-export-xlsx').click()])
      await download.saveAs(excelPath)
      const workbook = new ExcelJS.Workbook()
      await workbook.xlsx.readFile(excelPath)
      const sheets = workbook.worksheets.map((sheet) => ({
        name: sheet.name,
        rightToLeft: sheet.views?.[0]?.rightToLeft ?? false,
        rowCount: sheet.rowCount,
        actualColumnCount: sheet.actualColumnCount,
        firstRows: [1, Math.min(2, sheet.rowCount), sheet.rowCount].filter((n, i, a) => a.indexOf(n) === i && n > 0).map((n) => ({ row: n, values: sheet.getRow(n).values })),
        cellTypes: Array.from({ length: Math.min(sheet.actualColumnCount, 12) }, (_, i) => {
          const cell = sheet.getRow(Math.min(2, Math.max(1, sheet.rowCount))).cell(i + 1)
          return { column: i + 1, value: cell.value, type: cell.type, numFmt: cell.numFmt }
        }),
      }))
      const info = sheets.find((sheet) => sheet.name === 'معلومات')
      result.excel = { path: excelPath, sheets }
      return { path: excelPath, mainRightToLeft: sheets[0]?.rightToLeft, infoSheet: info?.name, sheets }
    }, config)

    const pdfPath = join(RUN_DIR, 'exports', 'p8-t18-rp2.pdf')
    await step(page, {
      name: 'P8-T18 item 2 RP-2 PDF export', actor: 'U-104 payroll accountant', screen: 'RP-2',
      action: 'Download the run PDF and inspect embedded fonts and logical text order.', expected: 'IBM Plex Sans Arabic is embedded without fallback; extracted labels and LTR numeric values stay in logical order.',
    }, async () => {
      const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('rp2-export-pdf').click()])
      await download.saveAs(pdfPath)
      const fonts = execFileSync('pdffonts', [pdfPath], { encoding: 'utf8' })
      const text = execFileSync('pdftotext', ['-layout', pdfPath, '-'], { encoding: 'utf8' })
      await writeFile(join(RUN_DIR, 'evidence', 'item-2-pdffonts.txt'), fonts, { mode: 0o600 })
      await writeFile(join(RUN_DIR, 'evidence', 'item-2-pdftotext-layout.txt'), text, { mode: 0o600 })
      result.pdf = { path: pdfPath, fonts, text }
      return { path: pdfPath, fonts, logicalText: text }
    }, config)

    await writeFile(join(RUN_DIR, 'evidence', 'walk-reporting.json'), JSON.stringify(result, null, 2), { mode: 0o600 })
    console.log(JSON.stringify({ template: result.template, rp1VisibleFields: result.rp1VisibleFields, excel: result.excel, pdf: result.pdf }, null, 2))
  } finally {
    await closeContext(context)
    await browser.close()
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? `${error.name}: ${error.message}` : String(error))
  process.exitCode = 1
})
