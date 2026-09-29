import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { closeContext, createContext, gotoScreen, launchBrowser, loadConfig, loginAs } from '../../index.js'

const RUN_DIR = '/Users/montaser/projects/corex-customers/tajwal-p8-work/runs/t18-walk/r2'
const ROOT = '/Users/montaser/projects/corex-customers/tajwal-p8-work/wt-t18walk'
const config = loadConfig({ HOME: process.env.HOME, PATH: process.env.PATH, TAJWAL_E2E_WORKTREE: ROOT, TAJWAL_E2E_API_PORT: '3001', TAJWAL_E2E_APP_PORT: '5174', TAJWAL_E2E_EXPECTED_DB: 'tajwal_qa_t18walk', TAJWAL_E2E_RUN_DIR: RUN_DIR })

async function main() {
  await mkdir(join(RUN_DIR, 'evidence'), { recursive: true, mode: 0o700 })
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: 'U-104' })
  try {
    const page = await context.newPage()
    page.setDefaultTimeout(8000)
    await loginAs(context, 'U-104', config)
    await gotoScreen(page, 'E-9', { batch: '01M3NZ261GGNXZCEGQPJ21RKRC' }, { config })
    const batchDetail = await page.evaluate(async () => {
      const response = await fetch('/api/opening-balances/batches/01M3NZ261GGNXZCEGQPJ21RKRC', { credentials: 'include' })
      const body = await response.json() as { plans?: Array<{ person_id?: string }> }
      const people = await Promise.all((body.plans ?? []).map(async (plan) => {
        if (!plan.person_id) return null
        const personResponse = await fetch(`/api/persons/${plan.person_id}`, { credentials: 'include' })
        return { status: personResponse.status, body: await personResponse.json() }
      }))
      return { status: response.status, body, people }
    })
    const before = await page.getByTestId('e9-open-plan').evaluateAll((nodes) => nodes.map((node) => ({ html: node.outerHTML, visible: (node as HTMLElement).offsetParent !== null, disabled: (node as HTMLButtonElement).disabled })))
    await page.getByTestId('e9-open-plan').click()
    await page.waitForTimeout(500)
    const after = await page.getByTestId('e9-plan-form').evaluateAll((nodes) => nodes.map((node) => ({ html: node.outerHTML.slice(0, 700), display: getComputedStyle(node).display, visibility: getComputedStyle(node).visibility, opacity: getComputedStyle(node).opacity, offsetParent: (node as HTMLElement).offsetParent !== null })))
    const fields = await page.locator('[data-testid^="e9-plan-"]').evaluateAll((nodes) => nodes.map((node) => ({ id: node.getAttribute('data-testid'), tag: node.tagName, visible: (node as HTMLElement).offsetParent !== null, value: (node as HTMLInputElement).value })))
    const personInput = page.getByTestId('e9-plan-person-input')
    await personInput.fill('80087')
    await page.waitForTimeout(50)
    const suggestionsAt50ms = await page.getByTestId('e9-plan-person-option').allInnerTexts()
    await page.waitForTimeout(250)
    const suggestionsAt300ms = await page.getByTestId('e9-plan-person-option').allInnerTexts()
    const evidence = { batchDetail, before, after, fields, personSearchRace: { query: '80087', suggestionsAt50ms, suggestionsAt300ms }, bodyTail: (await page.locator('body').innerText()).slice(-5000) }
    await page.getByRole('button', { name: 'إلغاء', exact: true }).last().click()
    await page.screenshot({ path: join(RUN_DIR, 'screenshots', 'inspect-e9-plan-dialog.png'), fullPage: true })
    await writeFile(join(RUN_DIR, 'evidence', 'inspect-e9-plan-dialog.json'), JSON.stringify(evidence, null, 2), { mode: 0o600 })
    console.log(JSON.stringify(evidence, null, 2))
  } finally {
    await closeContext(context)
    await browser.close()
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error))
  process.exitCode = 1
})
