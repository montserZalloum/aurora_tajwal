import { mkdirSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { t5 } from '../../../../../../tools/e2e/actions/index.js'
import {
  ALIAS,
  TARGET_ADVANCE_VOUCHER,
  evidenceStep,
  loadPrivateTarget,
  loadSensitiveIdentifiers,
  privateRead,
  readback,
  saveJson,
} from './g88-support.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = config.expectedDb
const actor = 'QA-GDPC-G88-ATTENDANCE-MANAGER'
if (config.expectedDb !== database || config.apiPort !== 3763 || config.appPort !== 4963) {
  throw new Error('G-88 June attendance requires the guarded GDP-QAC clone and its assigned ports.')
}

const target = await loadPrivateTarget(config)
const sensitive = await loadSensitiveIdentifiers(config, target)
const preflightRows = await privateRead<{
  attendanceCount: number
  payableSeconds: number
  payslipCount: number
  openJuneContract: boolean
  duePeriod: string
  dueAmount: string
  posted: boolean
}>(config, `
  SELECT
    (SELECT count(*) FROM attendance_record ar WHERE ar.person_id=p.id AND ar.entry_date >= DATE '2026-06-01' AND ar.entry_date < DATE '2026-07-01') AS "attendanceCount",
    (SELECT coalesce(sum(ar.payable_seconds),0)::int FROM attendance_record ar WHERE ar.person_id=p.id AND ar.entry_date >= DATE '2026-06-01' AND ar.entry_date < DATE '2026-07-01') AS "payableSeconds",
    (SELECT count(*) FROM payslip s WHERE s.person_id=p.id AND s.period_ref='2026-06') AS "payslipCount",
    (ec.effective_from <= DATE '2026-06-01' AND (ec.effective_to IS NULL OR ec.effective_to > DATE '2026-06-30')) AS "openJuneContract",
    ai.due_period AS "duePeriod",ai.amount::text AS "dueAmount",(ai.posted_payslip_line_id IS NOT NULL) AS posted
  FROM person p
  JOIN employment_contract ec ON ec.id=p.primary_contract_id
  JOIN advance a ON a.person_id=p.id AND a.voucher_no=$1
  JOIN advance_installment ai ON ai.advance_id=a.id AND ai.sequence=1
  WHERE p.id=$2`, [TARGET_ADVANCE_VOUCHER, target.personId])
if (preflightRows.length !== 1 || Number(preflightRows[0]!.attendanceCount) !== 0
  || Number(preflightRows[0]!.payslipCount) !== 0 || preflightRows[0]!.openJuneContract !== true
  || preflightRows[0]!.duePeriod !== '2026-06' || Number(preflightRows[0]!.dueAmount) !== 400
  || preflightRows[0]!.posted !== false) {
  throw new Error('June attendance setup requires the open June contract, no June attendance/slip, and one outstanding JOD 400 instalment.')
}

const headers = ['رقم الموظف', 'التاريخ', 'دخول', 'خروج', 'السبب']
const reason = 'لم تُسجَّل بصمة'
const dates: string[] = []
for (let day = 1; day <= 30; day += 1) {
  const date = `2026-06-${String(day).padStart(2, '0')}`
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay()
  if (weekday !== 5 && weekday !== 6) dates.push(date)
}
if (dates.length !== 22) throw new Error('The June 2026 Sunday-to-Thursday attendance set did not contain 22 workdays.')

const fileName = 'g88-s002-june-attendance.csv'
const filePath = path.join(config.runDir, 'data/imports', fileName)
mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 })
const quoteCsv = (value: string) => `"${value.replaceAll('"', '""')}"`
const csvRows = dates.map((date) => [target.employeeNumber, date, '08:00', '20:00', reason].map(quoteCsv).join(','))
writeFileSync(filePath, `${headers.join(',')}\n${csvRows.join('\n')}\n`, { encoding: 'utf8', mode: 0o600 })

const browser = await launchBrowser(config)
let preview: Awaited<ReturnType<typeof t5.uploadTimesheetReasonPreview>> | null = null
let confirmation: Awaited<ReturnType<typeof t5.confirmTimesheetImport>> | null = null
try {
  const context = await createContext(browser, { config, userId: actor })
  try {
    const page = await loginAs(context, actor, config)
    preview = await evidenceStep({
      page, config, actor, screen: 'T-5', action: 'Preview June manual attendance for S002',
      expected: 'The owning attendance role previews 22 June workdays under the effective contract with no rejected rows.',
      evidenceKey: 'g88-june-t5-attendance-preview', identifiers: sensitive,
      fn: () => t5.uploadTimesheetReasonPreview(page, {
        filePath,
        defaultReasonName: reason,
        mapping: {
          employee_number: headers[0]!, date: headers[1]!, in: headers[2]!, out: headers[3]!, reason_code: headers[4]!,
        },
      }, { config, evidence: 'none' }),
    }) as Awaited<ReturnType<typeof t5.uploadTimesheetReasonPreview>>
    if (preview.counts.rows !== 22 || preview.counts.create !== 22 || preview.counts.reject !== 0
      || preview.rows.length !== 22 || preview.rows.some((row) => row.verdict !== 'create' || row.errorCodes.length > 0)) {
      throw new Error('T-5 preview did not accept all 22 intended June workdays; attendance was not confirmed.')
    }
    confirmation = await evidenceStep({
      page, config, actor, screen: 'T-5', action: 'Confirm June manual attendance for S002',
      expected: 'T-5 creates exactly 22 records on the 22 Sunday-to-Thursday dates, with no rejects or failures.',
      evidenceKey: 'g88-june-t5-attendance-confirm', identifiers: sensitive,
      fn: () => t5.confirmTimesheetImport(page, { config, evidence: 'none' }),
    }) as Awaited<ReturnType<typeof t5.confirmTimesheetImport>>
  } finally {
    await closeContext(context)
  }
} finally {
  await browser.close()
  unlinkSync(filePath)
}

if (!preview?.importId || !confirmation || confirmation.httpStatus < 200 || confirmation.httpStatus >= 300
  || confirmation.counts.created !== 22 || confirmation.counts.rejected !== 0 || confirmation.counts.failed !== 0
  || confirmation.rows.length !== 22 || confirmation.rows.some((row) => row.outcome !== 'created')) {
  throw new Error('T-5 did not confirm exactly 22 June attendance records with no rejected or failed rows.')
}
const importId = preview.importId.replaceAll("'", "''")
const state = readback(config, `WITH target AS (
    SELECT p.id FROM advance a JOIN person p ON p.id=a.person_id WHERE a.voucher_no='${TARGET_ADVANCE_VOUCHER}'
  )
  SELECT json_build_object(
    'database',current_database(),'alias','${ALIAS}',
    'attendanceCount',(SELECT count(*) FROM attendance_record ar JOIN target t ON t.id=ar.person_id
      WHERE ar.entry_date >= DATE '2026-06-01' AND ar.entry_date < DATE '2026-07-01'),
    'payableSeconds',(SELECT coalesce(sum(ar.payable_seconds),0)::int FROM attendance_record ar JOIN target t ON t.id=ar.person_id
      WHERE ar.entry_date >= DATE '2026-06-01' AND ar.entry_date < DATE '2026-07-01'),
    'distinctDates',(SELECT count(DISTINCT ar.entry_date) FROM attendance_record ar JOIN target t ON t.id=ar.person_id
      WHERE ar.entry_date >= DATE '2026-06-01' AND ar.entry_date < DATE '2026-07-01'),
    'weekendRecords',(SELECT count(*) FROM attendance_record ar JOIN target t ON t.id=ar.person_id
      WHERE ar.entry_date >= DATE '2026-06-01' AND ar.entry_date < DATE '2026-07-01' AND extract(isodow FROM ar.entry_date) IN (5,6)),
    'firstDate',(SELECT min(ar.entry_date)::text FROM attendance_record ar JOIN target t ON t.id=ar.person_id
      WHERE ar.entry_date >= DATE '2026-06-01' AND ar.entry_date < DATE '2026-07-01'),
    'lastDate',(SELECT max(ar.entry_date)::text FROM attendance_record ar JOIN target t ON t.id=ar.person_id
      WHERE ar.entry_date >= DATE '2026-06-01' AND ar.entry_date < DATE '2026-07-01'),
    'junePayslipCount',(SELECT count(*) FROM payslip s JOIN target t ON t.id=s.person_id WHERE s.period_ref='2026-06'),
    'import',(SELECT json_build_object('status',ti.status,'rows',ti.counts->>'rows','create',ti.counts->>'create','reject',ti.counts->>'reject')
      FROM timesheet_import ti WHERE ti.id='${importId}')
  )::text`, 'g88-june-attendance-readback')
const pass = state.attendanceCount === 22 && state.distinctDates === 22 && state.weekendRecords === 0
  && state.firstDate === '2026-06-01' && state.lastDate === '2026-06-30'
  && state.junePayslipCount === 0 && typeof state.import.status === 'string'

saveJson(config, 'g88-june-attendance.json', {
  database,
  alias: ALIAS,
  actor,
  setup: 'DERIVED: E-3 created continuous same-terms contract coverage through June as the single contract-coverage change; the requested June attendance was then entered through T-5 as the necessary payroll input.',
  method: 'T-5 manual timesheet import with visible Arabic reason mapping',
  workdays: dates,
  clockIn: '08:00',
  clockOut: '20:00',
  payableHoursBeforeApproval: state.payableSeconds / 3600,
  reason,
  preview: {
    uploadHttpStatus: preview.uploadHttpStatus,
    previewHttpStatus: preview.previewHttpStatus,
    rows: preview.counts.rows,
    create: preview.counts.create,
    reject: preview.counts.reject,
  },
  confirmation: {
    httpStatus: confirmation.httpStatus,
    status: confirmation.status,
    created: confirmation.counts.created,
    rejected: confirmation.counts.rejected,
    failed: confirmation.counts.failed,
  },
  readback: state,
  result: pass ? 'PASS' : 'FAILED',
})
if (!pass) throw new Error('SQL did not confirm the exact 22 June attendance records from the T-5 import.')
process.stdout.write(`PASS G-88 June setup: T-5 confirmed 22 Sunday-to-Thursday workdays for S002; no June payslip was computed yet.\n`)
