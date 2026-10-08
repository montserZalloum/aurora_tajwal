import { readFile, writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { c1 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04d') throw new Error('July 4 C-1 retry refuses a non-R04d database.')
const priorPath = `${config.runDir}/data/r04d-jul04-approval-chain.json`
const prior = JSON.parse(await readFile(priorPath, 'utf8'))
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-171' })
try {
  const page = await loginAs(context, 'U-171', config, 'external')
  const listing = await c1.readClientSheets(page, { date: '2026-07-04', department: 'QA Phosphate R04 Operations' }, { config })
  if (listing.count !== 1 || !listing.rows[0]?.hasApprove) throw new Error(`Expected exactly one visible approvable client sheet, got ${JSON.stringify(listing)}`)
  const result = await c1.approveSheet(page, { date: '2026-07-04', department: 'QA Phosphate R04 Operations', route: 'final' }, { config, evidence: 'shot', evidenceKey: 'R04D-C1-jul04-completed-retry' })
  if (result.status < 200 || result.status >= 300) throw new Error(`C-1 retry returned HTTP ${result.status}`)
  const readbackRaw = readonlyQuery(`SELECT json_build_object('database',current_database(),'rows',COALESCE(json_agg(json_build_object('date',entry_date,'dailySheetId',daily_sheet_id,'instanceState',instance_state,'fingerprintPresent',approved_fingerprint IS NOT NULL,'structuralReason',structural_reason) ORDER BY attendance_record_id),'[]'::json))::text FROM attendance_day_approval WHERE entry_date=DATE '2026-07-04' AND job_no IN ('88161','88162','88163','88164')`, { name: 'r04d-jul04-c1-recovery-readback', config }).result.trim()
  const readback = JSON.parse(readbackRaw)
  if (readback.rows.length !== 1 || readback.rows[0].instanceState !== 'completed' || !readback.rows[0].fingerprintPresent) throw new Error(`C-1 recovery did not complete the July 4 chain: ${readbackRaw}`)
  const evidence = { ...prior, initialStop: prior.stoppedAt, recovery: { actor: 'U-171/external_client_rep', visibleSheetCount: listing.count, result, readback, screenshot: 'screenshots/R04D-C1-jul04-completed-retry.png' }, finalState: 'completed' }
  await writeFile(priorPath, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(evidence)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
