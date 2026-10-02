import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { t5 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new Error('T-5 runner refuses a non-R03 database.')
const password = readFileSync('/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03/qa-user-password', 'utf8').trim()
if (password.length < 12) throw new Error('Private QA invitation password does not meet the UI minimum.')
const sourceFileName = 'QA-PHX-R03-2026-07-transactions.xlsx'
const filePath = `/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03/data/imports/${sourceFileName}`
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-R03-OT-AUTH' })
try {
  const page = await loginAs(context, 'QA-R03-OT-AUTH', config)
  const preview = await t5.uploadPreview(page, {
    filePath,
    deviceSerial: 'QA-PHX-R03-D1',
  }, { config, evidence: 'shot', evidenceKey: 'B-t5-preview' })
  if (preview.httpStatus < 200 || preview.httpStatus >= 300 || preview.summary.rows !== 142
    || preview.summary.invalid !== 0 || !preview.summary.canConfirm || preview.duplicateWarning) {
    throw new Error(`T-5 preview did not match the pseudonymised 142-row source: ${JSON.stringify(preview)}`)
  }
  const confirmation = await t5.confirmImport(page, { config, evidence: 'shot', evidenceKey: 'B-t5-confirm' })
  if (confirmation.httpStatus < 200 || confirmation.httpStatus >= 300 || !confirmation.batchId) {
    throw new Error(`T-5 import confirmation failed: ${JSON.stringify(confirmation)}`)
  }
  const report = await t5.readCleaningReport(page, { sourceFileName, batchId: confirmation.batchId }, {
    config, evidence: 'shot', evidenceKey: 'B-t5-cleaning-report',
  })
  const safe = {
    actor: 'QA-R03-OT-AUTH',
    fileName: sourceFileName,
    preview: {
      httpStatus: preview.httpStatus,
      rows: preview.summary.rows,
      valid: preview.summary.valid,
      invalid: preview.summary.invalid,
      canConfirm: preview.summary.canConfirm,
      duplicateWarning: preview.duplicateWarning,
      visiblePreviewRows: preview.visiblePreviewRows,
      templateName: preview.templateName,
      deviceSerial: preview.deviceSerial,
    },
    confirmation: {
      httpStatus: confirmation.httpStatus,
      result: confirmation.result,
      batchId: confirmation.batchId,
      batchStatus: confirmation.batchStatus,
      rowCount: confirmation.rowCount,
      insertedCount: confirmation.insertedCount,
      quarantinedCount: confirmation.quarantinedCount,
      visibleAfterConfirm: confirmation.visibleAfterConfirm,
    },
    cleaning: {
      status: report.status,
      totals: report.totals,
      ruleGroups: report.ruleGroups,
      visibleTiles: report.visibleTiles,
      quarantineRowsVisible: report.quarantineRowsVisible,
      classificationStatusText: report.classificationStatusText,
    },
  }
  writeFileSync('/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03/data/t5-import.json', `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`T-5 ${JSON.stringify({ rows: safe.preview.rows, imported: safe.confirmation.insertedCount, quarantined: safe.confirmation.quarantinedCount, status: safe.cleaning.status, batchId: safe.confirmation.batchId })}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
