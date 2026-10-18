import { closeContext, launchBrowser, openActor, personFor, scopeFor, saveData, config } from './gdpa-helpers.js'
import { t1 } from '../../../../../../tools/e2e/actions/index.js'
const login = process.env.GDP_ATTENDANCE_LOGIN!
if (!login) throw new Error('Attendance manager login is required.')
const browser = await launchBrowser(config)
const actor = await openActor(browser, login)
const rows: Array<Record<string, unknown>> = []
try {
  for (const alias of ['D01','D02','D03','D07','D08','D09','D10']) {
    const person = personFor(alias)
    const scope = scopeFor(alias)
    const day = await t1.openPersonDay(actor.page, { alias: person.jobNumber, date: '2026-05-02', siteName: scope.siteName, departmentName: scope.departmentName }, { config })
    const cell = day.gridCell as Record<string, unknown>
    rows.push({ alias, date: '2026-05-02', cellText: day.cellText, recordPresent: day.recordId !== null,
      locked: cell.locked, payableSeconds: cell.payable_seconds ?? cell.payableSeconds ?? null,
      source: cell.source_flag ?? cell.sourceFlag ?? null, voided: cell.voided_by_reattribution !== null && cell.voided_by_reattribution !== undefined })
  }
  saveData('t1-annual-candidate-probe', rows)
  process.stdout.write(`${JSON.stringify(rows)}\n`)
} finally {
  await closeContext(actor.context)
  await browser.close()
}
