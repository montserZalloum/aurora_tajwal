import { mkdir, writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/auth.js'
import { a13, a14 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_a_g03_dual') throw new Error('G-03 dual setup requires its guarded disposable clone.')
const client = 'شركة مناجم الفوسفات الأردنية'
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-152' })
try {
  const page = await loginAs(context, 'U-152', config)
  // A14 role updates are limited to this disposable clone. A temporary distinct role lets
  // the two middle stations swap without ever selecting an ambiguous duplicate row.
  const stagedRole = await a14.editStationInPlace(page, {
    client, station: 'رئيس القسم', change: { role: 'مدير الموقع' },
  }, { config })
  const hrToDepartmentHead = await a14.editStationInPlace(page, {
    client, station: 'الموارد البشرية', change: { role: 'رئيس القسم' },
  }, { config })
  const siteManagerToHr = await a14.editStationInPlace(page, {
    client, station: 'مدير الموقع', change: { role: 'الموارد البشرية' },
  }, { config })
  const roleResult = await a13.grantRole(page, {
    login: 'U-133', role: 'مدير المشروع', validFrom: '2026-07-01', validTo: '2026-10-13',
    reason: 'G-03 derived clone: temporary T-2 access for returned-cell check',
  }, { config })
  const scopeResult = await a13.grantScope(page, {
    login: 'U-133', scopeKind: 'department', scopeRef: 'الفوسفات', validFrom: '2026-07-01', validTo: '2026-10-13',
    reason: 'G-03 derived clone: department scope for returned-cell check',
  }, { config })
  const grants = await a13.readUserGrants(page, { login: 'U-133' }, { config })
  const chain = await a14.openClientChain(page, client, { config })
  const safe = {
    database: config.expectedDb,
    actor: 'U-152',
    setup: 'DERIVED: A-14 middle-station role order changed in this disposable clone to place HR before the internal department-head reviewer, allowing an internal return to HR without using the unauthenticated client station. Main chain is unchanged.',
    chainRoleUpdates: [stagedRole.status, hrToDepartmentHead.status, siteManagerToHr.status],
    chainRoleOrder: { stationOrder: ['preparer', 'hr', 'department_head', 'client_representative'] },
    U133AdditiveAuthorization: {
      roleGrantStatus: roleResult.status,
      departmentScopeGrantStatus: scopeResult.status,
      roleGrantRowCount: grants.roleGrants.length,
      scopeGrantRowCount: grants.scopeGrants.length,
      roleNames: grants.roleGrants.flatMap((row) => Object.entries(row).filter(([key]) => /role|دور/i.test(key)).map(([, value]) => String(value))),
      scopeKinds: grants.scopeGrants.flatMap((row) => Object.entries(row).filter(([key]) => /kind|type|نوع/i.test(key)).map(([, value]) => String(value))),
    },
    effectiveChain: { versionCount: chain.versions.length, selected: chain.selected.length > 0 },
  }
  await mkdir(`${config.runDir}/data`, { recursive: true, mode: 0o700 })
  await writeFile(`${config.runDir}/data/g03-derived-dual-setup.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(safe)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
