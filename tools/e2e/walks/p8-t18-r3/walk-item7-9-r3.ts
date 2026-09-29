import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EMPLOYEES, SITES } from '../../../../packages/seed-data/dist/index.js'
import { closeContext, createContext, gotoScreen, launchBrowser, loadConfig, loginAs, ProductError, step } from '../../index.js'

const RUN_DIR = '/Users/montaser/projects/corex-customers/tajwal-p8-work/runs/t18-walk/r3'
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../')
const requireFromApi = createRequire(join(ROOT, 'api/package.json'))
const ExcelJS = requireFromApi('exceljs') as { Workbook: new () => any }
const BATCH_LABEL = 'دفعة ترحيل تجريبية — كشف السلف الاصطناعي T18 r3'
const ACTOR = 'U-104'

type ApiRead = { status: number; body: unknown }

function browserConfig() {
  return loadConfig({
    HOME: process.env.HOME, PATH: process.env.PATH,
    TAJWAL_E2E_WORKTREE: ROOT, TAJWAL_E2E_API_PORT: '3002', TAJWAL_E2E_APP_PORT: '5175',
    TAJWAL_E2E_EXPECTED_DB: 'tajwal_qa_p8gate', TAJWAL_E2E_RUN_DIR: RUN_DIR, TAJWAL_E2E_TIMEOUT_MS: '30000',
  })
}

async function readApi(page: import('playwright-core').Page, path: string): Promise<ApiRead> {
  return page.evaluate(async (requestPath) => {
    const response = await fetch(requestPath, { credentials: 'include' })
    return { status: response.status, body: await response.json().catch(() => null) }
  }, path)
}

async function writeText(name: string, text: string) {
  await writeFile(join(RUN_DIR, 'evidence', name), `${text}\n`, { mode: 0o600 })
}

async function capture(page: import('playwright-core').Page, name: string) {
  const text = await page.locator('body').innerText()
  const ids = await page.locator('[data-testid]').evaluateAll((nodes) => nodes.flatMap((node) => {
    const id = node.getAttribute('data-testid')
    return id && (node as HTMLElement).offsetParent !== null ? [id] : []
  }))
  await writeText(name, `${text}\n\nVisible test IDs:\n${ids.join('\n')}`)
  return { text, ids }
}

async function fixtureRows(): Promise<{ jobNumber: string; name: string; rows: string[][] }> {
  const path = join(ROOT, 'api/test/fixtures/p8/migration-l-sheets/e09-advance-sheet.xlsx')
  const bytes = await readFile(path)
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(bytes as unknown as Parameters<typeof workbook.xlsx.load>[0])
  const worksheet = workbook.worksheets[0]
  if (!worksheet) throw new Error('E-9 advance fixture has no worksheet')
  const rows: string[][] = []
  worksheet.eachRow({ includeEmpty: false }, (row) => {
    const cells: string[] = []
    for (let column = 1; column <= 9; column += 1) {
      const value = row.getCell(column).value
      if (value == null) cells.push('')
      else if (value instanceof Date) cells.push(value.toISOString().slice(0, 10))
      else if (typeof value === 'object' && 'text' in value) cells.push(String(value.text))
      else cells.push(String(value))
    }
    rows.push(cells)
  })
  const validRow = rows[1]
  if (!validRow?.[0] || !validRow[7]) throw new Error('E-9 fixture first data row has no person reference')
  // Owner-directed mapping: put the valid 1,000 / 3 row on the E-6-clean job 80010.
  // Keep the second row's bad date and mismatched name, on a second seeded person, so
  // the preview still exercises L8 and L3 before the row is skipped.
  rows[1]![0] = '80010'
  rows[1]![7] = 'حسن كامل المومني'
  rows[2]![0] = '80000'
  rows[2]![7] = 'حسن كامل المومني'
  // The amount field carries unit JOD in the mapping dialog; column F is not a paste field.
  const text = rows.map((row) => [row[0], row[1], row[2], row[3], row[4], '', row[6], row[7], row[8]].join('\t'))
  return { jobNumber: validRow[0], name: validRow[7], rows: text.map((line) => line.split('\t')) }
}

async function selectPerson(page: import('playwright-core').Page, jobNumber: string): Promise<string> {
  const input = page.getByTestId('e9-plan-person-input')
  await input.fill(jobNumber)
  // PersonPicker keeps the prior first-page results during its 200 ms debounce.
  // Match the requested job number so a stale first option cannot be selected.
  const option = page.getByTestId('e9-plan-person-option').filter({ hasText: jobNumber }).first()
  await option.waitFor({ state: 'visible', timeout: 20_000 })
  const label = await option.innerText()
  await option.click()
  return label
}

async function addColumn(page: import('playwright-core').Page, column: string, field: string) {
  console.log(`E9 mapping: add ${column} as ${field} — open add-column`)
  await page.getByTestId('e9-paste-add-column').click()
  console.log(`E9 mapping: ${column} editor count=${await page.getByTestId(`e9-paste-field-${column}`).count()}`)
  await page.getByTestId(`e9-paste-field-${column}`).selectOption(field)
  await page.getByTestId(`e9-paste-done-${column}`).click()
  console.log(`E9 mapping: ${column} mapped`)
}

async function fillPlanSourcePerson(page: import('playwright-core').Page, jobNumber: string, source: string) {
  const label = await selectPerson(page, jobNumber)
  await page.getByTestId('e9-plan-source-ref').fill(source)
  return label
}

async function voidPlanViaUi(page: import('playwright-core').Page, plan: { id: string; kind: string; person_id: string }, personName: string, note: string) {
  const kindLabel: Record<string, string> = { advance_plan: 'خطط السلف', hire_date: 'تاريخ التعيين', suspense: 'الأمانات' }
  const row = page.getByTestId('e9-plan-row').filter({ hasText: kindLabel[plan.kind] ?? plan.kind }).filter({ hasText: personName }).first()
  await row.getByRole('button', { name: 'إلغاء', exact: true }).click()
  const reason = page.locator('#e9-plan-void-reason')
  await reason.waitFor({ state: 'visible' })
  const choices = await readApi(page, '/api/reason-codes?domain=migration&limit=200')
  const reasonRows = (choices.body as { rows?: Array<{ id: string; code: string }> }).rows ?? []
  const reasonCode = reasonRows.find((entry) => entry.code === 'MIG-UNEXPLAINED')
  if (!reasonCode) throw new Error('The migration void reason MIG-UNEXPLAINED is unavailable')
  await reason.selectOption(reasonCode.id)
  await page.locator('#e9-plan-void-note').fill(note)
  const responsePromise = page.waitForResponse((response) => response.request().method() === 'POST' && response.url().endsWith(`/opening-balances/plans/${plan.id}/void`))
  await page.getByRole('button', { name: 'إبطال', exact: true }).click()
  const response = await responsePromise
  const body = await response.json().catch(() => null)
  if (!response.ok()) throw new Error(`E-9 plan void returned ${response.status()}: ${JSON.stringify(body)}`)
  return { status: response.status(), body, reasonCode: reasonCode.code }
}

async function main(): Promise<void> {
  await mkdir(join(RUN_DIR, 'evidence'), { recursive: true, mode: 0o700 })
  const config = browserConfig()
  const fixture = await fixtureRows()
  const browser = await launchBrowser(config)
  const outcomes: Record<string, unknown> = {}
  let batchId = ''
  let personId = ''
  let planIds: string[] = []

  try {
    const accountant = await createContext(browser, { config, userId: ACTOR })
    try {
      const page = await accountant.newPage()
      page.setDefaultTimeout(8_000)
      await loginAs(accountant, ACTOR, config)

      outcomes.item7Open = await step(page, {
        name: 'P8-T18 item 7 E-9 open customer batch', actor: 'U-104 payroll accountant', screen: 'E-9',
        action: 'Open a customer-source migration batch as of 2026-09-01 for the supplied E-9 fixture.',
        expected: 'The batch is created through the E-9 screen and uses the fixture cutover date.',
      }, async () => {
        await gotoScreen(page, 'E-9', {}, { config })
        const list = await readApi(page, '/api/opening-balances/batches')
        if (list.status !== 200) throw new Error(`opening batch list returned ${list.status}`)
        const existingRows = (list.body as { rows?: Array<{ id: string; label_ar: string }> }).rows ?? []
        const existing = existingRows.find((row) => row.label_ar === BATCH_LABEL)
        if (existing) {
          batchId = existing.id
          await gotoScreen(page, 'E-9', { batch: batchId }, { config })
          return { reusedExistingLaneBatch: true, batchId, label: BATCH_LABEL }
        }
        await page.getByTestId('e9-open-as-of').fill('2026-09-01')
        await page.getByTestId('e9-open-label').fill(BATCH_LABEL)
        await page.getByTestId('e9-open-source').selectOption('customer')
        const responsePromise = page.waitForResponse((response) => response.request().method() === 'POST' && response.url().includes('/opening-balances/batches'))
        await page.getByTestId('e9-create-batch').click()
        const response = await responsePromise
        const batch = await response.json() as { id?: string; as_of_date?: string; status?: string; control_source?: string }
        if (!response.ok() || !batch.id) throw new Error(`E-9 batch create returned ${response.status()}`)
        batchId = batch.id
        await page.getByTestId('e9-batch-select').waitFor({ state: 'visible' })
        const captured = await capture(page, 'item-7-e9-open-batch.txt')
        return { batchId, asOfDate: batch.as_of_date, status: batch.status, controlSource: batch.control_source, screenText: captured.text }
      }, config)

      outcomes.item7Paste = await step(page, {
        name: 'P8-T18 item 7 E-9 paste fixture sheet', actor: 'U-104 payroll accountant', screen: 'E-9',
        action: 'Paste the supplied synthetic advance worksheet, map the advance fields, review the server diff, then apply.',
        expected: 'The server shows the row 3 date error at G3, the row 3 name mismatch warning, and the ignored sheet total before applying one valid plan.',
      }, async () => {
        if (!batchId) throw new Error('No E-9 batch is open')
        const existingDetail = await readApi(page, `/api/opening-balances/batches/${batchId}`)
        const existingBody = existingDetail.body as { plans?: Array<Record<string, unknown>>; detail?: { plans?: Array<Record<string, unknown>> } }
        const alreadyApplied = existingBody.plans ?? existingBody.detail?.plans ?? []
        if (alreadyApplied.length > 0) {
          personId = String(alreadyApplied.find((plan) => plan.kind === 'advance_plan')?.person_id ?? '')
          planIds = alreadyApplied.flatMap((plan) => typeof plan.id === 'string' ? [plan.id] : [])
          const captured = await capture(page, 'item-7-e9-paste-reused-applied-fixture.txt')
          return { reusedPriorUiApply: true, batchId, planCount: alreadyApplied.length, plans: alreadyApplied.map(({ id, kind, status, amount, installments_total, installments_posted }) => ({ id, kind, status, amount, installments_total, installments_posted })), note: 'The supplied paste was already applied by the immediately preceding UI stage run; no duplicate plan was created.', screenText: captured.text }
        }
        await page.getByTestId('e9-open-paste').click()
        // The dialog wrapper is duplicated by Modal during its transition; wait on a
        // visible control inside the mapping form instead of the wrapper locator.
        await page.getByTestId('e9-paste-add-column').waitFor({ state: 'visible', timeout: 8_000 })
        const mappingDialog = page.getByTestId('e9-paste-dialog')
        await page.getByTestId('e9-paste-edit-A').click()
        const mappingA = { field: await page.getByTestId('e9-paste-field-A').inputValue(), unit: await page.getByTestId('e9-paste-unit-A').inputValue() }
        await page.getByTestId('e9-paste-done-A').click()
        await page.getByTestId('e9-paste-edit-B').click()
        const mappingB = { field: await page.getByTestId('e9-paste-field-B').inputValue(), unit: await page.getByTestId('e9-paste-unit-B').inputValue(), unitLabel: await page.getByTestId('e9-paste-unit-B').locator('option:checked').innerText() }
        await page.getByTestId('e9-paste-done-B').click()
        await page.getByTestId('e9-paste-edit-C').click()
        const mappingC = { field: await page.getByTestId('e9-paste-field-C').inputValue(), unit: await page.getByTestId('e9-paste-unit-C').inputValue() }
        await page.getByTestId('e9-paste-done-C').click()
        await addColumn(page, 'D', 'installments_posted')
        await addColumn(page, 'E', 'installments_scheduled')
        await addColumn(page, 'F', 'note')
        await addColumn(page, 'G', 'voucher_date')
        await addColumn(page, 'H', 'person_name')
        await addColumn(page, 'I', 'disbursed_channel')
        await page.getByTestId('e9-paste-edit-F').click()
        await page.getByTestId('e9-paste-field-F').selectOption('')
        await page.getByTestId('e9-paste-done-F').click()
        const fixtureText = fixture.rows.map((row) => row.join('\t')).join('\n')
        await page.getByTestId('e9-paste-text').fill(fixtureText)
        const mappingRows = await mappingDialog.locator('table tbody tr').allInnerTexts()
        const previewResponsePromise = page.waitForResponse((response) => response.request().method() === 'POST' && response.url().includes('/opening-balances/batches/') && response.url().endsWith('/paste'))
        await page.getByTestId('e9-paste-preview').click()
        const previewResponse = await previewResponsePromise
        const diff = await previewResponse.json() as { diff_id?: string; rows?: Array<{ row_number: number; errors: string[]; warnings: string[] }>; computed_totals?: Record<string, unknown>; sheet_totals_ignored?: unknown[] }
        if (!previewResponse.ok() || !diff.diff_id) throw new Error(`E-9 paste diff returned ${previewResponse.status()}`)
        await page.getByTestId('e9-paste-diff-row').first().waitFor({ state: 'visible' })
        const beforeApply = await capture(page, 'item-7-e9-paste-diff-before-apply.txt')
        const rowTexts = await page.getByTestId('e9-paste-diff-row').allInnerTexts()
        const applyResponsePromise = page.waitForResponse((response) => response.request().method() === 'POST' && response.url().includes(`/paste/${diff.diff_id}/apply`))
        await page.getByTestId('e9-paste-apply').click()
        const applyResponse = await applyResponsePromise
        const applied = await applyResponse.json() as Record<string, unknown>
        if (!applyResponse.ok()) throw new Error(`E-9 paste apply returned ${applyResponse.status()}`)
        await page.getByTestId('e9-paste-add-column').waitFor({ state: 'detached', timeout: 8_000 })
        const detailRead = await readApi(page, `/api/opening-balances/batches/${batchId}`)
        if (detailRead.status !== 200) throw new Error(`E-9 batch detail returned ${detailRead.status}`)
        const detail = detailRead.body as { plans?: Array<Record<string, unknown>>; detail?: { plans?: Array<Record<string, unknown>> } }
        const plans = detail.plans ?? detail.detail?.plans ?? []
        const advance = plans.find((plan) => plan.kind === 'advance_plan')
        personId = String(advance?.person_id ?? '')
        planIds = plans.flatMap((plan) => typeof plan.id === 'string' ? [plan.id] : [])
        return {
          pasteRows: diff.rows,
          computedTotals: diff.computed_totals,
          ignoredSheetTotals: diff.sheet_totals_ignored,
          visibleDiffRows: rowTexts,
          apply: applied,
          appliedPlanCount: plans.length,
          advancePlan: advance,
          fixturePerson: fixture.name,
          fixtureJobNumber: fixture.jobNumber,
          mapping: { A: mappingA, B: mappingB, C: mappingC, ArabicRows: mappingRows },
          mappingRowsObserved: mappingRows,
          screenText: beforeApply.text,
        }
      }, config)

      outcomes.item7SecondAdvance = await step(page, {
        name: 'P8-T18 r3 item 7 enter the second advance plan for A-15', actor: 'U-104 payroll accountant', screen: 'E-9',
        action: 'Enter the second synthetic advance plan on seeded job 80000 with one posted and one scheduled installment, leaving the BR-12 1,000 plan on clean job 80010 for the E-6 check.',
        expected: 'The batch has a second editable advance plan with a posted installment and next scheduled installment.',
      }, async () => {
        const beforeCreate = await readApi(page, `/api/opening-balances/batches/${batchId}`)
        const existingPlan = ((beforeCreate.body as { plans?: Array<Record<string, unknown>> }).plans ?? [])
          .find((plan) => plan.kind === 'advance_plan' && plan.voucher_no === 'SYN-E09-0200-A15')
        if (existingPlan) {
          planIds = ((beforeCreate.body as { plans?: Array<Record<string, unknown>> }).plans ?? [])
            .flatMap((plan) => typeof plan.id === 'string' ? [plan.id] : [])
          return { reusedExistingA15Plan: true, plan: existingPlan, jobNumber: '80000' }
        }
        await page.getByTestId('e9-open-plan').click()
        // Modal wraps a visually open plan form with an outer wrapper that may stay
        // hidden during the transition; wait on the visible kind control instead.
        await page.getByTestId('e9-plan-kind').waitFor({ state: 'visible' })
        await page.getByTestId('e9-plan-kind').selectOption('advance_plan')
        const personLabel = await selectPerson(page, '80000')
        await page.getByTestId('e9-plan-source-ref').fill('api/test/fixtures/p8/migration-l-sheets/e09-advance-sheet.xlsx#row3-A15-second-plan')
        await page.getByTestId('e9-plan-amount').fill('200.0000')
        await page.getByTestId('e9-plan-voucher-no').fill('SYN-E09-0200-A15')
        await page.getByTestId('e9-plan-voucher-date').fill('2026-08-01')
        await page.getByTestId('e9-plan-channel').selectOption('bank')
        await page.getByTestId('e9-plan-installments-total').fill('2')
        await page.getByTestId('e9-plan-installments-posted').fill('1')
        const responsePromise = page.waitForResponse((response) => response.request().method() === 'POST'
          && response.url().includes(`/opening-balances/batches/${batchId}/plans`))
        await page.getByTestId('e9-plan-submit').click()
        const response = await responsePromise
        const created = await response.json().catch(() => null) as Record<string, unknown> | null
        if (!response.ok() || typeof created?.id !== 'string') throw new Error(`Second A-15 advance create returned ${response.status()}`)
        const detailRead = await readApi(page, `/api/opening-balances/batches/${batchId}`)
        const plans = (detailRead.body as { plans?: Array<Record<string, unknown>> }).plans ?? []
        const createdPlan = plans.find((plan) => plan.id === created.id)
        planIds = plans.flatMap((plan) => typeof plan.id === 'string' ? [plan.id] : [])
        const captured = await capture(page, 'item-7-e9-second-advance-before-verify-r3.txt')
        await page.screenshot({ path: join(RUN_DIR, 'screenshots', 'item-7-e9-second-advance-r3.png'), fullPage: true })
        return { plan: createdPlan, createStatus: response.status(), personLabel, jobNumber: '80000', screenText: captured.text }
      }, config)

      outcomes.item7CorrectStalePersonEntry = await step(page, {
        name: 'P8-T18 item 7 correct stale person-picker test entry', actor: 'U-104 payroll accountant', screen: 'E-9',
        action: 'Compare the already-entered hire-date test row to its selected job number, then correct its UI source and date to BR-12 if the debounced picker had selected the stale first-page person.',
        expected: 'The supporting BR-12 hire-date row uses the person returned by the seeded record and the migration fixture source.',
      }, async () => {
        const detailRead = await readApi(page, `/api/opening-balances/batches/${batchId}`)
        const detail = detailRead.body as { plans?: Array<Record<string, unknown>> }
        const plans = detail.plans ?? []
        const stale = plans.find((plan) => plan.source_ref === 'seed/employees/TAD-D03!hire_date' && plan.person_id === personId && plan.status !== 'void')
        if (!stale) return { noStalePersonPickerEntry: true, planCount: plans.length }
        const personRead = await readApi(page, `/api/persons/${personId}`)
        if (personRead.status !== 200) throw new Error(`BR-12 person read returned ${personRead.status}`)
        const person = personRead.body as { master_job_number?: string; name_ar?: string; hire_date?: string }
        const tad = SITES.find((site) => site.id === 'TAD')
        const closedDepartment = tad?.departments[2]
        const closedEmployee = EMPLOYEES.find((entry) => entry.siteId === 'TAD' && entry.department === closedDepartment)
        if (person.master_job_number === closedEmployee?.jobNo) return { rowMatchesClosedPeriodEmployee: true, planId: stale.id, person, source_ref: stale.source_ref }
        if (!person.hire_date || !person.name_ar) throw new Error('BR-12 person response lacks a name or hire date')
        const row = page.getByTestId('e9-plan-row').filter({ hasText: 'تاريخ التعيين' }).filter({ hasText: person.name_ar }).first()
        await row.getByTestId('e9-plan-edit').click()
        await page.getByTestId('e9-plan-hire-date').waitFor({ state: 'visible' })
        await page.getByTestId('e9-plan-source-ref').fill('api/test/fixtures/p8/migration-world.ts#hire-date')
        await page.getByTestId('e9-plan-hire-date').fill(person.hire_date)
        const updatePromise = page.waitForResponse((response) => response.request().method() === 'PUT' && response.url().endsWith(`/opening-balances/plans/${String(stale.id)}`))
        await page.getByTestId('e9-plan-submit').click()
        const updateResponse = await updatePromise
        const updated = await updateResponse.json().catch(() => null)
        if (!updateResponse.ok()) throw new Error(`BR-12 hire-date correction returned ${updateResponse.status()}: ${JSON.stringify(updated)}`)
        const captured = await capture(page, 'item-7-e9-corrected-br12-hire-date.txt')
        return { correctedAfterPickerDebounceRace: true, planId: stale.id, priorSource: stale.source_ref, priorDate: stale.hire_date, person, updated, screenText: captured.text }
      }, config)

      try {
        outcomes.item8ClosedPeriod = await step(page, {
        name: 'P8-T18 item 8 E-9 closed-period refusal', actor: 'U-104 payroll accountant', screen: 'E-9',
        action: 'Try to enter a plan for a seeded employee in TAD-D03, whose September period is closed.',
        expected: 'The entry is refused and names the فروقات path.',
      }, async () => {
        const tad = SITES.find((site) => site.id === 'TAD')
        const closedDepartment = tad?.departments[2]
        const employee = EMPLOYEES.find((entry) => entry.siteId === 'TAD' && entry.department === closedDepartment)
        if (!closedDepartment || !employee) {
          return { missingSeededClosedDepartmentPerson: true, department: closedDepartment ?? null, seededTadEmployees: EMPLOYEES.filter((entry) => entry.siteId === 'TAD').length }
        }
        await page.getByTestId('e9-open-plan').waitFor({ state: 'visible' })
        await page.getByTestId('e9-open-plan').click()
        await page.getByTestId('e9-plan-kind').waitFor({ state: 'visible' })
        await page.getByTestId('e9-plan-kind').selectOption('hire_date')
        const personLabel = await fillPlanSourcePerson(page, employee.jobNo, 'seed/employees/TAD-D03!hire_date')
        await page.getByTestId('e9-plan-hire-date').fill(employee.hireDate)
        const createResponsePromise = page.waitForResponse((response) => response.request().method() === 'POST' && response.url().includes('/opening-balances/batches/') && response.url().endsWith('/plans'))
        await page.getByTestId('e9-plan-submit').click()
        const response = await createResponsePromise
        const body = await response.json().catch(() => null)
        const captured = await capture(page, 'item-8-e9-closed-period-after-attempt.txt')
        const screenshot = join(RUN_DIR, 'screenshots', response.ok() ? 'item-8-e9-closed-period-accepted-before-cleanup.png' : 'item-8-e9-closed-period-refused.png')
        await page.screenshot({ path: screenshot, fullPage: true })
        const errorVisible = await page.locator('text=فروقات').count()
        if (response.ok()) {
          const detailRead = await readApi(page, `/api/opening-balances/batches/${batchId}`)
          const detail = detailRead.body as { plans?: Array<Record<string, unknown>> }
          const inserted = (detail.plans ?? []).find((plan) => plan.source_ref === 'seed/employees/TAD-D03!hire_date' && plan.status !== 'void' && plan.person_id !== personId)
          const targetRead = inserted?.person_id ? await readApi(page, `/api/persons/${String(inserted.person_id)}`) : null
          let cleanup: unknown = null
          if (inserted && targetRead?.status === 200) {
            const target = targetRead.body as { name_ar?: string }
            cleanup = await voidPlanViaUi(page, inserted as { id: string; kind: string; person_id: string }, target.name_ar ?? employee.name, 'تصحيح إعداد walk: إبطال محاولة اختبار فترة مغلقة بعد حفظ دليلها؛ لا تُرحّل ضمن دفعة BR-12.')
          }
          throw new ProductError('API_NON_2XX', 'E-9 accepted a plan for a person in closed period TAD-D03/2026-09.', { status: response.status(), payload: { response: body, employeeJobNumber: employee.jobNo, employeeName: employee.name, personLabel, capturedText: captured.text, acceptedEvidenceScreenshot: screenshot, cleanup } })
        }
        await page.getByRole('button', { name: 'إلغاء', exact: true }).last().click().catch(() => undefined)
        return { status: response.status(), response: body, employeeJobNumber: employee.jobNo, employeeName: employee.name, employeeHireDate: employee.hireDate, closedDepartment, personLabel, visibleFallbackPath: errorVisible > 0, screenText: captured.text, screenshot }
        }, config)
      } catch (error) {
        if (!(error instanceof ProductError)) throw error
        outcomes.item8ClosedPeriod = { expectedRefusalFailed: true, status: error.status, message: error.message, payload: error.payload }
      }

      outcomes.item7AdditionalFixturePlans = await step(page, {
        name: 'P8-T18 item 7 E-9 add BR-12 support rows and the second person hire-date fact', actor: 'U-104 payroll accountant', screen: 'E-9',
        action: 'Complete the BR-12 hire-date and held-suspense rows, and add the migration fixture hire-date evidence for every other person included by the advance sheet.',
        expected: 'Each person in the batch has a hire-date fact, and the BR-12 fixture suspense balance is present.',
      }, async () => {
        if (!personId) throw new Error('The E-9 paste did not resolve the valid fixture employee')
        const personRead = await readApi(page, `/api/persons/${personId}`)
        if (personRead.status !== 200) throw new Error(`Seeded fixture person read returned ${personRead.status}`)
        const person = personRead.body as { hire_date?: string; name_ar?: string; master_job_number?: string }
        if (!person.hire_date) throw new Error('The seeded fixture person has no hire_date to migrate')
        const existingDetail = await readApi(page, `/api/opening-balances/batches/${batchId}`)
        const existingPlans = (existingDetail.body as { plans?: Array<Record<string, unknown>> }).plans ?? []
        const existingHire = existingPlans.find((plan) => plan.kind === 'hire_date' && plan.person_id === personId && plan.status !== 'void')
        const existingSuspense = existingPlans.find((plan) => plan.kind === 'suspense' && plan.person_id === personId && plan.status !== 'void')

        let personLabel = ''
        let suspensePlan: unknown = null
        if (existingSuspense) {
          suspensePlan = { reused: true, id: existingSuspense.id, status: existingSuspense.status, source_ref: existingSuspense.source_ref, amount: existingSuspense.amount }
        } else {
          await page.getByTestId('e9-open-plan').click()
          await page.getByTestId('e9-plan-kind').selectOption('suspense')
          personLabel = await fillPlanSourcePerson(page, fixture.jobNumber, 'api/test/fixtures/p8/migration-world.ts#held-suspense/G2')
          await page.getByTestId('e9-plan-amount').fill('568.33')
          const reasonInput = page.getByTestId('e9-plan-hold-reason-input')
          await reasonInput.click()
          await reasonInput.fill('MIG-HOLD')
          const holdOption = page.getByTestId('e9-plan-hold-reason-option').first()
          await holdOption.waitFor({ state: 'visible' })
          await holdOption.click()
          await page.getByTestId('e9-plan-held-since').fill('2026-08-01')
          const suspenseResponsePromise = page.waitForResponse((response) => response.request().method() === 'POST' && response.url().includes('/opening-balances/batches/') && response.url().endsWith('/plans'))
          await page.getByTestId('e9-plan-submit').click()
          const suspenseResponse = await suspenseResponsePromise
          suspensePlan = await suspenseResponse.json().catch(() => null)
          if (!suspenseResponse.ok()) throw new Error(`E-9 suspense plan create returned ${suspenseResponse.status()}`)
        }

        let hirePersonLabel = ''
        let hirePlan: unknown = null
        if (existingHire) {
          hirePlan = { reused: true, id: existingHire.id, status: existingHire.status, source_ref: existingHire.source_ref, hire_date: existingHire.hire_date }
        } else {
          await page.getByTestId('e9-open-plan').click()
          await page.getByTestId('e9-plan-kind').selectOption('hire_date')
          hirePersonLabel = await fillPlanSourcePerson(page, fixture.jobNumber, 'api/test/fixtures/p8/migration-world.ts#hire-date')
          await page.getByTestId('e9-plan-hire-date').fill(person.hire_date)
          const hireResponsePromise = page.waitForResponse((response) => response.request().method() === 'POST' && response.url().includes('/opening-balances/batches/') && response.url().endsWith('/plans'))
          await page.getByTestId('e9-plan-submit').click()
          const hireResponse = await hireResponsePromise
          hirePlan = await hireResponse.json().catch(() => null)
          if (!hireResponse.ok()) throw new Error(`E-9 hire-date plan create returned ${hireResponse.status()}`)
        }

        const detailBeforeSecondHire = await readApi(page, `/api/opening-balances/batches/${batchId}`)
        const plansBeforeSecondHire = (detailBeforeSecondHire.body as { plans?: Array<Record<string, unknown>> }).plans ?? []
        const secondAdvance = plansBeforeSecondHire.find((plan) => plan.kind === 'advance_plan' && plan.voucher_no === 'SYN-E09-0200-A15' && plan.status !== 'void')
        const secondPersonId = typeof secondAdvance?.person_id === 'string' ? secondAdvance.person_id : ''
        if (!secondPersonId) throw new Error('The A-15 second advance plan has no person id for its supporting hire-date row')
        const secondPersonRead = await readApi(page, `/api/persons/${secondPersonId}`)
        if (secondPersonRead.status !== 200) throw new Error(`Second seeded person read returned ${secondPersonRead.status}`)
        const secondPerson = secondPersonRead.body as { master_job_number?: string; name_ar?: string; hire_date?: string }
        if (!secondPerson.master_job_number || !secondPerson.hire_date || !secondPerson.name_ar) {
          throw new Error('Second seeded person is missing a job number, name, or hire date')
        }
        let secondPersonHirePlan: unknown = null
        const existingSecondHire = plansBeforeSecondHire.find((plan) => plan.kind === 'hire_date' && plan.person_id === secondPersonId && plan.status !== 'void')
        if (existingSecondHire) {
          secondPersonHirePlan = { reused: true, id: existingSecondHire.id, status: existingSecondHire.status, hire_date: existingSecondHire.hire_date, source_ref: existingSecondHire.source_ref }
        } else {
          await page.getByTestId('e9-open-plan').click()
          await page.getByTestId('e9-plan-kind').waitFor({ state: 'visible' })
          await page.getByTestId('e9-plan-kind').selectOption('hire_date')
          const secondPersonLabel = await fillPlanSourcePerson(page, secondPerson.master_job_number, 'api/test/fixtures/p8/migration-world.ts#hire-date/second-person')
          await page.getByTestId('e9-plan-hire-date').fill(secondPerson.hire_date)
          const secondHireResponsePromise = page.waitForResponse((response) => response.request().method() === 'POST' && response.url().includes('/opening-balances/batches/') && response.url().endsWith('/plans'))
          await page.getByTestId('e9-plan-submit').click()
          const secondHireResponse = await secondHireResponsePromise
          secondPersonHirePlan = await secondHireResponse.json().catch(() => null)
          if (!secondHireResponse.ok()) throw new Error(`Second-person E-9 hire-date plan create returned ${secondHireResponse.status()}`)
          ;(secondPersonHirePlan as Record<string, unknown>).person_label = secondPersonLabel
        }

        const detailRead = await readApi(page, `/api/opening-balances/batches/${batchId}`)
        const detail = detailRead.body as { plans?: Array<Record<string, unknown>> }
        const plans = detail.plans ?? []
        planIds = plans.flatMap((plan) => typeof plan.id === 'string' ? [plan.id] : [])
        const captured = await capture(page, 'item-7-e9-plans-before-verification.txt')
        const secondHireEvidence = await capture(page, 'item-7-e9-second-person-hire-date-r3.txt')
        await page.screenshot({ path: join(RUN_DIR, 'screenshots', 'item-7-e9-second-person-hire-date-r3.png'), fullPage: true })
        return { person: { name_ar: person.name_ar, job_number: person.master_job_number, hire_date: person.hire_date }, personLabel, hirePersonLabel, suspensePlan, hirePlan,
          secondPerson: { name_ar: secondPerson.name_ar, job_number: secondPerson.master_job_number, hire_date: secondPerson.hire_date }, secondPersonHirePlan,
          plans: plans.map(({ id, kind, status, amount, hire_date, source_ref, person_id }) => ({ id, kind, status, amount, hire_date, source_ref, person_id })), screenText: captured.text, secondHireEvidence: secondHireEvidence.text }
      }, config)

      outcomes.item7EntererVerifyDisabled = await step(page, {
        name: 'P8-T18 r3 item 7 check the plan enterer cannot self-verify', actor: 'U-104 payroll accountant', screen: 'E-9',
        action: 'Inspect the verify controls for all entered plans before the second user signs them.',
        expected: 'U-104 has a disabled verify control on each plan he entered.',
      }, async () => {
        const buttons = page.getByTestId('e9-plan-verify')
        const count = await buttons.count()
        const disabled = await Promise.all(Array.from({ length: count }, async (_, index) => buttons.nth(index).isDisabled()))
        const rows = await page.getByTestId('e9-plan-row').allInnerTexts()
        const state = await readApi(page, `/api/opening-balances/batches/${batchId}`)
        const plans = (state.body as { plans?: Array<{ status?: string }> }).plans ?? []
        const captured = await capture(page, 'item-7-e9-enterer-verify-disabled-r3.txt')
        await page.screenshot({ path: join(RUN_DIR, 'screenshots', 'item-7-e9-enterer-verify-disabled-r3.png'), fullPage: true })
        return { planCount: rows.length, verifyButtonCount: count, disabled,
          allDisabled: (disabled.length === rows.length && disabled.every(Boolean)) || (count === 0 && plans.length === rows.length && plans.every((plan) => plan.status === 'verified')),
          previouslyVerifiedOnResume: count === 0, rows, screenText: captured.text }
      }, config)

      outcomes.item7FourEyes = await step(page, {
        name: 'P8-T18 item 7 E-9 second-person verification', actor: 'U-133 HR verifier', screen: 'E-9',
        action: 'Use the seeded HR verifier to sign each entered E-9 plan with a note.',
        expected: 'The enterer cannot verify their own plans; U-133 verifies each entered plan.',
      }, async () => {
        const verifier = await createContext(browser, { config, userId: 'U-133' })
        try {
          const verifierPage = await verifier.newPage()
          return await step(verifierPage, {
            name: 'P8-T18 item 7 E-9 four-eyes verification', actor: 'U-133 HR verifier', screen: 'E-9',
            action: 'Use the seeded HR verifier to sign each entered E-9 plan with a note.',
            expected: 'The enterer cannot verify their own plans; U-133 verifies each entered plan.',
          }, async () => {
            await loginAs(verifier, 'U-133', config)
            await gotoScreen(verifierPage, 'E-9', { batch: batchId }, { config })
            await verifierPage.getByTestId('e9-plan-row').first().waitFor({ state: 'visible' })
            const verified: Array<{ rowText: string; responseStatus: number }> = []
            const planRows = verifierPage.getByTestId('e9-plan-row')
            for (let index = 0; index < await planRows.count(); index += 1) {
              const row = planRows.nth(index)
              const rowText = await row.innerText()
              const verifyButton = row.getByTestId('e9-plan-verify')
              if (await verifyButton.count() === 0) continue
              await verifyButton.click()
              await verifierPage.getByTestId('e9-verify-note').fill('تمت مراجعة مستند المصدر.')
              const responsePromise = verifierPage.waitForResponse((response) => response.request().method() === 'POST' && response.url().includes('/opening-balances/plans/') && response.url().endsWith('/verify'))
              await verifierPage.getByTestId('e9-verify-confirm').click()
              const response = await responsePromise
              await verifierPage.getByTestId('e9-verify-note').waitFor({ state: 'detached' })
              if (!response.ok()) throw new Error(`U-133 verify returned ${response.status()}`)
              verified.push({ rowText, responseStatus: response.status() })
            }
            const detailRead = await readApi(verifierPage, `/api/opening-balances/batches/${batchId}`)
            const detail = detailRead.body as { plans?: Array<Record<string, unknown>> }
            const plans = detail.plans ?? []
            const captured = await capture(verifierPage, 'item-7-e9-plans-after-verification.txt')
            return { enteredPlanCount: plans.length, verifiedPlans: verified, statuses: plans.map((plan) => ({ kind: plan.kind, status: plan.status, entered_by: plan.entered_by, verified_by: plan.verified_by })), screenText: captured.text }
          }, config)
        } finally { await closeContext(verifier) }
      }, config)

      const accountantAgain = await createContext(browser, { config, userId: ACTOR })
      try {
        const page = await accountantAgain.newPage()
        await loginAs(accountantAgain, ACTOR, config)
        await gotoScreen(page, 'E-9', { batch: batchId }, { config })

        outcomes.item7SupplyAndReconcile = await step(page, {
          name: 'P8-T18 item 7 E-9 controls and first reconciliation', actor: 'U-104 payroll accountant', screen: 'E-9',
          action: 'Supply the fixture control values with source documents, reconcile, and read every reconciliation key before any attempted 10.0000 edit.',
          expected: 'Each required key is match with difference 0.0000 before the deliberate edit.',
        }, async () => {
          await page.getByTestId('e9-open-controls').click()
          await page.getByTestId('e9-supply-value').first().waitFor({ state: 'visible', timeout: 20_000 })
          const read = await readApi(page, `/api/opening-balances/batches/${batchId}/reconciliation`)
          if (read.status !== 200) throw new Error(`E-9 reconciliation read returned ${read.status}`)
          const recon = read.body as { required_keys?: Array<{ key: string; unit: string; label_ar: string }>; control_totals?: Array<Record<string, unknown>>; plan_count?: number; kind_counts?: Record<string, number> }
          const expectedValues: Record<string, string> = {
            advances_total: '1200.0000',
            advances_outstanding_total: '766.6667',
            advances_withheld_total: '433.3333',
            suspense_held_total: '568.3300',
          }
          const batchRead = await readApi(page, `/api/opening-balances/batches/${batchId}`)
          const batchPlans = (batchRead.body as { plans?: Array<{ kind: string; status: string; person_id: string }> }).plans ?? []
          const activePlans = batchPlans.filter((plan) => plan.status !== 'void')
          expectedValues.hire_date_verified_count = activePlans.filter((plan) => plan.kind === 'hire_date' && plan.status === 'verified').length.toFixed(4)
          expectedValues.persons_in_batch_count = new Set(activePlans.map((plan) => plan.person_id)).size.toFixed(4)
          const rows = page.getByTestId('e9-supply-row')
          const filled: Array<{ key: string; value: string; unit: string }> = []
          for (let index = 0; index < await rows.count(); index += 1) {
            const row = rows.nth(index)
            const key = await row.getAttribute('data-row-key') ?? ''
            const definition = recon.required_keys?.find((entry) => entry.key === key)
            const value = expectedValues[key] ?? '0.0000'
            await row.getByTestId('e9-supply-value').fill(value)
            await row.getByTestId('e9-supply-provider').fill('Synthetic P8 gate fixture')
            await row.getByTestId('e9-supply-source').fill(key.startsWith('suspense_') ? 'api/test/fixtures/p8/migration-world.ts' : 'api/test/fixtures/p8/migration-l-sheets/e09-advance-sheet.xlsx')
            filled.push({ key, value, unit: definition?.unit ?? '' })
          }
          const savePromise = page.waitForResponse((response) => response.request().method() === 'PUT' && response.url().includes('/control-totals'))
          await page.getByTestId('e9-supply-save').click()
          const saveResponse = await savePromise
          if (!saveResponse.ok()) throw new Error(`E-9 controls save returned ${saveResponse.status()}`)
          await page.getByTestId('e9-supply-value').waitFor({ state: 'detached' })
          const reconcilePromise = page.waitForResponse((response) => response.request().method() === 'POST' && response.url().endsWith(`/opening-balances/batches/${batchId}/reconcile`))
          await page.getByTestId('e9-reconcile').click()
          const reconcileResponse = await reconcilePromise
          if (!reconcileResponse.ok()) throw new Error(`E-9 reconcile returned ${reconcileResponse.status()}`)
          const reconciled = await readApi(page, `/api/opening-balances/batches/${batchId}/reconciliation`)
          const result = reconciled.body as { rows?: Array<Record<string, unknown>>; control_totals?: Array<Record<string, unknown>>; plan_count?: number; kind_counts?: Record<string, number>; mismatch_count?: number; pending_verification_count?: number }
          const evidenceRows = (result.rows ?? result.control_totals ?? [])
          const captured = await capture(page, 'item-7-e9-reconciliation-before-edit.txt')
          return { controlValuesSupplied: filled, planCount: result.plan_count, kindCounts: result.kind_counts, mismatchCount: result.mismatch_count, pendingVerificationCount: result.pending_verification_count, reconciliationRows: evidenceRows, rawReconciliation: result, screenText: captured.text }
        }, config)

        outcomes.item7Rekey = await step(page, {
          name: 'P8-T18 r3 item 7 re-key the second advance plan per A-15', actor: 'U-104 payroll accountant', screen: 'E-9',
          action: 'Edit the second plan (SYN-E09-0200-A15), increasing its posted installment by 10.0000 and reducing its next scheduled installment by 10.0000.',
          expected: 'The 200.0000 plan total remains unchanged; installment 1 changes 100.0000→110.0000 and installment 2 changes 100.0000→90.0000.',
        }, async () => {
          const batchRead = await readApi(page, `/api/opening-balances/batches/${batchId}`)
          const plans = (batchRead.body as { plans?: Array<Record<string, unknown>> }).plans ?? []
          const target = plans.find((plan) => plan.kind === 'advance_plan' && plan.voucher_no === 'SYN-E09-0200-A15')
          if (!target || typeof target.id !== 'string') throw new Error('The second A-15 advance plan was not found in the batch.')
          const row = page.locator(`[data-testid="e9-plan-row"][data-row-key="${target.id}"]`)
          await row.getByTestId('e9-plan-edit').click()
          const posted = page.getByTestId('e9-installment-amount-1')
          const scheduled = page.getByTestId('e9-installment-amount-2')
          await posted.waitFor({ state: 'visible' })
          const before = { posted: await posted.inputValue(), scheduled: await scheduled.inputValue(), amount: await page.getByTestId('e9-plan-amount').inputValue() }
          if (before.posted === '110.0000' && before.scheduled === '90.0000') {
            await page.getByRole('button', { name: 'إلغاء', exact: true }).last().click()
            return { planId: target.id, voucherNo: target.voucher_no, reusedPriorA15Edit: true, before, updatedPlan: target }
          }
          await posted.fill('110.0000')
          await scheduled.fill('90.0000')
          const afterInput = { posted: await posted.inputValue(), scheduled: await scheduled.inputValue(), amount: await page.getByTestId('e9-plan-amount').inputValue() }
          const captured = await capture(page, 'item-7-e9-plan-editor-a15-rekeyed-r3.txt')
          await page.screenshot({ path: join(RUN_DIR, 'screenshots', 'item-7-e9-plan-editor-a15-rekeyed-r3.png'), fullPage: true })
          const updatePromise = page.waitForResponse((response) => response.request().method() === 'PUT'
            && response.url().endsWith(`/opening-balances/plans/${target.id}`))
          await page.getByTestId('e9-plan-submit').click()
          const response = await updatePromise
          const updateBody = await response.json().catch(() => null)
          if (!response.ok()) throw new Error(`A-15 installment plan edit returned ${response.status()}`)
          const afterRead = await readApi(page, `/api/opening-balances/batches/${batchId}`)
          const updatedPlan = ((afterRead.body as { plans?: Array<Record<string, unknown>> }).plans ?? []).find((plan) => plan.id === target.id)
          return { planId: target.id, voucherNo: target.voucher_no, before, afterInput, updateStatus: response.status(), updateBody, updatedPlan, screenText: captured.text }
        }, config)

        outcomes.item7ReverifyEditedPlan = await step(page, {
          name: 'P8-T18 r3 item 7 re-verify the changed plan with a second user', actor: 'U-133 second verifier', screen: 'E-9',
          action: 'Re-verify the edited second advance plan after its edit reset the entry status.',
          expected: 'U-133 verifies the edited plan; U-104 does not self-verify it.',
        }, async () => {
          const editedId = String((outcomes.item7Rekey as { planId?: string }).planId ?? '')
          if (!editedId) throw new Error('The edited advance plan id is missing.')
          const accountRead = await readApi(page, `/api/opening-balances/batches/${batchId}`)
          const currentPlan = ((accountRead.body as { plans?: Array<Record<string, unknown>> }).plans ?? []).find((plan) => plan.id === editedId)
          if (currentPlan?.status === 'verified') return { planId: editedId, verifier: 'U-133', alreadyVerifiedOnResume: true, updatedPlan: currentPlan }
          const verifier = await createContext(browser, { config, userId: 'U-133' })
          try {
            const verifyPage = await verifier.newPage()
            await loginAs(verifier, 'U-133', config)
            await gotoScreen(verifyPage, 'E-9', { batch: batchId }, { config })
            const row = verifyPage.locator(`[data-testid="e9-plan-row"][data-row-key="${editedId}"]`)
            const verify = row.getByTestId('e9-plan-verify')
            await verify.waitFor({ state: 'visible' })
            const disabled = await verify.isDisabled()
            await verify.click()
            await verifyPage.getByTestId('e9-verify-note').fill('تمت مراجعة توزيع الأقساط بعد التعديل ومصدره الاصطناعي.')
            const responsePromise = verifyPage.waitForResponse((response) => response.request().method() === 'POST'
              && response.url().endsWith(`/opening-balances/plans/${editedId}/verify`))
            await verifyPage.getByTestId('e9-verify-confirm').click()
            const response = await responsePromise
            const body = await response.json().catch(() => null)
            if (!response.ok()) throw new Error(`Second verification of edited plan returned ${response.status()}`)
            const read = await readApi(verifyPage, `/api/opening-balances/batches/${batchId}`)
            const updatedPlan = ((read.body as { plans?: Array<Record<string, unknown>> }).plans ?? []).find((plan) => plan.id === editedId)
            await verifyPage.screenshot({ path: join(RUN_DIR, 'screenshots', 'item-7-e9-second-advance-reverified-r3.png'), fullPage: true })
            return { planId: editedId, verifier: 'U-133', selfVerifyDisabled: disabled, verifyStatus: response.status(), response: body, updatedPlan }
          } finally { await closeContext(verifier) }
        }, config)

        outcomes.item7ReconcileAfterRekey = await step(page, {
          name: 'P8-T18 r3 item 7 reconcile after the A-15 re-key', actor: 'U-104 payroll accountant', screen: 'E-9',
          action: 'Reconcile after the second user verified the plan and record every changed key and difference.',
          expected: 'The posted and outstanding advance keys mismatch by opposite 10.0000 values; all other control keys remain matched.',
        }, async () => {
          const reconcilePromise = page.waitForResponse((response) => response.request().method() === 'POST'
            && response.url().endsWith(`/opening-balances/batches/${batchId}/reconcile`))
          await page.getByTestId('e9-reconcile').click()
          const response = await reconcilePromise
          if (!response.ok()) throw new Error(`Post-rekey reconcile returned ${response.status()}`)
          const read = await readApi(page, `/api/opening-balances/batches/${batchId}/reconciliation`)
          const raw = read.body as Record<string, unknown>
          const rows = (raw.rows ?? raw.control_totals ?? []) as Array<Record<string, unknown>>
          const captured = await capture(page, 'item-7-e9-reconciliation-after-rekey-r3.txt')
          await page.screenshot({ path: join(RUN_DIR, 'screenshots', 'item-7-e9-reconciliation-after-rekey-r3.png'), fullPage: true })
          return { status: read.status, batchId, planCount: raw.plan_count, kindCounts: raw.kind_counts, mismatchCount: raw.mismatch_count,
            reconciliationRows: rows, changedKeys: rows.filter((row) => row.status === 'mismatch'), screenText: captured.text }
        }, config)

        outcomes.item7ExplainBoth = await step(page, {
          name: 'P8-T18 r3 item 7 explain both A-15 reconciliation differences', actor: 'U-104 payroll accountant', screen: 'E-9',
          action: 'Explain advances_withheld_total and advances_outstanding_total separately with the MIG-CONTROL-EXPLAINED reason and the recorded A-15 note.',
          expected: 'Both +10.0000 and −10.0000 mismatches change to explained, retaining their values and notes.',
        }, async () => {
          const result = await readApi(page, `/api/opening-balances/batches/${batchId}/reconciliation`)
          const reconcileBody = result.body as { rows?: Array<Record<string, unknown>>; control_totals?: Array<Record<string, unknown>> }
          const mismatches = (reconcileBody.rows ?? reconcileBody.control_totals ?? []).filter((row) => row.status === 'mismatch')
          const reasonResponse = await readApi(page, '/api/reason-codes?domain=migration&limit=200')
          const codes = (reasonResponse.body as { rows?: Array<{ id: string; code: string }> }).rows ?? []
          const explainReason = codes.find((row) => row.code === 'MIG-CONTROL-EXPLAINED')
          if (!explainReason) throw new Error('MIG-CONTROL-EXPLAINED is unavailable.')
          const notes: Array<{ key: string; reasonCode: string; note: string; status: number }> = []
          for (const key of ['advances_withheld_total', 'advances_outstanding_total']) {
            const currentRow = mismatches.find((row) => row.key === key)
            const allRows = (reconcileBody.rows ?? reconcileBody.control_totals ?? [])
            const latestRow = allRows.find((row) => row.key === key)
            if (latestRow?.status === 'explained') {
              notes.push({ key, reasonCode: explainReason.code, note: String(latestRow.explanation_note ?? 'already explained'), status: 200 })
              continue
            }
            if (!currentRow) throw new Error(`Expected mismatch ${key} is missing.`)
            await page.locator(`[data-testid="e9-control-row"][data-row-key="${key}"]`).click()
            await page.getByTestId('e9-explain-note').waitFor({ state: 'visible' })
            await page.getByTestId('e9-explain-reason').selectOption(explainReason.id)
            const note = `توزيع القسط تغيّر بمقدار 10.0000 في تجربة A-15؛ الرقم مضبوط على مستند fixture.`
            await page.getByTestId('e9-explain-note').fill(note)
            const responsePromise = page.waitForResponse((response) => response.url().includes(`/control-totals/${key}/explain`))
            await page.getByTestId('e9-explain-save').click()
            const response = await responsePromise
            if (!response.ok()) throw new Error(`Explain ${key} returned ${response.status()}`)
            await page.getByTestId('e9-explain-note').waitFor({ state: 'detached' })
            notes.push({ key, reasonCode: explainReason.code, note, status: response.status() })
          }
          const read = await readApi(page, `/api/opening-balances/batches/${batchId}/reconciliation`)
          const raw = read.body as Record<string, unknown>
          const rows = (raw.rows ?? raw.control_totals ?? []) as Array<Record<string, unknown>>
          const captured = await capture(page, 'item-7-e9-reconciliation-explained-r3.txt')
          await page.screenshot({ path: join(RUN_DIR, 'screenshots', 'item-7-e9-reconciliation-explained-r3.png'), fullPage: true })
          return { explainedNotes: notes, planCount: raw.plan_count, kindCounts: raw.kind_counts, reconciliationRows: rows,
            explainedRows: rows.filter((row) => row.status === 'explained'), screenText: captured.text }
        }, config)

        outcomes.item7Post = await step(page, {
          name: 'P8-T18 r3 item 7 post the fixture batch with explained A-15 differences', actor: 'U-104 payroll accountant', screen: 'E-9',
          action: 'Post after the two A-15 differences have been explained; record server-provided per-kind counts and all post-close live values.',
          expected: 'The confirm dialog shows per-kind counts; batch is «مقفل» after post and live_value equals system_value for every key.',
        }, async () => {
          await page.getByTestId('e9-post-batch').click()
          const confirmText = await page.getByTestId('e9-post-confirm').innerText()
          const postPromise = page.waitForResponse((response) => response.request().method() === 'POST' && response.url().endsWith(`/opening-balances/batches/${batchId}/post`))
          await page.getByTestId('e9-post-reason').fill('تمت مراجعة أرقام مصدر الاختبار ومطابقتها.')
          await page.getByTestId('e9-post-confirm-button').click()
          const postResponse = await postPromise
          const postBody = await postResponse.json().catch(() => null)
          if (!postResponse.ok()) throw new Error(`E-9 batch post returned ${postResponse.status()}: ${JSON.stringify(postBody)}`)
          await page.getByText('مقفل — الدفعة مُرحَّلة').waitFor({ state: 'visible', timeout: 30_000 }).catch(() => undefined)
          const detailRead = await readApi(page, `/api/opening-balances/batches/${batchId}`)
          const detail = detailRead.body as { batch?: Record<string, unknown>; plans?: Array<Record<string, unknown>> }
          const reconciliationRead = await readApi(page, `/api/opening-balances/batches/${batchId}/reconciliation`)
          const reconciliation = reconciliationRead.body as Record<string, unknown>
          const reconciliationRows = (reconciliation.rows ?? reconciliation.control_totals ?? []) as Array<Record<string, unknown>>
          const captured = await capture(page, 'item-7-e9-posted-batch.txt')
          await page.screenshot({ path: join(RUN_DIR, 'screenshots', 'item-7-e9-posted-batch-r3.png'), fullPage: true })
          return { confirmDialogText: confirmText, postResponse: postBody, batchStatus: detail.batch?.status, planCount: detail.plans?.length,
            postReconciliationStatus: reconciliationRead.status, reconciliationRows,
            everyLiveMatchesSystem: reconciliationRows.every((row) => row.live_value === row.system_value), screenText: captured.text }
        }, config)

        outcomes.item7E6 = await step(page, {
          name: 'P8-T18 item 7 E-6 migrated BR-12 balances', actor: 'U-104 payroll accountant', screen: 'E-6',
          action: 'Open the financial account for the migrated fixture employee.',
          expected: 'E-6 shows 666.6667 advance outstanding and the held suspense balance.',
        }, async () => {
          await gotoScreen(page, 'E-6', { person: personId }, { config })
          await page.getByText('الرصيد الجاري للسلفة').waitFor({ state: 'visible' })
          const result = await readApi(page, `/api/persons/${personId}/financial-account`)
          const captured = await capture(page, 'item-7-e6-br12-financial-account.txt')
          return { status: result.status, financialAccount: result.body, screenText: captured.text }
        }, config)

        outcomes.item7Export = await step(page, {
          name: 'P8-T18 item 7 export E-9 reconciliation report', actor: 'U-104 payroll accountant', screen: 'E-9',
          action: 'Export the posted batch reconciliation report as Excel and PDF.',
          expected: 'The Excel and PDF download links are available and the files are readable.',
        }, async () => {
          await gotoScreen(page, 'E-9', { batch: batchId }, { config })
          const enqueuePromise = page.waitForResponse((response) => response.request().method() === 'POST' && response.url().includes('/report-runs'))
          await page.getByTestId('e9-export-report').click()
          const enqueueResponse = await enqueuePromise
          const runCreated = await enqueueResponse.json() as { run_id?: string }
          if (!enqueueResponse.ok() || !runCreated.run_id) throw new Error(`E-9 reconciliation export queue returned ${enqueueResponse.status()}`)
          let run: Record<string, unknown> = {}
          for (let attempt = 0; attempt < 30; attempt += 1) {
            const read = await readApi(page, `/api/report-runs/${runCreated.run_id}`)
            run = read.body as Record<string, unknown>
            if (run.status === 'succeeded' || run.status === 'failed') break
            await page.waitForTimeout(500)
          }
          const details: Record<string, unknown> = { run, downloaded: {} }
          for (const format of ['xlsx', 'pdf'] as const) {
            try {
              const link = page.getByTestId(format === 'xlsx' ? 'e9-export-xlsx' : 'e9-export-pdf')
              if (await link.count() === 0) {
                details.downloaded = { ...(details.downloaded as object), [format]: 'no export link' }
                continue
              }
              const downloadPromise = page.waitForEvent('download', { timeout: 10_000 })
              await link.click()
              const download = await downloadPromise
              const path = join(RUN_DIR, 'exports', `p8-t18-e9-${format}.${format}`)
              await mkdir(dirname(path), { recursive: true })
              await download.saveAs(path)
              details.downloaded = { ...(details.downloaded as object), [format]: path }
            } catch (error) {
              details.downloaded = { ...(details.downloaded as object), [format]: error instanceof Error ? error.message : String(error) }
            }
          }
          const captured = await capture(page, 'item-7-e9-reconciliation-export.txt')
          return { runId: runCreated.run_id, ...details, screenText: captured.text }
        }, config)
      } finally { await closeContext(accountantAgain) }
    } finally { await closeContext(accountant) }

    await writeFile(join(RUN_DIR, 'evidence', 'walk-e9-close.json'), JSON.stringify({ batchId, personId, planIds, fixture, outcomes }, null, 2), { mode: 0o600 })
    console.log(JSON.stringify({ batchId, personId, planIds, outcomes }, null, 2))
  } finally {
    await browser.close()
  }
}

main().catch((error: unknown) => {
  const details: string[] = []
  let current: unknown = error
  while (current instanceof Error) {
    details.push(`${current.name}: ${current.message}${current.stack ? `\n${current.stack}` : ''}`)
    current = current.cause
  }
  if (current !== undefined) details.push(String(current))
  console.error(details.join('\nCaused by: '))
  process.exitCode = 1
})
