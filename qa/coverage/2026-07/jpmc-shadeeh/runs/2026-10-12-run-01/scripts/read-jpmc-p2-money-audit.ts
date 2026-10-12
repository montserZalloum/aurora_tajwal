import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig, assertGuardedDatabase } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_jpmc_202607') throw new Error('Money audit requires the guarded JPMC working database.')
const aliases = `aliases(alias,job_number) AS (SELECT 'J'||lpad(n::text,2,'0'),(89999+n)::text FROM generate_series(1,27) n)`
const sql = `
WITH ${aliases}, runs(id,site) AS (VALUES
 ('01M4RCZ2V13SRDX7R3K5APGPXK','الأبيض'),
 ('01M4RCZPDK4W8CX64KX4HKW5S0','الشيدية')
)
SELECT json_build_object(
  'database',current_database(),
  'ss',COALESCE((
    SELECT json_agg(json_build_object(
      'alias',a.alias,'job_no',p.master_job_number,'enrolled',p.ss_enrolled,
      'registered_wage',p.ss_registered_wage::text,'ss_enrolled_from',p.ss_enrolled_from::text,
      'aggregated_days',s.aggregated_days,'covered',s.covered,'coverage_basis',s.coverage_basis,
      'pot',s.pot::text,'employee_share',s.employee_share::text,'employer_share',s.employer_share::text,
      'pot_warning',s.pot_warning,'posting_payslip_id',s.posting_payslip_id,
      'payroll_run_id',s.payroll_run_id,'run_status',r.status
    ) ORDER BY a.alias)
    FROM aliases a JOIN person p ON p.master_job_number=a.job_number
    LEFT JOIN ss_assessment s ON s.person_id=p.id AND s.year_month='2026-07'
    LEFT JOIN payslip ps ON ps.id=s.posting_payslip_id
    LEFT JOIN payroll_run r ON r.id=s.payroll_run_id
  ),'[]'::json),
  'advance_installments',COALESCE((
    SELECT json_agg(json_build_object(
      'alias',a.alias,'advance_id',ad.id,'advance_status',ad.status,'recovery_status',ad.recovery_status,
      'voucher_no',ad.voucher_no,'approved_amount',ad.approved_amount::text,'installment_sequence',ai.sequence,
      'due_period',ai.due_period,'installment_amount',ai.amount::text,
      'posted_payslip_line_id',ai.posted_payslip_line_id,
      'line_type',sl.line_type,'line_amount',sl.amount::text,'line_exact_amount',sl.exact_amount::text,
      'payslip_id',ps.id,'payslip_status',ps.status,'halt_reason',ps.halt_reason,
      'payroll_run_id',pr.id,'payroll_run_status',pr.status,'site',r.site
    ) ORDER BY a.alias)
    FROM aliases a JOIN person p ON p.master_job_number=a.job_number
    JOIN advance ad ON ad.person_id=p.id
    JOIN advance_installment ai ON ai.advance_id=ad.id AND ai.due_period='2026-07'
    LEFT JOIN payslip_line sl ON sl.id=ai.posted_payslip_line_id
    LEFT JOIN payslip ps ON ps.id=sl.payslip_id
    LEFT JOIN payroll_run pr ON pr.id=ps.payroll_run_id
    LEFT JOIN runs r ON r.id=pr.id
  ),'[]'::json),
  'contract_allowance_count',(SELECT count(*) FROM contract_allowance ca JOIN employment_contract ec ON ec.id=ca.employment_contract_id JOIN person p ON p.id=ec.person_id JOIN aliases a ON a.job_number=p.master_job_number WHERE ca.valid_from<=DATE '2026-07-31' AND (ca.valid_to IS NULL OR ca.valid_to>DATE '2026-07-01')),
  'income_tax_lines',COALESCE((
    SELECT json_agg(json_build_object(
      'alias',a.alias,'line_type',sl.line_type,'amount',sl.amount::text,'exact_amount',sl.exact_amount::text,
      'rule_id',sl.rule_id,'payslip_id',ps.id,'payslip_status',ps.status,'gross',ps.gross::text,
      'payroll_run_id',pr.id,'payroll_run_status',pr.status,'site',r.site
    ) ORDER BY a.alias)
    FROM aliases a JOIN person p ON p.master_job_number=a.job_number
    JOIN payslip ps ON ps.person_id=p.id JOIN runs r ON r.id=ps.payroll_run_id
    JOIN payroll_run pr ON pr.id=ps.payroll_run_id
    JOIN payslip_line sl ON sl.payslip_id=ps.id AND sl.line_type='income_tax'
  ),'[]'::json),
  'tax_brackets',(SELECT json_agg(json_build_object('sequence',b.sequence,'lower',b.lower::text,'upper',b.upper::text,'rate',b.rate::text,'annual_exemption',b.annual_exemption::text,'source',b.source,'confirmed',b.confirmed) ORDER BY b.sequence) FROM income_tax_bracket b WHERE b.valid_from<=DATE '2026-07-31' AND (b.valid_to IS NULL OR b.valid_to>DATE '2026-07-01'))
)::text
`
const raw = readonlyQuery(sql, { name: 'stage1-p2-money-assessment-single-readback', config }).result.trim()
const value = JSON.parse(raw) as { database: string; ss: unknown[]; advance_installments: unknown[]; contract_allowance_count: number; income_tax_lines: unknown[] }
if (value.database !== config.expectedDb || value.ss.length !== 27 || value.advance_installments.length !== 10 || value.contract_allowance_count !== 0) {
  throw new Error(`JPMC money audit row-count mismatch: ${JSON.stringify({ database: value.database, ss: value.ss.length, advances: value.advance_installments.length, allowances: value.contract_allowance_count })}`)
}
const outputPath = path.join(config.runDir, 'data/stage1-p2-money-audit-readback.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`JPMC P-2 MONEY AUDIT READBACK PASS database=${value.database} ss=${value.ss.length} advances=${value.advance_installments.length} allowances=${value.contract_allowance_count} tax_lines=${value.income_tax_lines.length}\n`)
