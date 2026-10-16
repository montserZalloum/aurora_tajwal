import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { t1, t4 } from '../../../../../../tools/e2e/actions/index.js'

type JsonRecord = Record<string, any>
const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfvc_code' || config.apiPort !== 3743 || config.appPort !== 4943) {
  throw new HarnessError('CONFIGURATION', 'Integrated T-4/T-1 read requires the guarded gfvc July world on ports 3743/4943.')
}
const world = JSON.parse(readFileSync(path.join(config.runDir, 'system/world.json'), 'utf8')) as {
  scope: { site: { name: string }; department: { name: string } }
}
const correction = JSON.parse(readFileSync(path.join(config.runDir, 'data/g62-e3-work-code-correction.json'), 'utf8')) as {
  correctedContracts: Array<{ person: string; contractId: string; primary: boolean; code: string }>
}
const primary = correction.correctedContracts.find(row => row.person === '90006' && row.primary)
if (!primary) throw new HarnessError('CONFIGURATION', 'Integrated attendance read needs C07 primary contract ID from G-62 readback.')

const browser = await launchBrowser(config)
let t4Read: JsonRecord
let t1Read: JsonRecord
try {
  const hrContext = await createContext(browser, { config, userId: 'U-133' })
  try {
    const hrPage = await loginAs(hrContext, 'U-133', config)
    const month = await t4.readEmployeeMonth(hrPage, { alias: '90006', month: '2026-07' }, {
      config, evidence: 'shot', evidenceKey: 'integrated-t4-c07-full-july',
    })
    t4Read = {
      alias: month.alias,
      month: month.month,
      contractRows: month.rows.length,
      totals: month.totals,
      visibleTotals: month.visibleTotals,
    }
  } finally {
    await closeContext(hrContext)
  }
  const fieldContext = await createContext(browser, { config, userId: 'U-121' })
  try {
    const fieldPage = await loginAs(fieldContext, 'U-121', config)
    const personDay = await t1.openPersonDay(fieldPage, {
      alias: '90006', date: '2026-07-03', siteName: world.scope.site.name,
      departmentName: world.scope.department.name, contractId: primary.contractId,
    }, { config })
    await fieldPage.screenshot({ path: path.join(config.runDir, 'screenshots/integrated-t1-c07-friday.png'), fullPage: true })
    t1Read = {
      alias: '90006', date: '2026-07-03', contractId: personDay.contractId,
      cellText: personDay.cellText, recordIdPresent: Boolean(personDay.recordId), gridCell: personDay.gridCell,
    }
  } finally {
    await closeContext(fieldContext)
  }
} finally {
  await browser.close()
}

mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/gf-integrated-attendance-readback.json'), `${JSON.stringify({
  database: config.expectedDb, t4Actor: 'U-133 / HR', t1Actor: 'U-121 / site supervisor', t4: t4Read, t1: t1Read,
}, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS integrated T-4/T-1 ${JSON.stringify({ database: config.expectedDb,
  t4ContractRows: t4Read.contractRows, t4Totals: t4Read.totals, t1Date: t1Read.date,
  t1CellText: t1Read.cellText, t1RecordIdPresent: t1Read.recordIdPresent })}\n`)
