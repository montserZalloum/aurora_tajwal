import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import * as t5 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/t5.js'
import * as e4 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/e4.js'
import { readFile, writeFile } from 'node:fs/promises'

const require = createRequire('/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/api/package.json')
const XLSX = require('xlsx') as typeof import('xlsx')
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('T-5 runner refuses a non-Phosphate QA database.')

const sourcePath = '/Users/montaser/projects/corex-customers/tajwal/docs/files-sent-from-them/Transaction_July_2026.xlsx'
const cohortPath = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01/calc/ui-cohort.json'
const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const deviceSerials = {
  Restaurant: process.env.PHOS_RESTAURANT_SERIAL?.trim() ?? '',
  Karaj: process.env.PHOS_KARAJ_SERIAL?.trim() ?? '',
}
if (!deviceSerials.Restaurant || !deviceSerials.Karaj) throw new Error('Pass the two device serials in the local process environment.')

const cohort = JSON.parse(await readFile(cohortPath, 'utf8')) as {
  employees: Array<{ alias: string; july_transaction_rows: number[] }>
}
const sourceWorkbook = XLSX.readFile(sourcePath, { cellDates: false })
if (sourceWorkbook.SheetNames.length !== 1) throw new Error('July source workbook must have one sheet.')
const sourceGrid = XLSX.utils.sheet_to_json<string[]>(sourceWorkbook.Sheets[sourceWorkbook.SheetNames[0]], {
  header: 1, raw: false, defval: '', blankrows: true,
})
if (sourceGrid[0]?.[0] !== 'Transaction') throw new Error('July source workbook title does not match the BioTime contract.')
const header = sourceGrid[3]
if (!header || header.length !== 10) throw new Error('July source workbook does not have the ten-column BioTime header.')

const groups = new Map<keyof typeof deviceSerials, Map<string, string[][]>>([
  ['Restaurant', new Map()], ['Karaj', new Map()],
])
for (const employee of cohort.employees) {
  for (const rowNumber of employee.july_transaction_rows) {
    const row = sourceGrid[rowNumber - 1]?.map((value) => String(value ?? ''))
    if (!row || !row[0] || !row[1] || !row[7]) throw new Error(`Source row validation failed for ${employee.alias}.`)
    const role = (Object.entries(deviceSerials).find(([, serial]) => serial === row[7])?.[0]) as keyof typeof deviceSerials | undefined
    if (!role) throw new Error(`A selected source row for ${employee.alias} has an unconfigured device.`)
    const byAlias = groups.get(role)!
    const rows = byAlias.get(employee.alias) ?? []
    rows.push(row)
    byAlias.set(employee.alias, rows)
  }
}

const tempDir = await mkdtemp(path.join(os.tmpdir(), 'phos-jul26-'))
const batches = new Map<keyof typeof deviceSerials, { fileName: string; batchId: string; rows: number }>()
const importEvidence: Array<Record<string, unknown>> = []
const mappingEvidence: Array<Record<string, unknown>> = []
const browser = await launchBrowser(config)
const projectManagerContext = await createContext(browser, { config, userId: 'U-140' })
const hrContext = await createContext(browser, { config, userId: 'U-133' })
try {
  const projectManagerPage = await loginAs(projectManagerContext, 'U-140', config)
  for (const role of ['Restaurant', 'Karaj'] as const) {
    const byAlias = groups.get(role)!
    const totalRows = [...byAlias.values()].reduce((sum, rows) => sum + rows.length, 0)
    if (totalRows === 0) continue
    const outputRows: string[][] = [
      ['Transaction'],
      ['From 2026-07-01 00:00:00 To 2026-08-01 23:59:59'],
    ]
    for (const alias of [...byAlias.keys()].sort()) {
      outputRows.push([`Employee: ${alias} [PHO-${alias}] Position: [QA] Department: QA[1]`])
      outputRows.push(header.map((value) => String(value ?? '')))
      outputRows.push(...byAlias.get(alias)!)
    }
    const fileName = `PHOS-JUL26-${role.toUpperCase()}-COHORT.xlsx`
    const filePath = path.join(tempDir, fileName)
    const workbook = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(outputRows), '20260804')
    XLSX.writeFile(workbook, filePath, { bookType: 'xlsx', compression: true })

    const preview = await t5.uploadPreview(projectManagerPage, { filePath, deviceSerial: deviceSerials[role] }, { config })
    if (preview.httpStatus < 200 || preview.httpStatus >= 300 || preview.summary.rows !== totalRows
      || preview.summary.valid !== totalRows || preview.summary.invalid !== 0 || !preview.summary.canConfirm
      || preview.duplicateWarning) {
      throw new Error(`T-5 ${role} preview did not accept the ${totalRows} source rows: ${JSON.stringify({ status: preview.httpStatus, rows: preview.summary.rows, valid: preview.summary.valid, invalid: preview.summary.invalid, canConfirm: preview.summary.canConfirm, duplicateWarning: preview.duplicateWarning })}`)
    }
    const confirmation = await t5.confirmImport(projectManagerPage, { config })
    if (confirmation.httpStatus < 200 || confirmation.httpStatus >= 300 || !confirmation.batchId
      || confirmation.rowCount !== totalRows) {
      throw new Error(`T-5 ${role} confirmation did not create the expected source batch.`)
    }
    batches.set(role, { fileName, batchId: confirmation.batchId, rows: totalRows })
    importEvidence.push({
      deviceRole: role,
      sourcePunchRows: totalRows,
      preview: { httpStatus: preview.httpStatus, rows: preview.summary.rows, valid: preview.summary.valid, invalid: preview.summary.invalid, canConfirm: preview.summary.canConfirm },
      confirmation: { httpStatus: confirmation.httpStatus, result: confirmation.result, rowCount: confirmation.rowCount, insertedCount: confirmation.insertedCount, quarantinedCount: confirmation.quarantinedCount, batchStatus: confirmation.batchStatus },
    })
  }

  const hrPage = await loginAs(hrContext, 'U-133', config)
  for (const role of ['Restaurant', 'Karaj'] as const) {
    const byAlias = groups.get(role)!
    for (const [alias, rows] of [...byAlias.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      const result = await e4.mapUnknownBadge(hrPage, {
        deviceSerial: deviceSerials[role], punchCount: rows.length, personAlias: alias, validFrom: '2026-07-01',
      }, { config })
      if (result.status < 200 || result.status >= 300) throw new Error(`E-4 did not map ${alias} on ${role}.`)
      mappingEvidence.push({ alias, deviceRole: role, sourcePunchRows: rows.length, httpStatus: result.status, reprocessReported: result.reprocess !== null && result.reprocess !== undefined })
    }
  }

  const cleaningEvidence: Array<Record<string, unknown>> = []
  for (const [role, batch] of batches) {
    const report = await t5.readCleaningReport(projectManagerPage, { sourceFileName: batch.fileName, batchId: batch.batchId }, { config })
    cleaningEvidence.push({ deviceRole: role, sourcePunchRows: batch.rows, status: report.status, totals: report.totals, ruleGroups: report.ruleGroups.map(({ rule, action, actionCount, punchCount }) => ({ rule, action, actionCount, punchCount })) })
  }
  await writeFile(path.join(runDir, 'data/attendance-import.json'), `${JSON.stringify({
    source: 'Transaction_July_2026.xlsx, selected cohort rows only; employee headings and badge labels pseudonymized to E aliases',
    importBatches: importEvidence,
    badgeMappings: mappingEvidence,
    cleaningReports: cleaningEvidence,
  }, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify({ importedRows: importEvidence.reduce((sum, item) => sum + Number(item.sourcePunchRows), 0), batches: importEvidence.length, mappedGroups: mappingEvidence.length, reprocessResponsesReported: mappingEvidence.filter((item) => item.reprocessReported).length, deviceRows: importEvidence.map(({ deviceRole, sourcePunchRows, confirmation }) => ({ deviceRole, sourcePunchRows, ...confirmation as object })) })}\n`)
} finally {
  await closeContext(projectManagerContext)
  await closeContext(hrContext)
  await browser.close()
  await rm(tempDir, { recursive: true, force: true })
}
