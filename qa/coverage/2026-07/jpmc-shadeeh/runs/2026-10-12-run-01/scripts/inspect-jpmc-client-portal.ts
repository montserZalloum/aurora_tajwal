import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { c1 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== (process.env.JPMC_RUN_DB ?? 'tajwal_qa_jpmc_202607') || config.apiPort !== 3580 || config.appPort !== 4753) {
  throw new HarnessError('CONFIGURATION', 'JPMC client portal inspection requires the guarded working DB and 3580/4753 stack.')
}
const login = 'qa-jpmc-clientrep'
const originalPassword = process.env.SEED_DEFAULT_PASSWORD
if (!originalPassword) throw new HarnessError('CONFIGURATION', 'Seeded QA password is unavailable for the synthetic JPMC client representative.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: login })
let report: Record<string, unknown>
try {
  process.env.SEED_DEFAULT_PASSWORD = `${originalPassword}-JPMC`
  const page = await loginAs(context, login, config, 'external')
  process.env.SEED_DEFAULT_PASSWORD = originalPassword
  const rows = await c1.readClientSheets(page, { date: '2026-07-01' }, { config, evidence: 'shot', evidenceKey: 'stage1-c1-jpmc-client-portal-july01' })
  const filters = await page.locator('[data-testid="c1-department"] button').evaluateAll((nodes) => nodes.map((node) => ({
    text: (node as HTMLElement).innerText.replace(/\s+/g, ' ').trim(),
    selected: (node as HTMLElement).getAttribute('aria-pressed'),
    rowKey: (node as HTMLElement).dataset.rowKey ?? null,
    attributes: [...(node as HTMLElement).attributes].map((attribute) => [attribute.name, attribute.value]),
    outerHtml: (node as HTMLElement).outerHTML,
  }))).catch(() => [])
  const cards = await page.getByTestId('c1-sheet').evaluateAll((nodes) => nodes.map((node) => ({
    rowKey: (node as HTMLElement).dataset.rowKey ?? null,
    text: (node as HTMLElement).innerText.replace(/\s+/g, ' ').trim(),
    outerHtml: (node as HTMLElement).outerHTML.slice(0, 2500),
  })))
  const currentPath = new URL(page.url()).pathname + new URL(page.url()).search
  const contextSql = readonlyQuery(`
    SELECT COALESCE(json_agg(json_build_object(
      'date',to_char(ds.sheet_date,'YYYY-MM-DD'),'site',s.name_ar,
      'department',d.name_ar,'status',ds.status,'currentStation',ai.current_station_id,
      'clientLogin',ua.login
    ) ORDER BY s.name_ar,ds.sheet_date),'[]'::json)::text
      FROM daily_sheet ds JOIN department d ON d.id=ds.department_id
      JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id
      LEFT JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
      LEFT JOIN external_user_link eul ON eul.client_id=c.id
      LEFT JOIN user_account ua ON ua.id=eul.user_account_id
     WHERE c.name_ar='شركة مناجم الفوسفات الأردنية'
       AND ds.sheet_date=DATE '2026-07-01' AND s.name_ar='الأبيض' AND d.name_ar='Belt JPMC'
  `, { name: 'stage1-c1-jpmc-client-portal-july01-readback', config })
  report = { database: config.expectedDb, actor: login, currentPath, rows, filters, cards, text: (await page.locator('main').innerText()).trim(), approvalReadback: JSON.parse(contextSql.result.trim()), sqlEvidence: contextSql.path }
} finally {
  process.env.SEED_DEFAULT_PASSWORD = originalPassword
  await closeContext(context)
  await browser.close()
}
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/stage1-c1-jpmc-client-portal-inspection.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(report)}\n`)
