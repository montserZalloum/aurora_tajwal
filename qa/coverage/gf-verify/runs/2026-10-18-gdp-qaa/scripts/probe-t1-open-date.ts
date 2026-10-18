import { t1 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { authStatePath, loginAs } from '../../../../../../tools/e2e/auth.js'
import { appendJourneyRow, config, nowInAmman, personFor, safeError, saveShot, scopeFor, sqlReadback, writeData } from './gdp-helpers.js'

const alias = 'D14'
const date = '2026-05-02'
const person = personFor(alias)
const scope = scopeFor(alias)
const attendanceLogin = process.env.GDP_ATTENDANCE_LOGIN
if (!attendanceLogin) throw new Error('Attendance manager login alias is missing.')

const startedAt = nowInAmman()
const beforeReadback = sqlReadback('probe-t1-open-date-before', `
  SELECT json_build_object('alias','${alias}','date','${date}','recordCount',count(*),
    'liveCount',count(*) FILTER (WHERE ar.voided_by_reattribution IS NULL))::text
    FROM attendance_record ar WHERE ar.person_id='${person.personId}' AND ar.entry_date=DATE '${date}'
`)
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: attendanceLogin })
try {
  const page = await loginAs(context, attendanceLogin, config)
  let result: Record<string, unknown>
  const before = JSON.parse(beforeReadback.result) as { recordCount: number; liveCount: number }
  if (before.liveCount > 0) {
    result = { status: null, skipped: 'target already has a live attendance record' }
  } else {
    try {
      const created = await t1.createManualEntry(page, {
        alias: person.jobNumber, date, siteName: scope.siteName, departmentName: scope.departmentName,
        clockIn: '08:00', clockOut: '16:00', reasonCode: 'لم تُسجَّل بصمة', note: 'DERIVED GDP QA attendance fixture',
      }, { config, evidence: 'none' })
      result = { status: created.status, cellText: created.cellText, error: null }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      result = { status: null, error: safeError(error), errorName: error instanceof Error ? error.name : 'unknown',
        errorMessage: message.replaceAll(person.jobNumber, '[person]').replaceAll(person.nameAr, '[person]').slice(0, 800) }
    }
  }
  const readback = sqlReadback('probe-t1-open-date-attendance', `
    SELECT json_build_object('alias','${alias}','date','${date}','recordCount',count(*),
      'liveCount',count(*) FILTER (WHERE ar.voided_by_reattribution IS NULL),
      'payableSeconds',COALESCE(sum(ar.payable_seconds) FILTER (WHERE ar.voided_by_reattribution IS NULL),0))::text
      FROM attendance_record ar WHERE ar.person_id='${person.personId}' AND ar.entry_date=DATE '${date}'
  `)
  const screenshot = await saveShot(page, person, 'probe-t1-open-date')
  writeData('probe-t1-open-date', { DERIVED: true, alias, date, before: beforeReadback.result, result, readback: readback.result, sql: readback.path, screenshot })
  appendJourneyRow({
    startedAt, finishedAt: nowInAmman(), actor: 'attendance manager', screen: 'T-1',
    action: 'Create a DERIVED manual attendance record on an open Golden roster day',
    expected: 'T-1 accepts the reasoned attendance entry on an unrecorded roster day',
    observed: JSON.stringify({ ...result, before: beforeReadback.result, readback: readback.result }), evidence: [screenshot, readback.path, 'data/probe-t1-open-date.json'],
    verdict: typeof result.status === 'number' && result.status < 300 ? 'PASS' : 'BLOCKED',
  })
  process.stdout.write(`${JSON.stringify({ alias, date, result, screenshot })}\n`)
} finally {
  await context.close().catch(() => undefined)
  await browser.close()
  await import('node:fs').then(({ rmSync }) => rmSync(authStatePath(attendanceLogin, config), { force: true }))
}
