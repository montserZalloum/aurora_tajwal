import { mkdir, writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/auth.js'
import { a13, a14 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/actions/index.js'

const config = loadConfig()
if (!['tajwal_qa_gx_a_g03_dual', 'tajwal_qa_gx_a_g03_no_t2'].includes(config.expectedDb)) {
  throw new Error('G-03 config inspection requires one of the guarded G-03 clones.')
}
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-152' })
try {
  const page = await loginAs(context, 'U-152', config)
  const chain = await a14.openClientChain(page, 'شركة مناجم الفوسفات الأردنية', { config })
  const grants = await a13.readUserGrants(page, { login: 'U-133' }, { config })
  const roleCatalog = await a13.readRoleCatalog(page, { config })
  const chainText = chain.selected
  const stationLabels = ['المُعِدّ', 'رئيس القسم', 'الموارد البشرية', 'ممثل العميل']
    .map((label) => ({ label, position: chainText.indexOf(label) }))
    .filter((item) => item.position >= 0)
    .sort((left, right) => left.position - right.position)
    .map((item) => item.label)
  const grantRoleNames = grants.roleGrants.flatMap((row) => Object.entries(row)
    .filter(([key]) => /role|دور/i.test(key))
    .map(([, value]) => String(value)))
  const grantScopeKinds = grants.scopeGrants.flatMap((row) => Object.entries(row)
    .filter(([key]) => /kind|type|نوع/i.test(key))
    .map(([, value]) => String(value)))
  const safe = {
    database: config.expectedDb,
    actor: 'U-152',
    screen: 'A-14/A-13 shared-action readback',
    chainVersionCount: chain.versions.length,
    chainValidFromLabels: chain.versions.flatMap((version) => version.text.match(/\d{2}\/\d{2}\/\d{4}/g) ?? []),
    chainSelected: chainText.length > 0,
    stationLabels,
    noEligibleRepresentativeWarningVisible: /لا يوجد ممثل مؤهل|لا يوجد ممثل للعميل/.test(chainText),
    U133: {
      roleGrantRowCount: grants.roleGrants.length,
      scopeGrantRowCount: grants.scopeGrants.length,
      roleNames: grantRoleNames,
      scopeKinds: grantScopeKinds,
      projectManagerRolePresent: grantRoleNames.some((value) => /project_manager|مدير المشروع/.test(value)),
    },
    approvalRoleCatalogRows: roleCatalog
      .filter((row) => Object.values(row).some((value) => /project|مشروع|department|قسم|hr|موارد|client|عميل|site|موقع/i.test(String(value))))
      .map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => /code|name|رمز|اسم/i.test(key)))),
  }
  await mkdir(`${config.runDir}/data`, { recursive: true, mode: 0o700 })
  await writeFile(`${config.runDir}/data/g03-config-readback-${config.expectedDb}.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(safe)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
