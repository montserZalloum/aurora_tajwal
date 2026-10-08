import { mkdir, writeFile } from 'node:fs/promises'
import { createContext, closeContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/sql.js'
import { c1 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04b') throw new Error('C-1 repro refuses a non-R04b database.')
const stateSql = `SELECT json_build_object('database',current_database(),'sheetId',ds.id,'date',to_char(ds.sheet_date,'YYYY-MM-DD'),'sheetStatus',ds.status,
  'instanceState',ai.state,'stationRole',r.code,'completedAt',ai.completed_at,
  'actions',(SELECT count(*) FROM approval_action a WHERE a.instance_id=ai.id))
 FROM daily_sheet ds JOIN site s ON s.id=ds.site_id JOIN department d ON d.id=ds.department_id
 JOIN approval_instance ai ON ai.daily_sheet_id=ds.id JOIN approval_station ast ON ast.id=ai.current_station_id JOIN role r ON r.id=ast.role_id
 WHERE s.code='QA-PHX-R04-S1' AND d.code='QA-PHX-R04-D1' AND ds.sheet_date=DATE '2026-07-04'`
const before = JSON.parse(readonlyQuery(stateSql, { name: 'r04-c1-july4-list-repro-state', config }).result.trim())
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-171' })
try {
  const page = await loginAs(context, 'U-171', config, 'external')
  const responses: Array<Record<string, unknown>> = []
  page.on('response', async response => {
    const url = new URL(response.url())
    if (!url.pathname.includes('/api/portal/client/sheets/daily')) return
    let body: unknown = null
    try { body = await response.json() } catch { body = '<non-json response>' }
    responses.push({ method: response.request().method(), url: `${url.pathname}${url.search}`, status: response.status(), body })
  })
  const sheets = await c1.readClientSheets(page, { date: '2026-07-04', department: 'QA Phosphate R04 Operations' }, { config })
  await mkdir(`${config.runDir}/screenshots`, { recursive: true })
  await page.screenshot({ path: `${config.runDir}/screenshots/R04-C1-july4-no-row.png`, fullPage: true })
  const evidence = {
    database: config.expectedDb, actor: 'U-171/external_client_rep', expectedBySql: before,
    page: { url: page.url(), rowCount: sheets.count, rows: sheets.rows }, responses,
    expected: 'one actionable July 4 daily-sheet row at the external client-representative station',
    actual: `UI displayed ${sheets.count} rows for the authorized department/date`,
  }
  await writeFile(`${config.runDir}/data/c1-july4-list-repro.json`, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(evidence)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
