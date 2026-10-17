import {
  clickAndWaitForApi,
  gotoScreen,
  HarnessError,
  loadConfig,
  ProductError,
  step,
  tid,
} from '../index.js'
import type { ActionOptions, ActionPage } from './types.js'

const SCREEN = 'T-5'
const TERMINAL = new Set(['completed', 'completed_with_warnings', 'failed', 'superseded'])

export interface ImportFileInput {
  /** Absolute path to the pseudonymised BioTime workbook. */
  filePath: string
  /** A-15 device serial, a business key displayed in the upload form. */
  deviceSerial: string
  templateName?: string
}

export interface ImportPreviewResult {
  fileName: string
  templateName: string
  deviceSerial: string
  httpStatus: number
  previewId: string | null
  summary: {
    rows: number | null
    valid: number | null
    invalid: number | null
    canConfirm: boolean
    errors: Array<{ code: string; message: string; sourceRow: number | null }>
  }
  visiblePreviewRows: number
  duplicateWarning: boolean
  duplicateOfBatchId: string | null
}

export interface ImportConfirmationResult {
  httpStatus: number
  result: string | null
  batchId: string | null
  batchStatus: string | null
  sourceFileName: string | null
  rowCount: number | null
  insertedCount: number | null
  quarantinedCount: number | null
  visibleAfterConfirm: boolean
}

export interface CleaningReportResult {
  sourceFileName: string
  batchId: string | null
  status: string
  totals: Record<string, number>
  warningCodes: string[]
  ruleGroups: Array<{ rule: string; action: string; actionCount: number; punchCount: number }>
  visibleTiles: Record<string, string>
  quarantineRowsVisible: number
  downloadControlVisible: boolean
  classificationStatusText: string | null
}

export interface ImportRerunResult {
  httpStatus: number
  batchId: string | null
  jobId: string | null
  reparsed: boolean | null
}

export interface TimesheetReasonPreviewInput {
  /** Absolute path to a pseudonymised CSV selected in T-5. */
  filePath: string
  /** Visible Arabic attendance-correction reason used as the import default. */
  defaultReasonName: string
  /** Header labels selected in the screen's column-mapping controls. */
  mapping: {
    employee_number: string
    date: string
    in: string
    out: string
    reason_code: string
  }
}

export interface TimesheetReasonPreviewResult {
  fileName: string
  uploadHttpStatus: number
  previewHttpStatus: number
  importId: string | null
  counts: { rows: number | null; create: number | null; reject: number | null }
  rows: Array<{
    rowNo: number | null
    employeeNumber: string | null
    entryDate: string | null
    verdict: string | null
    errorCodes: string[]
    errorMessageAr: string | null
  }>
  visibleRowTexts: string[]
}

export interface TimesheetConfirmationResult {
  httpStatus: number
  importId: string | null
  status: string | null
  counts: { created: number | null; updated: number | null; unchanged: number | null; rejected: number | null; failed: number | null }
  rows: Array<{ rowNo: number | null; outcome: string | null; code: string | null; attendanceRecordId: string | null; entryDate: string | null }>
  visibleRowTexts: string[]
}

export async function readImportList(
  page: ActionPage,
  input: { sourceFileName: string },
  opts: ActionOptions = {},
): Promise<{ sourceFileName: string; matchingVisibleRows: number; visibleRowTexts: string[]; importTotalText: string | null }> {
  return withEvidence(page, opts, 'Read import batches', 'The batch list shows matching files and statuses.', async () => {
    await gotoScreen(page, SCREEN, {}, { config: opts.config })
    const toggle = page.getByRole('button', { name: 'دفعات الاستيراد', exact: false }).first()
    await toggle.waitFor({ state: 'visible' })
    if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click()
    const rows = page.locator('main table tbody tr').filter({ hasText: input.sourceFileName })
    const visibleRowTexts = (await rows.allInnerTexts()).map((value) => value.replace(/\s+/g, ' ').trim())
    const total = page.getByText('دفعات الاستيراد', { exact: true }).first().locator('xpath=..')
    return {
      sourceFileName: input.sourceFileName,
      matchingVisibleRows: visibleRowTexts.length,
      visibleRowTexts,
      importTotalText: await total.isVisible().catch(() => false) ? (await total.innerText()).trim() : null,
    }
  })
}

/** Rerun an existing T-5 batch from its screen, preserving the required reason. */
export async function rerunImportBatch(
  page: ActionPage,
  input: { batchId: string; reason: string },
  opts: ActionOptions = {},
): Promise<ImportRerunResult> {
  return withEvidence(page, opts, 'Rerun a T-5 import batch', 'The selected July batch is reprocessed through the T-5 screen.', async () => {
    if (!input.reason.trim()) throw new HarnessError('CONFIGURATION', 'T-5 rerun reason is required.')
    await gotoScreen(page, SCREEN, { batch: input.batchId }, { config: opts.config })
    const rerun = page.getByTestId('t5-rerun-batch')
      .or(page.getByRole('button', { name: 'إعادة تشغيل الدفعة', exact: true })).first()
    await rerun.waitFor({ state: 'visible', timeout: 30_000 })
    await rerun.click()
    const reason = page.getByTestId('t5-rerun-reason')
      .or(page.getByLabel('سبب إعادة التشغيل', { exact: true }))
      .or(page.getByPlaceholder('مثال: تصحيح خطأ في قاعدة الاقتران بعد إصلاح الجهاز', { exact: true })).first()
    await reason.waitFor({ state: 'visible', timeout: 15_000 })
    await reason.fill(input.reason)
    const confirm = page.getByTestId('t5-confirm-rerun')
      .or(page.getByRole('button', { name: 'تأكيد إعادة التشغيل', exact: true })).first()
    const result = await clickAndWaitForApi<Record<string, unknown>>(confirm, {
      page, method: 'POST', urlPattern: /\/imports\/[^/]+\/rerun$/,
      timeoutMs: 45_000,
    })
    const body = object(result.json)
    const batch = object(body.batch)
    return {
      httpStatus: result.status,
      batchId: stringOrNull(batch.id),
      jobId: stringOrNull(body.job_id),
      reparsed: typeof body.reparsed === 'boolean' ? body.reparsed : null,
    }
  })
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

async function withEvidence<T>(
  page: ActionPage,
  opts: ActionOptions,
  action: string,
  expected: string,
  fn: () => Promise<T>,
): Promise<T> {
  const evidence = opts.evidence ?? 'none'
  if (evidence === 'none') return fn()
  if (!opts.evidenceKey) throw new HarnessError('CONFIGURATION', 'T-5 evidenceKey is required for shot or full evidence.')
  const config = opts.config ?? loadConfig()
  if (evidence === 'full') {
    return step(page, { name: action, actor: 'U-140', screen: SCREEN, action, expected }, fn,
      config, { evidence: 'full', evidenceKey: opts.evidenceKey })
  }
  const result = await fn()
  await page.locator('main').screenshot({
    path: `${config.runDir}/screenshots/${opts.evidenceKey}.png`,
    animations: 'disabled',
  })
  return result
}

async function selectOptionContaining(select: ReturnType<ActionPage['locator']>, text: string): Promise<string> {
  const option = select.locator('option').filter({ hasText: text }).first()
  try {
    await option.waitFor({ state: 'attached', timeout: 15_000 })
    const value = await option.getAttribute('value')
    if (!value) throw new HarnessError('SELECTOR_NOT_FOUND', `T-5 option ${text} has no value.`)
    await select.selectOption(value)
    return (await option.innerText()).trim()
  } catch (cause) {
    if (cause instanceof HarnessError) throw cause
    throw new HarnessError('SELECTOR_NOT_FOUND', `T-5 did not offer option ${text}.`, { cause })
  }
}

function previewDialog(page: ActionPage) {
  // The build under test predates dialog-import-preview and does not set role=dialog.
  return page.getByTestId('dialog-import-preview')
    .or(page.locator('.fixed.inset-0.z-50').filter({ hasText: 'معاينة استيراد البصمة' })).first()
}

export async function uploadPreview(page: ActionPage, input: ImportFileInput, opts: ActionOptions = {}): Promise<ImportPreviewResult> {
  return withEvidence(page, opts, 'Upload and preview a BioTime file', 'The selected file previews without writing punches.', async () => {
    await gotoScreen(page, SCREEN, {}, { config: opts.config })
    const opener = page.getByTestId(tid(SCREEN, 'import-upload'))
      .or(page.getByRole('button', { name: 'رفع ملف', exact: true })).first()
    await opener.click()
    // The current build has no upload-dialog test id or role=dialog.
    const modal = page.getByTestId('dialog-import-upload')
      .or(page.locator('.fixed.inset-0.z-50').filter({ hasText: 'رفع ملف بصمة جديد' })).first()
    await modal.waitFor({ state: 'visible' })
    const selects = modal.locator('select')
    const templateName = await selectOptionContaining(selects.nth(0), input.templateName ?? 'BioTime export')
    await selectOptionContaining(selects.nth(1), input.deviceSerial)
    const file = modal.locator('input[type="file"]')
    if (await file.count() !== 1) throw new HarnessError('SELECTOR_NOT_FOUND', 'T-5 upload dialog must contain one file input.')
    await file.setInputFiles(input.filePath)
    const action = modal.getByTestId('dialog-preview')
      .or(modal.getByRole('button', { name: /^معاينة/ })).first()
    const api = await clickAndWaitForApi<Record<string, unknown>>(action, {
      page, method: 'POST', urlPattern: /\/api\/import-previews$/,
      timeoutMs: 45_000,
    })
    const preview = previewDialog(page)
    await preview.waitFor({ state: 'visible', timeout: 30_000 })
    const body = object(api.json)
    const summary = object(body.summary)
    const confirm = preview.getByRole('button', { name: 'تأكيد وبدء الاستيراد', exact: true })
    const duplicateWarning = await preview.getByText('تنبيه تكرار', { exact: true }).isVisible().catch(() => false)
    return {
      fileName: input.filePath.split('/').at(-1) ?? input.filePath,
      templateName,
      deviceSerial: input.deviceSerial,
      httpStatus: api.status,
      previewId: stringOrNull(body.id),
      summary: {
        rows: numberOrNull(summary.rows),
        valid: numberOrNull(summary.valid),
        invalid: numberOrNull(summary.invalid),
        canConfirm: await confirm.isEnabled(),
        errors: (Array.isArray(summary.errors) ? summary.errors : []).map((value) => {
          const error = object(value)
          return {
            code: String(error.code ?? ''),
            message: String(error.message_ar ?? error.message_en ?? ''),
            sourceRow: numberOrNull(error.source_row_no),
          }
        }),
      },
      visiblePreviewRows: await preview.locator('table tbody tr').count(),
      duplicateWarning,
      duplicateOfBatchId: stringOrNull(body.duplicate_of_batch_id),
    }
  })
}

/** Uploads a manual timesheet CSV, maps its visible headers, and returns the row preview. */
export async function uploadTimesheetReasonPreview(
  page: ActionPage,
  input: TimesheetReasonPreviewInput,
  opts: ActionOptions = {},
): Promise<TimesheetReasonPreviewResult> {
  return withEvidence(page, opts, 'Preview a T-5 timesheet reason column', 'The mapped timesheet row shows the reason-name verdict.', async () => {
    await gotoScreen(page, SCREEN, {}, { config: opts.config })
    const mode = page.getByTestId('t5-timesheet-mode')
    await mode.waitFor({ state: 'visible' })
    if (await mode.getAttribute('aria-selected') !== 'true') await mode.click()

    const panel = page.getByTestId('t5-timesheet-panel')
    await panel.waitFor({ state: 'visible' })
    await panel.getByTestId('t5-timesheet-reason').selectOption({ label: input.defaultReasonName })
    const file = panel.getByTestId('t5-timesheet-file')
    await file.setInputFiles(input.filePath)
    const upload = await clickAndWaitForApi<Record<string, unknown>>(panel.getByTestId('t5-timesheet-upload'), {
      page, method: 'POST', urlPattern: /\/api\/attendance\/timesheet-imports(?:\?|$)/,
      timeoutMs: 45_000,
    })

    for (const [field, header] of Object.entries(input.mapping)) {
      await panel.getByTestId(`t5-timesheet-map-${field}`).selectOption({ label: header })
    }
    const preview = await clickAndWaitForApi<Record<string, unknown>>(panel.getByTestId('t5-timesheet-preview'), {
      page, method: 'PUT', urlPattern: /\/api\/attendance\/timesheet-imports\/[^/]+\/preview(?:\?|$)/,
      timeoutMs: 45_000,
    })
    await panel.getByTestId('t5-timesheet-counts').waitFor({ state: 'visible' })
    await panel.locator('table tbody tr').first().waitFor({ state: 'visible' })

    const uploadBody = object(upload.json)
    const previewBody = object(preview.json)
    const counts = object(previewBody.counts)
    const rows = Array.isArray(previewBody.rows) ? previewBody.rows.map((value) => {
      const row = object(value)
      return {
        rowNo: numberOrNull(row.row_no),
        employeeNumber: stringOrNull(row.employee_number),
        entryDate: stringOrNull(row.entry_date),
        verdict: stringOrNull(row.verdict),
        errorCodes: Array.isArray(row.error_codes) ? row.error_codes.map(String) : [],
        errorMessageAr: stringOrNull(row.error_message_ar),
      }
    }) : []

    return {
      fileName: input.filePath.split('/').at(-1) ?? input.filePath,
      uploadHttpStatus: upload.status,
      previewHttpStatus: preview.status,
      importId: stringOrNull(uploadBody.id),
      counts: {
        rows: numberOrNull(counts.rows),
        create: numberOrNull(counts.create),
        reject: numberOrNull(counts.reject),
      },
      rows,
      visibleRowTexts: await panel.locator('table tbody tr').allInnerTexts(),
    }
  })
}

/** Confirms the currently visible manual-timesheet preview and returns its real import result. */
export async function confirmTimesheetImport(page: ActionPage, opts: ActionOptions = {}): Promise<TimesheetConfirmationResult> {
  return withEvidence(page, opts, 'Confirm a T-5 manual timesheet import', 'The valid manual-timesheet row is stored and its result is visible.', async () => {
    const panel = page.getByTestId('t5-timesheet-panel')
    await panel.getByTestId('t5-timesheet-counts').waitFor({ state: 'visible' })
    await panel.getByTestId('t5-timesheet-confirm-open').click()
    const dialog = page.getByTestId('dialog-timesheet-confirm')
    await dialog.waitFor({ state: 'visible' })
    const response = await clickAndWaitForApi<Record<string, unknown>>(dialog.getByTestId('t5-timesheet-confirm'), {
      page, method: 'POST', urlPattern: /\/api\/attendance\/timesheet-imports\/[^/]+\/confirm(?:\?|$)/,
      timeoutMs: 45_000,
    })
    await dialog.waitFor({ state: 'hidden', timeout: 20_000 })
    const results = panel.getByTestId('t5-timesheet-results')
    await results.waitFor({ state: 'visible', timeout: 30_000 })
    const body = object(response.json)
    const counts = object(body.counts)
    const rows = Array.isArray(body.rows) ? body.rows.map((value) => {
      const row = object(value)
      return {
        rowNo: numberOrNull(row.row_no),
        outcome: stringOrNull(row.outcome),
        code: stringOrNull(row.code),
        attendanceRecordId: stringOrNull(row.attendance_record_id),
        entryDate: stringOrNull(row.entry_date),
      }
    }) : []
    return {
      httpStatus: response.status,
      importId: stringOrNull(body.id),
      status: stringOrNull(body.status),
      counts: {
        created: numberOrNull(counts.created),
        updated: numberOrNull(counts.updated),
        unchanged: numberOrNull(counts.unchanged),
        rejected: numberOrNull(counts.rejected),
        failed: numberOrNull(counts.failed),
      },
      rows,
      visibleRowTexts: await results.locator('table tbody tr').allInnerTexts(),
    }
  })
}

export async function confirmImport(page: ActionPage, opts: ActionOptions = {}): Promise<ImportConfirmationResult> {
  return withEvidence(page, opts, 'Confirm the BioTime import preview', 'One import batch is created or an existing duplicate is selected.', async () => {
    const modal = previewDialog(page)
    await modal.waitFor({ state: 'visible' })
    const confirm = modal.getByRole('button', { name: 'تأكيد وبدء الاستيراد', exact: true })
    if (!await confirm.isEnabled()) throw new ProductError('VISIBLE_ERROR', 'T-5 preview does not allow confirmation.')
    const api = await clickAndWaitForApi<Record<string, unknown>>(confirm, {
      page, method: 'POST', urlPattern: /\/api\/import-previews\/[^/]+\/confirm$/,
      timeoutMs: 45_000,
    })
    await modal.waitFor({ state: 'hidden', timeout: 20_000 })
    const body = object(api.json)
    const batch = object(body.batch)
    const sourceFileName = stringOrNull(batch.source_file_name)
    const visibleAfterConfirm = sourceFileName
      ? await page.locator('main').getByText(sourceFileName, { exact: false }).first().isVisible().catch(() => false)
      : false
    return {
      httpStatus: api.status,
      result: stringOrNull(body.result),
      batchId: stringOrNull(batch.id),
      batchStatus: stringOrNull(batch.status),
      sourceFileName,
      rowCount: numberOrNull(batch.row_count),
      insertedCount: numberOrNull(batch.inserted_count),
      quarantinedCount: numberOrNull(batch.quarantined_count),
      visibleAfterConfirm,
    }
  })
}

export async function probeDuplicateRefusal(
  page: ActionPage,
  input: ImportFileInput,
  opts: ActionOptions = {},
): Promise<{ preview: ImportPreviewResult; refusedAtPreview: boolean; refusedAtConfirm: boolean; duplicateReusedExisting: boolean; refusalHttpStatus: number | null; confirmation: ImportConfirmationResult | null }> {
  return withEvidence(page, opts, 'Probe duplicate BioTime file', 'The same file cannot create a second batch.', async () => {
    const preview = await uploadPreview(page, input)
    if (!preview.summary.canConfirm) {
      return { preview, refusedAtPreview: true, refusedAtConfirm: false, duplicateReusedExisting: false, refusalHttpStatus: null, confirmation: null }
    }
    try {
      const confirmation = await confirmImport(page)
      const duplicateReusedExisting = !!preview.duplicateOfBatchId
        && confirmation.result === 'duplicate'
        && confirmation.batchId === preview.duplicateOfBatchId
      return { preview, refusedAtPreview: false, refusedAtConfirm: false, duplicateReusedExisting, refusalHttpStatus: null, confirmation }
    } catch (error) {
      if (error instanceof ProductError && error.kind === 'API_NON_2XX' && error.status === 409) {
        return { preview, refusedAtPreview: false, refusedAtConfirm: true, duplicateReusedExisting: false, refusalHttpStatus: 409, confirmation: null }
      }
      throw error
    }
  })
}

export async function readCleaningReport(
  page: ActionPage,
  input: { sourceFileName: string; batchId?: string },
  opts: ActionOptions = {},
): Promise<CleaningReportResult> {
  return withEvidence(page, opts, 'Read the cleaning report', 'The selected batch exposes terminal cleaning counts.', async () => {
    const isCleaningReport = (response: { request(): { method(): string }; url(): string }) =>
      response.request().method() === 'GET'
      && /\/api\/imports\/[^/]+\/cleaning-report$/.test(new URL(response.url()).pathname)
    let responsePromise: ReturnType<typeof page.waitForResponse>
    if (input.batchId) {
      responsePromise = page.waitForResponse(isCleaningReport, { timeout: 25_000 })
      await gotoScreen(page, SCREEN, { batch: input.batchId }, { config: opts.config })
    } else {
      await gotoScreen(page, SCREEN, {}, { config: opts.config })
      const toggle = page.getByRole('button', { name: 'دفعات الاستيراد', exact: false }).first()
      await toggle.waitFor({ state: 'visible' })
      if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click()
      const matchingRows = page.locator('main table tbody tr').filter({ hasText: input.sourceFileName })
      await matchingRows.first().waitFor({ state: 'visible', timeout: 15_000 })
      const matchingCount = await matchingRows.count()
      if (matchingCount !== 1) {
        throw new HarnessError(
          matchingCount === 0 ? 'SELECTOR_NOT_FOUND' : 'SELECTOR_AMBIGUOUS',
          `T-5 source file ${input.sourceFileName} matched ${matchingCount} visible batches; pass batchId when it is not unique.`,
        )
      }
      responsePromise = page.waitForResponse(isCleaningReport, { timeout: 25_000 })
      await matchingRows.first().click()
    }
    let response = await responsePromise
    let payload = object(await response.json())
    const deadline = Date.now() + 90_000
    while (!TERMINAL.has(String(payload.status)) && Date.now() < deadline) {
      response = await page.waitForResponse((next) => next.request().method() === 'GET'
        && /\/api\/imports\/[^/]+\/cleaning-report$/.test(new URL(next.url()).pathname),
      { timeout: 10_000 })
      payload = object(await response.json())
    }
    if (!TERMINAL.has(String(payload.status))) throw new HarnessError('TIMEOUT', 'T-5 cleaning report did not reach a terminal state.')
    const reportHeading = page.locator('main').getByText(input.sourceFileName, { exact: false }).first()
    await reportHeading.waitFor({ state: 'visible', timeout: 15_000 })
    const labels = [
      'تكرارات مطوية', 'أزواج ضوضاء مستبعدة', 'بصمات موجودة مسبقاً',
      'أزواج مكوَّنة', 'بصمات غير مقترنة (طابور)', 'خروج يتيم (طابور)',
      'بصمات محجوزة', 'شفتات ليلية أُعيد اقترانها (FILO)',
    ]
    const visibleTiles: Record<string, string> = {}
    for (const label of labels) {
      const tile = page.getByText(label, { exact: true }).locator('xpath=..')
      if (await tile.isVisible().catch(() => false)) visibleTiles[label] = (await tile.innerText()).trim()
    }
    const totals = Object.fromEntries(Object.entries(object(payload.totals))
      .filter((entry): entry is [string, number] => typeof entry[1] === 'number'))
    const warningCodes = Array.isArray(payload.warnings)
      ? payload.warnings.map((value) => String(object(value).code ?? '')).filter(Boolean)
      : []
    const groups = Array.isArray(payload.rows) ? payload.rows : []
    const ruleGroups = groups.map((value) => {
      const row = object(value)
      return {
        rule: String(row.rule ?? ''), action: String(row.action ?? ''),
        actionCount: numberOrNull(row.action_count) ?? 0,
        punchCount: numberOrNull(row.punch_count) ?? 0,
      }
    })
    const download = page.getByRole('button', { name: 'تنزيل تقرير التنظيف', exact: true })
    const classification = page.locator('main').getByText(/^التصنيف:/).first()
    return {
      sourceFileName: input.sourceFileName,
      batchId: input.batchId ?? null,
      status: String(payload.status), totals, warningCodes, ruleGroups, visibleTiles,
      quarantineRowsVisible: await page.locator('main table tbody tr').count(),
      downloadControlVisible: await download.isVisible().catch(() => false),
      classificationStatusText: await classification.isVisible().catch(() => false) ? (await classification.innerText()).trim() : null,
    }
  })
}

export async function downloadCleaningReport(
  page: ActionPage,
  input: { sourceFileName: string; batchId?: string },
  opts: ActionOptions = {},
): Promise<{ offered: boolean; downloaded: boolean; suggestedFilename: string | null; visibleMessage: string | null }> {
  return withEvidence(page, opts, 'Download the cleaning report', 'The displayed download action yields a report file.', async () => {
    await readCleaningReport(page, input)
    const button = page.getByRole('button', { name: 'تنزيل تقرير التنظيف', exact: true })
    const offered = await button.isVisible().catch(() => false)
    if (!offered) return { offered: false, downloaded: false, suggestedFilename: null, visibleMessage: null }
    const downloadPromise = page.waitForEvent('download', { timeout: 3_000 }).catch(() => null)
    await button.click()
    const download = await downloadPromise
    if (download) {
      const filename = download.suggestedFilename()
      const config = opts.config ?? loadConfig()
      await download.saveAs(`${config.runDir}/data/${opts.evidenceKey ?? 't5-cleaning-report'}-${filename}`)
      return { offered: true, downloaded: true, suggestedFilename: filename, visibleMessage: null }
    }
    const message = page.getByText(/تم تجهيز تقرير التنظيف/).first()
    return {
      offered: true, downloaded: false, suggestedFilename: null,
      visibleMessage: await message.isVisible().catch(() => false) ? (await message.innerText()).trim() : null,
    }
  })
}

/** Diagnostic of the offered download: browser event, network, blob/anchor activity and console errors. */
export async function inspectCleaningDownload(
  page: ActionPage,
  input: { sourceFileName: string; batchId?: string },
  opts: ActionOptions = {},
): Promise<{ offered: boolean; downloaded: boolean; filename: string | null; requests: Array<{ method: string; path: string; status: number }>; blobUrls: number; anchorClicks: number; consoleErrors: string[]; visibleMessage: string | null }> {
  return withEvidence(page, opts, 'Inspect cleaning report download', 'The offered download creates a browser file.', async () => {
    await readCleaningReport(page, input)
    const button=page.getByRole('button',{name:'تنزيل تقرير التنظيف',exact:true})
    const offered=await button.isVisible().catch(()=>false)
    if(!offered)return{offered:false,downloaded:false,filename:null,requests:[],blobUrls:0,anchorClicks:0,consoleErrors:[],visibleMessage:null}
    const requests:Array<{method:string;path:string;status:number}>=[]
    const consoleErrors:string[]=[]
    const onResponse=(r:any)=>{const u=new URL(r.url());requests.push({method:r.request().method(),path:u.pathname+u.search,status:r.status()})}
    const onConsole=(m:any)=>{if(m.type()==='error')consoleErrors.push(m.text().slice(0,500))}
    page.on('response',onResponse);page.on('console',onConsole)
    await page.evaluate(()=>{
      const marker={blobUrls:0,anchorClicks:0}
      ;(window as any).__qp1CleaningDownloadMarker=marker
      const originalBlob=URL.createObjectURL.bind(URL)
      URL.createObjectURL=(blob:Blob|MediaSource)=>{marker.blobUrls++;return originalBlob(blob)}
      const originalClick=HTMLAnchorElement.prototype.click
      HTMLAnchorElement.prototype.click=function(){marker.anchorClicks++;return originalClick.call(this)}
    })
    const promise=page.waitForEvent('download',{timeout:12_000}).catch(()=>null)
    await button.click()
    const download=await promise
    const marker=await page.evaluate(()=>(window as any).__qp1CleaningDownloadMarker as {blobUrls:number;anchorClicks:number})
    const message=page.getByText(/تم تجهيز تقرير التنظيف/).first()
    page.off('response',onResponse);page.off('console',onConsole)
    return{offered,downloaded:!!download,filename:download?.suggestedFilename()??null,requests,blobUrls:marker.blobUrls,anchorClicks:marker.anchorClicks,consoleErrors,visibleMessage:await message.isVisible().catch(()=>false)?(await message.innerText()).trim():null}
  })
}
