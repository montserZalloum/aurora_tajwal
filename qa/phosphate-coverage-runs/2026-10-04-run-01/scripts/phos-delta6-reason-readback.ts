import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { a21 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('Reason readback refuses a non-Phosphate QA database.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-152' })
try {
  const page = await loginAs(context, 'U-152', config)
  const rows = await a21.listReasonCodes(page, { domain: 'attendance_correction' }, { config })
  const safe = rows.map((row) => ({ code: row.code ?? row['الرمز'] ?? null, nameAr: row.name_ar ?? row['الاسم'] ?? row['الاسم بالعربية'] ?? null, active: row.active ?? row['الحالة'] ?? null }))
  process.stdout.write(`${JSON.stringify(safe)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
