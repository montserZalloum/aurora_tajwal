import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../browser.js'
import { assertGuardedDatabase, type E2EConfig } from '../config.js'
import { HarnessError } from '../errors.js'
import { loginAs } from '../auth.js'
import { readonlyQuery } from '../sql.js'
import * as c1 from './c1.js'

export async function runC1DuplicateDepartmentIdSmoke(config: E2EConfig): Promise<void> {
  assertGuardedDatabase(config)
  if (config.expectedDb !== 'tajwal_qa_jpmc_202607' || config.apiPort !== 3580 || config.appPort !== 4753) {
    throw new HarnessError('CONFIGURATION', 'C-1 duplicate-department smoke requires the guarded JPMC database and 3580/4753 stack.')
  }
  const health = await fetch(`${config.appUrl}/api/health`)
  if (!health.ok || health.headers.get('x-qa-upstream-port') !== String(config.apiPort)) {
    throw new HarnessError('CONFIGURATION', 'QA app proxy is not connected to the configured JPMC API.')
  }
  const fixtureRaw = readonlyQuery(
    `SELECT json_build_object('departmentId',d.id,'sheetId',ds.id,'site',s.name_ar,'department',d.name_ar)::text
       FROM daily_sheet ds JOIN department d ON d.id=ds.department_id JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id
      WHERE c.name_ar='شركة مناجم الفوسفات الأردنية' AND s.name_ar='الأبيض' AND d.name_ar='Belt JPMC'
        AND ds.sheet_date=DATE '2026-07-01'`,
    { name: 'smoke-c1-jpmc-duplicate-department-fixture', config },
  ).result.trim()
  if (!fixtureRaw) throw new HarnessError('CONFIGURATION', 'C-1 duplicate-department smoke could not resolve the JPMC July 1 sheet.')
  const fixture = JSON.parse(fixtureRaw) as { departmentId: string; sheetId: string; site: string; department: string }
  const originalPassword = process.env.SEED_DEFAULT_PASSWORD ?? ''
  if (!originalPassword) throw new HarnessError('CONFIGURATION', 'The QA seeded-account password is unavailable for JPMC C-1 smoke.')
  process.env.SEED_DEFAULT_PASSWORD = `${originalPassword}-JPMC`
  const browser = await launchBrowser(config)
  const external = await createContext(browser, { config, userId: 'qa-jpmc-clientrep' })
  try {
    const externalPage = await loginAs(external, 'qa-jpmc-clientrep', config, 'external')
    const result = await c1.readClientSheets(externalPage, {
      date: '2026-07-01', department: fixture.department, departmentId: fixture.departmentId,
    }, { config, evidence: 'shot', evidenceKey: 'stage1-c1-jpmc-duplicate-department-smoke' })
    const row = result.rows[0]
    if (result.count !== 1 || row?.key !== fixture.sheetId || !row.hasApprove) {
      throw new Error(`C-1 department-id selection did not expose the expected JPMC client sheet: ${JSON.stringify({ result, fixture })}`)
    }
    const safe = { actor: 'qa-jpmc-clientrep/external_client_rep', site: fixture.site, department: fixture.department, departmentId: fixture.departmentId, date: '2026-07-01', sheetCount: result.count, sheetId: row.key, approvalControls: result.rows.filter(item => item.hasApprove).length }
    mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
    writeFileSync(path.join(config.runDir, 'data/action-smoke-c1-duplicate-department-id.json'), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
    process.stdout.write(`${JSON.stringify(safe)}\nPASS c1-duplicate-department-id\nSUMMARY 1/1 PASS\n`)
  } finally {
    process.env.SEED_DEFAULT_PASSWORD = originalPassword
    await closeContext(external)
    await browser.close()
  }
}
