import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607_r2b_snap_final') {
  throw new Error('Final business-state snapshot readback requires guarded r2b final snapshot.')
}
const readJson = (relative: string) => JSON.parse(readFileSync(path.join(config.runDir, relative), 'utf8')) as Record<string, any>
const payroll = readJson('data/payroll-recompute-r2b.json')
const invoice = readJson('system/invoice.json')
const billing = readJson('data/billing-run-ui-result.json')
const payrollRunIds = payroll.runs.map((row: any) => String(row.sql_readback.id))
const invoiceId = String(invoice.invoice.id)
const billingRunId = String(billing.response.run_id)
for (const id of [...payrollRunIds, invoiceId, billingRunId]) {
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error(`Unexpected ID in saved business readback: ${id}`)
}
const record = JSON.parse(readonlyQuery(`
  SELECT json_build_object(
    'database', current_database(),
    'july_tax_bracket_count', (SELECT count(*) FROM income_tax_bracket WHERE valid_from <= DATE '2026-07-31' AND (valid_to IS NULL OR valid_to >= DATE '2026-07-31')),
    'payroll_runs', (SELECT json_agg(json_build_object('id', id, 'status', status, 'sequence', sequence) ORDER BY id) FROM payroll_run WHERE id = ANY(ARRAY['${payrollRunIds.join("','")}']::text[])),
    'payslip_count', (SELECT count(*) FROM payslip WHERE payroll_run_id = ANY(ARRAY['${payrollRunIds.join("','")}']::text[])),
    'payslip_line_count', (SELECT count(*) FROM payslip_line WHERE payslip_id IN (SELECT id FROM payslip WHERE payroll_run_id = ANY(ARRAY['${payrollRunIds.join("','")}']::text[]))),
    'billing_line_statuses', (SELECT COALESCE(json_object_agg(status, row_count), '{}'::json) FROM (SELECT status, count(*)::int AS row_count FROM billing_line WHERE run_id='${billingRunId}' GROUP BY status) s),
    'invoice', (SELECT json_build_object('id', id, 'number', number, 'status', status, 'period', trim(period::text), 'line_row_count', line_row_count) FROM invoice WHERE id='${invoiceId}')
  )::text
`, { name: 'amco-r2b-final-snapshot-business-state', config }).result.trim()) as Record<string, any>
if (record.database !== config.expectedDb || record.july_tax_bracket_count !== 6
  || record.payroll_runs?.length !== 3 || record.payroll_runs.some((row: any) => row.status !== 'completed')
  || record.payslip_count !== 102 || record.payslip_line_count !== 489
  || record.invoice?.status !== 'issued' || record.invoice?.number !== 'INV-2026-0001') {
  throw new Error(`Final snapshot business-state verification failed: ${JSON.stringify(record)}`)
}
const output = path.join(config.runDir, 'snapshots', `${config.expectedDb}.business.readback.json`)
mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
writeFileSync(output, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(record, null, 2)}\n`)
