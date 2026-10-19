// Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
// Complete the client-portal approval visibly offered for July 14, then read back T-2 status.
import { writeFileSync } from 'node:fs'
import { c1, t2 } from '@tajwal/e2e/actions'
import { closeContext, createContext, launchBrowser } from '@tajwal/e2e/browser'
import { loginAs } from '@tajwal/e2e/auth'
import { loadConfig } from '@tajwal/e2e/config'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e20jul') throw new Error('July 14 client approval refuses a non-E20 QA clone.')
const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/phosphate-coverage-runs/2026-10-09-e20-july'
const browser = await launchBrowser(config)
const clientContext = await createContext(browser, { config, userId: 'qa-e20-july-client2' })
const preparerContext = await createContext(browser, { config, userId: 'U-121' })
try {
  const clientPage = await loginAs(clientContext, 'qa-e20-july-client2', config, 'external')
  const preparerPage = await loginAs(preparerContext, 'U-121', config)
  const approval = await c1.approveSheet(clientPage, {
    date: '2026-07-14',
    department: 'الفوسفات',
    route: 'final',
  }, { config, evidence: 'none' })
  const clientRead = await c1.readClientSheets(clientPage, { date: '2026-07-14', department: 'الفوسفات' }, { config, evidence: 'none' })
  const t2Read = await t2.readApprovalStrip(preparerPage, {
    date: '2026-07-14',
    site: 'الفوسفات — الشيدية',
    department: 'الفوسفات',
  }, { config, evidence: 'none' })
  const safe = {
    build_commit: '5faacc3e6f0d9153f991ae3331cb99560105f2ea',
    database: config.expectedDb,
    date: '2026-07-14',
    client_actor: 'CR-E20-1',
    route: 'C-1 final approval was available in the external client portal; U-133 had no T-16 row.',
    client_approval_http_status: approval.status,
    post_approval_client_rows: clientRead.count,
    post_approval_controls: clientRead.rows.map((row) => ({ approval_available: row.hasApprove, rejection_available: row.hasReject })),
    t2_status: t2Read.status,
    t2_client_complete: t2Read.completed.includes('ممثل العميل'),
  }
  writeFileSync(`${runDir}/system/e20-july14-client-approval.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(safe)}\n`)
} finally {
  await Promise.all([closeContext(clientContext), closeContext(preparerContext)])
  await browser.close()
}
