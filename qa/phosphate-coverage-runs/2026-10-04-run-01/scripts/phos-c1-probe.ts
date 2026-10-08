import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/sql.js'
import { c1 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('C-1 probe refuses non-Phosphate QA DB.')
const dbReadback = JSON.parse(readonlyQuery(`SELECT json_build_object(
  'externalLinkCount',(SELECT count(*) FROM external_user_link e JOIN user_account u ON u.id=e.user_account_id WHERE u.login='U-171'),
  'externalLinkMatchesClient',(SELECT count(*) FROM external_user_link e JOIN user_account u ON u.id=e.user_account_id JOIN client c ON c.id=e.client_id WHERE u.login='U-171' AND c.code='PHOSPHATE'),
  'clientScopeCount',(SELECT count(*) FROM data_scope ds JOIN user_account u ON u.id=ds.user_account_id JOIN client c ON c.id=ds.scope_ref WHERE u.login='U-171' AND ds.scope_kind='client' AND c.code='PHOSPHATE' AND ds.withdrawn_at IS NULL),
  'currentClientScopeCount',(SELECT count(*) FROM data_scope ds JOIN user_account u ON u.id=ds.user_account_id JOIN client c ON c.id=ds.scope_ref WHERE u.login='U-171' AND ds.scope_kind='client' AND c.code='PHOSPHATE' AND ds.withdrawn_at IS NULL AND ds.valid_from <= DATE '2026-10-04' AND (ds.valid_to IS NULL OR DATE '2026-10-04' < ds.valid_to)),
  'scopedDepartmentCount',(SELECT count(*) FROM department d JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id JOIN user_account u ON u.login='U-171' JOIN data_scope ds ON ds.user_account_id=u.id WHERE c.code='PHOSPHATE' AND d.code='PHOSPHATE' AND ds.scope_kind='client' AND ds.scope_ref=s.client_id AND ds.withdrawn_at IS NULL AND ds.valid_from <= DATE '2026-10-04' AND (ds.valid_to IS NULL OR DATE '2026-10-04' < ds.valid_to)),
  'activeClientRepStationCount',(SELECT count(*) FROM approval_chain ac JOIN approval_station st ON st.chain_id=ac.id JOIN client c ON c.id=ac.scope_ref WHERE c.code='PHOSPHATE' AND ac.scope_kind='client' AND ac.valid_from <= DATE '2026-10-04' AND (ac.valid_to IS NULL OR DATE '2026-10-04' < ac.valid_to) AND st.station_kind='client_rep')
)::text`, { name: 'phos-c1-scope-readback', config }).result.trim())
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-171' })
try {
  const page = await loginAs(context, 'U-171', config, 'external')
  const rows = await c1.readClientSheets(page, { date: '2026-07-01' }, { config })
  process.stdout.write(JSON.stringify({ dbReadback, period: rows.period, kind: rows.kind, sheetCount: rows.count, approvalsAvailable: rows.rows.filter(row => row.hasApprove).length, rejectionsAvailable: rows.rows.filter(row => row.hasReject).length }) + '\n')
} finally {
  await closeContext(context)
  await browser.close()
}
