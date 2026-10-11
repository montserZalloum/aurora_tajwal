import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/sql.js'
import { a6, r2 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('Phosphate action probe refuses a non-phosphate QA database.')
const browser = await launchBrowser(config)
const adminContext = await createContext(browser, { config, userId: 'U-152' })
const projectContext = await createContext(browser, { config, userId: 'U-140' })
function errorDetails(error: unknown) {
  const rows: Array<{ name: string; kind?: string; message: string }> = []
  let value: unknown = error
  for (let depth = 0; depth < 5 && value instanceof Error; depth += 1) {
    rows.push({ name: value.name, ...('kind' in value ? { kind: String((value as { kind?: unknown }).kind) } : {}), message: value.message.replace(/\s+/g, ' ').slice(0, 300) })
    value = value.cause
  }
  return rows
}
try {
  const admin = await loginAs(adminContext, 'U-152', config)
  const project = await loginAs(projectContext, 'U-140', config)

  const bankExists = readonlyQuery("SELECT count(*) FROM bank WHERE code='PH-BANK-HOUSING'", { name: 'phos-debug-bank-precheck', config }).result.trim() !== '0'
  if (!bankExists) {
    try {
      const result = await a6.createLookup(admin, { domain: 'banks', label: 'البنوك', nameLabel: 'البنك', code: 'PH-BANK-HOUSING', nameAr: 'بنك الاسكان' }, {
        config, evidence: 'full', evidenceKey: 'PHOS-debug-A6-bank',
      })
      process.stdout.write(`A6 ${JSON.stringify({ status: result.status, url: result.url })}\n`)
    } catch (error) { process.stdout.write(`A6 ERROR ${JSON.stringify(errorDetails(error))}\n`) }
  }

  const cycleExists = readonlyQuery("SELECT count(*) FROM cycle_definition WHERE code='B1' AND retired_at IS NULL", { name: 'phos-debug-cycle-precheck', config }).result.trim() !== '0'
  if (!cycleExists) {
    try {
      const result = await r2.createCycle(project, {
        code: 'B1', name: 'B1', site: 'الفوسفات — الشيدية', department: 'الفوسفات', lengthDays: 14,
        anchorDate: '2026-06-28', segments: [{ shift: 'HP', days: 1 }, { shift: 'DY', days: 6 }, { shift: 'HM', days: 1 }, { shift: '', days: 6 }],
      }, { config, evidence: 'full', evidenceKey: 'PHOS-debug-R2-cycle' })
      process.stdout.write(`R2 ${JSON.stringify({ status: result.status, url: result.url })}\n`)
    } catch (error) { process.stdout.write(`R2 ERROR ${JSON.stringify(errorDetails(error))}\n`) }
  }
} finally {
  await closeContext(adminContext)
  await closeContext(projectContext)
  await browser.close()
}
