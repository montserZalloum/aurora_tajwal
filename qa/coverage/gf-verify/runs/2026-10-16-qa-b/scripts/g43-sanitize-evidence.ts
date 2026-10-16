import { readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { sanitizeTraceArchive } from '../../../../../../tools/e2e/evidence.js'
import { executePsql } from '../../../../../../tools/e2e/db.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfvb_amco_g43') throw new Error('Evidence sanitization requires the guarded AMCO G-43 clone.')

const sourcePath = path.resolve(config.runDir, '../../../../../qa/coverage/2026-07/amco/runs/2026-10-11-run-01/data/contracts.json')
const sourceRows = (JSON.parse(readFileSync(sourcePath, 'utf8')) as {
  rows: Array<{ alias: string; person_id: string; contract_id: string }>
}).rows
const aliasByContract = new Map(sourceRows.map((row) => [row.contract_id, row.alias]))
const personAndContractIds = sourceRows.flatMap((row) => [row.person_id, row.contract_id])
const resultPath = path.join(config.runDir, 'data/g43-amco-first-day-correction-billing.json')
const billing = JSON.parse(readFileSync(resultPath, 'utf8')) as {
  billingReadback: { runId: string }
  correctionFromStart: { firstDayForm?: Record<string, unknown> }
}
const paymentPath = path.join(config.runDir, 'data/g43-amco-p2-payment-prerequisite.json')
const paymentRaw = JSON.parse(readFileSync(paymentPath, 'utf8')) as {
  id?: string; response?: { run_id?: string }; status: string
  halts?: Array<{ reason?: string; person?: string }>
}
const paymentRunId = paymentRaw.id ?? paymentRaw.response?.run_id
if (!paymentRunId) throw new Error('P-2 evidence omitted its run id.')

const q = (value: string) => `'${value.replaceAll("'", "''")}'`
const piiRows = JSON.parse(executePsql(config, `
  BEGIN READ ONLY;
  SELECT coalesce(json_agg(DISTINCT jsonb_build_object(
    'name', x.name, 'jobNo', x.job_no, 'personId', x.person_id, 'contractId', x.contract_id
  )), '[]'::json)::text
  FROM (
    SELECT p.name_ar AS name, p.master_job_number AS job_no, p.id AS person_id,
           bl.employment_contract_id AS contract_id
    FROM billing_line bl JOIN person p ON p.id = bl.person_id
    WHERE bl.run_id = ${q(billing.billingReadback.runId)}
    UNION
    SELECT p.name_ar AS name, p.master_job_number AS job_no, p.id AS person_id,
           ps.employment_contract_id AS contract_id
    FROM payslip ps JOIN person p ON p.id = ps.person_id
    WHERE ps.payroll_run_id = ${q(paymentRunId)}
    UNION
    SELECT ua.display_name AS name, NULL::text AS job_no, ua.id AS person_id, NULL::text AS contract_id
    FROM user_account ua WHERE ua.id = ANY(ARRAY['U-104','U-133','U-140','U-152']::text[])
  ) x;
  ROLLBACK;
`, { applicationName: 'tajwal-e2e-readonly-g43-evidence-scrub' })) as Array<{
  name?: string; jobNo?: string; personId?: string; contractId?: string
}>
const identifiers = [...new Set([
  ...personAndContractIds,
  ...piiRows.flatMap((row) => [row.name, row.jobNo, row.personId, row.contractId].filter((value): value is string => Boolean(value))),
  ...(paymentRaw.halts ?? []).flatMap((halt) => {
    const text = String(halt.person ?? '')
    const match = text.match(/^(.*?)(\d+)$/)
    return match ? [text, match[1]!, match[2]!] : [text]
  }),
])]

for (const traceName of [
  'g43-e3-a01-first-day-package-grade.zip',
  'g43-b1-july-after-first-day-correction.zip',
  'g43-p2-amco-a01-july-payment-prerequisite.zip',
]) {
  const tracePath = path.join(config.runDir, 'traces', traceName)
  sanitizeTraceArchive(tracePath, { identifiers })
}

const p2Halts = paymentRaw.halts ?? []
const haltsByReason = p2Halts.reduce<Record<string, number>>((counts, halt) => {
  const reason = halt.reason ?? 'unspecified'
  counts[reason] = (counts[reason] ?? 0) + 1
  return counts
}, {})
writeFileSync(paymentPath, `${JSON.stringify({
  database: config.expectedDb,
  actor: 'U-104 / payroll accountant',
  scope: 'Expact Housekeeping',
  month: '2026-07',
  id: paymentRunId,
  status: paymentRaw.status,
  haltCount: p2Halts.length,
  haltsByReason,
}, null, 2)}\n`, { mode: 0o600 })

const firstDayForm = billing.correctionFromStart.firstDayForm ?? {}
billing.correctionFromStart.firstDayForm = {
  personAlias: 'A01',
  correctionChecked: firstDayForm.correctionChecked,
  effectiveFrom: firstDayForm.effectiveFrom,
  payRateVisible: firstDayForm.payRateVisible,
  workPackageVisible: firstDayForm.workPackageVisible,
  gradeVisible: firstDayForm.gradeVisible,
}
writeFileSync(resultPath, `${JSON.stringify(billing, null, 2)}\n`, { mode: 0o600 })

const readinessPath = path.join(config.runDir, 'data/g43-amco-p11-close-readiness.json')
const readiness = JSON.parse(readFileSync(readinessPath, 'utf8')) as {
  fixture: { alias: string; departmentName: string; accountingPeriodStatus: string }
  payrollPeriods: Array<{ departmentName: string; status: string }>
  [key: string]: unknown
}
readiness.fixture = {
  alias: 'A01',
  departmentName: readiness.fixture.departmentName,
  accountingPeriodStatus: readiness.fixture.accountingPeriodStatus,
}
readiness.payrollPeriods = readiness.payrollPeriods.map(({ departmentName, status }) => ({ departmentName, status }))
writeFileSync(readinessPath, `${JSON.stringify(readiness, null, 2)}\n`, { mode: 0o600 })

const sqlDir = path.join(config.runDir, 'sql')
for (const name of readdirSync(sqlDir).filter((file) => file.includes('original-contracts-before-correction'))) {
  const filePath = path.join(sqlDir, name)
  const rows = JSON.parse(readFileSync(filePath, 'utf8')) as Array<Record<string, unknown>>
  const safeRows = rows.map((row) => {
    const alias = aliasByContract.get(String(row.contractId)) ?? 'AMCO source row'
    return {
      alias,
      payRate: row.payRate,
      effectiveFrom: row.effectiveFrom,
      effectiveTo: row.effectiveTo,
      workPackageAssigned: row.workPackageId !== null,
      gradeAssigned: row.gradeId !== null,
      titleName: row.titleName,
      july1Records: row.july1Records,
      july1Hours: Number(row.july1Seconds) / 3600,
    }
  })
  writeFileSync(filePath, `${JSON.stringify(safeRows)}\n`, { mode: 0o600 })
}

const screenshotDir = path.join(config.runDir, 'screenshots')
for (const name of readdirSync(screenshotDir).filter((file) => /^(g43-(?:p2|b1|t4|e3)-)/.test(file))) {
  unlinkSync(path.join(screenshotDir, name))
}

process.stdout.write(`Sanitized G-43 evidence; gathered ${piiRows.length} distinct identity rows and redacted ${identifiers.length} identity tokens.\n`)
