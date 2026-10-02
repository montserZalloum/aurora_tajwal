import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/sql.js'
import { t5 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new Error('Duplicate T-5 probe refuses a non-R03 database.')
process.env.SEED_DEFAULT_PASSWORD = readFileSync('/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03/qa-user-password', 'utf8').trim()

const filePath = `${runDir}/data/imports/QA-PHX-R03-2026-07-transactions.xlsx`
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-R03-OT-AUTH' })
try {
  const page = await loginAs(context, 'QA-R03-OT-AUTH', config)
  const result = await t5.probeDuplicateRefusal(page, {
    filePath,
    deviceSerial: 'QA-PHX-R03-D1',
  }, { config, evidence: 'full', evidenceKey: 'B-T5-duplicate-probe' })
  const batchesText = readonlyQuery(
    `SELECT json_build_object('database',current_database(),'count',count(*),'batches',coalesce(json_agg(json_build_object('id',id,'status',status,'row_count',row_count,'inserted_count',inserted_count) ORDER BY imported_at),'[]'::json)) FROM import_batch WHERE source_file_name='QA-PHX-R03-2026-07-transactions.xlsx'`,
    { name: 'b-t5-r03-duplicate-postcheck', config },
  ).result.trim()
  const batches = batchesText ? JSON.parse(batchesText) : null
  const safe = {
    actor: 'QA-R03-OT-AUTH',
    attemptedThrough: '@tajwal/e2e/actions t5.probeDuplicateRefusal',
    preview: {
      httpStatus: result.preview.httpStatus,
      rows: result.preview.summary.rows,
      duplicateWarning: result.preview.duplicateWarning,
      duplicateOfBatchId: result.preview.duplicateOfBatchId,
      canConfirm: result.preview.summary.canConfirm,
    },
    refusedAtPreview: result.refusedAtPreview,
    confirmation: result.confirmation ? {
      httpStatus: result.confirmation.httpStatus,
      batchId: result.confirmation.batchId,
      result: result.confirmation.result,
    } : null,
    matchingBatchReadback: batches,
  }
  writeFileSync(`${runDir}/data/t5-duplicate-probe.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(safe, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
