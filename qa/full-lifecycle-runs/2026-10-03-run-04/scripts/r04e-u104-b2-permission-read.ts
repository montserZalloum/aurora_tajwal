import { writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04e') throw new Error('Permission read refuses a non-R04e database.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
try {
  const page = await loginAs(context, 'U-104', config)
  const readback = await page.evaluate(async () => {
    const response = await fetch('/api/auth/me', { credentials: 'include' })
    const body = await response.json()
    return { status: response.status, user: body.user, permissions: body.permissions }
  })
  const evidence = { database: config.expectedDb, actor: 'U-104', method: 'GET /api/auth/me from authenticated B-2 UI session', ...readback }
  await writeFile(`${config.runDir}/data/r04e-u104-b2-permission-read.json`, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(evidence)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
