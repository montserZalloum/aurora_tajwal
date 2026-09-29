import { closeContext, createContext, gotoScreen, launchBrowser, loadConfig, loginAs } from '../../index.js'

const RUN_DIR = '/Users/montaser/projects/corex-customers/tajwal-p8-work/runs/t18-walk/r2'
const ROOT = '/Users/montaser/projects/corex-customers/tajwal-p8-work/wt-t18walk'
const config = loadConfig({ HOME: process.env.HOME, PATH: process.env.PATH, TAJWAL_E2E_WORKTREE: ROOT, TAJWAL_E2E_API_PORT: '3001', TAJWAL_E2E_APP_PORT: '5174', TAJWAL_E2E_EXPECTED_DB: 'tajwal_qa_t18walk', TAJWAL_E2E_RUN_DIR: RUN_DIR })

async function main() {
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: 'U-104' })
  try {
    const page = await context.newPage()
    await loginAs(context, 'U-104', config)
    await gotoScreen(page, 'E-9', {}, { config })
    const list = await page.evaluate(async () => {
      const response = await fetch('/api/opening-balances/batches', { credentials: 'include' })
      return await response.json() as { rows?: Array<{ id: string; label_ar: string }> }
    })
    const batch = list.rows?.find((row) => row.label_ar === 'دفعة ترحيل تجريبية — كشف السلف الاصطناعي T18')
    if (!batch) throw new Error('lane E-9 batch not found')
    await gotoScreen(page, 'E-9', { batch: batch.id }, { config })
    await page.getByTestId('e9-open-paste').click()
    const dialogStates = await page.getByTestId('e9-paste-dialog').evaluateAll((nodes) => nodes.map((node) => ({ html: node.outerHTML.slice(0, 200), display: getComputedStyle(node).display, visibility: getComputedStyle(node).visibility, offsetParent: (node as HTMLElement).offsetParent !== null })))
    const bodyText = await page.locator('body').innerText()
    const ids = await page.locator('[data-testid]').evaluateAll((nodes) => nodes.flatMap((node) => {
      const id = node.getAttribute('data-testid')
      return id && (node as HTMLElement).offsetParent !== null ? [id] : []
    }))
    const count = await page.getByTestId('e9-paste-add-column').count()
    console.log(JSON.stringify({ batchId: batch.id, ids: ids.filter((id) => id.startsWith('e9-paste')), addColumnCount: count, dialogStates, bodyTail: bodyText.slice(-1000) }, null, 2))
    if (await page.getByTestId('e9-paste-add-column').count()) {
      await page.getByTestId('e9-paste-add-column').click({ timeout: 3000 })
      console.log(JSON.stringify({ fieldDCount: await page.getByTestId('e9-paste-field-D').count(), dialogCount: await page.getByTestId('e9-paste-dialog').count() }, null, 2))
      await page.getByTestId('e9-paste-field-D').selectOption('installments_posted', { timeout: 3000 })
      console.log(JSON.stringify({ selectedD: await page.getByTestId('e9-paste-field-D').inputValue() }, null, 2))
      await page.getByTestId('e9-paste-done-D').click({ timeout: 3000 })
      await page.getByTestId('e9-paste-add-column').click({ timeout: 3000 })
      await page.getByTestId('e9-paste-field-E').selectOption('installments_scheduled', { timeout: 3000 })
      await page.getByTestId('e9-paste-done-E').click({ timeout: 3000 })
      console.log(JSON.stringify({ fieldECount: await page.getByTestId('e9-paste-field-E').count(), text: await page.getByTestId('e9-paste-dialog').innerText() }, null, 2))
    }
  } finally {
    await closeContext(context)
    await browser.close()
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1 })
