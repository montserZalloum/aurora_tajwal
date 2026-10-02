import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { t1, t8 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new Error('T-1/T-8 readback refuses a non-R03 database.')
process.env.SEED_DEFAULT_PASSWORD = readFileSync('/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03/qa-user-password', 'utf8').trim()

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-R03-OT-AUTH' })
try {
  const page = await loginAs(context, 'QA-R03-OT-AUTH', config)
  const day = await t1.openPersonDay(page, {
    alias: 'QA-E02', date: '2026-07-04',
    siteName: 'QA Phosphate R03 Site', departmentName: 'QA Phosphate R03 Operations',
  }, { config })
  const detail = await t1.readDayDetail(page, { contractId: day.contractId, date: '2026-07-04' }, { config, evidence: 'shot', evidenceKey: 'B-T1-E02-2026-07-04-readback' })

  let history: unknown
  let historyError: string | null = null
  let t8Ui: { titleCount: number; tables: Array<{ visible: boolean; rowCount: number; text: string }> } | null = null
  let t8Text: string | null = null
  try {
    history = await t8.readAdjustments(page, {
      alias: 'QA-E02', date: '2026-07-04',
      siteName: 'QA Phosphate R03 Site', departmentName: 'QA Phosphate R03 Operations',
    }, { config })
  } catch (error) {
    historyError = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
    t8Ui = await page.locator('main table').evaluateAll((tables: HTMLTableElement[]) => ({
      titleCount: document.body.innerText.includes('سجل التعديلات') ? 1 : 0,
      tables: tables.map(table => ({
        visible: !!(table.offsetWidth || table.offsetHeight || table.getClientRects().length),
        rowCount: table.querySelectorAll('tbody tr').length,
        text: (table.innerText ?? '').replace(/\s+/g, ' ').trim().slice(0, 400),
      })),
    })).then((value: any) => value)
    t8Ui = { titleCount: t8Ui.titleCount, tables: t8Ui.tables }
    t8Text = (await page.locator('main').innerText()).replace(/\s+/g, ' ').trim().slice(0, 1800)
    await page.screenshot({ path: `${config.runDir}/screenshots/C-T8-history-post-correction.png`, fullPage: true })
  }

  const result = {
    database: config.expectedDb,
    actor: 'QA-R03-OT-AUTH',
    t1: { cellText: day.cellText, recordIdPresent: !!day.recordId, detail: detail.text, why: detail.whyText },
    t8: { history: history ?? null, error: historyError, visibleUi: t8Ui, text: t8Text },
  }
  writeFileSync('/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03/data/t1-t8-readback.json', `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
