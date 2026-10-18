import { t1 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { authStatePath, loginAs } from '../../../../../../tools/e2e/auth.js'
import { config, nowInAmman, personFor, saveShot, scopeFor, writeData } from './gdp-helpers.js'

const targets = [
  { alias: 'D14', date: '2026-05-02' },
  { alias: 'D14', date: '2026-05-03' },
  { alias: 'D07', date: '2026-05-12' },
  { alias: 'D03', date: '2026-05-23' },
]
const attendanceLogin = process.env.GDP_ATTENDANCE_LOGIN
if (!attendanceLogin) throw new Error('Attendance manager login alias is missing.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: attendanceLogin })
try {
  const page = await loginAs(context, attendanceLogin, config)
  const rows: Array<Record<string, unknown>> = []
  for (const target of targets) {
    const person = personFor(target.alias)
    const scope = scopeFor(target.alias)
    const opened = await t1.openPersonDay(page, {
      alias: person.jobNumber, date: target.date, siteName: scope.siteName,
      departmentName: scope.departmentName,
    }, { config, evidence: 'none' })
    const cell = opened.gridCell as Record<string, unknown>
    rows.push({ alias: target.alias, date: target.date, cellText: opened.cellText,
      locked: Boolean(cell.locked), kind: cell.kind, hours: cell.hours, source: cell.source,
      hasRecord: Boolean(opened.recordId), segmentCount: cell.segment_count ?? null })
  }
  const screenshot = await saveShot(page, personFor('D14'), 'inspect-t1-candidate-locks')
  const result = { inspectedAt: nowInAmman(), rows, screenshot }
  writeData('inspect-t1-candidates', result)
  process.stdout.write(`${JSON.stringify(result)}\n`)
} finally {
  await context.close().catch(() => undefined)
  await browser.close()
  const { rmSync } = await import('node:fs')
  rmSync(authStatePath(attendanceLogin, config), { force: true })
}
