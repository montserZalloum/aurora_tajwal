import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { t2 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04') throw new Error('R04 T-2 discovery refuses a non-R04 database.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
try {
  const page = await loginAs(context, 'U-140', config)
  const days = []
  for (let day = 1; day <= 31; day += 1) {
    const date = `2026-07-${String(day).padStart(2, '0')}`
    const sheet = await t2.readDailySheet(page, {
      date, site: 'QA Phosphate R04 Site', department: 'QA Phosphate R04 Operations',
    }, { config })
    const rows = sheet.rows.map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, String(value)])))
    const suggestions = rows.filter((row) => Object.values(row).join(' ').match(/مقترح|مقترحة|suggested/i))
    if (suggestions.length) days.push({ date, suggestions })
  }
  await writeFile(path.join(config.runDir, 'data/t2-suggestion-discovery.json'), `${JSON.stringify({ actor: 'U-140', days }, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`T-2 suggestion dates=${JSON.stringify(days.map((item) => item.date))}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
