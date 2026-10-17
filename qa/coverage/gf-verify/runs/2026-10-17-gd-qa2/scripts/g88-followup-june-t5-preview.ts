import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { t5 } from '../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_gdv2_g88_june_t5'
const login = 'QA-GFVC-G88-PM'
const employeeNumber = '90001'
const date = '2026-06-01'
const reason = 'لم تُسجَّل بصمة'
const headers = ['رقم الموظف', 'التاريخ', 'دخول', 'خروج', 'السبب']
const fileName = 'g88-s002-june-t5-timesheet.csv'
const filePath = path.join(config.runDir, 'data/imports', fileName)

if (config.expectedDb !== database || config.apiPort !== 3752 || config.appPort !== 4952) {
  throw new HarnessError('CONFIGURATION', 'G-88 June T-5 requires its guarded pre-run QA2 clone and assigned ports.')
}

mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 })
const quoteCsv = (value: string) => `"${value.replaceAll('"', '""')}"`
writeFileSync(filePath, `${headers.join(',')}\n${[employeeNumber, date, '08:00', '16:00', reason].map(quoteCsv).join(',')}\n`, {
  encoding: 'utf8', mode: 0o600,
})

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: login })
let preview: Awaited<ReturnType<typeof t5.uploadTimesheetReasonPreview>>
try {
  const page = await loginAs(context, login, config)
  preview = await t5.uploadTimesheetReasonPreview(page, {
    filePath,
    defaultReasonName: reason,
    mapping: {
      employee_number: headers[0]!, date: headers[1]!, in: headers[2]!, out: headers[3]!, reason_code: headers[4]!,
    },
  }, { config, evidence: 'full', evidenceKey: 'g88-june-t5-preview' })
  await page.screenshot({ path: path.join(config.runDir, 'screenshots/g88-june-t5-preview-after.png'), fullPage: true })
} finally {
  await closeContext(context)
  await browser.close()
}

if (!preview!.importId || !/^[A-Za-z0-9_-]+$/.test(preview!.importId)) {
  throw new HarnessError('AUTOMATION', `T-5 preview did not return a usable import id: ${JSON.stringify(preview!)}`)
}

const importId = preview!.importId.replaceAll("'", "''")
const query = `SELECT json_build_object(
  'database',current_database(),
  'importId',ti.id,
  'fileName',ti.file_name,
  'status',ti.status,
  'counts',ti.counts,
  'rowNo',tir.row_no,
  'employeeNumber',p.master_job_number,
  'entryDate',tir.entry_date,
  'verdict',tir.verdict,
  'errorCodes',tir.error_codes,
  'raw',tir.raw,
  'contractId',tir.contract_id,
  'contractEnd',ec.effective_to,
  'juneAttendanceCount',(SELECT count(*) FROM attendance_record ar WHERE ar.person_id=p.id AND ar.entry_date='${date}'),
  'dueInstallment',(SELECT json_build_object('amount',ai.amount,'duePeriod',ai.due_period,'postedLine',ai.posted_payslip_line_id)
    FROM advance_installment ai WHERE ai.advance_id='01M54MFMVGZT0V4GK2F52JBEQJ' AND ai.sequence=1)
)::text
FROM timesheet_import ti JOIN timesheet_import_row tir ON tir.import_id=ti.id
JOIN person p ON p.id=tir.person_id LEFT JOIN employment_contract ec ON ec.id=tir.contract_id
WHERE ti.id='${importId}'`
const readback = readonlyQuery(query, { name: 'g88-june-t5-preview-final-readback', config }).result.trim()
mkdirSync(path.join(config.runDir, 'sql'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, `sql/${Date.now()}-g88-june-t5-preview-final-readback.txt`), `${readback}\n`, { mode: 0o600 })

const result = {
  database,
  actor: login,
  method: 'T-5 manual timesheet CSV preview with a mapped Arabic reason; do not confirm a rejected row',
  fileName,
  expected: { employeeNumber, date, reason, clockIn: '08:00', clockOut: '16:00' },
  templatesAvailableInWorld: ['BioTime CSV', 'BioTime export', 'FILO export'],
  preview: preview!,
  sqlReadback: JSON.parse(readback),
  confirmed: false,
  classification: preview!.counts.reject === 1 && preview!.rows[0]?.errorCodes.includes('no_effective_contract')
    ? 'fixture' : 'uncertain',
  result: preview!.counts.reject === 1 && preview!.rows[0]?.errorCodes.includes('no_effective_contract')
    ? 'BLOCKED' : 'REVIEW',
  blockReason: preview!.counts.reject === 1 && preview!.rows[0]?.errorCodes.includes('no_effective_contract')
    ? 'S002 has no effective contract on 2026-06-01. T-5 refused the row with no_effective_contract; it was not confirmed.'
    : 'The preview did not confirm the fixture refusal; inspect its row verdict and continue only through the UI approval route if eligible.',
}
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/g88-june-t5-preview.json'), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ preview: preview!, readback: result.sqlReadback })}\n`)
