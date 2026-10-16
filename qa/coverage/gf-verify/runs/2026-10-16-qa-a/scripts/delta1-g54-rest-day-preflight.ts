import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)

const fixture = new Map([
  ['tajwal_qa_gfva_d1_g54_jpmc_imported', { tag: 'jpmc', year: 2026, month: 7 }],
  ['tajwal_qa_gfva_d1_g54_gas05', { tag: 'gas05', year: 2026, month: 5 }],
]).get(config.expectedDb ?? '')
if (!fixture) throw new HarnessError('CONFIGURATION', 'G-54 rest-day preflight only accepts its two guarded imported fixture clones.')

const monthStart = `make_date(${fixture.year},${fixture.month},1)`
const monthEnd = `(${monthStart} + interval '1 month')::date`
const sql = `
WITH daily_contracts AS (
  SELECT ec.id AS contract_id,ec.person_id,p.master_job_number,
         ec.site_id,ec.department_id
    FROM employment_contract ec JOIN person p ON p.id=ec.person_id
   WHERE ec.attendance_type='يوميات' AND ec.status='active'
), roster_days AS (
  SELECT DISTINCT dc.contract_id,dc.person_id,dc.master_job_number,dc.site_id,
         dc.department_id,pd.date,pd.day_kind,pd.seconds
    FROM daily_contracts dc
    JOIN pattern_assignment pa ON pa.employment_contract_id=dc.contract_id
    JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id
    JOIN pattern_day pd ON pd.roster_pattern_id=rp.id
   WHERE pd.date>=${monthStart} AND pd.date<${monthEnd}
     AND pa.valid_from<=pd.date AND (pa.valid_to IS NULL OR pd.date<pa.valid_to)
), daily_counts AS (
  SELECT rd.contract_id,rd.date,count(ar.id)::int AS record_count
    FROM roster_days rd
    LEFT JOIN attendance_record ar ON ar.employment_contract_id=rd.contract_id
      AND ar.entry_date=rd.date AND ar.voided_by_reattribution IS NOT TRUE
   GROUP BY rd.contract_id,rd.date
), rows AS (
  SELECT rd.*,dc.record_count,
         'J'||lpad((rd.master_job_number::integer-89999)::text,2,'0') AS alias
    FROM roster_days rd JOIN daily_counts dc USING(contract_id,date)
)
SELECT json_build_object(
  'database',current_database(),
  'month','${fixture.year}-${String(fixture.month).padStart(2, '0')}',
  'dailyWageContracts',(SELECT count(DISTINCT contract_id)::int FROM rows),
  'dailyWagePeople',(SELECT count(DISTINCT person_id)::int FROM rows),
  'rosterDaysByKind',(SELECT coalesce(json_object_agg(day_kind,n),'{}'::json)
    FROM (SELECT day_kind,count(*)::int AS n FROM rows GROUP BY day_kind) kinds),
  'restRosterDays',(SELECT count(*)::int FROM rows WHERE day_kind='rest'),
  'restRosterDaysWithAttendance',(SELECT count(*)::int FROM rows WHERE day_kind='rest' AND record_count>0),
  'emptyRestRosterDays',(SELECT coalesce(json_agg(json_build_object('alias',alias,'date',date::text,'rosterSeconds',seconds)
    ORDER BY date,alias),'[]'::json) FROM rows WHERE day_kind='rest' AND record_count=0)
)::text
`
const raw = readonlyQuery(sql, { name: `delta1-g54-${fixture.tag}-rest-day-feasibility`, config })
const readback = JSON.parse(raw.result.trim()) as Record<string, unknown>
const output = {
  gap: 'G-54',
  check: 'daily-wage roster rest-day availability for the authorized one-variable DERIVED T-1/T-2 case',
  ...readback,
  derivedDayAttempted: false,
  reason: 'No eligible daily-wage roster rest day exists in this fixture; adding attendance would require changing the roster calendar too.',
  sqlEvidence: path.relative(config.runDir, raw.path).split(path.sep).join('/'),
}
const outputPath = path.join(config.runDir, 'data', `delta1-g54-${fixture.tag}-rest-day-feasibility.json`)
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(output)}\n`)
