import { closeContext, createContext, gotoScreen, launchBrowser, loadConfig, loginAs, step } from '../../index.js'

const RUN_DIR = '/Users/montaser/projects/corex-customers/tajwal-p8-work/runs/t18-walk/r2'

function browserConfig() {
  return loadConfig({
    HOME: process.env.HOME,
    PATH: process.env.PATH,
    TAJWAL_E2E_WORKTREE: process.cwd(),
    TAJWAL_E2E_API_PORT: '3001',
    TAJWAL_E2E_APP_PORT: '5174',
    TAJWAL_E2E_EXPECTED_DB: 'tajwal_qa_t18walk',
    TAJWAL_E2E_RUN_DIR: RUN_DIR,
    TAJWAL_E2E_TIMEOUT_MS: '30000',
  })
}

async function main(): Promise<void> {
  const config = browserConfig()
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: 'U-104' })
  try {
    const page = await context.newPage()
    const navigation = await step(
      page,
      {
        name: 'P8 inspect RP-1',
        actor: 'U-104 payroll accountant',
        screen: 'RP-1',
        action: 'Log in and open the report designer',
        expected: 'The report designer is visible to the seeded payroll accountant.',
      },
      async () => {
        await loginAs(context, 'U-104', config)
        return gotoScreen(page, 'RP-1', {}, { config })
      },
      config,
    )
    const reportRoot = page.getByTestId('rp1-root')
    const rootCount = await reportRoot.count()
    const text = (await page.locator('body').innerText()).slice(0, 12_000)
    const visibleTestIds = await page.locator('[data-testid]').evaluateAll((nodes) =>
      nodes.flatMap((node) => {
        const id = node.getAttribute('data-testid')
        return id && (node as HTMLElement).offsetParent !== null ? [id] : []
      }),
    )
    console.log(JSON.stringify({
      navigation,
      reportRootCount: rootCount,
      visibleTestIds,
      text,
    }, null, 2))
  } finally {
    await closeContext(context)
    await browser.close()
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? `${error.name}: ${error.message}` : String(error))
  process.exitCode = 1
})
