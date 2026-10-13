import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { loadConfig, assertGuardedDatabase } from '../../../../../../../tools/e2e/config.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_jpmc_202607' || config.apiPort !== 3580 || config.appPort !== 4753) {
  throw new Error('Roster mismatch readback requires the guarded JPMC database and ports 3580/4753.')
}

const sql = `
WITH mismatch AS (
  SELECT q.id, q.status, q.kind, q.subject_ref->>'period' AS period,
         q.subject_ref->>'employment_contract_id' AS contract_id,
         q.person_id, q.site_id, q.department_id,
         q.evidence, p.master_job_number AS job_no,
         'J' || lpad((p.master_job_number::int - 89999)::text, 2, '0') AS alias,
         p.name_ar AS person_name_ar, s.name_ar AS site_name_ar,
         d.name_ar AS department_name_ar,
         ec.attendance_type, ec.pay_rate_kind, ec.pay_rate,
         ec.effective_from, ec.effective_to
    FROM review_queue_item q
    JOIN person p ON p.id=q.person_id
    JOIN site s ON s.id=q.site_id
    JOIN client c ON c.id=s.client_id
    LEFT JOIN department d ON d.id=q.department_id
    JOIN employment_contract ec ON ec.id=q.subject_ref->>'employment_contract_id'
   WHERE q.kind='roster_mismatch' AND q.status <> 'resolved'
     AND c.name_ar='شركة مناجم الفوسفات الأردنية'
     AND q.subject_ref->>'period' IN ('2026-07','2026-09')
     AND p.master_job_number ~ '^900[0-2][0-9]$'
),
per_contract_days AS (
  SELECT m.id,
         COALESCE(json_agg(json_build_object(
           'date',ar.entry_date::text,
           'device_seconds',ar.device_seconds,
           'payable_seconds',ar.payable_seconds,
           'out_of_roster',ar.out_of_roster,
           'accepted',ar.out_of_roster_accepted_at IS NOT NULL
         ) ORDER BY ar.entry_date) FILTER (WHERE ar.id IS NOT NULL),'[]'::json) AS days,
         count(ar.id)::int AS record_count,
         COALESCE(sum(ar.device_seconds),0)::bigint AS device_seconds,
         COALESCE(sum(ar.payable_seconds),0)::bigint AS payable_seconds
    FROM mismatch m
    LEFT JOIN attendance_record ar
      ON ar.employment_contract_id=m.contract_id AND ar.person_id=m.person_id
     AND ar.entry_date >= (m.period || '-01')::date
     AND ar.entry_date < ((m.period || '-01')::date + INTERVAL '1 month')
   GROUP BY m.id
),
per_person_days AS (
  SELECT m.id,
         COALESCE(json_agg(json_build_object(
           'contract_id',ar.employment_contract_id,
           'site_id',ar.site_id,
           'date',ar.entry_date::text,
           'device_seconds',ar.device_seconds,
           'payable_seconds',ar.payable_seconds,
           'out_of_roster',ar.out_of_roster,
           'accepted',ar.out_of_roster_accepted_at IS NOT NULL
         ) ORDER BY ar.entry_date, ar.employment_contract_id) FILTER (WHERE ar.id IS NOT NULL),'[]'::json) AS days,
         count(ar.id)::int AS record_count,
         COALESCE(sum(ar.device_seconds),0)::bigint AS device_seconds,
         COALESCE(sum(ar.payable_seconds),0)::bigint AS payable_seconds
    FROM mismatch m
    LEFT JOIN attendance_record ar
      ON ar.person_id=m.person_id
     AND ar.entry_date >= (m.period || '-01')::date
     AND ar.entry_date < ((m.period || '-01')::date + INTERVAL '1 month')
   GROUP BY m.id
)
SELECT json_build_object(
  'database', current_database(),
  'queue_count', (SELECT count(*) FROM mismatch),
  'by_period', (SELECT json_object_agg(period, n) FROM (SELECT period,count(*)::int n FROM mismatch GROUP BY period) counts),
  'rows', COALESCE((
    SELECT json_agg(json_build_object(
      'id',m.id,'alias',m.alias,'job_no',m.job_no,'name',m.person_name_ar,
      'period',m.period,'site',m.site_name_ar,'department',m.department_name_ar,
      'contract_id',m.contract_id,'attendance_type',m.attendance_type,
      'pay_rate_kind',m.pay_rate_kind,'pay_rate',m.pay_rate,
      'effective_from',m.effective_from::text,'effective_to',m.effective_to::text,
      'evidence',m.evidence,
      'contract_actual',json_build_object('record_count',c.record_count,'device_seconds',c.device_seconds,'payable_seconds',c.payable_seconds,'days',c.days),
      'person_all_contract_actual',json_build_object('record_count',p.record_count,'device_seconds',p.device_seconds,'payable_seconds',p.payable_seconds,'days',p.days)
    ) ORDER BY m.period,m.alias)
    FROM mismatch m
    JOIN per_contract_days c ON c.id=m.id
    JOIN per_person_days p ON p.id=m.id
  ),'[]'::json)
)::text
`
const url = assertGuardedDatabase(config)
const childEnv: NodeJS.ProcessEnv = {
  ...process.env,
  PGHOST: url.hostname,
  PGPORT: String(url.port || 5432),
  PGUSER: decodeURIComponent(url.username),
  PGPASSWORD: decodeURIComponent(url.password),
  PGDATABASE: config.expectedDb,
  PGAPPNAME: 'tajwal-e2e-readonly-roster-mismatch',
  PGCONNECT_TIMEOUT: '8',
}
const sslmode = url.searchParams.get('sslmode')
if (sslmode) childEnv.PGSSLMODE = sslmode
else delete childEnv.PGSSLMODE
const result = spawnSync(
  'psql',
  ['-X', '-q', '-A', '-t', '-F', '\t', '-v', 'ON_ERROR_STOP=1', '--dbname', config.expectedDb!, '--command', `BEGIN READ ONLY;\nSELECT current_database();\n${sql};\nROLLBACK;`],
  { encoding: 'utf8', env: childEnv, timeout: config.timeoutMs, maxBuffer: 8 * 1024 * 1024 },
)
if (result.error || result.status !== 0) {
  const detail = result.stderr.trim().replaceAll(url.password, '[redacted]')
  throw new Error(`Read-only roster mismatch query failed: ${detail || result.error?.message || 'psql exited unsuccessfully'}`)
}
const [database, raw] = result.stdout.trim().split(/\r?\n/)
if (database !== config.expectedDb || !raw) throw new Error(`Read-only mismatch readback database/output mismatch: ${database ?? ''}`)
const parsed = JSON.parse(raw) as { database: string; queue_count: number; rows: unknown[] }
if (parsed.database !== config.expectedDb || parsed.queue_count !== 51) {
  throw new Error(`Expected 51 open JPMC roster mismatches in ${config.expectedDb}; got ${JSON.stringify({ database: parsed.database, count: parsed.queue_count })}`)
}
const outputPath = path.join(config.runDir, 'data/stage1-roster-mismatch-detail-readback.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(parsed, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`ROSTER MISMATCH READBACK PASS database=${parsed.database} queue_rows=${parsed.queue_count} path=${outputPath}\n`)
