import { readFile, writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04e') throw new Error('Template options read refuses a non-R04e database.')
const oracle = JSON.parse(await readFile(`${config.runDir}/data/r04e-billing-oracle.json`, 'utf8')) as { setup?: { commercialContract?: { id?: string } } }
const contractId = oracle.setup?.commercialContract?.id
if (!contractId) throw new Error('The independent oracle has no commercial contract id.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
try {
  const page = await loginAs(context, 'U-140', config)
  const readback = await page.evaluate(async (id) => {
    const [meResponse, templateResponse] = await Promise.all([
      fetch('/api/auth/me', { credentials: 'include' }),
      fetch(`/api/invoice-templates?contract=${encodeURIComponent(id)}&page=1&limit=500`, { credentials: 'include' }),
    ])
    const me = await meResponse.json()
    const templates = await templateResponse.json()
    return {
      meStatus: meResponse.status,
      canIssueInvoices: Array.isArray(me.permissions) && me.permissions.includes('billing.invoice.issue'),
      canManageInvoiceTemplates: Array.isArray(me.permissions) && me.permissions.includes('billing.invoice_template.manage'),
      templateStatus: templateResponse.status,
      templateCount: Array.isArray(templates.rows) ? templates.rows.length : null,
      templates: Array.isArray(templates.rows) ? templates.rows.map((row: { id?: string; code?: string; name_ar?: string; commercial_contract_id?: string }) => ({ id: row.id, code: row.code, name_ar: row.name_ar, commercial_contract_id: row.commercial_contract_id })) : [],
    }
  }, contractId)
  const evidence = { database: config.expectedDb, actor: 'U-140/project_manager', method: 'authenticated B-2 UI GET read-back', contractId, templateUrl: `/api/invoice-templates?contract=${contractId}&page=1&limit=500`, ...readback }
  await writeFile(`${config.runDir}/data/r04e-u140-invoice-template-options-read.json`, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(evidence)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
