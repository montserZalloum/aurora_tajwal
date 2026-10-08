import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/sql.js'
import { t2 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04') throw new Error('T-2 workflow requires the guarded R04 database.')
const key = { date: '2026-07-04', site: 'QA Phosphate R04 Site', department: 'QA Phosphate R04 Operations' }
const countSql = `SELECT json_build_object('database',current_database(),
  'sheets',(SELECT count(*) FROM daily_sheet ds JOIN site s ON s.id=ds.site_id JOIN department d ON d.id=ds.department_id WHERE s.code='QA-PHX-R04-S1' AND d.code='QA-PHX-R04-D1' AND ds.sheet_date=DATE '${key.date}'),
  'approvals',(SELECT count(*) FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id JOIN site s ON s.id=ds.site_id WHERE s.code='QA-PHX-R04-S1' AND ds.sheet_date=DATE '${key.date}'))`
const before = JSON.parse(readonlyQuery(countSql, { name: 'r04-t2-daily-sheet-before', config }).result.trim())

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-112' })
try {
  const page = await loginAs(context, 'U-112', config)
  const sheet = await t2.readDailySheet(page, key, { config, evidence: 'shot', evidenceKey: 'R04-T2-approval-sheet-before-sign' })
  const prepared = await t2.materialiseDailySheetFromT2(page, key, { config, evidence: 'shot', evidenceKey: 'R04-T2-approval-sheet-open' })
  const after = JSON.parse(readonlyQuery(countSql, { name: 'r04-t2-daily-sheet-after', config }).result.trim())
  if (!sheet.rows.length || prepared.status !== 'open' || prepared.signEnabled !== true) {
    throw new Error(`T-2 did not expose a prepared, signable R04 sheet: ${JSON.stringify({ sheetRows: sheet.rows.length, prepared })}`)
  }
  const evidence = { database: config.expectedDb, actor: 'U-112/site_supervisor', key, before, rowCount: sheet.rows.length, prepared, after }
  await writeFile(path.join(runDir, 'data/t2-approval-sheet-prep.json'), `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(evidence)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
