import { t5 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { authStatePath, loginAs } from '../../../../../../tools/e2e/auth.js'
import { appendJourneyRow, config, nowInAmman, personFor, saveShot, temporaryTimesheet, writeData } from './gdp-helpers.js'

const alias = 'D14'
const dates = ['2026-05-02', '2026-05-03']
const person = personFor(alias)
const attendanceLogin = process.env.GDP_ATTENDANCE_LOGIN
if (!attendanceLogin) throw new Error('Attendance manager login alias is missing.')

const startedAt = nowInAmman()
const csv = temporaryTimesheet(dates.map((date) => ({
  employeeNumber: person.jobNumber, date, in: '08:00', out: '16:00', reason: 'لم تُسجَّل بصمة',
})))
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: attendanceLogin })
try {
  const page = await loginAs(context, attendanceLogin, config)
  const preview = await t5.uploadTimesheetReasonPreview(page, {
    filePath: csv.filePath, defaultReasonName: 'لم تُسجَّل بصمة', mapping: csv.mapping,
  }, { config, evidence: 'none' })
  const screenshot = await saveShot(page, person, 'probe-t5-d14-preview')
  let confirmation: Record<string, unknown> | null = null
  if (preview.counts.create === dates.length && preview.counts.reject === 0) {
    const imported = await t5.confirmTimesheetImport(page, { config, evidence: 'none' })
    confirmation = { status: imported.httpStatus, created: imported.counts.created, updated: imported.counts.updated,
      rejected: imported.counts.rejected, dates: imported.rows.map((row) => row.entryDate) }
  }
  const result = { DERIVED: true, alias, dates, preview: { status: preview.previewHttpStatus, counts: preview.counts,
    rows: preview.rows.map((row) => ({ date: row.entryDate, verdict: row.verdict, errorCodes: row.errorCodes,
      errorMessageAr: row.errorMessageAr?.replaceAll(person.jobNumber, '[person]').replaceAll(person.nameAr, '[person]') ?? null })) },
    confirmation, screenshot }
  writeData('probe-t5-d14', result)
  appendJourneyRow({ startedAt, finishedAt: nowInAmman(), actor: 'attendance manager', screen: 'T-5',
    action: 'Preview and conditionally import DERIVED attendance for two open D14 roster days',
    expected: 'Both rows preview as create and import once without a rejection', observed: JSON.stringify(result),
    evidence: [screenshot, 'data/probe-t5-d14.json'],
    verdict: confirmation && Number(confirmation.status) < 300 && confirmation.created === dates.length ? 'PASS' : 'BLOCKED' })
  process.stdout.write(`${JSON.stringify(result)}\n`)
} finally {
  csv.cleanup()
  await context.close().catch(() => undefined)
  await browser.close()
  const { rmSync } = await import('node:fs')
  rmSync(authStatePath(attendanceLogin, config), { force: true })
}
