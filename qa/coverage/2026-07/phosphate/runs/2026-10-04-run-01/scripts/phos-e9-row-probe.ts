import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { e9 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('E-9 row probe refuses a non-phosphate QA database.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-133' })
try {
  const page = await loginAs(context, 'U-133', config)
  const workbench = await e9.readWorkbench(page, {}, { config })
  const safe = {
    planRows: workbench.planRows,
    actionGroups: await page.getByTestId('e9-plan-actions').count(),
    editButtons: await page.getByTestId('e9-plan-edit').count(),
    verifyButtons: await page.getByTestId('e9-plan-verify').count(),
    sourceRefs: await page.getByTestId('e9-plan-actions').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-row-key'))),
  }
  process.stdout.write(`${JSON.stringify(safe)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
