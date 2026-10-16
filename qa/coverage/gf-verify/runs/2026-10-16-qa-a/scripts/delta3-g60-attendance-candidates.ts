import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
const mode = config.expectedDb.endsWith('_control') ? 'control' : config.expectedDb.endsWith('_amended') ? 'amended' : null
if (!mode || !config.expectedDb.startsWith('tajwal_qa_gfva_d1_g60_phosphate_imported_')) {
  throw new HarnessError('CONFIGURATION', 'Delta 3 candidate audit requires an imported Phosphate July pair clone.')
}
const read = readonlyQuery(`
  WITH monthly AS (
    SELECT p.id AS person_id, MAX(ec.pay_rate)::numeric AS pay_rate
    FROM employment_contract ec JOIN person p ON p.id=ec.person_id
    WHERE ec.pay_rate_kind='monthly'
      AND ec.effective_from < DATE '2026-08-01'
      AND (ec.effective_to IS NULL OR ec.effective_to >= DATE '2026-07-01')
    GROUP BY p.id
  ), roster AS (
    SELECT DISTINCT m.person_id, pd.date
    FROM monthly m
    JOIN pattern_assignment pa ON pa.person_id=m.person_id
      AND pa.valid_from < DATE '2026-08-01'
      AND (pa.valid_to IS NULL OR pa.valid_to >= DATE '2026-07-01')
    JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id
    JOIN pattern_day pd ON pd.roster_pattern_id=rp.id
      AND pd.date BETWEEN GREATEST(pa.valid_from,DATE '2026-07-01')
      AND LEAST(COALESCE(pa.valid_to,DATE '2026-07-31'),DATE '2026-07-31')
    WHERE pd.date BETWEEN DATE '2026-07-01' AND DATE '2026-07-31'
      AND pd.day_kind='work'
  ), attendance AS (
    SELECT ar.person_id, ar.entry_date,
      bool_or(COALESCE(dc.qualifies_as_worked_day,false)) AS qualified,
      count(*)::int AS records
    FROM attendance_record ar
    LEFT JOIN day_classification dc ON dc.attendance_record_id=ar.id AND dc.entry_date=ar.entry_date
    WHERE NOT ar.voided_by_reattribution
    GROUP BY ar.person_id,ar.entry_date
  ), attendance_summary AS (
    SELECT m.person_id, m.pay_rate,
      count(DISTINCT r.date)::int AS rostered_workdays,
      count(DISTINCT r.date) FILTER (WHERE a.qualified)::int AS worked_days,
      count(DISTINCT r.date) FILTER (WHERE a.records IS NULL)::int AS absent_days
    FROM monthly m LEFT JOIN roster r ON r.person_id=m.person_id
    LEFT JOIN attendance a ON a.person_id=r.person_id AND a.entry_date=r.date
    GROUP BY m.person_id,m.pay_rate
  ), leave_summary AS (
    SELECT m.person_id, count(lr.id) FILTER (WHERE lr.status='approved'
      AND lr.from_date<=DATE '2026-07-31' AND lr.to_date>=DATE '2026-07-01')::int AS approved_leave_requests
    FROM monthly m LEFT JOIN leave_request lr ON lr.person_id=m.person_id
    GROUP BY m.person_id
  ), latest_run AS (
    SELECT r.id FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
    WHERE ap.year_month='2026-07' AND r.version_kind='audit'
    ORDER BY r.sequence DESC LIMIT 1
  ), paid_leave AS (
    SELECT ps.person_id, count(*) FILTER (WHERE pl.line_type='leave_pay')::int AS leave_pay_lines,
      COALESCE(sum(pl.amount) FILTER (WHERE pl.line_type='leave_pay'),0)::numeric(18,4)::text AS leave_pay_amount
    FROM payslip ps JOIN latest_run rr ON rr.id=ps.payroll_run_id
    JOIN payslip_line pl ON pl.payslip_id=ps.id
    GROUP BY ps.person_id
  )
  SELECT json_build_object(
    'alias',CASE s.pay_rate::text
      WHEN '990.2000' THEN 'E04' WHEN '945.6000' THEN 'E18' WHEN '780.1000' THEN 'E20'
      WHEN '955.5000' THEN 'E25' WHEN '996.8000' THEN 'E39' ELSE 'monthly-other' END,
    'monthlySalary',s.pay_rate::text,'rosteredWorkdays',s.rostered_workdays,'workedDays',s.worked_days,
    'absentRosterDays',s.absent_days,'approvedLeaveRequestsJuly',l.approved_leave_requests,
    'paidLeaveLinesLatestP2',COALESCE(pl.leave_pay_lines,0),'paidLeaveAmountLatestP2',COALESCE(pl.leave_pay_amount,'0.0000')
  )::text
  FROM attendance_summary s JOIN leave_summary l ON l.person_id=s.person_id
  LEFT JOIN paid_leave pl ON pl.person_id=s.person_id
  ORDER BY s.pay_rate
`, { name: `delta3-g60-monthly-candidates-${mode}`, config })
const candidates = read.result.trim().split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line))
const eligible = candidates.filter((row) => row.absentRosterDays === 0 && row.approvedLeaveRequestsJuly === 0 && row.paidLeaveLinesLatestP2 === 0)
const output = { gap: 'G-60', mode, database: config.expectedDb, period: '2026-07', candidates, eligibleCount: eligible.length,
  verdict: eligible.length ? 'CANDIDATE_FOUND' : 'NO_FULL_ATTENDANCE_MONTHLY_CANDIDATE', sqlEvidence: path.relative(config.runDir, read.path).split(path.sep).join('/') }
const outputPath = path.join(config.runDir, 'data', `delta3-g60-monthly-candidates-${mode}.json`)
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ mode, candidateCount: candidates.length, eligibleCount: eligible.length, candidates, verdict: output.verdict })}\n`)
