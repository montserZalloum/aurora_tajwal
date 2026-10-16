import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

const runDir = path.resolve('qa/coverage/gf-verify/runs/2026-10-16-qa-a')
const baseUrl = 'postgres://tajwal:tajwal@localhost:5433/'
const listSql = `SELECT datname FROM pg_database WHERE datallowconn AND datname LIKE 'tajwal_qa_%' AND datname !~ '^tajwal_qa_gfv' AND (datname LIKE '%_snap_imported' OR datname LIKE '%_snap_sheets_approved' OR datname LIKE '%_snap_computed%' OR datname LIKE '%_snap_world%') ORDER BY datname`
function psql(database, sql) {
  const result = spawnSync('psql', [baseUrl + database, '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-c', sql], { encoding: 'utf8' })
  if (result.status !== 0) throw new Error((result.stderr || result.stdout || `psql exited ${result.status}`).trim())
  return result.stdout.trim()
}
function monthFromSnapshotName(database) {
  const match = database.match(/_(20\d{2})(\d{2})(?:_[^_]+)?_snap_/)
  return match ? `${match[1]}-${match[2]}` : null
}
function queryForMonth(snapshotMonth) {
  const monthSource = snapshotMonth
    ? `SELECT '${snapshotMonth}'::text AS ym`
    : `SELECT DISTINCT left(ap.year_month::text,7) AS ym FROM accounting_period ap`
  return `BEGIN READ ONLY;
WITH target_months AS (
  ${monthSource}
), months AS (
  SELECT ym,to_date(ym||'-01','YYYY-MM-DD') AS month_start,
    (to_date(ym||'-01','YYYY-MM-DD') + interval '1 month - 1 day')::date AS month_end
  FROM target_months
), monthly_contracts AS (
  SELECT DISTINCT ec.id AS contract_id,ec.person_id,ec.department_id,ec.pay_rate,m.ym,m.month_start,m.month_end,
    COALESCE(bool_or(ap.status='closed' OR ap.closed_at IS NOT NULL),false) AS month_closed
  FROM employment_contract ec CROSS JOIN months m
  LEFT JOIN accounting_period ap ON left(ap.year_month::text,7)=m.ym AND ap.department_id=ec.department_id
  WHERE ec.status='active' AND ec.is_primary IS TRUE AND ec.pay_rate_kind='monthly'
    AND ec.effective_from<=m.month_start AND (ec.effective_to IS NULL OR ec.effective_to>=m.month_end)
  GROUP BY ec.id,ec.person_id,ec.department_id,ec.pay_rate,m.ym,m.month_start,m.month_end
), roster_days AS (
  SELECT DISTINCT mc.person_id,mc.ym,pd.date
  FROM monthly_contracts mc
  JOIN pattern_assignment pa ON pa.person_id=mc.person_id AND pa.employment_contract_id=mc.contract_id
    AND pa.valid_from<=mc.month_end AND (pa.valid_to IS NULL OR pa.valid_to>=mc.month_start)
  JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id
  JOIN pattern_day pd ON pd.roster_pattern_id=rp.id AND pd.date BETWEEN GREATEST(pa.valid_from,mc.month_start)
    AND LEAST(COALESCE(pa.valid_to,mc.month_end),mc.month_end)
  WHERE pd.day_kind='work'
), attendance_days AS (
  SELECT ar.person_id,ar.entry_date,bool_or(COALESCE(dc.qualifies_as_worked_day,false)) AS qualifies
  FROM attendance_record ar LEFT JOIN day_classification dc
    ON dc.attendance_record_id=ar.id AND dc.entry_date=ar.entry_date
  WHERE NOT ar.voided_by_reattribution
  GROUP BY ar.person_id,ar.entry_date
), coverage AS (
  SELECT mc.person_id,mc.ym,mc.pay_rate,mc.month_closed,count(DISTINCT rd.date)::int AS rostered_workdays,
    count(DISTINCT rd.date) FILTER (WHERE ad.qualifies)::int AS worked_days,
    count(DISTINCT rd.date) FILTER (WHERE NOT COALESCE(ad.qualifies,false))::int AS missing_or_unqualified_days
  FROM monthly_contracts mc LEFT JOIN roster_days rd ON rd.person_id=mc.person_id AND rd.ym=mc.ym
  LEFT JOIN attendance_days ad ON ad.person_id=rd.person_id AND ad.entry_date=rd.date
  GROUP BY mc.person_id,mc.ym,mc.pay_rate,mc.month_closed
), approved_leave AS (
  SELECT c.person_id,c.ym,count(lr.id)::int AS requests
  FROM coverage c JOIN leave_request lr ON lr.person_id=c.person_id AND lr.status='approved'
    AND lr.from_date<=((to_date(c.ym||'-01','YYYY-MM-DD') + interval '1 month - 1 day')::date)
    AND lr.to_date>=to_date(c.ym||'-01','YYYY-MM-DD')
  GROUP BY c.person_id,c.ym
), paid_leave AS (
  SELECT c.person_id,c.ym,count(*)::int AS leave_pay_lines
  FROM coverage c JOIN accounting_period ap ON left(ap.year_month::text,7)=c.ym AND ap.department_id IN
    (SELECT ec.department_id FROM employment_contract ec WHERE ec.person_id=c.person_id AND ec.pay_rate_kind='monthly')
  JOIN payroll_run pr ON pr.accounting_period_id=ap.id
  JOIN payslip ps ON ps.payroll_run_id=pr.id AND ps.person_id=c.person_id
  JOIN payslip_line pl ON pl.payslip_id=ps.id AND pl.line_type='leave_pay'
  GROUP BY c.person_id,c.ym
), candidate_rows AS (
  SELECT c.*,coalesce(al.requests,0) AS approved_leave_requests,coalesce(pl.leave_pay_lines,0) AS paid_leave_lines
  FROM coverage c LEFT JOIN approved_leave al ON al.person_id=c.person_id AND al.ym=c.ym
  LEFT JOIN paid_leave pl ON pl.person_id=c.person_id AND pl.ym=c.ym
)
SELECT json_build_object('database',current_database(),'monthlyCount',(SELECT count(DISTINCT person_id||':'||ym) FROM candidate_rows),
  'eligibleCount',(SELECT count(DISTINCT person_id||':'||ym) FROM candidate_rows WHERE NOT month_closed AND rostered_workdays>0
    AND worked_days=rostered_workdays AND missing_or_unqualified_days=0 AND approved_leave_requests=0 AND paid_leave_lines=0),
  'eligibleMonths',(SELECT coalesce(json_agg(json_build_object('month',ym,'monthlySalary',pay_rate::text,
    'rosteredWorkdays',rostered_workdays) ORDER BY ym,pay_rate),'[]'::json)
    FROM candidate_rows WHERE NOT month_closed AND rostered_workdays>0 AND worked_days=rostered_workdays
      AND missing_or_unqualified_days=0 AND approved_leave_requests=0 AND paid_leave_lines=0),
  'monthlyContractMonths',(SELECT coalesce(json_agg(json_build_object('month',ym,'monthClosed',month_closed) ORDER BY ym),'[]'::json)
    FROM (SELECT DISTINCT ym,month_closed FROM candidate_rows) months))::text;
ROLLBACK;`
}
const databases = psql('postgres', listSql).split(/\r?\n/).filter(Boolean)
const inventory = []
for (const database of databases) {
  try {
    inventory.push(JSON.parse(psql(database, queryForMonth(monthFromSnapshotName(database)))))
  } catch (error) {
    inventory.push({ database, monthlyCount: null, eligibleCount: null, status: 'SCHEMA_OR_QUERY_ERROR', error: String(error).slice(0,240) })
  }
}
const totalEligible = inventory.reduce((sum, row) => sum + (row.eligibleCount ?? 0), 0)
const totalMonthly = inventory.reduce((sum, row) => sum + (row.monthlyCount ?? 0), 0)
const output = { audit: 'Delta 4 G-60 world snapshot inventory', databasesScanned: databases.length,
  databasesWithMonthlyContracts: inventory.filter((row) => (row.monthlyCount ?? 0) > 0).length,
  totalMonthlyPersonMonths: totalMonthly, totalEligiblePersonMonths: totalEligible,
  status: inventory.some((row) => row.status) ? 'PARTIAL_SCHEMA_ERRORS' : totalEligible ? 'ELIGIBLE_FOUND' : 'NO_ELIGIBLE_CANDIDATE', inventory }
mkdirSync(path.join(runDir,'data'),{recursive:true,mode:0o700})
writeFileSync(path.join(runDir,'data','delta4-g60-world-inventory.json'),JSON.stringify(output,null,2)+'\n',{mode:0o600})
process.stdout.write(JSON.stringify({databasesScanned:output.databasesScanned,databasesWithMonthlyContracts:output.databasesWithMonthlyContracts,
 totalMonthlyPersonMonths:output.totalMonthlyPersonMonths,totalEligiblePersonMonths:output.totalEligiblePersonMonths,status:output.status,
 inventory:inventory.map(({database,monthlyCount,eligibleCount,status})=>({database,monthlyCount,eligibleCount,...(status?{status}:{})}))},null,2)+'\n')
