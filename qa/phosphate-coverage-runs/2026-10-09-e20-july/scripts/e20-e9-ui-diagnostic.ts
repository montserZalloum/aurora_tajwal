// Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
// Read-only diagnostic for the owning-role E-9 screen. It records no names or row IDs.
import { mkdirSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20/tools/e2e/auth.js'
import { gotoScreen } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20/tools/e2e/nav.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/phosphate-coverage-runs/2026-10-09-e20-july'
const commit = '5faacc3e6f0d9153f991ae3331cb99560105f2ea'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e20jul') throw new Error('E-9 diagnostic refuses a non-E20 QA database.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-133' })
const responses: Array<{ method: string; path: string; status: number }> = []
const pageErrors: string[] = []
try {
  const page = await loginAs(context, 'U-133', config)
  page.on('pageerror', error => pageErrors.push(error.name))
  page.on('response', response => {
    const url = new URL(response.url())
    if (!url.pathname.includes('/api/opening-balances')) return
    responses.push({ method: response.request().method(), path: url.pathname.replace(/\/[^/]{20,}/g, '/:id'), status: response.status() })
  })
  await gotoScreen(page, 'E-9', {}, { config })
  await Promise.any([
    page.getByTestId('e9-batch-select').waitFor({ state: 'visible' }),
    page.getByTestId('e9-create-batch').waitFor({ state: 'visible' }),
  ])
  const rows = page.getByTestId('e9-plan-row')
  const rowCount = await rows.count()
  const editButtons = page.getByTestId('e9-plan-edit')
  const editCount = await editButtons.count()
  const disabledEditCount = await editButtons.evaluateAll(items => items.filter(item => (item as HTMLButtonElement).disabled).length)
  const firstEdit = rows.first().getByTestId('e9-plan-edit')
  const firstEditVisible = await firstEdit.isVisible().catch(() => false)
  const firstEditDisabled = await firstEdit.isDisabled().catch(() => true)
  let clickResult = 'not attempted'
  let formVisibleAfterClick = false
  const planModal = page.locator('.fixed.inset-0.z-50 > div').filter({ has: page.getByTestId('e9-plan-source-ref') }).last()
  if (firstEditVisible && !firstEditDisabled) {
    try {
      await firstEdit.click()
      clickResult = 'clicked'
      await page.waitForTimeout(500)
      formVisibleAfterClick = await planModal.isVisible().catch(() => false)
    } catch (error) {
      clickResult = error instanceof Error ? error.name : 'unknown error'
    }
  }
  const visibleFormCount = await page.locator('[data-testid="e9-plan-form"]:visible').count()
  const dialogCount = await page.locator('[data-testid="e9-plan-form"]').count()
  const visibleDialogCount = await page.locator('[role="dialog"]:visible').count()
  const createVisible = await page.getByTestId('e9-create-batch').isVisible().catch(() => false)
  const batchPickerVisible = await page.getByTestId('e9-batch-select').isVisible().catch(() => false)
  const result = {
    build_commit: commit,
    database: config.expectedDb,
    actor: 'U-133/HR',
    screen: 'E-9',
    rowCount,
    editButtonCount: editCount,
    disabledEditCount,
    firstEditVisible,
    firstEditDisabled,
    clickResult,
    formVisibleAfterClick,
    visibleFormCount,
    dialogCount,
    visibleDialogCount,
    pageErrors,
    createVisible,
    batchPickerVisible,
    responses,
  }
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/data/e20-e9-ui-diagnostic.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
