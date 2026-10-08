import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { a15, t5 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04c') throw new Error('R04 T-5 runner refuses a non-R04b database.')
const runDir = config.runDir
const serial = 'QA-PHX-R04-D1'
const sourceFileName = 'QA-PHX-R04-2026-07-transactions.xlsx'
const filePath = path.join(runDir, 'data/imports', sourceFileName)
const browser = await launchBrowser(config)
const admin = await createContext(browser, { config, userId: 'U-152' })
const supervisor = await createContext(browser, { config, userId: 'U-140' })
try {
  const adminPage = await loginAs(admin, 'U-152', config)
  await a15.readDevices(adminPage, { config })
  const exists = Number(readonlyQuery(`SELECT count(*) FROM device WHERE serial='${serial}'`, { name: 'r04-a15-device-precheck', config }).result.trim()) > 0
  if (!exists) {
    await a15.createDevice(adminPage, {
      serial,
      name: 'QA Phoenix BioTime Device R04',
      model: 'BioTime',
      site: 'QA Phosphate R04 Site',
      location: 'QA Phosphate R04 Operations',
    }, { config, evidence: 'shot', evidenceKey: 'R04C-a15-device' })
  }
  await a15.readDevices(adminPage, { config, evidence: 'shot', evidenceKey: 'R04C-a15-device-readback' })
  const deviceReadbackRaw = readonlyQuery(
    `SELECT json_build_object('database',current_database(),'serial',d.serial,'name',d.name,'site',s.code,'created_by',d.created_by)
     FROM device d JOIN site s ON s.id=d.site_id WHERE d.serial='${serial}'`,
    { name: 'r04-a15-device-readback', config },
  ).result.trim()
  if (!deviceReadbackRaw) throw new Error('R04 A-15 device was not read back after UI save.')

  const page = await loginAs(supervisor, 'U-140', config)
  const preview = await t5.uploadPreview(page, { filePath, deviceSerial: serial }, {
    config, evidence: 'shot', evidenceKey: 'R04C-t5-preview',
  })
  if (preview.httpStatus < 200 || preview.httpStatus >= 300 || preview.summary.rows !== 142
    || preview.summary.invalid !== 0 || !preview.summary.canConfirm || preview.duplicateWarning) {
    throw new Error(`R04 T-5 preview did not match the 142-row source: ${JSON.stringify(preview)}`)
  }
  const confirmation = await t5.confirmImport(page, { config, evidence: 'shot', evidenceKey: 'R04C-t5-confirm' })
  if (confirmation.httpStatus < 200 || confirmation.httpStatus >= 300 || !confirmation.batchId) {
    throw new Error(`R04 T-5 confirmation failed: ${JSON.stringify(confirmation)}`)
  }
  const cleaning = await t5.readCleaningReport(page, { sourceFileName, batchId: confirmation.batchId }, {
    config, evidence: 'shot', evidenceKey: 'R04C-t5-cleaning-report',
  })
  const safe = {
    actor: 'U-140',
    deviceActor: 'U-152',
    deviceSerial: serial,
    deviceReadback: JSON.parse(deviceReadbackRaw),
    sourceFileName,
    preview,
    confirmation,
    cleaning,
  }
  await mkdir(path.join(runDir, 'data'), { recursive: true })
  await writeFile(path.join(runDir, 'data/r04c-t5-import.json'), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`R04 T-5 ${JSON.stringify({ rows: preview.summary.rows, valid: preview.summary.valid, invalid: preview.summary.invalid, inserted: confirmation.insertedCount, quarantined: confirmation.quarantinedCount, cleaning: cleaning.status, batchId: confirmation.batchId })}\n`)
} finally {
  await closeContext(admin)
  await closeContext(supervisor)
  await browser.close()
}
